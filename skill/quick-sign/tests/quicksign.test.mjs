import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import {
  CliError,
  decodeContentDispositionFilename,
  encodeQR,
  parseArgs,
  renderQRText,
  resolveUniqueOutputPath,
  runCli,
} from "../scripts/quicksign.mjs";

// ============================================================================
// Helper: Independent QR bit reader (unmasks matrix & extracts data stream)
// ============================================================================

function readBackQRPayload(qr) {
  const { version, size, mask, modules } = qr;

  // Reconstruct function-module mask independently
  const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));
  for (let i = 0; i < size; i++) {
    isFunc[6][i] = true;
    isFunc[i][6] = true;
  }
  const markFinder = (cr, cc) => {
    for (let dr = -4; dr <= 4; dr++) {
      for (let dc = -4; dc <= 4; dc++) {
        const r = cr + dr;
        const c = cc + dc;
        if (r >= 0 && r < size && c >= 0 && c < size) isFunc[r][c] = true;
      }
    }
  };
  markFinder(3, 3);
  markFinder(3, size - 4);
  markFinder(size - 4, 3);

  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    const last = version * 4 + 10;
    const step = Math.ceil((last - 6) / (numAlign - 1));
    const evenStep = step + (step % 2);
    const pos = [6];
    for (let p = last; pos.length < numAlign; p -= evenStep) pos.splice(1, 0, p);
    for (let i = 0; i < numAlign; i++) {
      for (let j = 0; j < numAlign; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            isFunc[pos[i] + dr][pos[j] + dc] = true;
          }
        }
      }
    }
  }
  isFunc[size - 8][8] = true;
  for (let i = 0; i <= 8; i++) {
    isFunc[8][i] = true;
    isFunc[i][8] = true;
  }
  for (let i = 0; i < 8; i++) isFunc[8][size - 1 - i] = true;
  for (let i = 0; i < 7; i++) isFunc[size - 1 - i][8] = true;
  if (version >= 7) {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 3; j++) {
        isFunc[size - 11 + j][i] = true;
        isFunc[i][size - 11 + j] = true;
      }
    }
  }

  const maskBit = (r, c) => {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  };

  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunc[row][col]) {
          const val = modules[row][col] !== maskBit(row, col);
          bits.push(val ? 1 : 0);
        }
      }
    }
  }

  const codewords = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
    codewords.push(b);
  }
  return codewords;
}

// ============================================================================
// 1. CLI Argument Parsing Tests
// ============================================================================

describe("parseArgs", () => {
  it("parses command, positionals, value flags, equals flags, and boolean flags", () => {
    const parsed = parseArgs([
      "--server",
      "http://localhost:9000",
      "set-fields",
      "ses_123",
      "--token=wst_abc",
      "--json",
      "@fields.json",
      "--patch",
      "--delete-ids",
      "f1,f2",
      "--qr",
    ]);
    assert.equal(parsed.command, "set-fields");
    assert.deepEqual(parsed.positionals, ["ses_123"]);
    assert.equal(parsed.flags.server, "http://localhost:9000");
    assert.equal(parsed.flags.token, "wst_abc");
    assert.equal(parsed.flags.json, "@fields.json");
    assert.equal(parsed.flags.patch, true);
    assert.equal(parsed.flags["delete-ids"], "f1,f2");
    assert.equal(parsed.flags.qr, true);
  });

  it("handles -- terminator and short flags", () => {
    const parsed = parseArgs(["qr", "-h", "--", "--literal-url"]);
    assert.equal(parsed.command, "qr");
    assert.equal(parsed.flags.h, true);
    assert.deepEqual(parsed.positionals, ["--literal-url"]);
  });

  it("throws CliError when a value flag is missing its argument", () => {
    assert.throws(() => parseArgs(["status", "ses_1", "--token"]), (err) => {
      return err instanceof CliError && err.code === "invalid_args";
    });
  });
});

// ============================================================================
// 2. QR Code Encoder & Terminal Renderer Tests
// ============================================================================

