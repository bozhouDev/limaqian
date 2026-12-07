#!/usr/bin/env node
/**
 * QuickSign Full End-to-End Verification Suite (PRD §7 AC1-AC5)
 * Uses real Chrome via playwright-core against live FastAPI + built SPA server.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("./node_modules/playwright-core");

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(E2E_DIR, "../..");

const BASE_URL = process.env.QUICKSIGN_BASE_URL || "http://127.0.0.1:8000";
const CHROME_PATH =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FIXTURES_DIR = path.join(E2E_DIR, "fixtures");
const OUT_DIR = path.join(E2E_DIR, "out");
const SKILL_CLI = path.join(REPO_ROOT, "skill/quick-sign/scripts/quicksign.mjs");
const PYTHON_BIN = process.env.QUICKSIGN_E2E_PYTHON || path.join(E2E_DIR, ".venv/bin/python");
const INSPECT_PY = path.join(E2E_DIR, "inspect_artifacts.py");
const SCREENSHOT_DIR = process.env.QUICKSIGN_E2E_SCREENSHOT_DIR || path.join(OUT_DIR, "screenshots");

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

function sha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function logStep(label) {
  console.log(`\n=== ${label} ===`);
}

function runPythonInspect(args) {
  const stdout = execFileSync(PYTHON_BIN, [INSPECT_PY, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(stdout);
}

function runSkillCli(args) {
  const stdout = execFileSync("node", [SKILL_CLI, "--server", BASE_URL, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return stdout;
}

/**
 * Draw a realistic cursive-like signature on the mobile canvas using Playwright mouse/pointer events.
 */
async function drawSignature(page, variant = 1) {
  const canvas = page.locator('[data-testid="mobile-signature-canvas"]');
  await canvas.waitFor({ state: "visible" });
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 100 && box.height > 80, `Canvas box invalid: ${JSON.stringify(box)}`);

  const cx = box.x;
  const cy = box.y;
  const w = box.width;
  const h = box.height;

  const strokes =
    variant === 1
      ? [
          // Flowing signature stroke 1
          [
            [0.18, 0.55],
            [0.24, 0.30],
            [0.30, 0.62],
            [0.37, 0.36],
            [0.44, 0.58],
            [0.52, 0.42],
            [0.60, 0.56],
            [0.72, 0.44],
            [0.82, 0.52],
          ],
          // Underscore flourish stroke 2
          [
            [0.22, 0.72],
            [0.45, 0.68],
            [0.76, 0.70],
          ],
        ]
      : variant === 2
        ? [
            // Compact initials "BZ"
            [
              [0.25, 0.30],
              [0.25, 0.70],
              [0.42, 0.62],
              [0.30, 0.50],
              [0.42, 0.36],
              [0.26, 0.30],
            ],
            [
              [0.54, 0.35],
              [0.74, 0.35],
              [0.54, 0.68],
              [0.76, 0.68],
            ],
          ]
        : [
            // Distinct re-sign overwrite stroke (vertical tall loops)
            [
              [0.15, 0.75],
              [0.28, 0.20],
              [0.40, 0.78],
              [0.55, 0.22],
              [0.70, 0.75],
              [0.85, 0.25],
            ],
          ];

  for (const pts of strokes) {
    const [sx, sy] = pts[0];
    await page.mouse.move(cx + sx * w, cy + sy * h);
    await page.mouse.down();
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      await page.mouse.move(cx + px * w, cy + py * h, { steps: 6 });
    }
    await page.mouse.up();
    await page.waitForTimeout(60);
  }
}

/**
 * Click a tool in toolbar and click normalized (nx, ny) on document-page-{pageNum}.
 */
async function placeFieldOnPage(desktopPage, toolId, pageNum, nx, ny) {
  await desktopPage.locator(`[data-testid="tool-${toolId}"]`).click();
  const sheet = desktopPage.locator(`[data-testid="document-page-${pageNum}"]`);
  await sheet.scrollIntoViewIfNeeded();
  const box = await sheet.boundingBox();
  assert.ok(box && box.width > 100, `Page ${pageNum} bounding box invalid`);
  await desktopPage.mouse.click(box.x + box.width * nx, box.y + box.height * ny);
  await desktopPage.waitForTimeout(250);
}

async function fillLastTextField(desktopPage, text) {
  const overlay = desktopPage.locator('[data-field-type="text"]').last();
  await overlay.dblclick();
  const input = desktopPage.locator('[data-testid^="field-input-"]').last();
  await input.waitFor({ state: "visible", timeout: 5000 });
  await input.fill(text);
  await input.blur();
  await desktopPage.waitForTimeout(200);
}

/**
 * Wait until workspace has saved fields (no "正在保存..." and debounce settled).
 */
async function waitForAutoSave(desktopPage) {
  await desktopPage.waitForTimeout(800);
}

/**
 * Extract mobile_sign_url from workspace bootstrap API using current page URL /w/{wst}.
 */
