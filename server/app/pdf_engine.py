from __future__ import annotations

import io
from pathlib import Path
from typing import Any

import pymupdf as fitz  # PyMuPDF
from PIL import Image

from .errors import AppError
from .schemas import CropBox, OverlayField, TextBlock


def _clamp01(v: float) -> float:
    return max(0.0, min(1.0, v))


def _hex_to_rgb01(color: str | None) -> tuple[float, float, float]:
    c = (color or "#000000").strip()
    if len(c) == 7 and c.startswith("#"):
        try:
            r = int(c[1:3], 16) / 255.0
            g = int(c[3:5], 16) / 255.0
            b = int(c[5:7], 16) / 255.0
            return (r, g, b)
        except ValueError:
            pass
    return (0.0, 0.0, 0.0)


def _extract_page_text_blocks(page: fitz.Page) -> list[dict[str, Any]]:
    """Extract normalized text_blocks from a PDF page.

    Splits side-by-side segments on the same line (e.g. Party A left / Party B right)
    whenever there is a wide horizontal gap between spans, so AI placement gets sharp
    per-column coordinates. Returns [] for scanned image-only pages.
    """
    rect = page.rect
    pw = float(rect.width)
    ph = float(rect.height)
    if pw <= 0 or ph <= 0:
        return []

    raw = page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)
    blocks_out: list[dict[str, Any]] = []

    for block in raw.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            spans = [s for s in line.get("spans", []) if s.get("text", "").strip()]
            if not spans:
                continue

            # Group spans by horizontal proximity
            spans.sort(key=lambda s: s["bbox"][0])
            groups: list[list[dict[str, Any]]] = []
            for sp in spans:
                if not groups:
                    groups.append([sp])
                    continue
                prev = groups[-1][-1]
                prev_x1 = prev["bbox"][2]
                cur_x0 = sp["bbox"][0]
                ref_size = max(float(prev.get("size", 10.0)), float(sp.get("size", 10.0)), 8.0)
                # Split if horizontal gap > 2.8x font size (typical column/tab separation)
                if cur_x0 - prev_x1 > ref_size * 2.8:
                    groups.append([sp])
                else:
                    groups[-1].append(sp)

            for grp in groups:
                text_parts: list[str] = []
                for idx, sp in enumerate(grp):
                    txt = sp.get("text", "")
                    if idx > 0:
                        prev_x1 = grp[idx - 1]["bbox"][2]
                        cur_x0 = sp["bbox"][0]
                        ref_size = max(float(sp.get("size", 10.0)), 8.0)
                        if cur_x0 - prev_x1 > ref_size * 0.25 and not (
                            text_parts[-1].endswith(" ") or txt.startswith(" ")
                        ):
                            text_parts.append(" ")
                    text_parts.append(txt)

                text = "".join(text_parts).strip()
                if not text:
                    continue

                x0 = min(s["bbox"][0] for s in grp)
                y0 = min(s["bbox"][1] for s in grp)
                x1 = max(s["bbox"][2] for s in grp)
                y1 = max(s["bbox"][3] for s in grp)

                nx = _clamp01((x0 - rect.x0) / pw)
                ny = _clamp01((y0 - rect.y0) / ph)
                nx1 = _clamp01((x1 - rect.x0) / pw)
                ny1 = _clamp01((y1 - rect.y0) / ph)
                nw = max(0.0, nx1 - nx)
                nh = max(0.0, ny1 - ny)
                if nw <= 0 or nh <= 0:
                    continue

                blocks_out.append(
                    TextBlock(
                        text=text,
                        x=round(nx, 4),
                        y=round(ny, 4),
                        width=round(nw, 4),
                        height=round(nh, 4),
                    ).model_dump()
                )

    blocks_out.sort(key=lambda b: (round(b["y"], 3), b["x"]))
    return blocks_out


