from __future__ import annotations

import asyncio
import io
import json
import zipfile
from datetime import timedelta
from pathlib import Path
from urllib.parse import unquote

import pymupdf as fitz
import pytest
from fastapi.testclient import TestClient
from lxml import etree

from app.config import Settings
from app.converter import convert_with_libreoffice
from app.main import create_app
from app.store import isoformat_utc, utcnow

from .conftest import (
    make_sample_docx_bytes,
    make_sample_pdf_bytes,
    make_signature_data_uri,
    make_signature_png_bytes,
)

OOXML_NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
    "wps": "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
}


def _active_session_dirs(data_dir: Path) -> list[Path]:
    if not data_dir.exists():
        return []
    return [
        p for p in data_dir.iterdir() if p.is_dir() and not p.name.startswith(".")
    ]


def test_health_endpoint(client: TestClient):
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["font_available"] is True


def test_upload_validation_and_no_dirty_sessions(client: TestClient, tmp_settings: Settings):
    # 1. Unsupported format
    res = client.post(
        "/api/v1/sessions",
        files={"file": ("notes.txt", b"hello world", "text/plain")},
    )
    assert res.status_code == 400
    assert res.json()["error"] == "unsupported_format"
    assert _active_session_dirs(tmp_settings.data_dir) == []

    # 2. Encrypted PDF
    enc_pdf = make_sample_pdf_bytes(pages=1, password="secret")
    res = client.post(
        "/api/v1/sessions",
        files={"file": ("locked.pdf", enc_pdf, "application/pdf")},
    )
    assert res.status_code == 400
    assert res.json()["error"] == "encrypted_pdf"
    assert "密码" in res.json()["message"]
    assert _active_session_dirs(tmp_settings.data_dir) == []

    # 3. Corrupted PDF
    res = client.post(
        "/api/v1/sessions",
        files={"file": ("broken.pdf", b"%PDF-1.7\nnot a valid pdf body", "application/pdf")},
    )
    assert res.status_code == 400
    assert res.json()["error"] == "corrupted_file"
    assert _active_session_dirs(tmp_settings.data_dir) == []

    # 4. Corrupted DOCX
    res = client.post(
        "/api/v1/sessions",
        files={"file": ("broken.docx", b"not a zip file at all", "application/octet-stream")},
    )
    assert res.status_code == 400
    assert res.json()["error"] == "corrupted_file"
    assert _active_session_dirs(tmp_settings.data_dir) == []

    # 5. File too large (> 2MB test limit)
    big_blob = b"%PDF-1.7\n" + (b"0" * (2 * 1024 * 1024 + 100))
    res = client.post(
        "/api/v1/sessions",
        files={"file": ("huge.pdf", big_blob, "application/pdf")},
    )
    assert res.status_code == 413
    assert res.json()["error"] == "file_too_large"
    assert _active_session_dirs(tmp_settings.data_dir) == []

    # 6. Too many pages (> 10 test limit)
    many_pages_pdf = make_sample_pdf_bytes(pages=12)
    res = client.post(
        "/api/v1/sessions",
        files={"file": ("long.pdf", many_pages_pdf, "application/pdf")},
    )
    assert res.status_code == 400
    assert res.json()["error"] == "too_many_pages"
    assert _active_session_dirs(tmp_settings.data_dir) == []


