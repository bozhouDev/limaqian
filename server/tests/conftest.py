from __future__ import annotations

import base64
import io
from pathlib import Path

import pymupdf as fitz
import pytest
from docx import Document
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.config import Settings
from app.main import create_app


@pytest.fixture()
def tmp_settings(tmp_path: Path) -> Settings:
    return Settings(
        data_dir=tmp_path / "sessions",
        web_dist_dir=tmp_path / "nonexistent_web_dist",
        public_url="https://sign.example.com",
        max_file_size_bytes=2 * 1024 * 1024,  # 2MB in unit tests for fast size-limit test
        max_pages=10,
        render_dpi=150,
        session_ttl_seconds=3600,
        sweeper_interval_seconds=3600,
        rate_limit_sessions_per_hour=100,
        max_concurrent_exports=2,
    )


@pytest.fixture()
def app(tmp_settings: Settings):
    return create_app(tmp_settings)


@pytest.fixture()
def client(app) -> TestClient:
    with TestClient(app) as c:
        yield c


def make_sample_pdf_bytes(
    pages: int = 2,
    password: str | None = None,
    scanned_only: bool = False,
) -> bytes:
    doc = fitz.open()
    for i in range(pages):
        page = doc.new_page(width=595.28, height=841.89)
        if scanned_only:
            # Render pure raster image with zero text layer
            img = Image.new("RGB", (400, 560), (250, 250, 250))
            d = ImageDraw.Draw(img)
            d.rectangle((30, 30, 370, 530), outline=(120, 120, 120), width=2)
            d.line((60, 420, 340, 420), fill=(40, 40, 40), width=2)
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            page.insert_image(page.rect, stream=buf.getvalue())
        else:
            if i == 0:
                page.insert_text((72, 100), "NON-DISCLOSURE AGREEMENT", fontsize=16)
                page.insert_text((72, 150), "Effective Date: ____________________", fontsize=12)
            else:
                page.insert_text((72, 100), f"Page {i + 1} - Signature Block", fontsize=14)
                page.insert_text((72, 600), "Party A (Seal):", fontsize=12)
                page.insert_text((320, 600), "Party B (Signature):", fontsize=12)
                page.insert_text((320, 660), "Printed Name: ____________", fontsize=12)
                page.insert_text((320, 700), "Address: _________________", fontsize=12)

    if password:
        return doc.tobytes(
            encryption=fitz.PDF_ENCRYPT_AES_256,
            user_pw=password,
            owner_pw=password,
        )
    return doc.tobytes()


def make_sample_docx_bytes() -> bytes:
    doc = Document()
    doc.add_heading("服务合作协议 / Service Agreement", level=1)
    doc.add_paragraph("本协议于下列生效日期由甲方与乙方共同签署。Effective Date: ____________")
    table = doc.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "项目名称 / Project"
    table.cell(0, 1).text = "QuickSign 技术服务"
    table.cell(1, 0).text = "合作期限 / Term"
    table.cell(1, 1).text = "12 个月"
    doc.add_page_break()
    doc.add_heading("签署页 / Signature Page", level=2)
    doc.add_paragraph("双方确认已充分阅读并同意本协议全部条款。")
    sig_tbl = doc.add_table(rows=2, cols=2)
    sig_tbl.cell(0, 0).text = "甲方（盖章）：______________"
    sig_tbl.cell(0, 1).text = "乙方（签字）：______________"
    sig_tbl.cell(1, 0).text = "日期：______________"
    sig_tbl.cell(1, 1).text = "正楷姓名 / Printed Name：______________"
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def make_signature_png_bytes(color=(0, 0, 0, 255), empty: bool = False) -> bytes:
    img = Image.new("RGBA", (320, 120), (0, 0, 0, 0))
    if not empty:
        draw = ImageDraw.Draw(img)
        draw.line([(20, 80), (90, 30), (160, 90), (240, 35), (300, 75)], fill=color, width=6)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def make_signature_data_uri(color=(0, 0, 0, 255), empty: bool = False) -> str:
    raw = make_signature_png_bytes(color=color, empty=empty)
    return "data:image/png;base64," + base64.b64encode(raw).decode("ascii")
