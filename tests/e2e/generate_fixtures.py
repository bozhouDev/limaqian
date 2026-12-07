#!/usr/bin/env python3
"""Generate synthetic contract fixtures for QuickSign E2E verification."""

from pathlib import Path
import io
import fitz  # PyMuPDF
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader, PdfWriter
from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

FIXTURES_DIR = Path(__file__).parent / "fixtures"
FIXTURES_DIR.mkdir(parents=True, exist_ok=True)


def find_cjk_font() -> str:
    candidates = [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/Library/Fonts/Arial Unicode.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            return path
    return ""


def set_cell_margins(cell, top=100, bottom=100, left=140, right=140):
    tcPr = cell._tc.get_or_add_tcPr()
    tcMar = OxmlElement("w:tcMar")
    for m, val in [("top", top), ("bottom", bottom), ("left", left), ("right", right)]:
        node = OxmlElement(f"w:{m}")
        node.set(qn("w:w"), str(val))
        node.set(qn("w:type"), "dxa")
        tcMar.append(node)
    tcPr.append(tcMar)


def remove_table_borders(table):
    tblPr = table._tbl.tblPr
    borders = OxmlElement("w:tblBorders")
    for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{edge}")
        el.set(qn("w:val"), "none")
        borders.append(el)
    tblPr.append(borders)


def create_cn_en_contract_docx():
    """Multi-page bilingual .docx with table + side-by-side Party A / Party B signature block."""
    doc = Document()

    # Configure page setup (A4)
    for section in doc.sections:
        section.page_width = Inches(8.27)
        section.page_height = Inches(11.69)
        section.top_margin = Inches(0.9)
        section.bottom_margin = Inches(0.9)
        section.left_margin = Inches(0.9)
        section.right_margin = Inches(0.9)

    normal = doc.styles["Normal"]
    normal.font.name = "Arial"
    normal.font.size = Pt(10.5)
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "PingFang SC")

    # Page 1
    title = doc.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = title.add_run("商业合作与内容创作服务协议\nCommercial Collaboration & Content Services Agreement")
    run.bold = True
    run.font.size = Pt(15)

    meta = doc.add_paragraph()
    meta.add_run("合同编号 / Contract No.: QS-2026-1207-001\n")
    meta.add_run("生效日期 / Effective Date: ________________________\n")
    meta.add_run("甲方（委托方 / Party A）：星云科技有限公司（Nebula Tech Co., Ltd.）\n")
    meta.add_run("乙方（受托方 / Party B）：泊舟工作室（Bozhou Studio / Independent Creator）")

    doc.add_heading("第一条 合作范围与交付物 / Article 1 Scope & Deliverables", level=2)
    doc.add_paragraph(
        "鉴于甲方希望在其新产品发布期间获得高质量的技术评测与深度内容传播服务，乙方具备专业的技术写作与视频制作能力，"
        "双方本着平等互利、诚实信用的原则，达成如下协议（This Agreement governs the deliverables, milestones, "
        "confidentiality, and payment terms between Party A and Party B）。"
    )

    # Deliverables table
    table = doc.add_table(rows=4, cols=4)
    table.style = "Table Grid"
    headers = ["序号 / No.", "交付项 / Deliverable", "规格要求 / Specification", "费用（元）/ Fee"]
    rows_data = [
        ["1", "深度图文评测 / Deep-Dive Article", "不少于 3000 字，含实测截图与中英文要点", "¥18,000"],
        ["2", "社交媒体短推 / Social Thread", "X / 公众号同步分发，保留原始链接", "¥6,000"],
        ["3", "数据复盘报告 / Post-Launch Report", "发布后 7 日内提交阅读与互动核心数据", "¥4,000"],
    ]
    for idx, text in enumerate(headers):
        cell = table.rows[0].cells[idx]
        p = cell.paragraphs[0]
        r = p.add_run(text)
        r.bold = True
        r.font.size = Pt(9.5)
        set_cell_margins(cell)
    for r_idx, row_vals in enumerate(rows_data, start=1):
        for c_idx, val in enumerate(row_vals):
            cell = table.rows[r_idx].cells[c_idx]
            p = cell.paragraphs[0]
            r = p.add_run(val)
            r.font.size = Pt(9.5)
            set_cell_margins(cell)

    doc.add_paragraph()
    doc.add_heading("第二条 知识产权与素材授权 / Article 2 Intellectual Property", level=2)
    for i in range(1, 3):
        doc.add_paragraph(
            f"2.{i} 乙方保证所创作的全部原创文字、图表与演示视频均不侵犯任何第三方合法权益。"
            f"Party B retains moral authorship rights while granting Party A a non-exclusive worldwide license "
            f"to repost and quote the published deliverable with proper attribution for a period of 12 months."
        )

    # Page 2
    doc.add_page_break()
    doc.add_heading("第三条 费用结算与税务 / Article 3 Fees & Settlement", level=2)
    for i in range(1, 4):
        doc.add_paragraph(
            f"3.{i} 本协议总金额为人民币贰万捌仟元整（¥28,000.00）。甲方应在乙方完成验收并收到合规发票后十五（15）个工作日内，"
            f"通过银行对公转账支付全部款项。Late payments beyond thirty (30) calendar days shall accrue interest "
            f"at the statutory benchmark rate unless otherwise mutually agreed in writing."
        )

    doc.add_heading("第四条 保密义务 / Article 4 Confidentiality Obligations", level=2)
    for i in range(1, 4):
        doc.add_paragraph(
            f"4.{i} 双方对在合作过程中获知的对方未公开技术架构、产品路线图、商业报价及客户数据负有严格保密义务。"
            f"Confidential Information shall not include information that becomes publicly available through no fault "
            f"of the receiving party, or is independently developed without reference to the disclosing party's materials."
        )

    # Page 3: Final clauses + Side-by-side signature block
    doc.add_page_break()
    doc.add_heading("第五条 违约责任与争议解决 / Article 5 Liability & Dispute Resolution", level=2)
    doc.add_paragraph(
        "5.1 因本协议引起的或与本协议有关的任何争议，双方应首先通过友好协商解决；协商不成的，任一方均可向合同签订地有管辖权的人民法院提起诉讼。"
        "This Agreement is governed by the laws of the People's Republic of China."
    )
    doc.add_paragraph(
        "5.2 本协议一式两份，甲乙双方各执一份，自双方授权代表签字或盖章之日起生效，电子扫描件与原件具有同等法律效力。"
    )
    doc.add_paragraph(
        "□ 乙方确认已阅读并同意附件一《品牌视觉与数据安全合规规范》 / Confirmed Annex A Compliance."
    )

    doc.add_paragraph("\n（以下无正文，为本协议签署页 / Signature Page Follows）\n")

    sig_table = doc.add_table(rows=5, cols=2)
    remove_table_borders(sig_table)
    left_lines = [
        "甲方（盖章）：______________________",
        "",
        "授权代表签字：______________________",
        "正楷姓名 / Printed Name：____________",
        "签署日期 / Date：____________________",
    ]
    right_lines = [
        "乙方（签字）：______________________",
        "",
        "缩写确认 / Initials：________________",
        "正楷姓名 / Printed Name：____________",
        "签署日期 / Date：____________________",
    ]
    for r_idx in range(5):
        c_left = sig_table.rows[r_idx].cells[0]
        c_right = sig_table.rows[r_idx].cells[1]
        c_left.width = Inches(3.2)
        c_right.width = Inches(3.2)
        p_l = c_left.paragraphs[0]
        p_l.paragraph_format.space_before = Pt(8)
        p_l.paragraph_format.space_after = Pt(8)
        p_l.add_run(left_lines[r_idx])

        p_r = c_right.paragraphs[0]
        p_r.paragraph_format.space_before = Pt(8)
        p_r.paragraph_format.space_after = Pt(8)
        p_r.add_run(right_lines[r_idx])

    out_path = FIXTURES_DIR / "cn_en_contract.docx"
    doc.save(str(out_path))
    print(f"Created {out_path}")