def inspect_and_render_pdf(
    pdf_path: Path,
    pages_dir: Path,
    max_pages: int = 100,
    dpi: int = 180,
) -> list[dict[str, Any]]:
    """Validate PDF (reject encrypted/corrupted/>max_pages), render page PNGs, extract text_blocks."""
    try:
        doc = fitz.open(str(pdf_path))
    except Exception as exc:
        raise AppError(
            400,
            "corrupted_file",
            "PDF 文件已损坏或无法解析，请检查原文件后重新上传",
        ) from exc

    try:
        if doc.needs_pass:
            # Try empty password (some PDFs only have owner permissions without open password)
            if not doc.authenticate(""):
                raise AppError(
                    400,
                    "encrypted_pdf",
                    "该 PDF 受密码保护，请先解除密码后再上传",
                )

        page_count = doc.page_count
        if page_count <= 0:
            raise AppError(
                400,
                "corrupted_file",
                "PDF 文档不包含有效页面，请检查后重新上传",
            )
        if page_count > max_pages:
            raise AppError(
                400,
                "too_many_pages",
                f"合同页数（{page_count} 页）超过 {max_pages} 页上限，请拆分后上传",
            )

        pages_dir.mkdir(parents=True, exist_ok=True)
        zoom = dpi / 72.0
        matrix = fitz.Matrix(zoom, zoom)
        pages_meta: list[dict[str, Any]] = []

        for idx in range(page_count):
            page_num = idx + 1
            page = doc[idx]
            rect = page.rect
            pix = page.get_pixmap(matrix=matrix, alpha=False)
            out_img = pages_dir / f"page_{page_num}.png"
            pix.save(str(out_img))

            text_blocks = _extract_page_text_blocks(page)
            pages_meta.append(
                {
                    "page": page_num,
                    "width_pt": round(float(rect.width), 2),
                    "height_pt": round(float(rect.height), 2),
                    "text_blocks": text_blocks,
                }
            )
        return pages_meta
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            400,
            "corrupted_file",
            f"PDF 解析或渲染失败：{exc}",
        ) from exc
    finally:
        doc.close()


def compute_crop_box(
    field_x: float,
    field_y: float,
    field_w: float,
    field_h: float,
    page_width_pt: float = 595.28,
    page_height_pt: float = 841.89,
) -> CropBox:
    """Compute a zoomed context crop region (60%-80% page width) centered around the signature field."""
    # Ensure crop width is at least 65% of page width (up to 80% if signature box is wide)
    target_w = max(0.68, min(0.80, field_w + 0.36))
    target_w = min(1.0, max(target_w, field_w + 0.08))

    # Choose crop height so the crop has a pleasant landscape/card aspect ratio on mobile (~1.6:1 to 1.8:1)
    page_aspect = page_width_pt / max(page_height_pt, 1.0)
    desired_crop_aspect = 1.65
    target_h = (target_w * page_aspect) / desired_crop_aspect
    target_h = max(target_h, field_h + 0.14, 0.22)
    target_h = min(0.55, target_h)
    target_h = min(1.0, max(target_h, field_h + 0.06))

    cx = field_x + field_w / 2.0
    cy = field_y + field_h / 2.0

    crop_x = cx - target_w / 2.0
    crop_y = cy - target_h / 2.0

    # Clamp inside [0, 1]
    crop_x = max(0.0, min(1.0 - target_w, crop_x))
    crop_y = max(0.0, min(1.0 - target_h, crop_y))

    # Guarantee the field itself is fully enclosed
    if field_x < crop_x:
        crop_x = max(0.0, field_x)
    if field_x + field_w > crop_x + target_w:
        target_w = min(1.0 - crop_x, (field_x + field_w) - crop_x)
    if field_y < crop_y:
        crop_y = max(0.0, field_y)
    if field_y + field_h > crop_y + target_h:
        target_h = min(1.0 - crop_y, (field_y + field_h) - crop_y)

    return CropBox(
        x=round(crop_x, 5),
        y=round(crop_y, 5),
        width=round(target_w, 5),
        height=round(target_h, 5),
    )