describe("QR Code Encoder (ISO/IEC 18004)", () => {
  it("encodes V1 single-block payload and round-trips exact byte-mode data", () => {
    const text = "QuickSign";
    const qr = encodeQR(text, { ecLevel: "M" });
    assert.equal(qr.version, 1);
    assert.equal(qr.size, 21);
    assert.equal(qr.modules.length, 21);
    assert.equal(qr.modules[0].length, 21);

    // Check dark module
    assert.equal(qr.modules[qr.size - 8][8], true);

    // Check top-left 7x7 finder pattern border & center
    for (let i = 0; i < 7; i++) {
      assert.equal(qr.modules[0][i], true);
      assert.equal(qr.modules[6][i], true);
      assert.equal(qr.modules[i][0], true);
      assert.equal(qr.modules[i][6], true);
    }
    assert.equal(qr.modules[3][3], true);
    assert.equal(qr.modules[1][1], false);
    // White separator
    for (let i = 0; i <= 7; i++) {
      assert.equal(qr.modules[7][i], false);
      assert.equal(qr.modules[i][7], false);
    }

    // Check timing patterns
    for (let i = 8; i <= qr.size - 9; i++) {
      assert.equal(qr.modules[6][i], i % 2 === 0);
      assert.equal(qr.modules[i][6], i % 2 === 0);
    }

    // Verify format info bits match ISO 18004 BCH(15,5) ^ 0x5412 in BOTH copies
    const data = (0 << 3) | qr.mask; // M = 0b00
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const expectedFmt = ((data << 10) | rem) ^ 0x5412;

    let copy1 = 0;
    const coords1 = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    for (const [r, c] of coords1) copy1 = (copy1 << 1) | (qr.modules[r][c] ? 1 : 0);
    assert.equal(copy1, expectedFmt);

    let copy2 = 0;
    const coords2 = [
      [qr.size - 1, 8], [qr.size - 2, 8], [qr.size - 3, 8], [qr.size - 4, 8],
      [qr.size - 5, 8], [qr.size - 6, 8], [qr.size - 7, 8],
      [8, qr.size - 8], [8, qr.size - 7], [8, qr.size - 6], [8, qr.size - 5],
      [8, qr.size - 4], [8, qr.size - 3], [8, qr.size - 2], [8, qr.size - 1],
    ];
    for (const [r, c] of coords2) copy2 = (copy2 << 1) | (qr.modules[r][c] ? 1 : 0);
    assert.equal(copy2, expectedFmt);

    // Round-trip extract raw codewords (V1-M has 1 block, so no interleaving)
    const cw = readBackQRPayload(qr);
    const bitStr = cw.map((b) => b.toString(2).padStart(8, "0")).join("");
    const mode = parseInt(bitStr.slice(0, 4), 2);
    const len = parseInt(bitStr.slice(4, 12), 2);
    assert.equal(mode, 0b0100);
    assert.equal(len, text.length);
    const decodedBytes = [];
    for (let i = 0; i < len; i++) {
      decodedBytes.push(parseInt(bitStr.slice(12 + i * 8, 20 + i * 8), 2));
    }
    assert.equal(Buffer.from(decodedBytes).toString("utf8"), text);
  });

  it("handles V7+ version info BCH blocks, V10+ 16-bit lengths, and UTF-8 Chinese URLs", () => {
    const longUrl = "https://quicksign.example.com/s/sgt_" + "x".repeat(120);
    const qr7 = encodeQR(longUrl, { ecLevel: "M" });
    assert.ok(qr7.version >= 7);
    assert.equal(qr7.size, 17 + 4 * qr7.version);

    // Verify both 18-bit version info blocks match BCH(18, 6) mod 0x1F25
    let rem = qr7.version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const expectedVer = (qr7.version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((expectedVer >>> i) & 1) !== 0;
      const a = qr7.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      assert.equal(qr7.modules[a][b], bit);
      assert.equal(qr7.modules[b][a], bit);
    }

    const v10Url = "https://quicksign.example.com/s/sgt_" + "y".repeat(180);
    const qr10 = encodeQR(v10Url, { ecLevel: "M" });
    assert.ok(qr10.version >= 10);
    assert.equal(qr10.size, 17 + 4 * qr10.version);

    const utf8Qr = encodeQR("https://quicksign.app/s/保密协议?p=1", { ecLevel: "L" });
    assert.ok(utf8Qr.version >= 2);
  });

  it("renders crisp Unicode half-block QR with quiet zone in both normal and inverted modes", () => {
    const url = "https://quicksign.example.com/s/sgt_test1234567890";
    const invText = renderQRText(url);
    const lines = invText.split("\n");
    const qr = encodeQR(url, { ecLevel: "M" });
    const expectedWidth = qr.size + 4; // quietZone=2 on each side
    const expectedRows = Math.ceil(expectedWidth / 2);

    assert.equal(lines.length, expectedRows);
    for (const line of lines) {
      assert.equal(line.length, expectedWidth);
      assert.match(line, /^[█▀▄ ]+$/);
      // In inverted mode (default), left & right quiet zone columns are solid █
      assert.equal(line.slice(0, 2), "██");
      assert.equal(line.slice(-2), "██");
    }
    // Top and bottom lines are solid █ quiet zone
    assert.equal(lines[0], "█".repeat(expectedWidth));
    assert.equal(lines[lines.length - 1], "█".repeat(expectedWidth));

    // Non-inverted mode: quiet zone is spaces
    const plainText = renderQRText(url, { invert: false });
    const plainLines = plainText.split("\n");
    assert.equal(plainLines[0], " ".repeat(expectedWidth));
  });
});