def test_pdf_upload_text_blocks_and_scanned_pdf(client: TestClient):
    pdf_bytes = make_sample_pdf_bytes(pages=2)
    res = client.post(
        "/api/v1/sessions",
        files={"file": ("English_NDA.pdf", pdf_bytes, "application/pdf")},
    )
    assert res.status_code == 201
    data = res.json()
    assert data["session_id"].startswith("ses_")
    assert data["workspace_token"].startswith("wst_")
    assert data["sign_token"].startswith("sgt_")
    assert data["source_format"] == "pdf"
    assert data["exportable_formats"] == ["pdf"]
    assert data["page_count"] == 2
    assert data["workspace_url"] == f"https://sign.example.com/w/{data['workspace_token']}"
    assert data["mobile_sign_url"] == f"https://sign.example.com/s/{data['sign_token']}"

    sid = data["session_id"]
    wst = data["workspace_token"]

    # Pages endpoint & text_blocks column splitting
    pages_res = client.get(
        f"/api/v1/sessions/{sid}/pages",
        headers={"Authorization": f"Bearer {wst}"},
    )
    assert pages_res.status_code == 200
    pages = pages_res.json()["pages"]
    assert len(pages) == 2
    p2_texts = [b["text"] for b in pages[1]["text_blocks"]]
    assert any("Party A" in t for t in p2_texts)
    assert any("Party B" in t for t in p2_texts)
    # Party A and Party B should be split into distinct horizontal blocks
    pa = next(b for b in pages[1]["text_blocks"] if "Party A" in b["text"])
    pb = next(b for b in pages[1]["text_blocks"] if "Party B" in b["text"])
    assert pa["x"] < 0.3 and pb["x"] > 0.45

    # Page image works with Bearer OR ?token=
    img1 = client.get(f"/api/v1/sessions/{sid}/pages/1/image", headers={"Authorization": f"Bearer {wst}"})
    assert img1.status_code == 200
    assert img1.headers["content-type"] == "image/png"
    img2 = client.get(f"/api/v1/sessions/{sid}/pages/2/image?token={wst}")
    assert img2.status_code == 200

    # Scanned PDF should produce empty text_blocks
    scanned_bytes = make_sample_pdf_bytes(pages=2, scanned_only=True)
    res_s = client.post(
        "/api/v1/sessions",
        files={"file": ("scanned.pdf", scanned_bytes, "application/pdf")},
    )
    assert res_s.status_code == 201
    s_data = res_s.json()
    s_pages = client.get(
        f"/api/v1/sessions/{s_data['session_id']}/pages",
        headers={"Authorization": f"Bearer {s_data['workspace_token']}"},
    ).json()["pages"]
    assert s_pages[0]["text_blocks"] == []
    assert s_pages[1]["text_blocks"] == []


def test_dual_token_isolation_403_and_mobile_privacy(client: TestClient):
    pdf_bytes = make_sample_pdf_bytes(pages=2)
    sess = client.post(
        "/api/v1/sessions",
        files={"file": ("保密协议.pdf", pdf_bytes, "application/pdf")},
    ).json()
    sid = sess["session_id"]
    wst = sess["workspace_token"]
    sgt = sess["sign_token"]

    # Place a signature on page 2 only, and a date on page 1
    fields = [
        {
            "id": "fld_date_1",
            "type": "date",
            "page": 1,
            "x": 0.3,
            "y": 0.17,
            "width": 0.2,
            "height": 0.03,
            "value": "2026-12-07",
        },
        {
            "id": "fld_sig_1",
            "type": "signature",
            "slot": 1,
            "page": 2,
            "x": 0.55,
            "y": 0.72,
            "width": 0.25,
            "height": 0.08,
        },
    ]
    assert (
        client.put(
            f"/api/v1/sessions/{sid}/fields",
            headers={"Authorization": f"Bearer {wst}"},
            json={"fields": fields},
        ).status_code
        == 200
    )

    # sign_token MUST be rejected with 403 on ALL workspace endpoints
    assert client.get(f"/api/v1/workspace/{sgt}").status_code == 403
    assert client.get(f"/api/v1/sessions/{sid}", headers={"Authorization": f"Bearer {sgt}"}).status_code == 403
    assert client.get(f"/api/v1/sessions/{sid}/pages", headers={"Authorization": f"Bearer {sgt}"}).status_code == 403
    assert client.get(f"/api/v1/sessions/{sid}/pages/1/image?token={sgt}").status_code == 403
    assert client.put(f"/api/v1/sessions/{sid}/fields", headers={"Authorization": f"Bearer {sgt}"}, json={"fields": []}).status_code == 403
    assert client.patch(f"/api/v1/sessions/{sid}/fields", headers={"Authorization": f"Bearer {sgt}"}, json={"fields": []}).status_code == 403
    assert client.post(f"/api/v1/sessions/{sid}/export", headers={"Authorization": f"Bearer {sgt}"}, json={"format": "pdf"}).status_code == 403
    assert client.delete(f"/api/v1/sessions/{sid}", headers={"Authorization": f"Bearer {sgt}"}).status_code == 403
    assert client.get(f"/api/v1/sessions/{sid}/events?token={sgt}").status_code == 403

    # Invalid/missing token MUST be rejected with 403
    assert client.get(f"/api/v1/workspace/wst_totally_fake").status_code == 403
    assert client.get(f"/api/v1/sessions/{sid}").status_code == 403

    # workspace_token MUST be rejected with 403 on mobile endpoints
    assert client.get(f"/api/v1/sign/{wst}").status_code == 403
    assert client.post(f"/api/v1/sign/{wst}/status", json={"status": "writing"}).status_code == 403
    assert client.post(f"/api/v1/sign/{wst}/slots/1", json={"image_base64": make_signature_data_uri()}).status_code == 403

    # Mobile endpoint returns ONLY minimal info & signature placements
    mob = client.get(f"/api/v1/sign/{sgt}")
    assert mob.status_code == 200
    mdata = mob.json()
    assert set(mdata.keys()) == {
        "file_name",
        "expires_at",
        "page_count",
        "required_slots",
        "signed_slots",
        "placements",
    }
    assert mdata["required_slots"] == [1]
    assert mdata["signed_slots"] == []
    assert len(mdata["placements"]) == 1
    pl = mdata["placements"][0]
    assert pl["field_id"] == "fld_sig_1"
    assert pl["page"] == 2
    assert 0.60 <= pl["crop_box"]["width"] <= 0.85

    # Crop & page work for signature placement, 404 for date field or nonexistent field
    assert client.get(pl["crop_image_url"]).status_code == 200
    assert client.get(pl["page_image_url"]).status_code == 200
    assert client.get(f"/api/v1/sign/{sgt}/placements/fld_date_1/crop").status_code == 404
    assert client.get(f"/api/v1/sign/{sgt}/placements/fld_date_1/page").status_code == 404