def crop_page_image(page_img_path: Path, crop_box: CropBox) -> bytes:
    """Return PNG bytes for the cropped context preview around a signature placement."""
    with Image.open(page_img_path) as img:
        w, h = img.size
        left = max(0, int(round(crop_box.x * w)))
        top = max(0, int(round(crop_box.y * h)))
        right = min(w, max(left + 1, int(round((crop_box.x + crop_box.width) * w))))
        bottom = min(h, max(top + 1, int(round((crop_box.y + crop_box.height) * h))))
        cropped = img.crop((left, top, right, bottom))
        buf = io.BytesIO()
        cropped.save(buf, format="PNG")
        return buf.getvalue()


def validate_signature_png(raw_bytes: bytes) -> tuple[bytes, int, int]:
    """Validate uploaded signature image is a valid non-empty transparent PNG."""
    if not raw_bytes:
        raise AppError(400, "invalid_signature_image", "签名图片不能为空")
    if len(raw_bytes) > 10 * 1024 * 1024:
        raise AppError(413, "signature_too_large", "签名图片过大，请重新书写后提交")
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            if img.format != "PNG":
                raise AppError(400, "invalid_signature_image", "签名图片必须为 PNG 格式")
            rgba = img.convert("RGBA")
            width, height = rgba.size
            if width <= 0 or height <= 0:
                raise AppError(400, "invalid_signature_image", "签名图片尺寸无效")

            alpha = rgba.getchannel("A")
            bbox = alpha.getbbox()
            if bbox is None:
                raise AppError(400, "empty_signature", "未检测到有效手写笔迹，请先在画布上签名")

            buf = io.BytesIO()
            rgba.save(buf, format="PNG")
            return buf.getvalue(), width, height
    except AppError:
        raise
    except Exception as exc:
        raise AppError(400, "invalid_signature_image", f"无效的 PNG 签名图片：{exc}") from exc


def _wrap_text_lines(text: str, font: fitz.Font, fontsize: float, max_width: float) -> list[str]:
    """Wrap text cleanly for both Latin words and CJK characters without spaces."""
    if max_width <= 4:
        return text.splitlines() or [text]

    lines: list[str] = []
    for para in text.splitlines():
        if para == "":
            lines.append("")
            continue
        cur = ""
        # Tokenize preserving spaces & treating CJK chars individually
        tokens: list[str] = []
        buf = ""
        for ch in para:
            if ord(ch) > 0x2E7F:  # CJK / wide symbols
                if buf:
                    tokens.append(buf)
                    buf = ""
                tokens.append(ch)
            elif ch == " ":
                if buf:
                    tokens.append(buf)
                    buf = ""
                tokens.append(" ")
            else:
                buf += ch
        if buf:
            tokens.append(buf)

        for tok in tokens:
            candidate = cur + tok
            if not cur or font.text_length(candidate, fontsize=fontsize) <= max_width:
                cur = candidate
            else:
                # If a single long token exceeds max_width by itself, split char-by-char
                if cur.strip():
                    lines.append(cur.rstrip())
                    cur = tok.lstrip()
                else:
                    cur = ""
                    for ch in tok:
                        if not cur or font.text_length(cur + ch, fontsize=fontsize) <= max_width:
                            cur += ch
                        else:
                            lines.append(cur)
                            cur = ch
                # Re-check if newly started cur still overflows
                if cur and font.text_length(cur, fontsize=fontsize) > max_width:
                    piece = ""
                    for ch in cur:
                        if not piece or font.text_length(piece + ch, fontsize=fontsize) <= max_width:
                            piece += ch
                        else:
                            lines.append(piece)
                            piece = ch
                    cur = piece
        if cur:
            lines.append(cur.rstrip())
    return lines