def create_en_nda_pdf(filename: str = "en_nda.pdf"):
    """5-page English NDA PDF: Effective Date on Page 1, mid-page ack on Page 3, signature block on Page 5."""
    doc = fitz.open()
    width, height = 595.28, 841.89  # A4

    # Page 1
    p1 = doc.new_page(width=width, height=height)
    p1.insert_text((145, 72), "MUTUAL NON-DISCLOSURE AGREEMENT", fontsize=16, fontname="helv")
    p1.insert_text((72, 118), "Effective Date: ____________________________", fontsize=11, fontname="helv")
    p1.insert_text((72, 148), "This Mutual Non-Disclosure Agreement (\"Agreement\") is entered into by and between:", fontsize=10.5)
    p1.insert_text((72, 174), "Disclosing Party: Acme Cloud Systems, Inc., a Delaware corporation", fontsize=10.5)
    p1.insert_text((72, 194), "Receiving Party: Independent Technical Advisor / Contractor", fontsize=10.5)

    y = 236
    p1.insert_text((72, y), "1. Purpose", fontsize=12, fontname="hebo")
    y += 22
    paragraphs_p1 = [
        "The parties wish to explore a potential business and technical collaboration opportunity",
        "(the \"Purpose\"). In connection with the Purpose, each party may disclose certain non-public",
        "proprietary technical, architectural, financial, and business information to the other party.",
        "",
        "2. Definition of Confidential Information",
        "\"Confidential Information\" means any non-public information disclosed by either party,",
        "whether orally, visually, electronically, or in writing, that is designated as confidential",
        "or that reasonably should be understood to be confidential given the nature of the information",
        "and the circumstances of disclosure, including source code, prototypes, roadmaps, and pricing.",
    ]
    for line in paragraphs_p1:
        if line.startswith("2. "):
            p1.insert_text((72, y), line, fontsize=12, fontname="hebo")
            y += 22
        else:
            p1.insert_text((72, y), line, fontsize=10.5, fontname="helv")
            y += 18

    p1.insert_text((275, 805), "Page 1 of 5", fontsize=9, fontname="helv")

    # Pages 2, 3, 4
    sections = [
        (2, "3. Obligations of Receiving Party", [
            "The Receiving Party shall hold and maintain the Confidential Information in strictest confidence",
            "for the sole and exclusive benefit of the Disclosing Party. The Receiving Party shall carefully",
            "restrict access to Confidential Information to employees, contractors, and advisors who have",
            "a legitimate need to know and are bound by confidentiality obligations at least as protective.",
            "",
            "4. Exclusions from Confidential Information",
            "Confidential Information does not include information that: (a) is or becomes publicly available",
            "without breach of this Agreement; (b) was rightfully known prior to disclosure; (c) is received",
            "from a third party without restriction; or (d) is independently developed without use of",
            "the Disclosing Party's Confidential Information.",
        ]),
        (3, "5. Term and Return of Materials", [
            "This Agreement shall remain in effect for three (3) years from the Effective Date unless",
            "earlier terminated in writing. Upon written request, the Receiving Party shall promptly return",
            "or destroy all tangible embodiments and electronic copies of Confidential Information.",
            "",
            "6. No License or Warranty",
            "Nothing in this Agreement grants any license or right under any patent, copyright, trade secret,",
            "or other intellectual property right. ALL CONFIDENTIAL INFORMATION IS PROVIDED \"AS IS\".",
            "",
            "Mid-Document Verification (Page 3):",
            "Receiving Party Signature / Initial: ___________________________",
        ]),
        (4, "7. Remedies and Equitable Relief", [
            "The parties acknowledge that unauthorized disclosure of Confidential Information may cause",
            "irreparable harm for which monetary damages may be inadequate. Accordingly, the Disclosing Party",
            "shall be entitled to seek injunctive relief in addition to all other remedies available at law.",
            "",
            "8. Governing Law and Miscellaneous",
            "This Agreement shall be governed by and construed in accordance with the laws of the State",
            "of California, without regard to conflict-of-law principles. This Agreement constitutes the",
            "entire agreement between the parties with respect to its subject matter.",
        ]),
    ]

    for page_num, heading, lines in sections:
        p = doc.new_page(width=width, height=height)
        p.insert_text((72, 80), heading, fontsize=12, fontname="hebo")
        y = 110
        for line in lines:
            if line and line[0].isdigit() and ". " in line[:4]:
                p.insert_text((72, y), line, fontsize=12, fontname="hebo")
                y += 24
            else:
                p.insert_text((72, y), line, fontsize=10.5, fontname="helv")
                y += 20
        p.insert_text((275, 805), f"Page {page_num} of 5", fontsize=9, fontname="helv")

    # Page 5: Signature Page
    p5 = doc.new_page(width=width, height=height)
    p5.insert_text((72, 85), "IN WITNESS WHEREOF, the parties have executed this Mutual Non-Disclosure Agreement", fontsize=10.5)
    p5.insert_text((72, 105), "as of the Effective Date written on Page 1.", fontsize=10.5)

    p5.insert_text((72, 155), "[   ] Receiving Party acknowledges receipt of Exhibit A (Security Addendum).", fontsize=10.5)

    # Left column: Disclosing Party
    p5.insert_text((72, 220), "DISCLOSING PARTY:", fontsize=11.5, fontname="hebo")
    p5.insert_text((72, 265), "Signature: ______________________", fontsize=10.5)
    p5.insert_text((72, 315), "Printed Name: ___________________", fontsize=10.5)
    p5.insert_text((72, 365), "Title: __________________________", fontsize=10.5)
    p5.insert_text((72, 415), "Address: ________________________", fontsize=10.5)
    p5.insert_text((72, 465), "Date: ___________________________", fontsize=10.5)

    # Right column: Receiving Party
    p5.insert_text((320, 220), "RECEIVING PARTY:", fontsize=11.5, fontname="hebo")
    p5.insert_text((320, 265), "Signature: ______________________", fontsize=10.5)
    p5.insert_text((320, 315), "Printed Name: ___________________", fontsize=10.5)
    p5.insert_text((320, 365), "Initials (Slot 2): ________________", fontsize=10.5)
    p5.insert_text((320, 415), "Address: ________________________", fontsize=10.5)
    p5.insert_text((320, 465), "Date: ___________________________", fontsize=10.5)

    p5.insert_text((275, 805), "Page 5 of 5", fontsize=9, fontname="helv")

    out_path = FIXTURES_DIR / filename
    doc.save(str(out_path))
    doc.close()
    print(f"Created {out_path}")


