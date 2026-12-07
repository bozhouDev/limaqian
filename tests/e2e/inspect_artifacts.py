#!/usr/bin/env python3
"""Programmatic artifact inspector for exported PDF and DOCX files."""

import argparse
import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path
import pymupdf as fitz
from lxml import etree
from PIL import Image
import numpy as np

NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "pic": "http://schemas.openxmlformats.org/drawingml/2006/picture",
    "wps": "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
    "v": "urn:schemas-microsoft-com:vml",
}


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def extract_docx_paragraph_texts(docx_path: Path) -> list[str]:
    """Extract top-level & table cell paragraph texts, excluding text inside floating drawings/txbx."""
    with zipfile.ZipFile(docx_path, "r") as zf:
        root = etree.fromstring(zf.read("word/document.xml"))

    texts = []
    # Walk paragraphs that are NOT inside w:txbxContent or w:drawing
    for p in root.xpath(".//w:body//w:p[not(ancestor::w:txbxContent) and not(ancestor::w:drawing)]", namespaces=NS):
        runs = p.xpath("./w:r/w:t/text()", namespaces=NS)
        txt = "".join(runs).strip()
        if txt:
            texts.append(txt)
    return texts


def inspect_docx(original_path: Path, exported_path: Path) -> dict:
    report = {
        "original": str(original_path),
        "exported": str(exported_path),
        "original_sha256": sha256_file(original_path),
        "exported_sha256": sha256_file(exported_path),
        "checks": {},
        "passed": True,
    }

    with zipfile.ZipFile(exported_path, "r") as zf:
        names = zf.namelist()
        xml_bytes = zf.read("word/document.xml")
        root = etree.fromstring(xml_bytes)

        anchors = root.xpath(".//wp:anchor", namespaces=NS)
        inlines = root.xpath(".//wp:inline", namespaces=NS)

        anchor_details = []
        for idx, a in enumerate(anchors):
            pos_h = a.find("wp:positionH", namespaces=NS)
            pos_v = a.find("wp:positionV", namespaces=NS)
            anchor_details.append({
                "index": idx,
                "behindDoc": a.get("behindDoc"),
                "layoutInCell": a.get("layoutInCell"),
                "allowOverlap": a.get("allowOverlap"),
                "posH_relativeFrom": pos_h.get("relativeFrom") if pos_h is not None else None,
                "posV_relativeFrom": pos_v.get("relativeFrom") if pos_v is not None else None,
                "posH_offset": pos_h.findtext("wp:posOffset", namespaces=NS) if pos_h is not None else None,
                "posV_offset": pos_v.findtext("wp:posOffset", namespaces=NS) if pos_v is not None else None,
            })

        # Check media PNG transparency
        media_pngs = [n for n in names if n.startswith("word/media/") and n.lower().endswith(".png")]
        transparent_png_count = 0
        media_details = []
        for m in media_pngs:
            img = Image.open(io.BytesIO(zf.read(m)))
            has_alpha = img.mode in ("RGBA", "LA")
            transparent_ratio = 0.0
            if has_alpha:
                alpha = np.array(img.convert("RGBA"))[:, :, 3]
                transparent_ratio = float(np.mean(alpha < 10))
                if transparent_ratio > 0.2:
                    transparent_png_count += 1
            media_details.append({
                "name": m,
                "mode": img.mode,
                "size": list(img.size),
                "transparent_ratio": round(transparent_ratio, 4),
            })

    orig_paras = extract_docx_paragraph_texts(original_path)
    exp_paras = extract_docx_paragraph_texts(exported_path)

    # Floating anchors check
    has_anchors = len(anchors) >= 1
    all_page_relative = all(
        d["posH_relativeFrom"] == "page" and d["posV_relativeFrom"] == "page"
        for d in anchor_details
    )
    all_in_front = all(d["behindDoc"] == "0" for d in anchor_details)
    no_inline = len(inlines) == 0
    paras_intact = orig_paras == exp_paras
    has_transparent_png = transparent_png_count >= 1

    report["anchor_count"] = len(anchors)
    report["inline_count"] = len(inlines)
    report["anchors"] = anchor_details
    report["media"] = media_details
    report["orig_para_count"] = len(orig_paras)
    report["exp_para_count"] = len(exp_paras)
    report["checks"] = {
        "has_floating_anchors": has_anchors,
        "all_relative_from_page": all_page_relative,
        "all_behind_doc_zero": all_in_front,
        "zero_inline_drawings": no_inline,
        "original_paragraphs_intact": paras_intact,
        "has_transparent_signature_png": has_transparent_png,
    }
    report["passed"] = all(report["checks"].values())
    if not paras_intact:
        report["para_diff_sample"] = {
            "orig_only": [p for p in orig_paras if p not in exp_paras][:5],
            "exp_only": [p for p in exp_paras if p not in orig_paras][:5],
        }
    return report