// ============================================================================
// 3. RFC 5987 Filename Decoding & Non-Overwrite Safety Tests
// ============================================================================

describe("Filename decoding & non-overwrite safety", () => {
  it("decodes RFC 5987 UTF-8 filename* with higher priority than fallback filename", () => {
    const header =
      "attachment; filename=\"signed.pdf\"; filename*=UTF-8''%E4%BF%9D%E5%AF%86%E5%8D%8F%E8%AE%AE-NDA-%E5%B7%B2%E7%AD%BE%E7%BD%B2.pdf";
    const parsed = decodeContentDispositionFilename(header);
    assert.equal(parsed.isExtended, true);
    assert.equal(parsed.filename, "保密协议-NDA-已签署.pdf");
  });

  it("handles language tags, plain quoted/unquoted filenames, and strips path traversal", () => {
    assert.deepEqual(
      decodeContentDispositionFilename("attachment; filename*=utf-8'zh-CN'%E5%90%88%E5%90%8C.docx"),
      { filename: "合同.docx", isExtended: true }
    );
    assert.deepEqual(
      decodeContentDispositionFilename('attachment; filename="nda-signed.pdf"'),
      { filename: "nda-signed.pdf", isExtended: false }
    );
    assert.deepEqual(
      decodeContentDispositionFilename("attachment; filename*=UTF-8''..%2F..%2Fevil.pdf"),
      { filename: "evil.pdf", isExtended: true }
    );
    assert.deepEqual(
      decodeContentDispositionFilename('attachment; filename*=UTF-8\'\'%ZZinvalid; filename="fallback.pdf"'),
      { filename: "fallback.pdf", isExtended: false }
    );
  });

  it("never overwrites existing files or the original source file", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qs-path-test-"));
    try {
      const orig = path.join(tmpDir, "contract.pdf");
      fs.writeFileSync(orig, "ORIGINAL");

      // If filename collides with source file itself
      const p1 = resolveUniqueOutputPath(tmpDir, "contract.pdf", orig);
      assert.equal(p1, path.join(tmpDir, "contract-2.pdf"));

      // Normal signed filename
      const signed1 = resolveUniqueOutputPath(tmpDir, "contract-已签署.pdf", orig);
      assert.equal(signed1, path.join(tmpDir, "contract-已签署.pdf"));
      fs.writeFileSync(signed1, "SIGNED-1");

      // Second export must get -2
      const signed2 = resolveUniqueOutputPath(tmpDir, "contract-已签署.pdf", orig);
      assert.equal(signed2, path.join(tmpDir, "contract-已签署-2.pdf"));
      fs.writeFileSync(signed2, "SIGNED-2");

      // Third export must get -3
      const signed3 = resolveUniqueOutputPath(tmpDir, "contract-已签署.pdf", orig);
      assert.equal(signed3, path.join(tmpDir, "contract-已签署-3.pdf"));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// ============================================================================
// 4. Mock HTTP Server End-to-End CLI Tests
// ============================================================================

describe("QuickSign CLI end-to-end against mock HTTP server", () => {
  let server;
  let baseUrl;
  let tmpRoot;

  // In-memory mock session state
  const state = {
    sessions: new Map(),
    requests: [],
  };

  function runCaptured(argv, env = {}) {
    const out = [];
    const err = [];
    return runCli(argv, {
      env: { ...process.env, ...env },
      stdout: (s) => out.push(String(s)),
      stderr: (s) => err.push(String(s)),
    }).then((code) => ({
      code,
      stdout: out.join("\n"),
      stderr: err.join("\n"),
    }));
  }

  before(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "qs-cli-e2e-"));

    server = http.createServer(async (req, res) => {
      const urlObj = new URL(req.url, "http://127.0.0.1");
      const pathname = urlObj.pathname;
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const rawBody = Buffer.concat(chunks);

      state.requests.push({
        method: req.method,
        path: pathname,
        auth: req.headers.authorization || "",
        bodyText: rawBody.toString("utf8"),
      });

      const sendJson = (status, obj) => {
        res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(obj));
      };

      // POST /api/v1/sessions
      if (req.method === "POST" && pathname === "/api/v1/sessions") {
        const bodyStr = rawBody.toString("utf8");
        if (bodyStr.includes("encrypted.pdf")) {
          return sendJson(400, {
            error: "encrypted_pdf",
            message: "该 PDF 受密码保护，请先解除密码后再上传",
          });
        }
        const isPdf = bodyStr.includes(".pdf");
        const sid = isPdf ? "ses_pdf_001" : "ses_docx_001";
        const wst = isPdf ? "wst_pdf_secret" : "wst_docx_secret";
        const sgt = isPdf ? "sgt_pdf_sign" : "sgt_docx_sign";
        const fileName = isPdf ? "nda.pdf" : "保密协议-NDA.docx";

        const sess = {
          session_id: sid,
          file_name: fileName,
          source_format: isPdf ? "pdf" : "docx",
          exportable_formats: isPdf ? ["pdf"] : ["pdf", "docx"],
          page_count: 2,
          created_at: "2026-12-07T12:00:00Z",
          expires_at: "2026-12-08T12:00:00Z",
          workspace_token: wst,
          sign_token: sgt,
          workspace_url: `${baseUrl}/w/${wst}`,
          mobile_sign_url: `${baseUrl}/s/${sgt}`,
          signing_status: "signed",
          slots: {
            "1": { signed: true, updated_at: "2026-12-07T12:15:00Z", width: 400, height: 150 },
            "2": { signed: false, updated_at: null, width: null, height: null },
          },
          fields: [],
          destroyed: false,
        };
        state.sessions.set(sid, sess);
        return sendJson(201, {
          session_id: sess.session_id,
          file_name: sess.file_name,
          source_format: sess.source_format,
          exportable_formats: sess.exportable_formats,
          page_count: sess.page_count,
          created_at: sess.created_at,
          expires_at: sess.expires_at,
          workspace_token: sess.workspace_token,
          sign_token: sess.sign_token,
          workspace_url: sess.workspace_url,
          mobile_sign_url: sess.mobile_sign_url,
        });
      }

      // Session-scoped endpoints: /api/v1/sessions/:sid...
      const match = pathname.match(/^\/api\/v1\/sessions\/([^/]+)(\/.*)?$/);
      if (match) {
        const sid = decodeURIComponent(match[1]);
        const sub = match[2] || "";
        const sess = state.sessions.get(sid);

        if (!sess || sess.destroyed) {
          return sendJson(410, {
            error: "session_expired_or_destroyed",
            message: "本次签署链接已销毁或已过期，原合同与签名数据已从服务器彻底清除",
          });
        }

        const auth = req.headers.authorization || "";
        if (auth !== `Bearer ${sess.workspace_token}`) {
          return sendJson(403, {
            error: "forbidden",
            message: "无权访问该工作台接口",
          });
        }

        if (req.method === "GET" && sub === "") {
          return sendJson(200, {
            session_id: sess.session_id,
            file_name: sess.file_name,
            source_format: sess.source_format,
            exportable_formats: sess.exportable_formats,
            page_count: sess.page_count,
            expires_at: sess.expires_at,
            workspace_url: sess.workspace_url,
            mobile_sign_url: sess.mobile_sign_url,
            signing_status: sess.signing_status,
            slots: sess.slots,
            fields: sess.fields,
          });
        }

        if (req.method === "GET" && sub === "/pages") {
          return sendJson(200, {
            pages: [
              {
                page: 1,
                width_pt: 595.28,
                height_pt: 841.89,
                image_url: `/api/v1/sessions/${sid}/pages/1/image`,
                text_blocks: [
                  { text: "Effective Date: ____________", x: 0.12, y: 0.18, width: 0.35, height: 0.022 },
                ],
              },
              {
                page: 2,
                width_pt: 595.28,
                height_pt: 841.89,
                image_url: `/api/v1/sessions/${sid}/pages/2/image`,
                text_blocks: [
                  { text: "甲方（盖章）：", x: 0.12, y: 0.72, width: 0.2, height: 0.022 },
                  { text: "乙方（签字）：", x: 0.54, y: 0.72, width: 0.2, height: 0.022 },
                ],
              },
            ],
          });
        }

        const pageImgMatch = sub.match(/^\/pages\/(\d+)\/image$/);
        if (req.method === "GET" && pageImgMatch) {
          // Fake 1x1 PNG bytes
          const pngStub = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
          res.writeHead(200, { "Content-Type": "image/png" });
          return res.end(pngStub);
        }

        if ((req.method === "PUT" || req.method === "PATCH") && sub === "/fields") {
          const body = JSON.parse(rawBody.toString("utf8"));
          if (req.method === "PUT") {
            sess.fields = body.fields || [];
          } else {
            const byId = new Map(sess.fields.map((f) => [f.id, f]));
            for (const delId of body.delete_ids || []) byId.delete(delId);
            for (const f of body.fields || []) byId.set(f.id, f);
            sess.fields = Array.from(byId.values());
          }
          // Notice: sess.slots is NEVER erased!
          return sendJson(200, {
            session_id: sess.session_id,
            fields: sess.fields,
            slots: sess.slots,
          });
        }

        if (req.method === "POST" && sub === "/export") {
          const body = JSON.parse(rawBody.toString("utf8"));
          const fmt = body.format;
          if (sess.source_format === "pdf" && fmt === "docx") {
            return sendJson(400, {
              error: "format_not_supported_for_pdf_source",
              message: "PDF 原件仅支持导出 PDF 格式",
            });
          }
          const stem = path.parse(sess.file_name).name;
          const utf8Name = encodeURIComponent(`${stem}-已签署.${fmt}`);
          res.writeHead(200, {
            "Content-Type": fmt === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "Content-Disposition": `attachment; filename="signed.${fmt}"; filename*=UTF-8''${utf8Name}`,
          });
          return res.end(Buffer.from(`SIGNED_${fmt.toUpperCase()}_CONTENT`));
        }

        if (req.method === "DELETE" && sub === "") {
          sess.destroyed = true;
          return sendJson(200, { destroyed: true, session_id: sid });
        }
      }

      sendJson(404, { error: "not_found", message: "Not found" });
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("runs full upload -> set-fields (PUT & PATCH) -> status -> export --destroy -> 410 flow", async () => {
    const srcDocx = path.join(tmpRoot, "保密协议-NDA.docx");
    fs.writeFileSync(srcDocx, "ORIGINAL_DOCX_BYTES");
    const cacheDir = path.join(tmpRoot, "cache-docx");

    // 1. upload
    const up = await runCaptured(
      ["upload", srcDocx, "--cache-dir", cacheDir],
      { QUICKSIGN_API_URL: baseUrl }
    );
    assert.equal(up.code, 0, up.stderr);
    const upData = JSON.parse(up.stdout);
    assert.equal(upData.session_id, "ses_docx_001");
    assert.equal(upData.source_format, "docx");
    assert.deepEqual(upData.exportable_formats, ["pdf", "docx"]);
    assert.equal(upData.pages.length, 2);
    assert.equal(fs.existsSync(upData.pages[0].local_image_path), true);
    assert.equal(fs.existsSync(upData.pages[1].local_image_path), true);
    assert.equal(upData.pages[1].text_blocks[1].text, "乙方（签字）：");

    // 2. set-fields (PUT with @file + --qr without --mobile-url -> auto-fetches mobile_sign_url)
    const fieldsFile = path.join(tmpRoot, "fields.json");
    fs.writeFileSync(
      fieldsFile,
      JSON.stringify({
        fields: [
          { id: "fld_sig_1", type: "signature", slot: 1, page: 2, x: 0.66, y: 0.7, width: 0.22, height: 0.06 },
          { id: "fld_date_1", type: "date", page: 1, x: 0.26, y: 0.18, width: 0.18, height: 0.025, value: "2026-12-07" },
        ],
      })
    );
    const putRes = await runCaptured([
      "--server",
      baseUrl,
      "set-fields",
      upData.session_id,
      "--token",
      upData.workspace_token,
      "--json",
      `@${fieldsFile}`,
      "--qr",
    ]);
    assert.equal(putRes.code, 0, putRes.stderr);
    assert.match(putRes.stdout, /fld_sig_1/);
    assert.match(putRes.stdout, /手机扫码签字:/);
    assert.match(putRes.stdout, /████/);

    // 3. set-fields --patch (add address, delete date, verify slots preserved!)
    const patchRes = await runCaptured([
      "--server",
      baseUrl,
      "set-fields",
      upData.session_id,
      "--token",
      upData.workspace_token,
      "--patch",
      "--json",
      JSON.stringify([{ id: "fld_addr", type: "text", page: 2, x: 0.66, y: 0.8, width: 0.24, height: 0.025, value: "Shanghai" }]),
      "--delete-ids",
      "fld_date_1",
    ]);
    assert.equal(patchRes.code, 0, patchRes.stderr);
    const patchData = JSON.parse(patchRes.stdout);
    assert.deepEqual(
      patchData.fields.map((f) => f.id).sort(),
      ["fld_addr", "fld_sig_1"]
    );
    assert.equal(patchData.slots["1"].signed, true);

    // 4. status
    const stRes = await runCaptured([
      "--server",
      baseUrl,
      "status",
      upData.session_id,
      "--token",
      upData.workspace_token,
    ]);
    assert.equal(stRes.code, 0, stRes.stderr);
    const stData = JSON.parse(stRes.stdout);
    assert.equal(stData.signing_status, "signed");
    assert.equal(stData.slots["1"].signed, true);
    assert.equal(stData.fields_count, 2);

    // 5. export pdf,docx WITHOUT destroying first, then export again WITH --destroy to verify non-overwrite + destroy
    const exp1 = await runCaptured([
      "--server",
      baseUrl,
      "export",
      upData.session_id,
      "--token",
      upData.workspace_token,
      "--format",
      "pdf,docx",
      "--out-dir",
      tmpRoot,
      "--source-file",
      srcDocx,
    ]);
    assert.equal(exp1.code, 0, exp1.stderr);
    const exp1Data = JSON.parse(exp1.stdout);
    assert.equal(exp1Data.destroyed, false);
    assert.equal(exp1Data.exported.length, 2);
    assert.equal(path.basename(exp1Data.exported[0].path), "保密协议-NDA-已签署.pdf");
    assert.equal(path.basename(exp1Data.exported[1].path), "保密协议-NDA-已签署.docx");

    const exp2 = await runCaptured([
      "--server",
      baseUrl,
      "export",
      upData.session_id,
      "--token",
      upData.workspace_token,
      "--format",
      "pdf",
      "--out-dir",
      tmpRoot,
      "--source-file",
      srcDocx,
      "--destroy",
    ]);
    assert.equal(exp2.code, 0, exp2.stderr);
    const exp2Data = JSON.parse(exp2.stdout);
    assert.equal(exp2Data.destroyed, true);
    // Must not overwrite the first exported PDF
    assert.equal(path.basename(exp2Data.exported[0].path), "保密协议-NDA-已签署-2.pdf");
    // Original source file must remain completely untouched
    assert.equal(fs.readFileSync(srcDocx, "utf8"), "ORIGINAL_DOCX_BYTES");

    // 6. Post-destroy status must return 410 error JSON on stderr
    const afterDestroy = await runCaptured([
      "--server",
      baseUrl,
      "status",
      upData.session_id,
      "--token",
      upData.workspace_token,
    ]);
    assert.equal(afterDestroy.code, 1);
    const errObj = JSON.parse(afterDestroy.stderr);
    assert.equal(errObj.status, 410);
    assert.equal(errObj.error, "session_expired_or_destroyed");
  });

  it("handles 400 (encrypted PDF & pdf->docx export), 403 (wrong token), and preserves session on failed export --destroy", async () => {
    // 400 on encrypted PDF upload
    const encPdf = path.join(tmpRoot, "encrypted.pdf");
    fs.writeFileSync(encPdf, "FAKE_ENCRYPTED");
    const encRes = await runCaptured(["--server", baseUrl, "upload", encPdf]);
    assert.equal(encRes.code, 1);
    const encErr = JSON.parse(encRes.stderr);
    assert.equal(encErr.status, 400);
    assert.equal(encErr.error, "encrypted_pdf");

    // Upload valid PDF
    const okPdf = path.join(tmpRoot, "nda.pdf");
    fs.writeFileSync(okPdf, "FAKE_PDF");
    const upPdf = await runCaptured(["--server", baseUrl, "upload", okPdf, "--cache-dir", path.join(tmpRoot, "cache-pdf")]);
    assert.equal(upPdf.code, 0, upPdf.stderr);
    const pdfSession = JSON.parse(upPdf.stdout);

    // 403 when calling status with sign_token instead of workspace_token
    const forbidden = await runCaptured([
      "--server",
      baseUrl,
      "status",
      pdfSession.session_id,
      "--token",
      pdfSession.sign_token,
    ]);
    assert.equal(forbidden.code, 1);
    const forbErr = JSON.parse(forbidden.stderr);
    assert.equal(forbErr.status, 403);
    assert.equal(forbErr.error, "forbidden");

    // 400 when requesting docx export for PDF source — MUST NOT destroy session even with --destroy
    const badExport = await runCaptured([
      "--server",
      baseUrl,
      "export",
      pdfSession.session_id,
      "--token",
      pdfSession.workspace_token,
      "--format",
      "docx",
      "--out-dir",
      tmpRoot,
      "--destroy",
    ]);
    assert.equal(badExport.code, 1);
    const badExportErr = JSON.parse(badExport.stderr);
    assert.equal(badExportErr.status, 400);
    assert.equal(badExportErr.error, "format_not_supported_for_pdf_source");

    // Session must still be alive (200)
    const stillAlive = await runCaptured([
      "--server",
      baseUrl,
      "status",
      pdfSession.session_id,
      "--token",
      pdfSession.workspace_token,
    ]);
    assert.equal(stillAlive.code, 0, stillAlive.stderr);

    // Explicit destroy subcommand works cleanly
    const delRes = await runCaptured([
      "--server",
      baseUrl,
      "destroy",
      pdfSession.session_id,
      "--token",
      pdfSession.workspace_token,
    ]);
    assert.equal(delRes.code, 0, delRes.stderr);
    assert.equal(JSON.parse(delRes.stdout).destroyed, true);
  });

  it("supports standalone qr subcommand and --help", async () => {
    const qrRes = await runCaptured(["qr", "https://quicksign.app/s/sgt_demo"]);
    assert.equal(qrRes.code, 0);
    assert.match(qrRes.stdout, /████/);

    const helpRes = await runCaptured(["--help"]);
    assert.equal(helpRes.code, 0);
    assert.match(helpRes.stdout, /QuickSign CLI/);
  });
});