def test_put_patch_preserve_slots_and_pdf_export(client: TestClient):
    pdf_bytes = make_sample_pdf_bytes(pages=2)
    sess = client.post(
        "/api/v1/sessions",
        files={"file": ("NDA_Contract.pdf", pdf_bytes, "application/pdf")},
    ).json()
    sid, wst, sgt = sess["session_id"], sess["workspace_token"], sess["sign_token"]

    # Set initial signature field
    client.put(
        f"/api/v1/sessions/{sid}/fields",
        headers={"Authorization": f"Bearer {wst}"},
        json={
            "fields": [
                {
                    "id": "fld_sig_1",
                    "type": "signature",
                    "slot": 1,
                    "page": 2,
                    "x": 0.55,
                    "y": 0.70,
                    "width": 0.24,
                    "height": 0.07,
                }
            ]
        },
    )

    # Empty transparent signature rejected
    bad_sig = client.post(
        f"/api/v1/sign/{sgt}/slots/1",
        json={"image_base64": make_signature_data_uri(empty=True)},
    )
    assert bad_sig.status_code == 400
    assert bad_sig.json()["error"] == "empty_signature"

    # Valid signature upload via JSON base64
    ok_sig = client.post(
        f"/api/v1/sign/{sgt}/slots/1",
        json={"image_base64": make_signature_data_uri()},
    )
    assert ok_sig.status_code == 200
    assert ok_sig.json()["signing_status"] == "signed"

    # Valid slot 2 upload via multipart/form-data
    ok_sig2 = client.post(
        f"/api/v1/sign/{sgt}/slots/2",
        files={"file": ("sig2.png", make_signature_png_bytes(color=(11, 61, 145, 255)), "image/png")},
    )
    assert ok_sig2.status_code == 200

    # PUT fields MUST NOT clear uploaded slots!
    put_res = client.put(
        f"/api/v1/sessions/{sid}/fields",
        headers={"Authorization": f"Bearer {wst}"},
        json={
            "fields": [
                {
                    "id": "fld_date_1",
                    "type": "date",
                    "page": 1,
                    "x": 0.28,
                    "y": 0.165,
                    "width": 0.20,
                    "height": 0.028,
                    "value": "Dec 7, 2026",
                    "font_size": 12,
                },
                {
                    "id": "fld_sig_1",
                    "type": "signature",
                    "slot": 1,
                    "page": 2,
                    "x": 0.54,
                    "y": 0.69,
                    "width": 0.25,
                    "height": 0.08,
                },
                {
                    "id": "fld_name",
                    "type": "text",
                    "label": "Printed Name",
                    "page": 2,
                    "x": 0.55,
                    "y": 0.78,
                    "width": 0.25,
                    "height": 0.03,
                    "value": "泊舟 / Bo Zhou",
                    "font_size": 12,
                },
                {
                    "id": "fld_addr_empty",
                    "type": "text",
                    "label": "Address",
                    "page": 2,
                    "x": 0.55,
                    "y": 0.83,
                    "width": 0.25,
                    "height": 0.03,
                    "value": "   ",
                },
                {
                    "id": "fld_check",
                    "type": "checkbox",
                    "page": 2,
                    "x": 0.10,
                    "y": 0.78,
                    "width": 0.03,
                    "height": 0.025,
                },
            ]
        },
    )
    assert put_res.status_code == 200
    assert put_res.json()["slots"]["1"]["signed"] is True
    assert put_res.json()["slots"]["2"]["signed"] is True

    # PATCH fields (update name, add temp field, delete temp field) MUST preserve slots!
    patch_res = client.patch(
        f"/api/v1/sessions/{sid}/fields",
        headers={"Authorization": f"Bearer {wst}"},
        json={
            "fields": [
                {
                    "id": "fld_temp",
                    "type": "text",
                    "page": 1,
                    "x": 0.1,
                    "y": 0.1,
                    "width": 0.1,
                    "height": 0.02,
                    "value": "temporary",
                }
            ]
        },
    )
    assert patch_res.status_code == 200
    assert len(patch_res.json()["fields"]) == 6
    assert patch_res.json()["slots"]["1"]["signed"] is True

    patch_del = client.patch(
        f"/api/v1/sessions/{sid}/fields",
        headers={"Authorization": f"Bearer {wst}"},
        json={"delete_ids": ["fld_temp"]},
    )
    assert patch_del.status_code == 200
    assert len(patch_del.json()["fields"]) == 5
    assert patch_del.json()["slots"]["1"]["signed"] is True

    # PDF source rejects docx export
    bad_exp = client.post(
        f"/api/v1/sessions/{sid}/export",
        headers={"Authorization": f"Bearer {wst}"},
        json={"format": "docx"},
    )
    assert bad_exp.status_code == 400
    assert bad_exp.json()["error"] == "format_not_supported_for_pdf_source"

    # Export signed PDF
    exp = client.post(
        f"/api/v1/sessions/{sid}/export",
        headers={"Authorization": f"Bearer {wst}"},
        json={"format": "pdf"},
    )
    assert exp.status_code == 200
    assert exp.headers["content-type"] == "application/pdf"
    cd = exp.headers["content-disposition"]
    assert "filename*=UTF-8''" in cd
    assert "NDA_Contract-已签署.pdf" in unquote(cd)

    out_doc = fitz.open(stream=exp.content, filetype="pdf")
    try:
        assert out_doc.page_count == 2
        p1_text = out_doc[0].get_text("text")
        p2_text = out_doc[1].get_text("text")
        assert "Dec 7, 2026" in p1_text
        assert "Bo Zhou" in p2_text
        assert "泊舟" in p2_text
        # Signature image should be embedded on page 2
        assert len(out_doc[1].get_images()) >= 1
    finally:
        out_doc.close()


