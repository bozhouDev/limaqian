from __future__ import annotations

import io
import re
from pathlib import Path

import pymupdf as fitz  # PyMuPDF
from docx import Document
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from lxml import etree
from PIL import Image, ImageDraw

from .schemas import OverlayField

EMU_PER_PT = 12700

NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "pic": "http://schemas.openxmlformats.org/drawingml/2006/picture",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
    "wps": "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
    "v": "urn:schemas-microsoft-com:vml",
    "o": "urn:schemas-microsoft-com:office:office",
}

W_NS = f"{{{NS['w']}}}"


def _xpath(elem: etree._Element, expr: str):
    return etree.XPath(expr, namespaces=NS)(elem)


def _norm_text(text: str) -> str:
    return re.sub(r"\s+", "", text or "").lower()


def _extract_paragraph_text(p_elem: etree._Element) -> str:
    texts = _xpath(p_elem, ".//w:t/text()")
    return "".join(texts)


def _has_explicit_page_break_before(p_elem: etree._Element) -> bool:
    if _xpath(p_elem, "./w:pPr/w:pageBreakBefore[not(@w:val='0') and not(@w:val='false')]"):
        return True
    return False


def _count_breaks_inside(p_elem: etree._Element) -> int:
    brs = _xpath(p_elem, ".//w:br[@w:type='page'] | .//w:lastRenderedPageBreak")
    sect_brs = _xpath(p_elem, "./w:pPr/w:sectPr")
    return len(brs) + len(sect_brs)


def _collect_docx_paragraphs(body: etree._Element) -> list[tuple[etree._Element, bool, str]]:
    """Return list of (w:p element, is_direct_body_child, normalized_text) in document order."""
    result: list[tuple[etree._Element, bool, str]] = []
    for child in body:
        tag = child.tag
        if tag == f"{W_NS}p":
            result.append((child, True, _norm_text(_extract_paragraph_text(child))))
        elif tag == f"{W_NS}tbl":
            for p in _xpath(child, ".//w:p"):
                result.append((p, False, _norm_text(_extract_paragraph_text(p))))
        elif tag == f"{W_NS}sdt":
            for p in _xpath(child, ".//w:p"):
                result.append((p, False, _norm_text(_extract_paragraph_text(p))))
    return result