async function getWorkspaceData(desktopPage) {
  const url = desktopPage.url();
  const match = url.match(/\/w\/([^/?#]+)/);
  assert.ok(match, `Expected /w/:token URL, got: ${url}`);
  const wst = match[1];
  const resp = await fetch(`${BASE_URL}/api/v1/workspace/${wst}`);
  assert.equal(resp.status, 200, `Bootstrap failed with status ${resp.status}`);
  return resp.json();
}

async function runAll() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });

  const results = {};

  try {
    // =========================================================================
    // AC1: FORMAT MATRIX (.docx, .pdf, scanned .pdf, encrypted .pdf, corrupted)
    // =========================================================================
    logStep("AC1: Format Matrix — Landing, Encrypted/Corrupted Rejection, DOCX Dual Export, Scanned PDF");

    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const desktopPage = await desktopCtx.newPage();

    // 1.1 Landing page screenshot
    await desktopPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await desktopPage.locator('[data-testid="upload-dropzone"]').waitFor({ state: "visible" });
    await desktopPage.screenshot({
      path: path.join(SCREENSHOT_DIR, "01-upload-landing.png"),
      fullPage: false,
    });
    console.log("Captured 01-upload-landing.png");

    // 1.2 Upload encrypted.pdf -> verify explicit Chinese error & no dirty session
    const sessionsDir = process.env.QUICKSIGN_DATA_DIR || path.join(REPO_ROOT, "server/data/sessions");
    const beforeEncryptedDirs = fs.existsSync(sessionsDir) ? fs.readdirSync(sessionsDir) : [];

    await desktopPage
      .locator('[data-testid="file-upload-input"]')
      .setInputFiles(path.join(FIXTURES_DIR, "encrypted.pdf"));
    const errBanner = desktopPage.locator('[data-testid="upload-error-banner"]');
    await errBanner.waitFor({ state: "visible", timeout: 10000 });
    const encErrText = await errBanner.textContent();
    console.log("Encrypted PDF error:", encErrText.trim());
    assert.ok(
      encErrText.includes("密码") || encErrText.includes("加密"),
      `Expected Chinese password error, got: ${encErrText}`
    );
    const afterEncryptedDirs = fs.existsSync(sessionsDir) ? fs.readdirSync(sessionsDir) : [];
    assert.equal(
      afterEncryptedDirs.length,
      beforeEncryptedDirs.length,
      "Encrypted PDF must NOT leave a dirty session directory!"
    );

    // Also test corrupted.pdf
    await desktopPage
      .locator('[data-testid="file-upload-input"]')
      .setInputFiles(path.join(FIXTURES_DIR, "corrupted.pdf"));
    await errBanner.waitFor({ state: "visible", timeout: 10000 });
    const corruptErrText = await errBanner.textContent();
    console.log("Corrupted PDF error:", corruptErrText.trim());
    assert.ok(corruptErrText.trim().length > 4, "Corrupted PDF should show readable error");

    // 1.3 Upload cn_en_contract.docx
    const origDocxPath = path.join(FIXTURES_DIR, "cn_en_contract.docx");
    const origDocxSha = sha256(origDocxPath);

    await desktopPage
      .locator('[data-testid="file-upload-input"]')
      .setInputFiles(origDocxPath);
    await desktopPage.waitForURL(/\/w\/wst_/, { timeout: 30000 });
    await desktopPage.locator('[data-testid="document-page-1"]').waitFor({ state: "visible" });
    const wsDocxInit = await getWorkspaceData(desktopPage);
    const docxPageCount = wsDocxInit.page_count;
    assert.ok(docxPageCount >= 2, `Expected multi-page docx, got ${docxPageCount}`);
    await desktopPage.locator(`[data-testid="document-page-${docxPageCount}"]`).waitFor({ state: "visible" });

    // Wait for all page images to finish loading cleanly
    await desktopPage.waitForFunction(
      (expected) => {
        const imgs = Array.from(document.querySelectorAll('[data-testid^="document-page-"] img'));
        return imgs.length === expected && imgs.every((img) => img.complete && img.naturalWidth > 500);
      },
      docxPageCount,
      { timeout: 15000 }
    );

    // Verify PRD §6.1: clicking "去手机签字" with 0 signature fields shows toast
    await desktopPage.locator('[data-testid="go-mobile-btn"]').click();
    await desktopPage
      .getByText("请先在合同页面上点击放置至少一处签名位置")
      .waitFor({ state: "visible", timeout: 5000 });
    console.log("Verified 0-signature toast warning");

    // Place Page 1 Date, final page Signature (Party B right side), Printed Name, Checkbox
    await placeFieldOnPage(desktopPage, "date", 1, 0.42, 0.175);
    await placeFieldOnPage(desktopPage, "signature", docxPageCount, 0.72, 0.37);
    await placeFieldOnPage(desktopPage, "text", docxPageCount, 0.75, 0.495);
    await fillLastTextField(desktopPage, "泊舟 Bo Zhou");
    await placeFieldOnPage(desktopPage, "checkbox", docxPageCount, 0.12, 0.252);
    await waitForAutoSave(desktopPage);

    // Verify QR code appeared in right panel
    await desktopPage.locator('[data-testid="mobile-qr-image"]').waitFor({ state: "visible", timeout: 5000 });

    // Sign via mobile browser (375x812)
    const wsDocx = await getWorkspaceData(desktopPage);
    assert.deepEqual(wsDocx.exportable_formats, ["pdf", "docx"]);
    assert.equal(wsDocx.page_count, docxPageCount);

    const mobileCtx = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(wsDocx.mobile_sign_url, { waitUntil: "networkidle" });
    await drawSignature(mobilePage, 1);
    await mobilePage.locator('[data-testid="mobile-next-btn"]').click();
    await mobilePage.locator('[data-testid="step2-preview-image"]').waitFor({ state: "visible" });
    await mobilePage.locator('[data-testid="mobile-submit-btn"]').click();
    await mobilePage.locator('[data-testid="mobile-done-title"]').waitFor({ state: "visible" });
    await mobileCtx.close();

    // Wait for desktop SSE sync & signature image render
    const sigImg = desktopPage.locator('[data-testid^="signature-img-"]').first();
    await sigImg.waitFor({ state: "visible", timeout: 10000 });
    await desktopPage.waitForFunction(
      () => {
        const img = document.querySelector('[data-testid^="signature-img-"]');
        return img && img.complete && img.naturalWidth > 20;
      },
      { timeout: 10000 }
    );
    // Scroll final page into view cleanly and deselect so screenshot looks crisp and realistic
    await desktopPage.locator(`[data-testid="document-page-${docxPageCount}"]`).scrollIntoViewIfNeeded();
    await desktopPage.keyboard.press("Escape");
    await desktopPage.waitForTimeout(300);
    await desktopPage.screenshot({
      path: path.join(SCREENSHOT_DIR, "02-desktop-workspace-signed.png"),
      fullPage: false,
    });
    console.log("Captured 02-desktop-workspace-signed.png");

    // Export BOTH PDF and DOCX via UI
    await desktopPage.locator('[data-testid="export-menu-btn"]').click();
    const [dlPdf] = await Promise.all([
      desktopPage.waitForEvent("download"),
      desktopPage.locator('[data-testid="export-pdf-option"]').click(),
    ]);
    const exportedDocxPdfPath = path.join(OUT_DIR, "ac1-cn_en_contract-signed.pdf");
    await dlPdf.saveAs(exportedDocxPdfPath);
    console.log("Downloaded PDF from DOCX source:", dlPdf.suggestedFilename());
    assert.ok(dlPdf.suggestedFilename().endsWith(".pdf"));

    await desktopPage.locator('[data-testid="export-menu-btn"]').click();
    const [dlDocx] = await Promise.all([
      desktopPage.waitForEvent("download"),
      desktopPage.locator('[data-testid="export-docx-option"]').click(),
    ]);
    const exportedDocxPath = path.join(OUT_DIR, "ac1-cn_en_contract-signed.docx");
    await dlDocx.saveAs(exportedDocxPath);
    console.log("Downloaded DOCX from DOCX source:", dlDocx.suggestedFilename());
    assert.ok(dlDocx.suggestedFilename().endsWith(".docx"));

    // Verify original untouched
    assert.equal(sha256(origDocxPath), origDocxSha, "Original .docx must never be modified!");

    // Inspect exported .docx OOXML structure
    const docxInspection = runPythonInspect([
      "docx",
      "--original",
      origDocxPath,
      "--exported",
      exportedDocxPath,
    ]);
    console.log("DOCX OOXML inspection:", JSON.stringify(docxInspection.checks));
    assert.ok(docxInspection.passed, `DOCX inspection failed: ${JSON.stringify(docxInspection, null, 2)}`);

    // Render exported .docx back through LibreOffice to verify zero pagination shift & visual appearance
    const rtDir = path.join(OUT_DIR, "roundtrip");
    fs.rmSync(rtDir, { recursive: true, force: true });
    fs.mkdirSync(rtDir, { recursive: true });
    execFileSync(
      "/opt/homebrew/bin/soffice",
      ["--headless", "--convert-to", "pdf", "--outdir", rtDir, exportedDocxPath],
      { stdio: "pipe" }
    );
    const rtPdf = path.join(rtDir, "ac1-cn_en_contract-signed.pdf");
    const rtCheckOut = execFileSync(
      PYTHON_BIN,
      [
        "-c",
        `import pymupdf, json, sys
doc = pymupdf.open(sys.argv[1])
last = doc[-1]
pix = last.get_pixmap(dpi=150)
pix.save(sys.argv[2])
print(json.dumps({"page_count": len(doc), "p1_has_cjk": "商业合作" in doc[0].get_text(), "last_has_party_b": "乙方（签字）" in last.get_text(), "last_images": len(last.get_images(full=True))}))
`,
        rtPdf,
        path.join(OUT_DIR, "ac1-docx-roundtrip-last.png"),
      ],
      { encoding: "utf8" }
    );
    const rtInfo = JSON.parse(rtCheckOut);
    console.log("LibreOffice round-trip of exported .docx:", rtInfo);
    assert.equal(rtInfo.page_count, docxPageCount, `Exported .docx must NOT shift pagination (expected ${docxPageCount} pages)`);
    assert.ok(rtInfo.p1_has_cjk && rtInfo.last_has_party_b, "CJK text must remain intact in round-trip");
    assert.ok(rtInfo.last_images >= 1, "Floating signature image must appear on final page in round-trip");

    // 1.4 Upload scanned_contract.pdf -> verify zero text_blocks & PDF-only export & 400 on docx
    await desktopPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await desktopPage
      .locator('[data-testid="file-upload-input"]')
      .setInputFiles(path.join(FIXTURES_DIR, "scanned_contract.pdf"));
    await desktopPage.waitForURL(/\/w\/wst_/, { timeout: 20000 });
    await desktopPage.locator('[data-testid="document-page-2"]').waitFor({ state: "visible" });
    const wsScan = await getWorkspaceData(desktopPage);
    assert.equal(wsScan.page_count, 2);
    assert.deepEqual(wsScan.exportable_formats, ["pdf"]);
    assert.ok(
      wsScan.pages.every((p) => Array.isArray(p.text_blocks) && p.text_blocks.length === 0),
      "Scanned PDF must have empty text_blocks on every page"
    );
    // UI export button should be direct PDF only (no docx dropdown option)
    await desktopPage.locator('[data-testid="export-pdf-direct-btn"]').waitFor({ state: "visible" });
    assert.equal(await desktopPage.locator('[data-testid="export-docx-option"]').count(), 0);
    // API check: POST /export { format: "docx" } returns 400 format_not_supported_for_pdf_source
    const scanDocxResp = await fetch(`${BASE_URL}/api/v1/sessions/${wsScan.session_id}/export`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${wsScan.workspace_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ format: "docx" }),
    });
    assert.equal(scanDocxResp.status, 400);
    const scanDocxBody = await scanDocxResp.json();
    assert.equal(scanDocxBody.error, "format_not_supported_for_pdf_source");
    console.log("Verified scanned PDF: empty text_blocks, PDF-only UI, 400 on docx export");
    results.ac1 = "PASS";

    // =========================================================================
    // AC2: CROSS-PAGE MULTI-FIELD & BLANK-SAFE RULE (en_nda.pdf)
    // =========================================================================
    logStep("AC2: Cross-Page Multi-Field & Blank-Safe Rule (en_nda.pdf)");

    await desktopPage.goto(BASE_URL, { waitUntil: "networkidle" });
    const enNdaPath = path.join(FIXTURES_DIR, "en_nda.pdf");
    await desktopPage.locator('[data-testid="file-upload-input"]').setInputFiles(enNdaPath);
    await desktopPage.waitForURL(/\/w\/wst_/, { timeout: 20000 });
    await desktopPage.locator('[data-testid="document-page-5"]').waitFor({ state: "visible" });
    const wsNda = await getWorkspaceData(desktopPage);
    assert.equal(wsNda.page_count, 5);
    assert.deepEqual(wsNda.exportable_formats, ["pdf"]);
    await desktopPage.locator('[data-testid="export-pdf-direct-btn"]').waitFor({ state: "visible" });

    // API check: docx export on PDF returns 400 format_not_supported_for_pdf_source
    const ndaDocxResp = await fetch(`${BASE_URL}/api/v1/sessions/${wsNda.session_id}/export`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${wsNda.workspace_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ format: "docx" }),
    });
    assert.equal(ndaDocxResp.status, 400);
    assert.equal((await ndaDocxResp.json()).error, "format_not_supported_for_pdf_source");

    // Page 1: Place Date field on Effective Date line, click "一键填今天", select "Dec 7, 2026" format
    await placeFieldOnPage(desktopPage, "date", 1, 0.36, 0.135);
    await desktopPage.locator('[data-testid="date-fill-today"]').click();
    await desktopPage.locator('[data-testid="date-format-select"]').selectOption("en");
    await desktopPage.waitForTimeout(200);

    // Page 5: Place Signature, Printed Name ("Bo Zhou"), and intentionally BLANK Address field
    await placeFieldOnPage(desktopPage, "signature", 5, 0.72, 0.305);
    await placeFieldOnPage(desktopPage, "text", 5, 0.75, 0.365);
    await fillLastTextField(desktopPage, "Bo Zhou");
    // Blank Address field around y=0.49 on Page 5 (leave completely empty!)
    await placeFieldOnPage(desktopPage, "text", 5, 0.75, 0.49);
    await waitForAutoSave(desktopPage);

    const wsNdaFields = (await getWorkspaceData(desktopPage)).fields;
    const dateField = wsNdaFields.find((f) => f.type === "date");
    const blankAddrField = wsNdaFields.find((f) => f.type === "text" && (!f.value || f.value.trim() === ""));
    assert.ok(dateField && dateField.value === "Dec 7, 2026", `Expected Dec 7, 2026, got: ${dateField?.value}`);
    assert.ok(blankAddrField, "Expected intentionally blank Address text field in workspace");

    // Sign via mobile browser
    const mCtx2 = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const mPage2 = await mCtx2.newPage();
    await mPage2.goto(wsNda.mobile_sign_url, { waitUntil: "networkidle" });
    await drawSignature(mPage2, 1);
    await mPage2.locator('[data-testid="mobile-next-btn"]').click();
    await mPage2.locator('[data-testid="mobile-submit-btn"]').click();
    await mPage2.locator('[data-testid="mobile-done-title"]').waitFor({ state: "visible" });
    await mCtx2.close();

    // Wait for desktop signature sync
    await desktopPage.locator('[data-testid^="signature-img-"]').first().waitFor({ state: "visible", timeout: 10000 });

    // Export PDF via UI
    const [dlNda] = await Promise.all([
      desktopPage.waitForEvent("download"),
      desktopPage.locator('[data-testid="export-pdf-direct-btn"]').click(),
    ]);
    const exportedNdaPath = path.join(OUT_DIR, "ac2-en_nda-signed.pdf");
    await dlNda.saveAs(exportedNdaPath);

    const pdfSpec = {
      expect_texts: [
        { page: 1, substring: "Dec 7, 2026" },
        { page: 5, substring: "Bo Zhou" },
      ],
      expect_images_on_pages: [5],
      blank_regions: [
        {
          page: blankAddrField.page,
          x: blankAddrField.x,
          y: blankAddrField.y,
          width: blankAddrField.width,
          height: blankAddrField.height,
        },
      ],
    };
    const pdfInspection = runPythonInspect([
      "pdf",
      "--original",
      enNdaPath,
      "--exported",
      exportedNdaPath,
      "--spec-json",
      JSON.stringify(pdfSpec),
    ]);
    console.log("AC2 PDF inspection:", JSON.stringify(pdfInspection.checks), JSON.stringify(pdfInspection.details.blank_results));
    assert.ok(pdfInspection.passed, `AC2 PDF inspection failed: ${JSON.stringify(pdfInspection, null, 2)}`);
    results.ac2 = "PASS";

    // =========================================================================
    // AC3: MULTI-PLACEMENT, SLOT 2, & RE-SIGN OVERWRITE (SSE + Preserve Fields)
    // =========================================================================
    logStep("AC3: Multi-Placement (P3+P5 Slot 1), Independent Resize, Slot 2, & Re-Sign Overwrite");

    await desktopPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await desktopPage.locator('[data-testid="file-upload-input"]').setInputFiles(enNdaPath);
    await desktopPage.waitForURL(/\/w\/wst_/, { timeout: 20000 });
    await desktopPage.locator('[data-testid="document-page-5"]').waitFor({ state: "visible" });

    // Place Page 1 Date and Page 5 Text so we can verify they survive re-sign overwrite
    await placeFieldOnPage(desktopPage, "date", 1, 0.36, 0.135);
    await desktopPage.locator('[data-testid="date-format-select"]').selectOption("en");
    await placeFieldOnPage(desktopPage, "text", 5, 0.75, 0.365);
    await fillLastTextField(desktopPage, "Bo Zhou");

    // Place TWO slot-1 signature boxes: Page 3 and Page 5
    await placeFieldOnPage(desktopPage, "signature", 3, 0.56, 0.38);
    await placeFieldOnPage(desktopPage, "signature", 5, 0.72, 0.305);
    await waitForAutoSave(desktopPage);

    const wsAc3 = await getWorkspaceData(desktopPage);
    const sigFields = wsAc3.fields.filter((f) => f.type === "signature");
    assert.equal(sigFields.length, 2, "Should have 2 slot-1 signature fields");
    const sigP3 = sigFields.find((f) => f.page === 3);
    const sigP5 = sigFields.find((f) => f.page === 5);
    assert.ok(sigP3 && sigP5, "Signature fields should be on Page 3 and Page 5");

    // Sign Slot 1 ONCE on mobile
    const mCtx3 = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const mPage3 = await mCtx3.newPage();
    await mPage3.goto(wsAc3.mobile_sign_url, { waitUntil: "networkidle" });
    await drawSignature(mPage3, 1);
    await mPage3.locator('[data-testid="mobile-next-btn"]').click();
    // Verify multi-placement pills on Step 2
    await mPage3.getByText("落点 1/2（第 3 页）").waitFor({ state: "visible" });
    await mPage3.getByText("落点 2/2（第 5 页）").waitFor({ state: "visible" });
    await mPage3.locator('[data-testid="mobile-submit-btn"]').click();
    await mPage3.locator('[data-testid="mobile-done-title"]').waitFor({ state: "visible" });

    // Verify BOTH Page 3 and Page 5 signature boxes populate on desktop
    await desktopPage.locator(`[data-testid="signature-img-${sigP3.id}"]`).waitFor({ state: "visible", timeout: 10000 });
    await desktopPage.locator(`[data-testid="signature-img-${sigP5.id}"]`).waitFor({ state: "visible", timeout: 10000 });
    const initialSlot1Src = await desktopPage
      .locator(`[data-testid="signature-img-${sigP5.id}"]`)
      .getAttribute("src");
    console.log("Both Page 3 and Page 5 populated from single Slot 1 sign:", initialSlot1Src);

    // Resize Page 3 signature box independently via SE corner handle
    const overlayP3 = desktopPage.locator(`[data-testid="field-overlay-${sigP3.id}"]`);
    const overlayP5 = desktopPage.locator(`[data-testid="field-overlay-${sigP5.id}"]`);
    await overlayP3.scrollIntoViewIfNeeded();
    await overlayP3.click();
    const beforeP3Box = await overlayP3.boundingBox();
    const beforeP5Box = await overlayP5.boundingBox();

    const seHandle = desktopPage.locator(`[data-testid="resize-se-${sigP3.id}"]`);
    await seHandle.waitFor({ state: "visible" });
    const handleBox = await seHandle.boundingBox();
    await desktopPage.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await desktopPage.mouse.down();
    await desktopPage.mouse.move(handleBox.x + 70, handleBox.y + 30, { steps: 6 });
    await desktopPage.mouse.up();
    await waitForAutoSave(desktopPage);

    const afterP3Box = await overlayP3.boundingBox();
    const afterP5Box = await overlayP5.boundingBox();
    assert.ok(
      afterP3Box.width > beforeP3Box.width + 30,
      `Expected Page 3 box to grow: before=${beforeP3Box.width}, after=${afterP3Box.width}`
    );
    assert.ok(
      Math.abs(afterP5Box.width - beforeP5Box.width) < 3,
      `Expected Page 5 box width unchanged: before=${beforeP5Box.width}, after=${afterP5Box.width}`
    );
    console.log("Verified independent resize of Page 3 vs Page 5 slot-1 signatures");

    // Add Slot 2 signature box on Page 5 and toggle to Slot 2
    await placeFieldOnPage(desktopPage, "signature", 5, 0.72, 0.43);
    await desktopPage.locator('[data-testid="slot-toggle-2"]').click();
    await waitForAutoSave(desktopPage);

    const wsAc3Slot2 = await getWorkspaceData(desktopPage);
    const sigSlot2 = wsAc3Slot2.fields.find((f) => f.type === "signature" && f.slot === 2);
    assert.ok(sigSlot2, "Slot 2 signature field should be persisted");

    // Reload mobile URL -> verify Slot 1 already signed, guides to Slot 2 (or shows 2/2 step)
    await mPage3.goto(wsAc3.mobile_sign_url, { waitUntil: "networkidle" });
    await mPage3.getByText(/第 2\/2 项：第二签名/).waitFor({ state: "visible", timeout: 5000 });
    await mPage3.locator('[data-testid="ink-blue"]').click();
    await drawSignature(mPage3, 2);
    await mPage3.locator('[data-testid="mobile-next-btn"]').click();
    await mPage3.locator('[data-testid="mobile-submit-btn"]').click();
    await mPage3.locator('[data-testid="mobile-done-title"]').waitFor({ state: "visible" });

    // Verify Slot 2 populates on desktop live
    await desktopPage.locator(`[data-testid="signature-img-${sigSlot2.id}"]`).waitFor({ state: "visible", timeout: 10000 });
    console.log("Verified Slot 2 guided signing and live desktop sync");

    // Re-Sign Overwrite Slot 1 from mobile Completed state!
    await mPage3.locator('[data-testid="mobile-resign-overwrite-btn"]').click();
    await mPage3.locator('[data-testid="resign-slot-1"]').click();
    await drawSignature(mPage3, 3);
    await mPage3.locator('[data-testid="mobile-next-btn"]').click();
    await mPage3.locator('[data-testid="mobile-submit-btn"]').click();
    await mPage3.locator('[data-testid="mobile-done-title"]').waitFor({ state: "visible" });
    await mCtx3.close();

    // Verify desktop updates Slot 1 image URL live via SSE (without page reload!)
    await desktopPage.waitForFunction(
      ({ id, prevSrc }) => {
        const img = document.querySelector(`[data-testid="signature-img-${id}"]`);
        return img && img.getAttribute("src") !== prevSrc && img.complete && img.naturalWidth > 20;
      },
      { id: sigP5.id, prevSrc: initialSlot1Src },
      { timeout: 10000 }
    );
    const updatedSlot1Src = await desktopPage
      .locator(`[data-testid="signature-img-${sigP5.id}"]`)
      .getAttribute("src");
    console.log("Verified live SSE re-sign overwrite:", initialSlot1Src, "->", updatedSlot1Src);

    // Verify previously entered Date & Text fields were NOT lost!
    const wsAfterResign = await getWorkspaceData(desktopPage);
    const preservedDate = wsAfterResign.fields.find((f) => f.type === "date");
    const preservedText = wsAfterResign.fields.find((f) => f.type === "text");
    assert.equal(preservedDate?.value, "Dec 7, 2026", "Date field must NOT be lost on re-sign!");
    assert.equal(preservedText?.value, "Bo Zhou", "Text field must NOT be lost on re-sign!");
    console.log("Verified Date & Text fields 100% preserved after re-sign overwrite");
    results.ac3 = "PASS";

    // =========================================================================
    // AC4: MOBILE UX, ZOOMED PREVIEW, OVERFLOW (375x812 & 812x375), & SECURITY
    // =========================================================================
    logStep("AC4: Mobile UX (375x812 & 812x375), Long Filename Overflow, Zoomed Preview, & Dual-Token 403");

    const longNamePath = path.join(
      FIXTURES_DIR,
      "long_name_20261207_Confidentiality_and_Non_Disclosure_Agreement_Final_v3.pdf"
    );
    await desktopPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await desktopPage.locator('[data-testid="file-upload-input"]').setInputFiles(longNamePath);
    await desktopPage.waitForURL(/\/w\/wst_/, { timeout: 20000 });
    await desktopPage.locator('[data-testid="document-page-5"]').waitFor({ state: "visible" });
    await placeFieldOnPage(desktopPage, "signature", 5, 0.72, 0.305);
    await waitForAutoSave(desktopPage);

    const wsLong = await getWorkspaceData(desktopPage);

    // 4.1 Portrait 375x812
    const portraitCtx = await browser.newContext({
      viewport: { width: 375, height: 812 },
      hasTouch: true,
      isMobile: true,
    });
    const portraitPage = await portraitCtx.newPage();
    await portraitPage.goto(wsLong.mobile_sign_url, { waitUntil: "networkidle" });
    await portraitPage.locator('[data-testid="mobile-signature-canvas"]').waitFor({ state: "visible" });

    const portraitStep1Metrics = await portraitPage.evaluate(() => {
      const canvas = document.querySelector('[data-testid="mobile-signature-canvas"]');
      const nextBtn = document.querySelector('[data-testid="mobile-next-btn"]');
      const fn = document.querySelector('[data-testid="mobile-filename"]');
      return {
        touchAction: getComputedStyle(canvas).touchAction,
        docScrollW: document.documentElement.scrollWidth,
        bodyScrollW: document.body.scrollWidth,
        innerW: window.innerWidth,
        innerH: window.innerHeight,
        nextBtnRect: nextBtn.getBoundingClientRect().toJSON(),
        filenameText: fn?.textContent?.trim(),
        scrollYBefore: window.scrollY,
      };
    });
    console.log("Portrait Step 1 metrics:", JSON.stringify(portraitStep1Metrics));
    assert.equal(portraitStep1Metrics.touchAction, "none", "Canvas must have touch-action: none");
    assert.ok(
      portraitStep1Metrics.docScrollW <= portraitStep1Metrics.innerW &&
        portraitStep1Metrics.bodyScrollW <= portraitStep1Metrics.innerW,
      `Portrait Step 1 horizontal overflow detected! ${JSON.stringify(portraitStep1Metrics)}`
    );
    assert.ok(
      portraitStep1Metrics.nextBtnRect.bottom <= portraitStep1Metrics.innerH + 1,
      `Portrait Step 1 primary CTA obstructed/below viewport! ${JSON.stringify(portraitStep1Metrics.nextBtnRect)}`
    );

    // Draw signature on portrait canvas and verify window.scrollY stays 0
    await drawSignature(portraitPage, 1);
    const scrollYAfterDraw = await portraitPage.evaluate(() => window.scrollY);
    assert.equal(scrollYAfterDraw, 0, "Page must NOT vertically scroll while signing");

    await portraitPage.screenshot({
      path: path.join(SCREENSHOT_DIR, "03-mobile-signing-canvas.png"),
      fullPage: false,
    });
    console.log("Captured 03-mobile-signing-canvas.png");

    // Step 2: Zoomed placement preview
    await portraitPage.locator('[data-testid="mobile-next-btn"]').click();
    await portraitPage.locator('[data-testid="step2-preview-image"]').waitFor({ state: "visible" });
    await portraitPage.waitForFunction(() => {
      const img = document.querySelector('[data-testid="step2-preview-image"]');
      const sig = document.querySelector('[data-testid="step2-signature-overlay"] img');
      return img && img.complete && img.naturalWidth > 100 && sig && sig.complete && sig.naturalWidth > 20;
    });

    const portraitStep2Metrics = await portraitPage.evaluate(() => {
      const fn = document.querySelector('[data-testid="step2-filename"]')?.textContent?.trim();
      const pageInd = document.querySelector('[data-testid="step2-page-indicator"]')?.textContent?.trim();
      const submitRect = document.querySelector('[data-testid="mobile-submit-btn"]').getBoundingClientRect().toJSON();
      const imgSrc = document.querySelector('[data-testid="step2-preview-image"]').getAttribute("src");
      return {
        fn,
        pageInd,
        imgSrc,
        docScrollW: document.documentElement.scrollWidth,
        bodyScrollW: document.body.scrollWidth,
        innerW: window.innerWidth,
        innerH: window.innerHeight,
        submitRect,
      };
    });
    console.log("Portrait Step 2 metrics:", JSON.stringify(portraitStep2Metrics));
    assert.ok(portraitStep2Metrics.fn.includes("Confidentiality_and_Non_Disclosure_Agreement"));
    assert.equal(portraitStep2Metrics.pageInd, "第 5 页 / 共 5 页");
    assert.ok(portraitStep2Metrics.imgSrc.includes("/crop"), "Step 2 must start in zoomed crop mode");
    assert.ok(
      portraitStep2Metrics.docScrollW <= portraitStep2Metrics.innerW &&
        portraitStep2Metrics.bodyScrollW <= portraitStep2Metrics.innerW,
      "Portrait Step 2 horizontal overflow!"
    );
    assert.ok(
      portraitStep2Metrics.submitRect.bottom <= portraitStep2Metrics.innerH + 1,
      "Portrait Step 2 submit CTA obstructed!"
    );

    await portraitPage.screenshot({
      path: path.join(SCREENSHOT_DIR, "04-mobile-placement-preview.png"),
      fullPage: false,
    });
    console.log("Captured 04-mobile-placement-preview.png");

    // Toggle "查看整页"
    await portraitPage.locator('[data-testid="toggle-full-page-btn"]').click();
    await portraitPage.waitForFunction(() => {
      const img = document.querySelector('[data-testid="step2-preview-image"]');
      return img && img.getAttribute("src")?.includes("/page") && img.complete && img.naturalWidth > 100;
    });
    console.log("Verified 查看整页 toggle switches to full-page preview");
    await portraitCtx.close();

    // 4.2 Landscape 812x375
    const landscapeCtx = await browser.newContext({
      viewport: { width: 812, height: 375 },
      hasTouch: true,
      isMobile: true,
    });
    const landscapePage = await landscapeCtx.newPage();
    await landscapePage.goto(wsLong.mobile_sign_url, { waitUntil: "networkidle" });
    await landscapePage.locator('[data-testid="mobile-signature-canvas"]').waitFor({ state: "visible" });

    const landscapeStep1 = await landscapePage.evaluate(() => {
      const canvas = document.querySelector('[data-testid="mobile-signature-canvas"]');
      const nextBtn = document.querySelector('[data-testid="mobile-next-btn"]');
      return {
        touchAction: getComputedStyle(canvas).touchAction,
        docScrollW: document.documentElement.scrollWidth,
        bodyScrollW: document.body.scrollWidth,
        innerW: window.innerWidth,
        innerH: window.innerHeight,
        nextBtnRect: nextBtn.getBoundingClientRect().toJSON(),
      };
    });
    console.log("Landscape Step 1 metrics:", JSON.stringify(landscapeStep1));
    assert.equal(landscapeStep1.touchAction, "none");
    assert.ok(
      landscapeStep1.docScrollW <= landscapeStep1.innerW &&
        landscapeStep1.bodyScrollW <= landscapeStep1.innerW,
      `Landscape Step 1 horizontal overflow! ${JSON.stringify(landscapeStep1)}`
    );
    assert.ok(
      landscapeStep1.nextBtnRect.bottom <= landscapeStep1.innerH + 1,
      `Landscape Step 1 primary CTA unobstructed check failed: ${JSON.stringify(landscapeStep1.nextBtnRect)}`
    );

    await drawSignature(landscapePage, 1);
    await landscapePage.locator('[data-testid="mobile-next-btn"]').click();
    await landscapePage.locator('[data-testid="step2-preview-image"]').waitFor({ state: "visible" });
    const landscapeStep2 = await landscapePage.evaluate(() => ({
      docScrollW: document.documentElement.scrollWidth,
      bodyScrollW: document.body.scrollWidth,
      innerW: window.innerWidth,
      innerH: window.innerHeight,
      submitRect: document.querySelector('[data-testid="mobile-submit-btn"]').getBoundingClientRect().toJSON(),
    }));
    console.log("Landscape Step 2 metrics:", JSON.stringify(landscapeStep2));
    assert.ok(
      landscapeStep2.docScrollW <= landscapeStep2.innerW &&
        landscapeStep2.bodyScrollW <= landscapeStep2.innerW,
      "Landscape Step 2 horizontal overflow!"
    );
    assert.ok(
      landscapeStep2.submitRect.bottom <= landscapeStep2.innerH + 1,
      "Landscape Step 2 submit CTA obstructed!"
    );
    await landscapeCtx.close();

    // 4.3 Dual-Token Security Probe
    const sgt = wsLong.sign_token;
    const wst = wsLong.workspace_token;
    const sid = wsLong.session_id;
    const probes = [
      ["POST", `/api/v1/sessions/${sid}/export`, { Authorization: `Bearer ${sgt}`, "Content-Type": "application/json" }, JSON.stringify({ format: "pdf" })],
      ["DELETE", `/api/v1/sessions/${sid}`, { Authorization: `Bearer ${sgt}` }, undefined],
      ["GET", `/api/v1/sessions/${sid}/pages`, { Authorization: `Bearer ${sgt}` }, undefined],
      ["GET", `/api/v1/sessions/${sid}/pages/1/image?token=${sgt}`, {}, undefined],
      ["PUT", `/api/v1/sessions/${sid}/fields`, { Authorization: `Bearer ${sgt}`, "Content-Type": "application/json" }, JSON.stringify({ fields: [] })],
      ["PATCH", `/api/v1/sessions/${sid}/fields`, { Authorization: `Bearer ${sgt}`, "Content-Type": "application/json" }, JSON.stringify({ fields: [] })],
      ["GET", `/api/v1/sessions/${sid}`, { Authorization: `Bearer ${sgt}` }, undefined],
      ["GET", `/api/v1/workspace/${sgt}`, {}, undefined],
      ["GET", `/api/v1/sign/${wst}`, {}, undefined],
    ];
    for (const [method, urlPath, headers, body] of probes) {
      const r = await fetch(`${BASE_URL}${urlPath}`, { method, headers, body });
      assert.equal(r.status, 403, `Security probe FAILED: ${method} ${urlPath} returned ${r.status}, expected 403`);
    }
    console.log(`All ${probes.length} dual-token security probes returned 403!`);
    results.ac4 = "PASS";

    // =========================================================================
    // AC5: AI SKILL FULL PIPELINE (quicksign.mjs) + DESTROY + 410 VERIFICATION
    // =========================================================================
    logStep("AC5: AI Skill Full Pipeline (upload -> set-fields PUT/PATCH + QR -> desktop drag -> mobile sign -> status -> export --destroy -> 410)");

    const skillCacheDir = path.join(OUT_DIR, "skill-cache");
    const skillOutDir = path.join(OUT_DIR, "skill-export");
    fs.rmSync(skillCacheDir, { recursive: true, force: true });
    fs.rmSync(skillOutDir, { recursive: true, force: true });
    fs.mkdirSync(skillOutDir, { recursive: true });

    // 5.1 upload
    const uploadOut = JSON.parse(
      runSkillCli(["upload", origDocxPath, "--cache-dir", skillCacheDir])
    );
    assert.ok(uploadOut.session_id.startsWith("ses_"));
    const skillLastPage = uploadOut.page_count;
    assert.equal(skillLastPage, docxPageCount);
    assert.deepEqual(uploadOut.exportable_formats, ["pdf", "docx"]);
    assert.equal(uploadOut.pages.length, skillLastPage);
    for (const p of uploadOut.pages) {
      assert.ok(fs.existsSync(p.local_image_path) && fs.statSync(p.local_image_path).size > 2000, `Missing cached image: ${p.local_image_path}`);
    }
    const lastPageBlocks = uploadOut.pages[skillLastPage - 1].text_blocks;
    const partyBBlock = lastPageBlocks.find((b) => b.text.includes("乙方（签字）"));
    const partyABlock = lastPageBlocks.find((b) => b.text.includes("甲方（盖章）"));
    assert.ok(partyABlock && partyBBlock, `Expected side-by-side Party A & Party B text_blocks on Page ${skillLastPage}, got: ${JSON.stringify(lastPageBlocks.slice(-8))}`);
    assert.ok(partyBBlock.x > partyABlock.x + 0.2, `Party B (x=${partyBBlock.x}) should be to the right of Party A (x=${partyABlock.x})`);
    console.log(`Skill upload verified: cached images + side-by-side Party A/B text_blocks on Page ${skillLastPage}:`, {
      partyA: partyABlock,
      partyB: partyBBlock,
    });

    // 5.2 set-fields PUT with --qr (place signature right of 乙方（签字）： and date on Page 1)
    const p1DateBlock = uploadOut.pages[0].text_blocks.find((b) => b.text.includes("Effective Date") || b.text.includes("生效日期"));
    assert.ok(p1DateBlock, "Expected Effective Date text_block on Page 1");

    const initialFieldsPayload = {
      fields: [
        {
          id: "fld_sig_b",
          type: "signature",
          slot: 1,
          page: skillLastPage,
          x: Math.min(0.75, Number((partyBBlock.x + 0.13).toFixed(3))),
          y: Math.max(0.05, Number((partyBBlock.y - 0.015).toFixed(3))),
          width: 0.20,
          height: 0.06,
        },
        {
          id: "fld_date_p1",
          type: "date",
          page: 1,
          x: Math.min(0.65, Number((p1DateBlock.x + 0.25).toFixed(3))),
          y: Number(p1DateBlock.y.toFixed(3)),
          width: 0.18,
          height: 0.026,
          value: "2026年12月7日",
          font_size: 11,
        },
      ],
    };

    const putOutRaw = runSkillCli([
      "set-fields",
      uploadOut.session_id,
      "--token",
      uploadOut.workspace_token,
      "--json",
      JSON.stringify(initialFieldsPayload),
      "--qr",
      "--mobile-url",
      uploadOut.mobile_sign_url,
    ]);
    // Verify QR Unicode block characters present
    assert.ok(
      putOutRaw.includes("▀") || putOutRaw.includes("▄") || putOutRaw.includes("█"),
      "Expected terminal Unicode QR output from set-fields --qr"
    );
    console.log("Skill set-fields (PUT + --qr) verified (Unicode QR rendered)");

    // 5.3 set-fields --patch incremental update (add Printed Name)
    const patchPayload = {
      fields: [
        {
          id: "fld_name_b",
          type: "text",
          label: "Printed Name",
          page: skillLastPage,
          x: Math.min(0.75, Number((partyBBlock.x + 0.14).toFixed(3))),
          y: Math.min(0.90, Number((partyBBlock.y + 0.13).toFixed(3))),
          width: 0.20,
          height: 0.026,
          value: "泊舟 Bo Zhou",
          font_size: 11,
        },
      ],
    };
    const patchOut = JSON.parse(
      runSkillCli([
        "set-fields",
        uploadOut.session_id,
        "--token",
        uploadOut.workspace_token,
        "--patch",
        "--json",
        JSON.stringify(patchPayload),
      ])
    );
    assert.equal(patchOut.fields.length, 3, "PATCH should preserve existing 2 fields and add 1 new field");
    console.log("Skill set-fields --patch verified (3 total fields)");

    // 5.4 Open desktop workspace -> confirm AI-placed boxes are draggable!
    await desktopPage.goto(uploadOut.workspace_url, { waitUntil: "networkidle" });
    const aiSigOverlay = desktopPage.locator('[data-testid="field-overlay-fld_sig_b"]');
    await aiSigOverlay.scrollIntoViewIfNeeded();
    await aiSigOverlay.waitFor({ state: "visible" });
    const beforeDrag = await aiSigOverlay.boundingBox();
    await desktopPage.mouse.move(beforeDrag.x + beforeDrag.width / 2, beforeDrag.y + beforeDrag.height / 2);
    await desktopPage.mouse.down();
    await desktopPage.mouse.move(beforeDrag.x + beforeDrag.width / 2 + 24, beforeDrag.y + beforeDrag.height / 2 - 12, { steps: 5 });
    await desktopPage.mouse.up();
    await waitForAutoSave(desktopPage);
    const afterDrag = await aiSigOverlay.boundingBox();
    assert.ok(
      Math.abs(afterDrag.x - beforeDrag.x) > 12,
      `AI-placed box must be draggable on desktop! before=${beforeDrag.x}, after=${afterDrag.x}`
    );
    console.log("Verified AI-placed signature box is draggable on desktop workspace");

    // 5.5 Complete mobile signature
    const mCtx5 = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const mPage5 = await mCtx5.newPage();
    await mPage5.goto(uploadOut.mobile_sign_url, { waitUntil: "networkidle" });
    await drawSignature(mPage5, 1);
    await mPage5.locator('[data-testid="mobile-next-btn"]').click();
    await mPage5.locator('[data-testid="mobile-submit-btn"]').click();
    await mPage5.locator('[data-testid="mobile-done-title"]').waitFor({ state: "visible" });
    await mCtx5.close();

    // 5.6 Skill status
    const statusOut = JSON.parse(
      runSkillCli(["status", uploadOut.session_id, "--token", uploadOut.workspace_token])
    );
    assert.equal(statusOut.signing_status, "signed");
    assert.equal(statusOut.slots["1"].signed, true);
    console.log("Skill status verified: signed, slot 1 signed");

    // 5.7 Skill export --format pdf,docx --out-dir ... --destroy
    const exportOut = JSON.parse(
      runSkillCli([
        "export",
        uploadOut.session_id,
        "--token",
        uploadOut.workspace_token,
        "--format",
        "pdf,docx",
        "--out-dir",
        skillOutDir,
        "--source-file",
        origDocxPath,
        "--destroy",
      ])
    );
    console.log("Skill export --destroy output:", JSON.stringify(exportOut));
    assert.equal(exportOut.destroyed, true);
    assert.equal(exportOut.exported.length, 2);
    const skillPdf = path.join(skillOutDir, "cn_en_contract-已签署.pdf");
    const skillDocx = path.join(skillOutDir, "cn_en_contract-已签署.docx");
    assert.ok(fs.existsSync(skillPdf) && fs.statSync(skillPdf).size > 5000, `Missing ${skillPdf}`);
    assert.ok(fs.existsSync(skillDocx) && fs.statSync(skillDocx).size > 5000, `Missing ${skillDocx}`);
    assert.equal(sha256(origDocxPath), origDocxSha, "Original .docx untouched after Skill export");

    // Inspect Skill-exported .docx OOXML too!
    const skillDocxCheck = runPythonInspect([
      "docx",
      "--original",
      origDocxPath,
      "--exported",
      skillDocx,
    ]);
    assert.ok(skillDocxCheck.passed, `Skill exported DOCX OOXML failed: ${JSON.stringify(skillDocxCheck)}`);

    // 5.8 Verify BOTH workspace_url and mobile_sign_url return 410 and render Expired/Destroyed screen!
    const rWs410 = await fetch(`${BASE_URL}/api/v1/workspace/${uploadOut.workspace_token}`);
    const rMob410 = await fetch(`${BASE_URL}/api/v1/sign/${uploadOut.sign_token}`);
    assert.equal(rWs410.status, 410, `Expected 410 for destroyed workspace API, got ${rWs410.status}`);
    assert.equal(rMob410.status, 410, `Expected 410 for destroyed mobile API, got ${rMob410.status}`);

    // Desktop expired screen + screenshot
    await desktopPage.goto(uploadOut.workspace_url, { waitUntil: "networkidle" });
    await desktopPage
      .getByText("本次签署链接已销毁或已过期，原合同与签名数据已从服务器彻底清除")
      .waitFor({ state: "visible", timeout: 5000 });
    await desktopPage.getByText("重新上传新合同").waitFor({ state: "visible", timeout: 5000 });
    await desktopPage.screenshot({
      path: path.join(SCREENSHOT_DIR, "05-destroyed-session.png"),
      fullPage: false,
    });
    console.log("Captured 05-destroyed-session.png");

    // Mobile expired screen
    const mCtxExpired = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const mPageExpired = await mCtxExpired.newPage();
    await mPageExpired.goto(uploadOut.mobile_sign_url, { waitUntil: "networkidle" });
    await mPageExpired
      .getByText("本次签署链接已销毁或已过期，原合同与签名数据已从服务器彻底清除")
      .waitFor({ state: "visible", timeout: 5000 });
    await mCtxExpired.close();
    console.log("Verified BOTH desktop and mobile destroyed/expired 410 screens!");

    results.ac5 = "PASS";
    await desktopCtx.close();

    console.log("\n==========================================");
    console.log("ALL 5 ACCEPTANCE CRITERIA PASSED:", JSON.stringify(results));
    console.log("==========================================");
  } finally {
    await browser.close();
  }
}

runAll().catch((err) => {
  console.error("\n❌ E2E VERIFICATION FAILED:", err);
  process.exit(1);
});