def test_docx_upload_floating_ooxml_export_and_roundtrip(
    client: TestClient, tmp_settings: Settings, tmp_path: Path
):
    soffice = tmp_settings.resolve_soffice_bin()
    if not soffice:
        pytest.skip("LibreOffice not installed")

    docx_bytes = make_sample_docx_bytes()
    sess = client.post(
        "/api/v1/sessions",
        files={
            "file": (
                "服务合作协议.docx",
                docx_bytes,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
    )
    assert sess.status_code == 201
    data = sess.json()
    assert data["source_format"] == "docx"
    assert data["exportable_formats"] == ["pdf", "docx"]
    assert data["page_count"] == 2

    sid, wst, sgt = data["session_id"], data["workspace_token"], data["sign_token"]

    # Place fields on Page 1 & Page 2 (including an intentionally blank Address field)
    fields = [
        {
            "id": "fld_date",
            "type": "date",
            "page": 1,
            "x": 0.45,
            "y": 0.16,
            "width": 0.22,
            "height": 0.03,
            "value": "2026年12月7日",
            "font_size": 12,
        },
        {
            "id": "fld_sig",
            "type": "signature",
            "slot": 1,
            "page": 2,
            "x": 0.62,
            "y": 0.24,
            "width": 0.22,
            "height": 0.07,
        },
        {
            "id": "fld_name",
            "type": "text",
            "page": 2,
            "x": 0.62,
            "y": 0.34,
            "width": 0.22,
            "height": 0.03,
            "value": "泊舟 Bo Zhou",
            "font_size": 12,
        },
        {
            "id": "fld_blank",
            "type": "text",
            "page": 2,
            "x": 0.62,
            "y": 0.42,
            "width": 0.22,
            "height": 0.03,
            "value": "   ",
        },
        {
            "id": "fld_chk",
            "type": "checkbox",
            "page": 2,
            "x": 0.15,
            "y": 0.34,
            "width": 0.03,
            "height": 0.025,
        },
    ]
    assert (
        client.put(
            f"/api/v1/sessions/{sid}/fields",
            headers={"Authorization": f"Bearer {wst}"},
            json={"fields": fields},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/sign/{sgt}/slots/1",
            json={"image_base64": make_signature_data_uri()},
        ).status_code
        == 200
    )

    # Export DOCX
    exp_docx = client.post(
        f"/api/v1/sessions/{sid}/export",
        headers={"Authorization": f"Bearer {wst}"},
        json={"format": "docx"},
    )
    assert exp_docx.status_code == 200
    assert "服务合作协议-已签署.docx" in unquote(exp_docx.headers["content-disposition"])

    # Inspect OOXML inside exported DOCX
    with zipfile.ZipFile(io.BytesIO(exp_docx.content), "r") as zf:
        doc_xml = zf.read("word/document.xml")

    root = etree.fromstring(doc_xml)
    # ZERO inline images!
    assert len(root.xpath(".//wp:inline", namespaces=OOXML_NS)) == 0

    anchors = root.xpath(".//wp:anchor", namespaces=OOXML_NS)
    # 1 signature + 1 date textbox + 1 name textbox + 1 checkbox = 4 anchors (blank field omitted!)
    assert len(anchors) == 4
    for anchor in anchors:
        assert anchor.get("behindDoc") == "0"
        assert anchor.get("layoutInCell") == "1"
        assert anchor.get("allowOverlap") == "1"
        pos_h = anchor.xpath("./wp:positionH", namespaces=OOXML_NS)[0]
        pos_v = anchor.xpath("./wp:positionV", namespaces=OOXML_NS)[0]
        assert pos_h.get("relativeFrom") == "page"
        assert pos_v.get("relativeFrom") == "page"

    # Original contract text untouched
    all_text = "".join(root.xpath(".//w:t/text()", namespaces=OOXML_NS))
    assert "服务合作协议" in all_text
    assert "甲方（盖章）" in all_text
    assert "乙方（签字）" in all_text
    assert "2026年12月7日" in all_text
    assert "泊舟 Bo Zhou" in all_text

    # Round-trip convert exported DOCX back to PDF via LibreOffice to verify zero pagination shift!
    exported_path = tmp_path / "exported_signed.docx"
    exported_path.write_bytes(exp_docx.content)
    rt_pdf_path = convert_with_libreoffice(
        soffice_bin=soffice,
        input_path=exported_path,
        target_format="pdf",
        output_dir=tmp_path / "rt_out",
    )
    rt_doc = fitz.open(str(rt_pdf_path))
    try:
        assert rt_doc.page_count == 2  # Exact same page count — zero pagination shift!
        assert "2026年12月7日" in rt_doc[0].get_text("text").replace(" ", "")
        assert "泊舟" in rt_doc[1].get_text("text") and "Bo Zhou" in rt_doc[1].get_text("text")
        assert len(rt_doc[1].get_images()) >= 1
    finally:
        rt_doc.close()

    # Also test legacy .doc upload -> normalized to docx -> exportable pdf + docx
    src_docx_file = tmp_path / "legacy_src.docx"
    src_docx_file.write_bytes(docx_bytes)
    legacy_doc_path = convert_with_libreoffice(
        soffice_bin=soffice,
        input_path=src_docx_file,
        target_format="doc",
        output_dir=tmp_path / "doc_out",
    )
    doc_res = client.post(
        "/api/v1/sessions",
        files={"file": ("旧版合同.doc", legacy_doc_path.read_bytes(), "application/msword")},
    )
    assert doc_res.status_code == 201
    doc_data = doc_res.json()
    assert doc_data["source_format"] == "docx"
    assert doc_data["exportable_formats"] == ["pdf", "docx"]
    assert doc_data["page_count"] == 2

    # Also export PDF from Word source
    exp_pdf = client.post(
        f"/api/v1/sessions/{sid}/export",
        headers={"Authorization": f"Bearer {wst}"},
        json={"format": "pdf"},
    )
    assert exp_pdf.status_code == 200
    assert "服务合作协议-已签署.pdf" in unquote(exp_pdf.headers["content-disposition"])


@pytest.mark.asyncio
async def test_sse_broker_events(app):
    broker = app.state.broker
    gen = broker.subscribe(
        "ses_test",
        initial_snapshot={"session_id": "ses_test", "signing_status": "idle"},
        keepalive_seconds=5.0,
    )
    first = await anext(gen)
    assert first.startswith("event: session.snapshot\n")

    broker.publish("ses_test", "signature.writing", {"status": "writing"})
    second = await anext(gen)
    assert second.startswith("event: signature.writing\n")

    broker.publish("ses_test", "signature.updated", {"slot": 1})
    third = await anext(gen)
    assert third.startswith("event: signature.updated\n")

    broker.publish("ses_test", "session.destroyed", {"session_id": "ses_test"})
    fourth = await anext(gen)
    assert fourth.startswith("event: session.destroyed\n")
    await gen.aclose()


def test_destroy_returns_410_and_deletes_files(client: TestClient, tmp_settings: Settings):
    pdf_bytes = make_sample_pdf_bytes(pages=1)
    sess = client.post(
        "/api/v1/sessions",
        files={"file": ("temp.pdf", pdf_bytes, "application/pdf")},
    ).json()
    sid, wst, sgt = sess["session_id"], sess["workspace_token"], sess["sign_token"]

    session_dir = tmp_settings.data_dir / sid
    assert session_dir.exists()

    del_res = client.delete(
        f"/api/v1/sessions/{sid}",
        headers={"Authorization": f"Bearer {wst}"},
    )
    assert del_res.status_code == 200
    assert del_res.json()["destroyed"] is True
    assert not session_dir.exists()

    # All subsequent requests with original tokens MUST return 410 with exact message
    for res in (
        client.get(f"/api/v1/workspace/{wst}"),
        client.get(f"/api/v1/sessions/{sid}", headers={"Authorization": f"Bearer {wst}"}),
        client.get(f"/api/v1/sign/{sgt}"),
    ):
        assert res.status_code == 410
        body = res.json()
        assert body["error"] == "session_expired_or_destroyed"
        assert body["message"] == "本次签署链接已销毁或已过期，原合同与签名数据已从服务器彻底清除"

    # Cross-role token still returns 403 even after destroy
    assert client.get(f"/api/v1/workspace/{sgt}").status_code == 403


def test_ttl_sweeper_and_rate_limit(tmp_path: Path):
    cfg = Settings(
        data_dir=tmp_path / "sessions",
        web_dist_dir=tmp_path / "no_web",
        rate_limit_sessions_per_hour=2,
        session_ttl_seconds=3600,
    )
    app = create_app(cfg)
    pdf_bytes = make_sample_pdf_bytes(pages=1)

    with TestClient(app) as client:
        r1 = client.post("/api/v1/sessions", files={"file": ("a.pdf", pdf_bytes, "application/pdf")})
        r2 = client.post("/api/v1/sessions", files={"file": ("b.pdf", pdf_bytes, "application/pdf")})
        r3 = client.post("/api/v1/sessions", files={"file": ("c.pdf", pdf_bytes, "application/pdf")})
        assert r1.status_code == 201
        assert r2.status_code == 201
        assert r3.status_code == 429
        assert r3.json()["error"] == "rate_limit_exceeded"

        # Simulate TTL expiry on r1 and run sweeper
        s1 = r1.json()
        sid = s1["session_id"]
        wst = s1["workspace_token"]
        sgt = s1["sign_token"]

        store = app.state.store
        store._sessions[sid]["expires_at"] = isoformat_utc(utcnow() - timedelta(seconds=10))
        removed = store.sweep_expired()
        assert sid in removed
        assert not (cfg.data_dir / sid).exists()
        assert client.get(f"/api/v1/workspace/{wst}").status_code == 410
        assert client.get(f"/api/v1/sign/{sgt}").status_code == 410


def test_spa_static_fallback(tmp_path: Path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html><body>QuickSign SPA</body></html>", encoding="utf-8")
    (dist / "assets" / "app.js").write_text("console.log('ok');", encoding="utf-8")

    cfg = Settings(data_dir=tmp_path / "sessions", web_dist_dir=dist)
    app = create_app(cfg)
    with TestClient(app) as client:
        assert "QuickSign SPA" in client.get("/").text
        assert "QuickSign SPA" in client.get("/w/wst_abc").text
        assert "QuickSign SPA" in client.get("/s/sgt_xyz").text
        assert "console.log('ok')" in client.get("/assets/app.js").text
        api_404 = client.get("/api/v1/does-not-exist")
        assert api_404.status_code == 404
        assert api_404.json()["error"] == "not_found"