def create_scanned_contract_pdf():
    """2-page pure-image scanned PDF with zero text layer."""
    doc = fitz.open()
    font_path = find_cjk_font()
    try:
        title_font = ImageFont.truetype(font_path, 38) if font_path else ImageFont.load_default()
        body_font = ImageFont.truetype(font_path, 24) if font_path else ImageFont.load_default()
    except Exception:
        title_font = ImageFont.load_default()
        body_font = ImageFont.load_default()

    pages_content = [
        ("扫描版合作备忘录 (SCANNED CONTRACT)", [
            "编号：SCAN-2026-009",
            "",
            "第一条 双方同意按本扫描件约定开展测试合作。",
            "第二条 本文件为纯图片扫描件，不包含可提取文本层。",
            "第三条 请在第 2 页乙方签字栏完成手写签名。",
        ]),
        ("签署页 (SIGNATURE PAGE - SCANNED)", [
            "甲方确认（盖章）：______________________",
            "",
            "乙方签字（手写）：______________________",
            "",
            "签署日期：______________________________",
        ]),
    ]

    for heading, lines in pages_content:
        img = Image.new("RGB", (1240, 1754), (249, 248, 244))
        draw = ImageDraw.Draw(img)
        # Subtle border to resemble a scanned paper page
        draw.rectangle([60, 60, 1180, 1694], outline=(220, 218, 212), width=2)
        draw.text((120, 130), heading, fill=(30, 30, 35), font=title_font)
        y = 260
        for line in lines:
            draw.text((120, y), line, fill=(45, 45, 50), font=body_font)
            y += 70

        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=85)
        page = doc.new_page(width=595.28, height=841.89)
        page.insert_image(page.rect, stream=buf.getvalue())

    out_path = FIXTURES_DIR / "scanned_contract.pdf"
    doc.save(str(out_path))
    doc.close()

    # Sanity verify zero text layer
    verify = fitz.open(str(out_path))
    assert all(p.get_text().strip() == "" for p in verify), "Expected zero text layer!"
    verify.close()
    print(f"Created {out_path} (verified 0 text layer)")


def create_encrypted_pdf():
    """Password-protected PDF to test explicit Chinese error rejection."""
    src_pdf = FIXTURES_DIR / "en_nda.pdf"
    reader = PdfReader(str(src_pdf))
    writer = PdfWriter()
    writer.add_page(reader.pages[0])
    writer.encrypt(user_password="secret123", owner_password="owner456")

    out_path = FIXTURES_DIR / "encrypted.pdf"
    with open(out_path, "wb") as f:
        writer.write(f)
    print(f"Created {out_path}")


def main():
    create_cn_en_contract_docx()
    create_en_nda_pdf("en_nda.pdf")
    create_scanned_contract_pdf()
    create_encrypted_pdf()
    create_en_nda_pdf("long_name_20261207_Confidentiality_and_Non_Disclosure_Agreement_Final_v3.pdf")
    print("All fixtures generated successfully!")


if __name__ == "__main__":
    main()