def inspect_pdf_blank_and_fields(
    original_pdf: Path,
    exported_pdf: Path,
    expect_texts: list[dict],
    blank_regions: list[dict],
    expect_images_on_pages: list[int],
) -> dict:
    """
    expect_texts: [{"page": 1, "substring": "Dec 7, 2026"}]
    blank_regions: [{"page": 5, "x": 0.54, "y": 0.46, "width": 0.25, "height": 0.04}]
    expect_images_on_pages: [5]
    """
    orig = fitz.open(str(original_pdf))
    exp = fitz.open(str(exported_pdf))

    checks = {}
    details = {}

    checks["page_count_matches"] = len(orig) == len(exp)
    details["orig_pages"] = len(orig)
    details["exp_pages"] = len(exp)

    # Check expected text overlays
    text_results = []
    for item in expect_texts:
        pno = item["page"] - 1
        page_text = exp[pno].get_text()
        found = item["substring"] in page_text
        text_results.append({"page": item["page"], "substring": item["substring"], "found": found})
    checks["expected_texts_present"] = all(r["found"] for r in text_results)
    details["text_results"] = text_results

    # Check expected image overlays on pages
    img_results = []
    for pno_1 in expect_images_on_pages:
        pno = pno_1 - 1
        orig_imgs = len(orig[pno].get_images(full=True))
        exp_imgs = len(exp[pno].get_images(full=True))
        # Also verify pixel diff vs original page
        orig_pix = np.frombuffer(orig[pno].get_pixmap(dpi=120).samples, dtype=np.uint8)
        exp_pix = np.frombuffer(exp[pno].get_pixmap(dpi=120).samples, dtype=np.uint8)
        changed_pixels = int(np.sum(np.abs(orig_pix.astype(int) - exp_pix.astype(int)) > 15))
        img_results.append({
            "page": pno_1,
            "orig_images": orig_imgs,
            "exp_images": exp_imgs,
            "changed_pixels": changed_pixels,
            "ok": exp_imgs > orig_imgs and changed_pixels > 100,
        })
    checks["expected_signatures_rendered"] = all(r["ok"] for r in img_results)
    details["image_results"] = img_results

    # Check blank regions have ZERO pixel diff (no border, no placeholder, no text!)
    blank_results = []
    for region in blank_regions:
        pno = region["page"] - 1
        rect_o = orig[pno].rect
        clip = fitz.Rect(
            region["x"] * rect_o.width,
            region["y"] * rect_o.height,
            (region["x"] + region["width"]) * rect_o.width,
            (region["y"] + region["height"]) * rect_o.height,
        )
        orig_pix = np.frombuffer(orig[pno].get_pixmap(dpi=150, clip=clip).samples, dtype=np.uint8)
        exp_pix = np.frombuffer(exp[pno].get_pixmap(dpi=150, clip=clip).samples, dtype=np.uint8)
        diff_pixels = int(np.sum(np.abs(orig_pix.astype(int) - exp_pix.astype(int)) > 5))
        blank_results.append({
            "page": region["page"],
            "region": region,
            "diff_pixels": diff_pixels,
            "clean": diff_pixels == 0,
        })
    checks["blank_fields_zero_trace"] = all(r["clean"] for r in blank_results)
    details["blank_results"] = blank_results

    orig.close()
    exp.close()
    return {"passed": all(checks.values()), "checks": checks, "details": details}


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_docx = sub.add_parser("docx")
    p_docx.add_argument("--original", required=True)
    p_docx.add_argument("--exported", required=True)

    p_pdf = sub.add_parser("pdf")
    p_pdf.add_argument("--original", required=True)
    p_pdf.add_argument("--exported", required=True)
    p_pdf.add_argument("--spec-json", required=True)

    args = parser.parse_args()
    if args.cmd == "docx":
        res = inspect_docx(Path(args.original), Path(args.exported))
    else:
        spec = json.loads(args.spec_json)
        res = inspect_pdf_blank_and_fields(
            Path(args.original),
            Path(args.exported),
            spec.get("expect_texts", []),
            spec.get("blank_regions", []),
            spec.get("expect_images_on_pages", []),
        )
    print(json.dumps(res, ensure_ascii=False, indent=2))
    sys.exit(0 if res["passed"] else 1)


if __name__ == "__main__":
    main()