def _draw_text_field(
    page: fitz.Page,
    rect: fitz.Rect,
    text: str,
    fontsize: float,
    color_rgb: tuple[float, float, float],
    font_obj: fitz.Font,
) -> None:
    """Render crisp CJK+Latin text inside rect without ever silently dropping tight boxes."""
    lines = _wrap_text_lines(text, font_obj, fontsize, max(rect.width - 2.0, fontsize))
    if not lines:
        return

    line_height = fontsize * 1.25
    total_h = len(lines) * line_height
    # Vertically center single-line text in the drawn box; top-align multi-line text
    if len(lines) == 1:
        y_top = rect.y0 + max(0.0, (rect.height - line_height) / 2.0)
    else:
        y_top = rect.y0 + max(0.0, (rect.height - total_h) / 2.0) if total_h < rect.height else rect.y0

    tw = fitz.TextWriter(page.rect, color=color_rgb)
    # Baseline offset (~0.82 * fontsize from top of line box)
    baseline_offset = fontsize * 0.85
    for idx, line in enumerate(lines):
        if not line:
            continue
        y_baseline = y_top + idx * line_height + baseline_offset
        if y_baseline > page.rect.y1 - 1:
            break
        tw.append(fitz.Point(rect.x0 + 1.0, y_baseline), line, font=font_obj, fontsize=fontsize)
    tw.write_text(page, overlay=True)


def _draw_checkbox_vector(
    page: fitz.Page,
    rect: fitz.Rect,
    color_rgb: tuple[float, float, float],
) -> None:
    """Draw a crisp borderless vector checkmark ✓ inside rect."""
    side = min(rect.width, rect.height)
    cx = (rect.x0 + rect.x1) / 2.0
    cy = (rect.y0 + rect.y1) / 2.0
    half = side * 0.42

    p1 = fitz.Point(cx - half * 0.85, cy + half * 0.05)
    p2 = fitz.Point(cx - half * 0.18, cy + half * 0.72)
    p3 = fitz.Point(cx + half * 0.90, cy - half * 0.68)

    shape = page.new_shape()
    shape.draw_polyline([p1, p2, p3])
    shape.finish(
        color=color_rgb,
        width=max(1.2, side * 0.14),
        lineCap=1,
        lineJoin=1,
        closePath=False,
    )
    shape.commit(overlay=True)


def _load_fitz_font(font_path: str | None) -> fitz.Font:
    if font_path and Path(font_path).exists():
        try:
            return fitz.Font(fontfile=font_path)
        except Exception:
            pass
    try:
        return fitz.Font("china-ss")
    except Exception:
        return fitz.Font("helv")


def export_signed_pdf(
    baseline_pdf_path: Path,
    fields: list[OverlayField],
    slot_paths: dict[int, Path],
    font_path: str | None = None,
) -> bytes:
    """Losslessly overlay signatures, text/date, and vector checkmarks onto original/baseline PDF."""
    doc = fitz.open(str(baseline_pdf_path))
    try:
        font_obj: fitz.Font | None = None
        used_text = False

        for fld in fields:
            if fld.page < 1 or fld.page > doc.page_count:
                continue
            page = doc[fld.page - 1]
            pr = page.rect
            rect = fitz.Rect(
                pr.x0 + fld.x * pr.width,
                pr.y0 + fld.y * pr.height,
                pr.x0 + (fld.x + fld.width) * pr.width,
                pr.y0 + (fld.y + fld.height) * pr.height,
            )

            if fld.type == "signature":
                slot_num = fld.slot or 1
                sp = slot_paths.get(slot_num)
                if sp and sp.exists():
                    page.insert_image(
                        rect,
                        filename=str(sp),
                        keep_proportion=True,
                        overlay=True,
                    )

            elif fld.type in ("date", "text"):
                # Blank-safe rule: empty/whitespace-only MUST render NOTHING
                val = fld.value or ""
                if not val.strip():
                    continue
                if font_obj is None:
                    font_obj = _load_fitz_font(font_path)
                fontsize = float(fld.font_size or 12.0)
                color_rgb = _hex_to_rgb01(fld.color)
                _draw_text_field(page, rect, val, fontsize, color_rgb, font_obj)
                used_text = True

            elif fld.type == "checkbox":
                color_rgb = _hex_to_rgb01(fld.color)
                _draw_checkbox_vector(page, rect, color_rgb)

        if used_text:
            try:
                doc.subset_fonts()
            except Exception:
                pass

        return doc.tobytes(deflate=True, garbage=3)
    finally:
        doc.close()