def _map_pages_to_paragraphs(
    body: etree._Element,
    baseline_pdf_path: Path,
) -> tuple[dict[int, etree._Element], dict[int, tuple[float, float]]]:
    """Map 1-based page numbers to an anchor w:p element on that page, plus page (width_pt, height_pt)."""
    pdf_doc = fitz.open(str(baseline_pdf_path))
    try:
        page_count = pdf_doc.page_count
        page_dims: dict[int, tuple[float, float]] = {}
        page_texts: dict[int, str] = {}
        page_lines: dict[int, list[str]] = {}

        for i in range(page_count):
            pnum = i + 1
            page = pdf_doc[i]
            page_dims[pnum] = (float(page.rect.width), float(page.rect.height))
            raw_text = page.get_text("text") or ""
            page_texts[pnum] = _norm_text(raw_text)
            lines = [_norm_text(ln) for ln in raw_text.splitlines() if len(_norm_text(ln)) >= 4]
            page_lines[pnum] = lines
    finally:
        pdf_doc.close()

    paragraphs = _collect_docx_paragraphs(body)
    if not paragraphs:
        # Guarantee at least one paragraph exists in body
        p = etree.SubElement(body, f"{W_NS}p")
        paragraphs = [(p, True, "")]

    if page_count == 1:
        first_body = next((p for p, is_b, _ in paragraphs if is_b), paragraphs[0][0])
        return {1: first_body}, page_dims

    # First pass: estimate page boundaries from explicit breaks if present
    explicit_page_start_idx: dict[int, int] = {1: 0}
    cur_explicit_page = 1
    for idx, (p_elem, _is_b, _txt) in enumerate(paragraphs):
        if idx > 0 and _has_explicit_page_break_before(p_elem):
            cur_explicit_page += 1
            explicit_page_start_idx.setdefault(cur_explicit_page, idx)
        br_cnt = _count_breaks_inside(p_elem)
        if br_cnt > 0:
            cur_explicit_page += br_cnt
            if idx + 1 < len(paragraphs):
                explicit_page_start_idx.setdefault(cur_explicit_page, idx + 1)

    # Second pass: monotonic alignment of paragraphs to baseline PDF page text
    matched_indices_by_page: dict[int, list[int]] = {p: [] for p in range(1, page_count + 1)}
    cursor = 0
    total_p = len(paragraphs)

    for pnum in range(1, page_count + 1):
        ptxt = page_texts.get(pnum, "")
        if not ptxt:
            continue

        # Also check explicit start hint
        if pnum in explicit_page_start_idx and explicit_page_start_idx[pnum] >= cursor:
            hint = explicit_page_start_idx[pnum]
            # Only jump forward if hint paragraph text appears on this page or page has no earlier match
            if hint < total_p and (not paragraphs[hint][2] or paragraphs[hint][2][:12] in ptxt):
                cursor = hint

        # Advance cursor to find paragraphs whose normalized text appears on this page
        matched_here: list[int] = []
        scan_start = cursor
        page_pos = 0
        non_match_streak = 0

        for idx in range(scan_start, total_p):
            _el, _is_b, norm = paragraphs[idx]
            if not norm:
                continue
            # Use a signature slice (up to 24 chars) to tolerate minor ligature/wrapping differences
            probe = norm[:24] if len(norm) >= 6 else norm
            found_at = ptxt.find(probe, page_pos)
            if found_at == -1 and len(norm) >= 12:
                # Try middle slice
                mid = len(norm) // 3
                found_at = ptxt.find(norm[mid : mid + 16], page_pos)
            if found_at == -1 and page_pos > 0:
                # Check anywhere in ptxt (handles tables read in slightly different order)
                found_at = ptxt.find(probe)

            if found_at != -1:
                matched_here.append(idx)
                page_pos = max(page_pos, found_at)
                non_match_streak = 0
            else:
                if matched_here:
                    non_match_streak += 1
                    # Check if this paragraph belongs to the next page
                    next_ptxt = page_texts.get(pnum + 1, "")
                    if next_ptxt and probe in next_ptxt:
                        break
                    if non_match_streak >= 6:
                        break

        if matched_here:
            matched_indices_by_page[pnum] = matched_here
            cursor = matched_here[-1] + 1

    # Pick the best anchor paragraph index per page (prefer direct body child when available on that page)
    anchor_idx_by_page: dict[int, int] = {}
    for pnum in range(1, page_count + 1):
        indices = matched_indices_by_page[pnum]
        if indices:
            # Prefer a direct body paragraph on this page (safest anchor in Word & LibreOffice)
            body_candidates = [i for i in indices if paragraphs[i][1]]
            anchor_idx_by_page[pnum] = body_candidates[0] if body_candidates else indices[0]
        elif pnum in explicit_page_start_idx and explicit_page_start_idx[pnum] < total_p:
            anchor_idx_by_page[pnum] = explicit_page_start_idx[pnum]

    # Fill any missing pages monotonically via interpolation
    for pnum in range(1, page_count + 1):
        if pnum in anchor_idx_by_page:
            continue
        prev_idx = 0
        for q in range(pnum - 1, 0, -1):
            if q in anchor_idx_by_page:
                prev_idx = anchor_idx_by_page[q]
                break
        next_idx = total_p - 1
        for q in range(pnum + 1, page_count + 1):
            if q in anchor_idx_by_page:
                next_idx = anchor_idx_by_page[q]
                break
        anchor_idx_by_page[pnum] = min(total_p - 1, max(prev_idx, (prev_idx + next_idx) // 2))

    anchor_by_page = {pnum: paragraphs[idx][0] for pnum, idx in anchor_idx_by_page.items()}
    return anchor_by_page, page_dims


def _max_docpr_id(body: etree._Element) -> int:
    max_id = 100
    for elem in _xpath(body, ".//wp:docPr[@id] | .//pic:cNvPr[@id]"):
        try:
            val = int(elem.get("id", "0"))
            if val > max_id:
                max_id = val
        except ValueError:
            pass
    return max_id


def _fit_aspect_emu(
    x_emu: int,
    y_emu: int,
    box_w_emu: int,
    box_h_emu: int,
    img_w: int,
    img_h: int,
) -> tuple[int, int, int, int]:
    if img_w <= 0 or img_h <= 0:
        return x_emu, y_emu, box_w_emu, box_h_emu
    img_ratio = img_w / float(img_h)
    box_ratio = box_w_emu / float(max(box_h_emu, 1))
    if img_ratio >= box_ratio:
        draw_w = box_w_emu
        draw_h = max(EMU_PER_PT, int(round(box_w_emu / img_ratio)))
        draw_x = x_emu
        draw_y = y_emu + (box_h_emu - draw_h) // 2
    else:
        draw_h = box_h_emu
        draw_w = max(EMU_PER_PT, int(round(box_h_emu * img_ratio)))
        draw_x = x_emu + (box_w_emu - draw_w) // 2
        draw_y = y_emu
    return draw_x, draw_y, draw_w, draw_h


def _build_floating_image_run(
    r_id: str,
    docpr_id: int,
    name: str,
    x_emu: int,
    y_emu: int,
    cx_emu: int,
    cy_emu: int,
    relative_height: int,
) -> etree._Element:
    xml = f"""
    <w:r xmlns:w="{NS['w']}"
         xmlns:r="{NS['r']}"
         xmlns:wp="{NS['wp']}"
         xmlns:a="{NS['a']}"
         xmlns:pic="{NS['pic']}">
      <w:rPr><w:noProof/></w:rPr>
      <w:drawing>
        <wp:anchor distT="0" distB="0" distL="0" distR="0"
                   simplePos="0" relativeHeight="{relative_height}"
                   behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">
          <wp:simplePos x="0" y="0"/>
          <wp:positionH relativeFrom="page">
            <wp:posOffset>{x_emu}</wp:posOffset>
          </wp:positionH>
          <wp:positionV relativeFrom="page">
            <wp:posOffset>{y_emu}</wp:posOffset>
          </wp:positionV>
          <wp:extent cx="{cx_emu}" cy="{cy_emu}"/>
          <wp:effectExtent l="0" t="0" r="0" b="0"/>
          <wp:wrapNone/>
          <wp:docPr id="{docpr_id}" name="{name}"/>
          <wp:cNvGraphicFramePr>
            <a:graphicFrameLocks noChangeAspect="1"/>
          </wp:cNvGraphicFramePr>
          <a:graphic>
            <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:pic>
                <pic:nvPicPr>
                  <pic:cNvPr id="{docpr_id + 10000}" name="{name}"/>
                  <pic:cNvPicPr/>
                </pic:nvPicPr>
                <pic:blipFill>
                  <a:blip r:embed="{r_id}"/>
                  <a:stretch><a:fillRect/></a:stretch>
                </pic:blipFill>
                <pic:spPr>
                  <a:xfrm>
                    <a:off x="0" y="0"/>
                    <a:ext cx="{cx_emu}" cy="{cy_emu}"/>
                  </a:xfrm>
                  <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                  <a:noFill/>
                  <a:ln><a:noFill/></a:ln>
                </pic:spPr>
              </pic:pic>
            </a:graphicData>
          </a:graphic>
        </wp:anchor>
      </w:drawing>
    </w:r>
    """
    return etree.fromstring(xml.encode("utf-8"))


def _xml_escape(text: str) -> str:
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def _build_floating_textbox_run(
    text: str,
    docpr_id: int,
    name: str,
    x_emu: int,
    y_emu: int,
    cx_emu: int,
    cy_emu: int,
    font_size_pt: float,
    color_hex: str,
    relative_height: int,
) -> etree._Element:
    """Create a borderless, transparent-fill floating textbox anchored relativeFrom='page'.

    Includes DrawingML wps:wsp (Word 2010+/WPS/LibreOffice) and VML fallback.
    """
    color_clean = color_hex.lstrip("#").upper()
    if len(color_clean) != 6:
        color_clean = "000000"
    sz_half_pt = int(round(font_size_pt * 2))

    # Ensure box height is tall enough for at least one line so Word/LO never clips text
    min_line_emu = int(round(font_size_pt * 1.45 * EMU_PER_PT))
    lines = text.splitlines() or [text]
    eff_cy_emu = max(cy_emu, min_line_emu * max(1, len(lines)))

    para_xml_parts: list[str] = []
    for line in lines:
        esc = _xml_escape(line)
        para_xml_parts.append(
            f'<w:p>'
            f'  <w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
            f'  <w:r>'
            f'    <w:rPr>'
            f'      <w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Noto Sans CJK SC"/>'
            f'      <w:color w:val="{color_clean}"/>'
            f'      <w:sz w:val="{sz_half_pt}"/>'
            f'      <w:szCs w:val="{sz_half_pt}"/>'
            f'    </w:rPr>'
            f'    <w:t xml:space="preserve">{esc}</w:t>'
            f'  </w:r>'
            f'</w:p>'
        )
    paragraphs_xml = "".join(para_xml_parts)

    x_pt = round(x_emu / EMU_PER_PT, 2)
    y_pt = round(y_emu / EMU_PER_PT, 2)
    w_pt = round(cx_emu / EMU_PER_PT, 2)
    h_pt = round(eff_cy_emu / EMU_PER_PT, 2)

    xml = f"""
    <w:r xmlns:w="{NS['w']}"
         xmlns:wp="{NS['wp']}"
         xmlns:a="{NS['a']}"
         xmlns:mc="{NS['mc']}"
         xmlns:wps="{NS['wps']}"
         xmlns:v="{NS['v']}"
         xmlns:o="{NS['o']}">
      <w:rPr><w:noProof/></w:rPr>
      <mc:AlternateContent>
        <mc:Choice Requires="wps">
          <w:drawing>
            <wp:anchor distT="0" distB="0" distL="0" distR="0"
                       simplePos="0" relativeHeight="{relative_height}"
                       behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">
              <wp:simplePos x="0" y="0"/>
              <wp:positionH relativeFrom="page">
                <wp:posOffset>{x_emu}</wp:posOffset>
              </wp:positionH>
              <wp:positionV relativeFrom="page">
                <wp:posOffset>{y_emu}</wp:posOffset>
              </wp:positionV>
              <wp:extent cx="{cx_emu}" cy="{eff_cy_emu}"/>
              <wp:effectExtent l="0" t="0" r="0" b="0"/>
              <wp:wrapNone/>
              <wp:docPr id="{docpr_id}" name="{name}"/>
              <wp:cNvGraphicFramePr/>
              <a:graphic>
                <a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
                  <wps:wsp>
                    <wps:cNvSpPr txBox="1"/>
                    <wps:spPr>
                      <a:xfrm>
                        <a:off x="0" y="0"/>
                        <a:ext cx="{cx_emu}" cy="{eff_cy_emu}"/>
                      </a:xfrm>
                      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                      <a:noFill/>
                      <a:ln><a:noFill/></a:ln>
                    </wps:spPr>
                    <wps:txbx>
                      <w:txbxContent>
                        {paragraphs_xml}
                      </w:txbxContent>
                    </wps:txbx>
                    <wps:bodyPr rot="0" spcFirstLastPara="0" vertOverflow="overflow"
                                horzOverflow="overflow" vert="horz" wrap="square"
                                lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr">
                      <a:noAutofit/>
                    </wps:bodyPr>
                  </wps:wsp>
                </a:graphicData>
              </a:graphic>
            </wp:anchor>
          </w:drawing>
        </mc:Choice>
        <mc:Fallback>
          <w:pict>
            <v:shape id="QuickSignShape_{docpr_id}" type="#_x0000_t202"
                     style="position:absolute;margin-left:{x_pt}pt;margin-top:{y_pt}pt;width:{w_pt}pt;height:{h_pt}pt;z-index:{relative_height};mso-position-horizontal-relative:page;mso-position-vertical-relative:page"
                     filled="f" stroked="f">
              <v:fill opacity="0"/>
              <v:stroke on="f"/>
              <v:textbox inset="0,0,0,0">
                <w:txbxContent>
                  {paragraphs_xml}
                </w:txbxContent>
              </v:textbox>
            </v:shape>
          </w:pict>
        </mc:Fallback>
      </mc:AlternateContent>
    </w:r>
    """
    return etree.fromstring(xml.encode("utf-8"))


def _render_checkmark_png(color_hex: str, size_px: int = 256) -> bytes:
    """Render a crisp transparent high-DPI checkmark PNG for reliable cross-suite DOCX rendering."""
    c = (color_hex or "#000000").lstrip("#")
    try:
        rgb = (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16))
    except Exception:
        rgb = (0, 0, 0)

    img = Image.new("RGBA", (size_px, size_px), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    stroke = max(12, int(size_px * 0.12))
    p1 = (int(size_px * 0.14), int(size_px * 0.52))
    p2 = (int(size_px * 0.42), int(size_px * 0.80))
    p3 = (int(size_px * 0.86), int(size_px * 0.22))
    draw.line([p1, p2, p3], fill=(*rgb, 255), width=stroke, joint="curve")
    # Smooth round end caps
    r = stroke // 2
    for px, py in (p1, p2, p3):
        draw.ellipse((px - r, py - r, px + r, py + r), fill=(*rgb, 255))

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def export_signed_docx(
    source_docx_path: Path,
    baseline_pdf_path: Path,
    fields: list[OverlayField],
    slot_paths: dict[int, Path],
) -> bytes:
    """Export signed .docx with page-anchored floating overlays (zero pagination shift)."""
    doc = Document(str(source_docx_path))
    body = doc.element.body

    anchor_by_page, page_dims = _map_pages_to_paragraphs(body, baseline_pdf_path)
    next_id = _max_docpr_id(body) + 1
    z_order = 251659264  # Standard Word floating-above-text relativeHeight base

    # Cache embedded image rIds & dimensions so multiple boxes sharing a slot reuse one PNG part
    slot_rids: dict[int, tuple[str, int, int]] = {}
    check_rids: dict[str, str] = {}

    for idx, fld in enumerate(fields):
        if fld.page not in anchor_by_page or fld.page not in page_dims:
            continue

        anchor_p = anchor_by_page[fld.page]
        pw_pt, ph_pt = page_dims[fld.page]

        x_emu = int(round(fld.x * pw_pt * EMU_PER_PT))
        y_emu = int(round(fld.y * ph_pt * EMU_PER_PT))
        cx_emu = max(EMU_PER_PT, int(round(fld.width * pw_pt * EMU_PER_PT)))
        cy_emu = max(EMU_PER_PT, int(round(fld.height * ph_pt * EMU_PER_PT)))

        if fld.type == "signature":
            slot_num = fld.slot or 1
            sp = slot_paths.get(slot_num)
            if not sp or not sp.exists():
                continue

            if slot_num not in slot_rids:
                with Image.open(sp) as im:
                    img_w, img_h = im.size
                image_part = doc.part.package.get_or_add_image_part(str(sp))
                r_id = doc.part.relate_to(image_part, RT.IMAGE)
                slot_rids[slot_num] = (r_id, img_w, img_h)

            r_id, img_w, img_h = slot_rids[slot_num]
            draw_x, draw_y, draw_cx, draw_cy = _fit_aspect_emu(
                x_emu, y_emu, cx_emu, cy_emu, img_w, img_h
            )
            run_el = _build_floating_image_run(
                r_id=r_id,
                docpr_id=next_id,
                name=f"QuickSign_Sig_{idx + 1}",
                x_emu=draw_x,
                y_emu=draw_y,
                cx_emu=draw_cx,
                cy_emu=draw_cy,
                relative_height=z_order,
            )
            anchor_p.append(run_el)
            next_id += 1
            z_order += 1

        elif fld.type in ("date", "text"):
            # Blank-safe rule: empty/whitespace-only MUST render NOTHING
            val = fld.value or ""
            if not val.strip():
                continue
            run_el = _build_floating_textbox_run(
                text=val,
                docpr_id=next_id,
                name=f"QuickSign_Text_{idx + 1}",
                x_emu=x_emu,
                y_emu=y_emu,
                cx_emu=cx_emu,
                cy_emu=cy_emu,
                font_size_pt=float(fld.font_size or 12.0),
                color_hex=fld.color or "#000000",
                relative_height=z_order,
            )
            anchor_p.append(run_el)
            next_id += 1
            z_order += 1

        elif fld.type == "checkbox":
            color_hex = (fld.color or "#000000").lower()
            if color_hex not in check_rids:
                png_bytes = _render_checkmark_png(color_hex)
                image_part = doc.part.package.get_or_add_image_part(io.BytesIO(png_bytes))
                check_rids[color_hex] = doc.part.relate_to(image_part, RT.IMAGE)
            r_id = check_rids[color_hex]
            draw_x, draw_y, draw_cx, draw_cy = _fit_aspect_emu(
                x_emu, y_emu, cx_emu, cy_emu, 256, 256
            )
            run_el = _build_floating_image_run(
                r_id=r_id,
                docpr_id=next_id,
                name=f"QuickSign_Check_{idx + 1}",
                x_emu=draw_x,
                y_emu=draw_y,
                cx_emu=draw_cx,
                cy_emu=draw_cy,
                relative_height=z_order,
            )
            anchor_p.append(run_el)
            next_id += 1
            z_order += 1

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
