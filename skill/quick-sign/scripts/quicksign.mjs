#!/usr/bin/env node
/**
 * QuickSign Agent Skill CLI (Node.js 20+ ESM, zero external dependencies).
 *
 * Subcommands:
 *   upload <file_path> [--cache-dir <dir>] [--qr]
 *   set-fields <session_id> --token <wst> --json <json_or_@file> [--patch] [--delete-ids id1,id2] [--qr] [--mobile-url <url>]
 *   status <session_id> --token <wst>
 *   export <session_id> --token <wst> --format pdf[,docx] --out-dir <dir> [--source-file <path>] [--save-slot 1|2] [--save-name <label>] [--destroy]
 *   destroy <session_id> --token <wst>
 *   signatures <list|save|import|apply|default|delete> ...  (alias: sig)
 *   profile <get|set|clear> ...
 *   qr <url> [--ec L|M|Q|H] [--no-invert]
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CLI_VERSION = "1.1.0";
const DEFAULT_SERVER = "http://127.0.0.1:8000";

// ============================================================================
// Pure-JS ISO/IEC 18004 QR Code Model 2 Encoder (Byte Mode, Versions 1..20)
// ============================================================================

const ECC_LEVEL_INDEX = { L: 0, M: 1, Q: 2, H: 3 };
// ISO/IEC 18004 format indicator bits: L=01, M=00, Q=11, H=10
const ECC_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };

// ISO/IEC 18004 Table 9: [L, M, Q, H] EC codewords per block for Versions 1..20
const ECC_CODEWORDS_PER_BLOCK = [
  null,
  [7, 10, 13, 17],   // V1
  [10, 16, 22, 28],  // V2
  [15, 26, 18, 22],  // V3
  [20, 18, 26, 16],  // V4
  [26, 24, 18, 22],  // V5
  [18, 16, 24, 28],  // V6
  [20, 18, 18, 26],  // V7
  [24, 22, 22, 26],  // V8
  [30, 22, 20, 24],  // V9
  [18, 26, 24, 28],  // V10
  [20, 30, 28, 24],  // V11
  [24, 22, 26, 28],  // V12
  [26, 22, 24, 22],  // V13
  [30, 24, 20, 24],  // V14
  [22, 24, 30, 24],  // V15
  [24, 28, 24, 30],  // V16
  [28, 28, 28, 28],  // V17
  [30, 26, 28, 28],  // V18
  [28, 26, 26, 26],  // V19
  [28, 26, 30, 28],  // V20
];

// ISO/IEC 18004 Table 9: [L, M, Q, H] total number of EC blocks for Versions 1..20
const NUM_ERROR_CORRECTION_BLOCKS = [
  null,
  [1, 1, 1, 1],      // V1
  [1, 1, 1, 1],      // V2
  [1, 1, 2, 2],      // V3
  [1, 2, 2, 4],      // V4
  [1, 2, 4, 4],      // V5
  [2, 4, 4, 4],      // V6
  [2, 4, 6, 5],      // V7
  [2, 4, 6, 6],      // V8
  [2, 5, 8, 8],      // V9
  [4, 5, 8, 8],      // V10
  [4, 5, 8, 11],     // V11
  [4, 8, 10, 11],    // V12
  [4, 9, 12, 16],    // V13
  [4, 9, 16, 16],    // V14
  [6, 10, 12, 18],   // V15
  [6, 10, 17, 16],   // V16
  [6, 11, 16, 19],   // V17
  [6, 13, 18, 21],   // V18
  [7, 14, 21, 25],   // V19
  [8, 16, 20, 25],   // V20
];

// GF(256) multiplication with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
function gfMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsComputeDivisor(degree) {
  // Computes generator polynomial coefficients (excluding leading x^degree term)
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < degree) {
        result[j] ^= result[j + 1];
      }
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function rsComputeRemainder(data, divisor) {
  const result = new Uint8Array(divisor.length);
  for (const b of data) {
    const factor = b ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < divisor.length; i++) {
      result[i] ^= gfMultiply(divisor[i], factor);
    }
  }
  return result;
}

function getAlignmentPatternPositions(version) {
  if (version === 1) return [];
  const numAlign = Math.floor(version / 7) + 2;
  const last = version * 4 + 10;
  const step = Math.ceil((last - 6) / (numAlign - 1));
  const evenStep = step + (step % 2);
  const result = [6];
  for (let pos = last; result.length < numAlign; pos -= evenStep) {
    result.splice(1, 0, pos);
  }
  return result;
}

function getNumRawDataModules(version) {
  const size = version * 4 + 17;
  let result = size * size;
  result -= 3 * 64; // 3 finder patterns + separators
  result -= 2 * (size - 16); // timing patterns
  result -= 31; // format info + dark module
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (numAlign * numAlign - 3) * 25;
    result += (numAlign - 2) * 10; // overlap between alignment and timing patterns
  }
  if (version >= 7) {
    result -= 36; // two 3x6 version info blocks
  }
  return result;
}

function getNumDataCodewords(version, ecLevel) {
  const ecIdx = ECC_LEVEL_INDEX[ecLevel];
  const totalCodewords = Math.floor(getNumRawDataModules(version) / 8);
  return totalCodewords - ECC_CODEWORDS_PER_BLOCK[version][ecIdx] * NUM_ERROR_CORRECTION_BLOCKS[version][ecIdx];
}

function selectVersion(byteLength, ecLevel) {
  for (let v = 1; v <= 20; v++) {
    const ccBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + ccBits + byteLength * 8;
    const capacityBits = getNumDataCodewords(v, ecLevel) * 8;
    if (neededBits <= capacityBits) {
      return v;
    }
  }
  throw new Error(`Input too long (${byteLength} bytes) for QR Version 1-20 at EC level ${ecLevel}`);
}

function appendBits(bitBuf, value, length) {
  for (let i = length - 1; i >= 0; i--) {
    bitBuf.push((value >>> i) & 1);
  }
}

function buildDataCodewords(bytes, version, ecLevel) {
  const dataCapacity = getNumDataCodewords(version, ecLevel);
  const capacityBits = dataCapacity * 8;
  const bits = [];

  // Mode indicator: Byte mode = 0100
  appendBits(bits, 0b0100, 4);
  // Character count indicator: 8 bits for V1-9, 16 bits for V10-26
  appendBits(bits, bytes.length, version <= 9 ? 8 : 16);
  // UTF-8 payload bytes
  for (const b of bytes) {
    appendBits(bits, b, 8);
  }
  // Terminator (up to 4 zero bits)
  const termLen = Math.min(4, capacityBits - bits.length);
  appendBits(bits, 0, termLen);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }
  // Pad codewords 0xEC, 0x11 alternating
  let padByte = 0xec;
  while (bits.length < capacityBits) {
    appendBits(bits, padByte, 8);
    padByte = padByte === 0xec ? 0x11 : 0xec;
  }

  const codewords = new Uint8Array(dataCapacity);
  for (let i = 0; i < dataCapacity; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | bits[i * 8 + b];
    }
    codewords[i] = val;
  }
  return codewords;
}

function interleaveWithEcc(dataCodewords, version, ecLevel) {
  const ecIdx = ECC_LEVEL_INDEX[ecLevel];
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[version][ecIdx];
  const ecPerBlock = ECC_CODEWORDS_PER_BLOCK[version][ecIdx];
  const totalCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (totalCodewords % numBlocks);
  const shortBlockLen = Math.floor(totalCodewords / numBlocks);

  const divisor = rsComputeDivisor(ecPerBlock);
  const dataBlocks = [];
  const eccBlocks = [];

  let offset = 0;
  for (let i = 0; i < numBlocks; i++) {
    const dataLen = shortBlockLen - ecPerBlock + (i < numShortBlocks ? 0 : 1);
    const blockData = dataCodewords.subarray(offset, offset + dataLen);
    offset += dataLen;
    dataBlocks.push(blockData);
    eccBlocks.push(rsComputeRemainder(blockData, divisor));
  }

  const result = new Uint8Array(totalCodewords);
  let idx = 0;
  const maxDataLen = shortBlockLen - ecPerBlock + (numShortBlocks < numBlocks ? 1 : 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < numBlocks; b++) {
      if (i < dataBlocks[b].length) {
        result[idx++] = dataBlocks[b][i];
      }
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (let b = 0; b < numBlocks; b++) {
      result[idx++] = eccBlocks[b][i];
    }
  }
  return result;
}

function drawFunctionPatterns(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const isFunction = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFunctionModule = (r, c, isDark) => {
    modules[r][c] = isDark;
    isFunction[r][c] = true;
  };

  // Timing patterns
  for (let i = 0; i < size; i++) {
    setFunctionModule(6, i, i % 2 === 0);
    setFunctionModule(i, 6, i % 2 === 0);
  }

  // Finder patterns + 1-module separators
  const drawFinder = (centerR, centerC) => {
    for (let dr = -4; dr <= 4; dr++) {
      for (let dc = -4; dc <= 4; dc++) {
        const r = centerR + dr;
        const c = centerC + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dr), Math.abs(dc));
        setFunctionModule(r, c, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(3, 3);
  drawFinder(3, size - 4);
  drawFinder(size - 4, 3);

  // Alignment patterns
  const alignPos = getAlignmentPatternPositions(version);
  const numAlign = alignPos.length;
  for (let i = 0; i < numAlign; i++) {
    for (let j = 0; j < numAlign; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === numAlign - 1) ||
        (i === numAlign - 1 && j === 0)
      ) {
        continue;
      }
      const cr = alignPos[i];
      const cc = alignPos[j];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunctionModule(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Dark module
  setFunctionModule(size - 8, 8, true);

  // Reserve format info modules (actual values written during mask evaluation)
  for (let i = 0; i <= 5; i++) setFunctionModule(8, i, false);
  setFunctionModule(8, 7, false);
  setFunctionModule(8, 8, false);
  setFunctionModule(7, 8, false);
  for (let i = 0; i <= 5; i++) setFunctionModule(i, 8, false);
  for (let i = 0; i < 8; i++) setFunctionModule(8, size - 1 - i, false);
  for (let i = 0; i < 7; i++) setFunctionModule(size - 1 - i, 8, false);

  // Version information (for version >= 7): 18-bit BCH(18, 6) mod 0x1F25
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    }
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunctionModule(a, b, dark);
      setFunctionModule(b, a, dark);
    }
  }

  return { size, modules, isFunction };
}

function drawCodewords(modules, isFunction, allCodewords) {
  const size = modules.length;
  const totalBits = allCodewords.length * 8;
  let bitIdx = 0;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip vertical timing pattern
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (!isFunction[row][col]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((allCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0;
            bitIdx++;
          }
          modules[row][col] = dark;
        }
      }
    }
  }
}

function applyMask(baseModules, isFunction, mask) {
  const size = baseModules.length;
  const result = baseModules.map((row) => row.slice());
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (isFunction[r][c]) continue;
      let invert = false;
      switch (mask) {
        case 0: invert = (r + c) % 2 === 0; break;
        case 1: invert = r % 2 === 0; break;
        case 2: invert = c % 3 === 0; break;
        case 3: invert = (r + c) % 3 === 0; break;
        case 4: invert = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; break;
        case 5: invert = ((r * c) % 2) + ((r * c) % 3) === 0; break;
        case 6: invert = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0; break;
        case 7: invert = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0; break;
      }
      if (invert) result[r][c] = !result[r][c];
    }
  }
  return result;
}

function drawFormatBits(modules, ecLevel, mask) {
  const size = modules.length;
  const data = (ECC_FORMAT_BITS[ecLevel] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  const getBit = (idx) => ((bits >>> idx) & 1) !== 0;

  // ISO/IEC 18004 Figure 25:
  // Around top-left finder: bit 14 at (8,0) .. bit 7 at (8,8), bit 6 at (7,8) .. bit 0 at (0,8)
  for (let i = 0; i <= 5; i++) modules[8][i] = getBit(14 - i);
  modules[8][7] = getBit(8);
  modules[8][8] = getBit(7);
  modules[7][8] = getBit(6);
  for (let i = 0; i <= 5; i++) modules[5 - i][8] = getBit(5 - i);

  // Bottom-left vertical: bit 14 at (size-1, 8) .. bit 8 at (size-7, 8)
  for (let i = 0; i < 7; i++) modules[size - 1 - i][8] = getBit(14 - i);
  // Top-right horizontal: bit 7 at (8, size-8) .. bit 0 at (8, size-1)
  for (let i = 0; i < 8; i++) modules[8][size - 8 + i] = getBit(7 - i);
}

function computePenaltyScore(modules) {
  const size = modules.length;
  let penalty = 0;

  // Helper to evaluate finder-like pattern (1:1:3:1:1 with 4 light on either side)
  const checkLine = (getColor) => {
    let runColor = false;
    let runLen = 0;
    const runHistory = [0, 0, 0, 0, 0, 0, 0];

    const pushRun = (len) => {
      runHistory.pop();
      runHistory.unshift(len);
    };

    const countFinderPattern = () => {
      const n = runHistory[1];
      if (n <= 0) return 0;
      const core =
        runHistory[2] === n &&
        runHistory[3] === 3 * n &&
        runHistory[4] === n &&
        runHistory[5] === n;
      if (!core) return 0;
      let count = 0;
      if (runHistory[0] >= 4 * n && runHistory[6] >= n) count++;
      if (runHistory[6] >= 4 * n && runHistory[0] >= n) count++;
      return count;
    };

    // Start with virtual light border for Rule 3
    for (let i = 0; i < size; i++) {
      const color = getColor(i);
      if (i === 0) {
        runColor = color;
        runLen = 1;
      } else if (color === runColor) {
        runLen++;
        if (runLen === 5) penalty += 3;
        else if (runLen > 5) penalty += 1;
      } else {
        pushRun(runLen);
        if (!runColor) {
          // Completed a light run
          penalty += countFinderPattern() * 40;
        }
        runColor = color;
        runLen = 1;
      }
    }
    pushRun(runLen);
    if (!runColor) {
      penalty += countFinderPattern() * 40;
    } else {
      pushRun(0);
      penalty += countFinderPattern() * 40;
    }
  };

  // Rule 1 & Rule 3 across rows and columns
  for (let r = 0; r < size; r++) {
    checkLine((c) => modules[r][c]);
  }
  for (let c = 0; c < size; c++) {
    checkLine((r) => modules[r][c]);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r][c];
      if (
        color === modules[r][c + 1] &&
        color === modules[r + 1][c] &&
        color === modules[r + 1][c + 1]
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 4: Balance of dark modules
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

/**
 * Encode text into a QR Code matrix.
 * @param {string} text - UTF-8 string to encode
 * @param {{ ecLevel?: 'L'|'M'|'Q'|'H' }} [options]
 * @returns {{ version: number, ecLevel: string, mask: number, size: number, modules: boolean[][] }}
 */
export function encodeQR(text, options = {}) {
  const ecLevel = (options.ecLevel || "M").toUpperCase();
  if (!(ecLevel in ECC_LEVEL_INDEX)) {
    throw new Error(`Invalid EC level "${ecLevel}". Expected one of L, M, Q, H.`);
  }
  const bytes = Buffer.from(String(text), "utf8");
  const version = selectVersion(bytes.length, ecLevel);
  const dataCodewords = buildDataCodewords(bytes, version, ecLevel);
  const allCodewords = interleaveWithEcc(dataCodewords, version, ecLevel);

  const { size, modules: baseModules, isFunction } = drawFunctionPatterns(version);
  drawCodewords(baseModules, isFunction, allCodewords);

  let bestMask = 0;
  let bestModules = null;
  let bestPenalty = Infinity;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = applyMask(baseModules, isFunction, mask);
    drawFormatBits(candidate, ecLevel, mask);
    const penalty = computePenaltyScore(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  return { version, ecLevel, mask: bestMask, size, modules: bestModules };
}

/**
 * Render a QR code using Unicode half-block characters (▀, ▄, █, space) with quiet zone.
 *
 * By default `invert = true`, which renders LIGHT modules (including the quiet zone) as
 * foreground `█` and DARK modules as background ` `. This has two major advantages:
 * 1) On dark-mode terminals, it draws a genuine black-on-white QR code.
 * 2) Every line starts and ends with `█`, so Markdown renderers / editors never strip
 *    trailing whitespace from the quiet zone.
 *
 * @param {string} text
 * @param {{ ecLevel?: 'L'|'M'|'Q'|'H', quietZone?: number, invert?: boolean }} [options]
 * @returns {string}
 */
export function renderQRText(text, options = {}) {
  const quietZone = options.quietZone ?? 2;
  const invert = options.invert ?? true;
  const qr = encodeQR(text, { ecLevel: options.ecLevel || "M" });
  const size = qr.size;
  const total = size + quietZone * 2;

  const isForeground = (r, c) => {
    const inBounds = r >= quietZone && r < quietZone + size && c >= quietZone && c < quietZone + size;
    const isDark = inBounds ? qr.modules[r - quietZone][c - quietZone] : false;
    return invert ? !isDark : isDark;
  };

  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let line = "";
    for (let c = 0; c < total; c++) {
      const top = isForeground(r, c);
      const bottom = r + 1 < total ? isForeground(r + 1, c) : invert;
      if (top && bottom) line += "█";
      else if (top && !bottom) line += "▀";
      else if (!top && bottom) line += "▄";
      else line += " ";
    }
    lines.push(line);
  }
  return lines.join("\n");
}

// ============================================================================
// Filename Decoding & Non-Overwrite Path Safety
// ============================================================================

function sanitizeFilename(name) {
  // Prevent directory traversal and strip control chars
  const base = path.basename(String(name).replace(/\\/g, "/")).replace(/[\x00-\x1f\x7f]/g, "").trim();
  return base && base !== "." && base !== ".." ? base : null;
}

/**
 * Parse Content-Disposition header with RFC 5987 UTF-8 `filename*` priority.
 * @param {string | null | undefined} header
 * @returns {{ filename: string | null, isExtended: boolean }}
 */
export function decodeContentDispositionFilename(header) {
  if (!header || typeof header !== "string") {
    return { filename: null, isExtended: false };
  }

  // 1. Prefer RFC 5987 extended parameter: filename*=charset'lang'encoded-value
  const extMatch = header.match(/filename\*\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);
  if (extMatch) {
    const rawExt = (extMatch[1] || extMatch[2] || "").trim();
    const parts = rawExt.split("'");
    if (parts.length >= 3) {
      const encoded = parts.slice(2).join("'");
      try {
        const decoded = decodeURIComponent(encoded);
        const safe = sanitizeFilename(decoded);
        if (safe) return { filename: safe, isExtended: true };
      } catch {
        // Fall through to plain filename
      }
    }
  }

  // 2. Fallback to plain filename="..." or filename=...
  const quotedMatch = header.match(/filename\s*=\s*"((?:\\.|[^"\\])*)"/i);
  if (quotedMatch) {
    const unescaped = quotedMatch[1].replace(/\\(.)/g, "$1");
    const safe = sanitizeFilename(unescaped);
    if (safe) return { filename: safe, isExtended: false };
  }

  const unquotedMatch = header.match(/filename\s*=\s*([^;\s]+)/i);
  if (unquotedMatch) {
    const safe = sanitizeFilename(unquotedMatch[1]);
    if (safe) return { filename: safe, isExtended: false };
  }

  return { filename: null, isExtended: false };
}

/**
 * Resolve a safe non-overwriting output path inside `outDir`.
 * Never overwrites an existing file and never equals `sourceFile`.
 * @param {string} outDir
 * @param {string} fileName
 * @param {string | null | undefined} [sourceFile]
 * @returns {string}
 */
export function resolveUniqueOutputPath(outDir, fileName, sourceFile = null) {
  const safeName = sanitizeFilename(fileName) || "signed-output";
  const resolvedDir = path.resolve(outDir);
  const resolvedSource = sourceFile ? path.resolve(sourceFile) : null;

  const ext = path.extname(safeName);
  const stem = ext ? safeName.slice(0, -ext.length) : safeName;

  let candidate = path.join(resolvedDir, safeName);
  let counter = 2;
  while (
    fs.existsSync(candidate) ||
    (resolvedSource && path.resolve(candidate) === resolvedSource)
  ) {
    candidate = path.join(resolvedDir, `${stem}-${counter}${ext}`);
    counter++;
  }
  return candidate;
}

// ============================================================================
// CLI Argument Parser
// ============================================================================

const BOOLEAN_FLAGS = new Set([
  "patch",
  "qr",
  "destroy",
  "no-invert",
  "default",
  "force",
  "help",
  "h",
  "version",
  "v",
]);

/**
 * Parse CLI argv (without node & script path).
 * @param {string[]} argv
 * @returns {{ command: string | null, positionals: string[], flags: Record<string, string | boolean> }}
 */
export function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (afterDoubleDash) {
      positionals.push(arg);
      continue;
    }
    if (arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (arg.startsWith("--") && arg.length > 2) {
      const eqIdx = arg.indexOf("=");
      if (eqIdx !== -1) {
        const key = arg.slice(2, eqIdx);
        const val = arg.slice(eqIdx + 1);
        flags[key] = val;
      } else {
        const key = arg.slice(2);
        if (BOOLEAN_FLAGS.has(key)) {
          flags[key] = true;
        } else {
          if (i + 1 >= argv.length) {
            throw new CliError(`Missing value for option --${key}`, "invalid_args");
          }
          flags[key] = argv[++i];
        }
      }
      continue;
    }
    if (arg.startsWith("-") && arg.length === 2) {
      const key = arg.slice(1);
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
    }
    positionals.push(arg);
  }

  const command = positionals.length > 0 ? positionals[0] : null;
  return { command, positionals: positionals.slice(1), flags };
}

// ============================================================================
// HTTP Helpers & Error Handling
// ============================================================================

export class CliError extends Error {
  constructor(message, code = "cli_error", details = {}) {
    super(message);
    this.name = "CliError";
    this.code = code;
    this.details = details;
  }
}

function getServerBase(flags, env = process.env) {
  const raw =
    (typeof flags.server === "string" && flags.server.trim()) ||
    (env.QUICKSIGN_API_URL && env.QUICKSIGN_API_URL.trim()) ||
    DEFAULT_SERVER;
  return raw.replace(/\/+$/, "");
}

function requireToken(flags, env = process.env) {
  const token =
    (typeof flags.token === "string" && flags.token.trim()) ||
    (env.QUICKSIGN_WORKSPACE_TOKEN && env.QUICKSIGN_WORKSPACE_TOKEN.trim()) ||
    "";
  if (!token) {
    throw new CliError("Missing required --token <workspace_token> (or QUICKSIGN_WORKSPACE_TOKEN)", "missing_token");
  }
  return token;
}

function mimeTypeForFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".pdf":
      return "application/pdf";
    case ".docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case ".doc":
      return "application/msword";
    default:
      return "application/octet-stream";
  }
}

function extForContentType(contentType, fallbackUrl = "") {
  const ct = (contentType || "").toLowerCase();
  if (ct.includes("image/webp")) return ".webp";
  if (ct.includes("image/jpeg") || ct.includes("image/jpg")) return ".jpg";
  if (ct.includes("image/png")) return ".png";
  const urlExt = path.extname(fallbackUrl.split("?")[0]).toLowerCase();
  if ([".png", ".webp", ".jpg", ".jpeg"].includes(urlExt)) return urlExt;
  return ".png";
}

async function parseErrorResponse(res, endpoint) {
  const contentType = res.headers.get("content-type") || "";
  let errorCode = `http_${res.status}`;
  let message = `Request failed with HTTP ${res.status}`;
  let body = null;

  try {
    if (contentType.includes("application/json")) {
      body = await res.json();
      if (body && typeof body === "object") {
        if (typeof body.error === "string") errorCode = body.error;
        if (typeof body.message === "string") message = body.message;
        else if (typeof body.detail === "string") message = body.detail;
      }
    } else {
      const text = (await res.text()).trim();
      if (text) message = text.slice(0, 500);
    }
  } catch {
    // Ignore parse error, keep default message
  }

  return new CliError(message, errorCode, {
    status: res.status,
    endpoint,
    ...(body && typeof body === "object" ? { response: body } : {}),
  });
}

async function fetchJson(url, options = {}) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (err) {
    throw new CliError(`Network error calling ${url}: ${err.message}`, "network_error", {
      endpoint: url,
    });
  }
  if (!res.ok) {
    throw await parseErrorResponse(res, url);
  }
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new CliError(`Invalid JSON response from ${url}: ${err.message}`, "invalid_response", {
      endpoint: url,
    });
  }
}

// ============================================================================
// Local Signature Vault & Signer Profile Helpers (Zero External Dependencies)
// ============================================================================

const SIG_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_SIGNATURE_BYTES = 10 * 1024 * 1024;
const MAX_PNG_DIM = 16384;

const PROFILE_FIELDS = [
  "name",
  "name_en",
  "email",
  "phone",
  "address",
  "address_en",
  "company",
  "title",
];

const PROFILE_FLAG_TO_KEY = {
  name: "name",
  "name-en": "name_en",
  email: "email",
  phone: "phone",
  address: "address",
  "address-en": "address_en",
  company: "company",
  title: "title",
};

function utcNowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function safeChmod(targetPath, mode) {
  try {
    fs.chmodSync(targetPath, mode);
  } catch {
    // Ignore on filesystems / platforms (e.g. Windows) where POSIX chmod is unsupported
  }
}

function ensureSecureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  safeChmod(dirPath, 0o700);
}

function atomicWriteFile(targetPath, data) {
  const dir = path.dirname(targetPath);
  const rand = crypto.randomBytes(4).toString("hex");
  const tmpPath = path.join(dir, `${path.basename(targetPath)}.tmp.${process.pid}.${rand}`);
  try {
    fs.writeFileSync(tmpPath, data, { mode: 0o600 });
    safeChmod(tmpPath, 0o600);
    fs.renameSync(tmpPath, targetPath);
    safeChmod(targetPath, 0o600);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

/**
 * Resolve QuickSign local vault directory (`--vault-dir` > `QUICKSIGN_HOME` > `~/.quicksign`).
 * Does NOT create the directory on disk.
 * @param {Record<string, string | boolean>} [flags]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function resolveVaultDir(flags = {}, env = process.env) {
  if (typeof flags["vault-dir"] === "string" && flags["vault-dir"].trim()) {
    return path.resolve(flags["vault-dir"].trim());
  }
  if (typeof env.QUICKSIGN_HOME === "string" && env.QUICKSIGN_HOME.trim()) {
    return path.resolve(env.QUICKSIGN_HOME.trim());
  }
  return path.join(os.homedir(), ".quicksign");
}

function getSignaturesDir(vaultDir) {
  return path.join(vaultDir, "signatures");
}

function getSignaturesIndexPath(vaultDir) {
  return path.join(getSignaturesDir(vaultDir), "index.json");
}

function getProfilePath(vaultDir) {
  return path.join(vaultDir, "profile.json");
}

/**
 * Validate signature ID against strict allowlist `/^[a-zA-Z0-9_-]{1,64}$/`.
 * @param {unknown} id
 * @returns {string}
 */
export function validateSigId(id) {
  if (typeof id !== "string" || !SIG_ID_RE.test(id)) {
    throw new CliError(
      `Invalid signature id "${String(id ?? "")}". Must match /^[a-zA-Z0-9_-]{1,64}$/.`,
      "invalid_signature_id"
    );
  }
  return id;
}

function resolveSafeSigPath(signaturesDir, fileName) {
  if (
    typeof fileName !== "string" ||
    !fileName ||
    fileName.includes("/") ||
    fileName.includes("\\") ||
    fileName.includes("..") ||
    path.basename(fileName) !== fileName
  ) {
    throw new CliError(`Invalid signature filename: ${String(fileName)}`, "invalid_signature_path");
  }
  const absDir = path.resolve(signaturesDir);
  const absFile = path.resolve(absDir, fileName);
  if (!absFile.startsWith(absDir + path.sep)) {
    throw new CliError("Signature path escapes vault directory", "invalid_signature_path");
  }
  return absFile;
}

/**
 * Validate raw PNG buffer (magic bytes, IHDR chunk, dimensions, <=10MB) and compute sha256.
 * @param {Buffer} buf
 * @returns {{ width: number, height: number, bytes: number, sha256: string }}
 */
export function inspectSignaturePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw new CliError("Signature PNG is empty", "invalid_signature_image");
  }
  if (buf.length > MAX_SIGNATURE_BYTES) {
    throw new CliError(
      `Signature PNG exceeds ${MAX_SIGNATURE_BYTES / (1024 * 1024)} MB limit`,
      "signature_too_large"
    );
  }
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new CliError("Invalid signature image: must be a valid PNG file", "invalid_signature_image");
  }
  const ihdrLen = buf.readUInt32BE(8);
  const ihdrType = buf.toString("ascii", 12, 16);
  if (ihdrType !== "IHDR" || ihdrLen !== 13) {
    throw new CliError("Invalid PNG header: missing valid IHDR chunk", "invalid_signature_image");
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width < 1 || height < 1 || width > MAX_PNG_DIM || height > MAX_PNG_DIM) {
    throw new CliError(
      `Invalid PNG dimensions: ${width}x${height}`,
      "invalid_signature_image"
    );
  }
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  return { width, height, bytes: buf.length, sha256 };
}

function parseSlotArg(raw, defaultSlot = 1) {
  if (raw === undefined || raw === null) {
    return defaultSlot;
  }
  const str = String(raw).trim();
  if (str === "1") return 1;
  if (str === "2") return 2;
  throw new CliError(`Invalid slot "${str}". Must be 1 or 2.`, "invalid_slot");
}

function parseKindArg(raw, slot) {
  if (raw === undefined || raw === null || raw === "") {
    return slot === 2 ? "initials" : "signature";
  }
  const val = String(raw).trim().toLowerCase();
  if (val === "signature" || val === "initials") {
    return val;
  }
  throw new CliError(`Invalid kind "${val}". Expected "signature" or "initials".`, "invalid_args");
}

function emptySignaturesIndex() {
  return {
    schema_version: 1,
    defaults: { "1": null, "2": null },
    signatures: [],
  };
}

function readSignaturesIndex(vaultDir) {
  const indexPath = getSignaturesIndexPath(vaultDir);
  if (!fs.existsSync(indexPath)) {
    return emptySignaturesIndex();
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  } catch (err) {
    throw new CliError(`Corrupted signature index at ${indexPath}: ${err.message}`, "corrupt_vault");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new CliError(`Corrupted signature index at ${indexPath}`, "corrupt_vault");
  }
  const rawDefaults = parsed.defaults && typeof parsed.defaults === "object" ? parsed.defaults : {};
  const signatures = Array.isArray(parsed.signatures) ? parsed.signatures : [];
  return {
    schema_version: 1,
    defaults: {
      "1": typeof rawDefaults["1"] === "string" && rawDefaults["1"] ? rawDefaults["1"] : null,
      "2": typeof rawDefaults["2"] === "string" && rawDefaults["2"] ? rawDefaults["2"] : null,
    },
    signatures,
  };
}

function writeSignaturesIndex(vaultDir, index) {
  ensureSecureDir(vaultDir);
  const sigDir = getSignaturesDir(vaultDir);
  ensureSecureDir(sigDir);
  const normalized = {
    schema_version: 1,
    defaults: {
      "1": index.defaults?.["1"] ?? null,
      "2": index.defaults?.["2"] ?? null,
    },
    signatures: Array.isArray(index.signatures) ? index.signatures : [],
  };
  atomicWriteFile(getSignaturesIndexPath(vaultDir), JSON.stringify(normalized, null, 2) + "\n");
}

function enrichSignatureEntry(entry, signaturesDir, defaults) {
  const localPngPath = resolveSafeSigPath(signaturesDir, entry.file);
  const fileExists = fs.existsSync(localPngPath);
  return {
    ...entry,
    is_default_slot_1: defaults["1"] === entry.id,
    is_default_slot_2: defaults["2"] === entry.id,
    local_png_path: localPngPath,
    file_exists: fileExists,
  };
}

function generateSigId(name, slot, kind, existingIds) {
  const asciiSlug = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  let candidate = asciiSlug
    ? `sig_${asciiSlug}`
    : `sig_${kind === "initials" ? "init" : `s${slot}`}_${crypto.randomBytes(4).toString("hex")}`;
  while (existingIds.has(candidate)) {
    const suffix = crypto.randomBytes(3).toString("hex");
    candidate = `${candidate.slice(0, 57)}_${suffix}`;
  }
  return validateSigId(candidate);
}

function savePngToVault({
  vaultDir,
  pngBuf,
  slot = 1,
  name = null,
  id = null,
  kind = null,
  setDefault = false,
  force = false,
  source = "session",
}) {
  const meta = inspectSignaturePng(pngBuf);
  const resolvedKind = parseKindArg(kind, slot);
  const explicitId = typeof id === "string" && id.trim() ? validateSigId(id.trim()) : null;

  const index = readSignaturesIndex(vaultDir);
  const signaturesDir = getSignaturesDir(vaultDir);

  // Deduplicate by sha256 unless --force is set
  if (!force) {
    const existing = index.signatures.find((s) => {
      if (s.sha256 !== meta.sha256) return false;
      try {
        return fs.existsSync(resolveSafeSigPath(signaturesDir, s.file));
      } catch {
        return false;
      }
    });
    if (existing) {
      let updatedIndex = false;
      const slotKey = String(slot);
      if (setDefault || !index.defaults[slotKey]) {
        if (index.defaults[slotKey] !== existing.id) {
          index.defaults[slotKey] = existing.id;
          updatedIndex = true;
        }
      }
      if (updatedIndex) {
        writeSignaturesIndex(vaultDir, index);
      }
      return {
        saved: false,
        duplicate: true,
        vault_dir: vaultDir,
        defaults: index.defaults,
        signature: enrichSignatureEntry(existing, signaturesDir, index.defaults),
      };
    }
  }

  const existingIds = new Set(index.signatures.map((s) => s.id));
  const resolvedName =
    (typeof name === "string" && name.trim()) ||
    (slot === 2 || resolvedKind === "initials" ? "缩写签名（槽位 2）" : "主签名（槽位 1）");

  let sigId;
  let replaceIdx = -1;
  if (explicitId) {
    sigId = explicitId;
    replaceIdx = index.signatures.findIndex((s) => s.id === sigId);
    if (replaceIdx !== -1 && !force) {
      throw new CliError(
        `Signature id "${sigId}" already exists (use --force to overwrite)`,
        "signature_exists"
      );
    }
  } else {
    sigId = generateSigId(resolvedName, slot, resolvedKind, existingIds);
  }

  const fileName = `${sigId}.png`;
  ensureSecureDir(vaultDir);
  ensureSecureDir(signaturesDir);
  const targetPngPath = resolveSafeSigPath(signaturesDir, fileName);
  atomicWriteFile(targetPngPath, pngBuf);

  const nowIso = utcNowIso();
  const prevEntry = replaceIdx !== -1 ? index.signatures[replaceIdx] : null;
  const entry = {
    id: sigId,
    name: resolvedName,
    kind: resolvedKind,
    preferred_slot: slot,
    file: fileName,
    width: meta.width,
    height: meta.height,
    bytes: meta.bytes,
    sha256: meta.sha256,
    source,
    created_at: nowIso,
    last_used_at: prevEntry ? prevEntry.last_used_at ?? null : null,
  };

  if (replaceIdx !== -1) {
    index.signatures[replaceIdx] = entry;
  } else {
    index.signatures.push(entry);
  }

  const slotKey = String(slot);
  const currentDefaultId = index.defaults[slotKey];
  const defaultExists =
    typeof currentDefaultId === "string" &&
    index.signatures.some((s) => s.id === currentDefaultId);
  if (setDefault || !defaultExists) {
    index.defaults[slotKey] = sigId;
  }

  writeSignaturesIndex(vaultDir, index);
  return {
    saved: true,
    duplicate: false,
    vault_dir: vaultDir,
    defaults: index.defaults,
    signature: enrichSignatureEntry(entry, signaturesDir, index.defaults),
  };
}

async function downloadSlotPng(server, sessionId, token, slot) {
  const endpoint = `${server}/api/v1/sessions/${encodeURIComponent(sessionId)}/slots/${slot}/image`;
  let res;
  try {
    res = await fetch(endpoint, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch (err) {
    throw new CliError(`Network error downloading slot ${slot} signature: ${err.message}`, "network_error", {
      endpoint,
    });
  }
  if (!res.ok) {
    throw await parseErrorResponse(res, endpoint);
  }
  return Buffer.from(await res.arrayBuffer());
}

function summarizeSignatureForUpload(entry, signaturesDir) {
  if (!entry) return null;
  try {
    const p = resolveSafeSigPath(signaturesDir, entry.file);
    if (!fs.existsSync(p)) return null;
  } catch {
    return null;
  }
  return {
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    preferred_slot: entry.preferred_slot,
    width: entry.width,
    height: entry.height,
    created_at: entry.created_at,
    last_used_at: entry.last_used_at ?? null,
  };
}

function readSavedSignaturesSummary(vaultDir) {
  const index = readSignaturesIndex(vaultDir);
  const signaturesDir = getSignaturesDir(vaultDir);
  const byId = new Map(index.signatures.map((s) => [s.id, s]));
  return {
    vault_dir: vaultDir,
    count: index.signatures.length,
    defaults: {
      "1": summarizeSignatureForUpload(byId.get(index.defaults["1"]), signaturesDir),
      "2": summarizeSignatureForUpload(byId.get(index.defaults["2"]), signaturesDir),
    },
  };
}

function readProfileFile(vaultDir) {
  const profilePath = getProfilePath(vaultDir);
  if (!fs.existsSync(profilePath)) {
    return { exists: false, updated_at: null, profile: null, profile_path: profilePath };
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(profilePath, "utf8"));
  } catch (err) {
    throw new CliError(`Corrupted profile file at ${profilePath}: ${err.message}`, "corrupt_vault");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new CliError(`Corrupted profile file at ${profilePath}`, "corrupt_vault");
  }
  const sourceObj =
    parsed.fields && typeof parsed.fields === "object" && !Array.isArray(parsed.fields)
      ? { ...parsed.fields, ...parsed }
      : parsed;
  const fields = {};
  for (const key of PROFILE_FIELDS) {
    const val = sourceObj[key];
    if (typeof val === "string" && val.trim()) {
      fields[key] = val.trim();
    }
  }
  const hasAny = Object.keys(fields).length > 0;
  return {
    exists: true,
    updated_at: typeof parsed.updated_at === "string" ? parsed.updated_at : null,
    profile: hasAny ? fields : null,
    profile_path: profilePath,
  };
}

function writeProfileFile(vaultDir, fields) {
  ensureSecureDir(vaultDir);
  const nowIso = utcNowIso();
  const payload = {
    schema_version: 1,
    updated_at: nowIso,
  };
  const cleanFields = {};
  for (const key of PROFILE_FIELDS) {
    const val = fields[key];
    if (typeof val === "string" && val.trim()) {
      const trimmed = val.trim();
      payload[key] = trimmed;
      cleanFields[key] = trimmed;
    }
  }
  const profilePath = getProfilePath(vaultDir);
  atomicWriteFile(profilePath, JSON.stringify(payload, null, 2) + "\n");
  return {
    updated_at: nowIso,
    profile: Object.keys(cleanFields).length > 0 ? cleanFields : null,
    profile_path: profilePath,
  };
}

function loadJsonArg(rawJsonArg) {
  let text = rawJsonArg;
  if (rawJsonArg === "-") {
    text = fs.readFileSync(0, "utf8");
  } else if (rawJsonArg.startsWith("@")) {
    const filePath = path.resolve(rawJsonArg.slice(1));
    if (!fs.existsSync(filePath)) {
      throw new CliError(`JSON file not found: ${filePath}`, "file_not_found");
    }
    text = fs.readFileSync(filePath, "utf8");
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new CliError(`Invalid JSON payload: ${err.message}`, "invalid_json");
  }
}

// ============================================================================
// Subcommand Implementations
// ============================================================================

async function cmdUpload(positionals, flags, env, io) {
  const filePath = positionals[0];
  if (!filePath) {
    throw new CliError("Usage: quicksign upload <file_path> [--cache-dir <dir>] [--qr]", "invalid_args");
  }
  const absFile = path.resolve(filePath);
  if (!fs.existsSync(absFile)) {
    throw new CliError(`File not found: ${absFile}`, "file_not_found");
  }
  const stat = fs.statSync(absFile);
  if (!stat.isFile()) {
    throw new CliError(`Not a regular file: ${absFile}`, "invalid_file");
  }

  const server = getServerBase(flags, env);
  const fileBytes = fs.readFileSync(absFile);
  const fileName = path.basename(absFile);
  const mime = mimeTypeForFile(absFile);

  const form = new FormData();
  form.append("file", new Blob([fileBytes], { type: mime }), fileName);

  const session = await fetchJson(`${server}/api/v1/sessions`, {
    method: "POST",
    body: form,
  });

  const authHeaders = {
    Authorization: `Bearer ${session.workspace_token}`,
  };

  const pagesRes = await fetchJson(
    `${server}/api/v1/sessions/${encodeURIComponent(session.session_id)}/pages`,
    { headers: authHeaders }
  );

  const cacheDir =
    typeof flags["cache-dir"] === "string" && flags["cache-dir"].trim()
      ? path.resolve(flags["cache-dir"].trim())
      : path.join(os.tmpdir(), `quicksign-${session.session_id}`);
  fs.mkdirSync(cacheDir, { recursive: true });

  const pagesOut = [];
  const rawPages = Array.isArray(pagesRes.pages) ? pagesRes.pages : [];
  for (const p of rawPages) {
    const imgUrl = new URL(p.image_url, `${server}/`).toString();
    let imgRes;
    try {
      imgRes = await fetch(imgUrl, { headers: authHeaders });
    } catch (err) {
      throw new CliError(`Network error downloading page ${p.page} image: ${err.message}`, "network_error", {
        endpoint: imgUrl,
      });
    }
    if (!imgRes.ok) {
      throw await parseErrorResponse(imgRes, imgUrl);
    }
    const imgBuf = Buffer.from(await imgRes.arrayBuffer());
    const ext = extForContentType(imgRes.headers.get("content-type"), p.image_url);
    const localImagePath = path.join(cacheDir, `page-${p.page}${ext}`);
    fs.writeFileSync(localImagePath, imgBuf);

    pagesOut.push({
      page: p.page,
      width_pt: p.width_pt,
      height_pt: p.height_pt,
      image_url: imgUrl,
      local_image_path: localImagePath,
      text_blocks: Array.isArray(p.text_blocks) ? p.text_blocks : [],
    });
  }

  const vaultDir = resolveVaultDir(flags, env);
  const savedSignatures = readSavedSignaturesSummary(vaultDir);
  const savedProfileState = readProfileFile(vaultDir);

  const output = {
    session_id: session.session_id,
    file_name: session.file_name,
    source_format: session.source_format,
    exportable_formats: session.exportable_formats,
    page_count: session.page_count,
    ...(session.created_at ? { created_at: session.created_at } : {}),
    expires_at: session.expires_at,
    workspace_token: session.workspace_token,
    sign_token: session.sign_token,
    workspace_url: session.workspace_url,
    mobile_sign_url: session.mobile_sign_url,
    cache_dir: cacheDir,
    pages: pagesOut,
    saved_signatures: savedSignatures,
    saved_profile: savedProfileState.profile,
  };

  io.stdout(JSON.stringify(output, null, 2));
  if (flags.qr && session.mobile_sign_url) {
    io.stdout("");
    io.stdout(`手机扫码签字: ${session.mobile_sign_url}`);
    io.stdout(renderQRText(session.mobile_sign_url, { invert: !flags["no-invert"] }));
  }
  return output;
}

function loadFieldsPayload(flags) {
  const isPatch = Boolean(flags.patch);
  const rawJsonArg = typeof flags.json === "string" ? flags.json : null;
  const rawDeleteIds = typeof flags["delete-ids"] === "string" ? flags["delete-ids"] : null;

  if (!rawJsonArg && !rawDeleteIds) {
    throw new CliError(
      "Missing --json <json_string_or_@filepath> (or --patch --delete-ids id1,id2)",
      "invalid_args"
    );
  }

  let payload = {};
  if (rawJsonArg) {
    let text = rawJsonArg;
    if (rawJsonArg === "-") {
      text = fs.readFileSync(0, "utf8");
    } else if (rawJsonArg.startsWith("@")) {
      const filePath = path.resolve(rawJsonArg.slice(1));
      if (!fs.existsSync(filePath)) {
        throw new CliError(`JSON file not found: ${filePath}`, "file_not_found");
      }
      text = fs.readFileSync(filePath, "utf8");
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new CliError(`Invalid JSON payload: ${err.message}`, "invalid_json");
    }
    if (Array.isArray(parsed)) {
      payload = { fields: parsed };
    } else if (parsed && typeof parsed === "object") {
      payload = { ...parsed };
    } else {
      throw new CliError("JSON payload must be an object or array of fields", "invalid_json");
    }
  }

  if (rawDeleteIds) {
    const ids = rawDeleteIds
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const existing = Array.isArray(payload.delete_ids) ? payload.delete_ids : [];
    payload.delete_ids = Array.from(new Set([...existing, ...ids]));
  }

  if (!isPatch && !Array.isArray(payload.fields)) {
    throw new CliError("PUT set-fields requires a `fields` array (use --patch for partial updates/deletions)", "invalid_args");
  }

  return payload;
}

async function cmdSetFields(positionals, flags, env, io) {
  const sessionId = positionals[0];
  if (!sessionId) {
    throw new CliError(
      "Usage: quicksign set-fields <session_id> --token <wst> --json <json_or_@file> [--patch] [--delete-ids id1,id2] [--qr] [--mobile-url <url>]",
      "invalid_args"
    );
  }
  const token = requireToken(flags, env);
  const server = getServerBase(flags, env);
  const isPatch = Boolean(flags.patch);
  const body = loadFieldsPayload(flags);

  const method = isPatch ? "PATCH" : "PUT";
  const url = `${server}/api/v1/sessions/${encodeURIComponent(sessionId)}/fields`;
  const result = await fetchJson(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  io.stdout(JSON.stringify(result, null, 2));

  if (flags.qr) {
    let mobileUrl =
      (typeof flags["mobile-url"] === "string" && flags["mobile-url"].trim()) ||
      (typeof result.mobile_sign_url === "string" && result.mobile_sign_url.trim()) ||
      "";
    if (!mobileUrl) {
      const sessionInfo = await fetchJson(
        `${server}/api/v1/sessions/${encodeURIComponent(sessionId)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      mobileUrl = sessionInfo.mobile_sign_url || "";
    }
    if (mobileUrl) {
      io.stdout("");
      io.stdout(`手机扫码签字: ${mobileUrl}`);
      io.stdout(renderQRText(mobileUrl, { invert: !flags["no-invert"] }));
    }
  }

  return result;
}

async function cmdStatus(positionals, flags, env, io) {
  const sessionId = positionals[0];
  if (!sessionId) {
    throw new CliError("Usage: quicksign status <session_id> --token <wst>", "invalid_args");
  }
  const token = requireToken(flags, env);
  const server = getServerBase(flags, env);
  const data = await fetchJson(
    `${server}/api/v1/sessions/${encodeURIComponent(sessionId)}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  const fields = Array.isArray(data.fields) ? data.fields : [];
  const output = {
    session_id: data.session_id || sessionId,
    file_name: data.file_name,
    source_format: data.source_format,
    exportable_formats: data.exportable_formats,
    page_count: data.page_count,
    signing_status: data.signing_status,
    slots: data.slots || {},
    fields_count: fields.length,
    fields,
    expires_at: data.expires_at,
    sign_token: data.sign_token ?? null,
    workspace_url: data.workspace_url,
    mobile_sign_url: data.mobile_sign_url,
  };

  io.stdout(JSON.stringify(output, null, 2));
  return output;
}

async function cmdExport(positionals, flags, env, io) {
  const sessionId = positionals[0];
  if (!sessionId) {
    throw new CliError(
      "Usage: quicksign export <session_id> --token <wst> --format pdf[,docx] --out-dir <dir> [--source-file <path>] [--save-slot 1|2] [--save-name <label>] [--destroy]",
      "invalid_args"
    );
  }
  const token = requireToken(flags, env);
  const server = getServerBase(flags, env);
  const sourceFile = typeof flags["source-file"] === "string" ? flags["source-file"].trim() : "";
  const hasSaveSlot = Object.prototype.hasOwnProperty.call(flags, "save-slot");
  const saveSlot = hasSaveSlot ? parseSlotArg(flags["save-slot"]) : null;
  const saveName = typeof flags["save-name"] === "string" ? flags["save-name"].trim() : null;

  const rawFormats = typeof flags.format === "string" ? flags.format : "pdf";
  const formats = Array.from(
    new Set(
      rawFormats
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  if (formats.length === 0) {
    throw new CliError("At least one export format (pdf or docx) is required", "invalid_args");
  }
  for (const fmt of formats) {
    if (fmt !== "pdf" && fmt !== "docx") {
      throw new CliError(`Unsupported export format "${fmt}". Expected pdf or docx.`, "invalid_format");
    }
  }

  const outDir =
    typeof flags["out-dir"] === "string" && flags["out-dir"].trim()
      ? path.resolve(flags["out-dir"].trim())
      : sourceFile
        ? path.dirname(path.resolve(sourceFile))
        : process.cwd();
  fs.mkdirSync(outDir, { recursive: true });

  const sourceStem = sourceFile ? path.parse(sourceFile).name : null;
  const exported = [];

  for (const format of formats) {
    const endpoint = `${server}/api/v1/sessions/${encodeURIComponent(sessionId)}/export`;
    let res;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ format }),
      });
    } catch (err) {
      throw new CliError(`Network error exporting ${format}: ${err.message}`, "network_error", {
        endpoint,
      });
    }
    if (!res.ok) {
      throw await parseErrorResponse(res, endpoint);
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const cd = decodeContentDispositionFilename(res.headers.get("content-disposition"));

    let chosenName;
    if (cd.isExtended && cd.filename) {
      chosenName = cd.filename;
    } else if (sourceStem) {
      chosenName = `${sourceStem}-已签署.${format}`;
    } else if (cd.filename) {
      chosenName = cd.filename;
    } else {
      chosenName = `${sessionId}-已签署.${format}`;
    }

    // Ensure expected extension
    if (path.extname(chosenName).toLowerCase() !== `.${format}`) {
      chosenName = `${chosenName}.${format}`;
    }

    const targetPath = resolveUniqueOutputPath(outDir, chosenName, sourceFile || null);
    fs.writeFileSync(targetPath, buf);
    exported.push({
      format,
      path: targetPath,
      bytes: buf.length,
    });
  }

  // Save signature strictly BEFORE destroying cloud session
  let savedSignature = null;
  if (saveSlot !== null) {
    const vaultDir = resolveVaultDir(flags, env);
    const pngBuf = await downloadSlotPng(server, sessionId, token, saveSlot);
    savedSignature = savePngToVault({
      vaultDir,
      pngBuf,
      slot: saveSlot,
      name: saveName,
      id: typeof flags.id === "string" ? flags.id : null,
      kind: typeof flags.kind === "string" ? flags.kind : null,
      setDefault: Boolean(flags.default),
      force: Boolean(flags.force),
      source: "session",
    });
  }

  let destroyed = false;
  if (flags.destroy) {
    await fetchJson(`${server}/api/v1/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    destroyed = true;
  }

  const output = {
    session_id: sessionId,
    exported,
    ...(savedSignature ? { saved_signature: savedSignature } : {}),
    destroyed,
  };
  io.stdout(JSON.stringify(output, null, 2));
  return output;
}

async function cmdDestroy(positionals, flags, env, io) {
  const sessionId = positionals[0];
  if (!sessionId) {
    throw new CliError("Usage: quicksign destroy <session_id> --token <wst>", "invalid_args");
  }
  const token = requireToken(flags, env);
  const server = getServerBase(flags, env);
  const res = await fetchJson(
    `${server}/api/v1/sessions/${encodeURIComponent(sessionId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  const output = {
    session_id: sessionId,
    destroyed: true,
    ...(res && typeof res === "object" ? res : {}),
  };
  io.stdout(JSON.stringify(output, null, 2));
  return output;
}

async function cmdSignatures(positionals, flags, env, io) {
  const action = positionals[0];
  const rest = positionals.slice(1);
  const vaultDir = resolveVaultDir(flags, env);
  const signaturesDir = getSignaturesDir(vaultDir);

  if (!action) {
    throw new CliError(
      "Usage: quicksign signatures <list|save|import|apply|default|delete> [args]",
      "invalid_args"
    );
  }

  switch (action) {
    case "list": {
      const index = readSignaturesIndex(vaultDir);
      const enriched = index.signatures.map((entry) =>
        enrichSignatureEntry(entry, signaturesDir, index.defaults)
      );
      const output = {
        vault_dir: vaultDir,
        count: enriched.length,
        defaults: index.defaults,
        signatures: enriched,
      };
      io.stdout(JSON.stringify(output, null, 2));
      return output;
    }

    case "save": {
      const sessionId = rest[0];
      if (!sessionId) {
        throw new CliError(
          "Usage: quicksign signatures save <session_id> --token <wst> [--slot 1|2] [--name <label>] [--id <slug>] [--kind signature|initials] [--default] [--force]",
          "invalid_args"
        );
      }
      const token = requireToken(flags, env);
      const server = getServerBase(flags, env);
      const slot = parseSlotArg(flags.slot, 1);
      const kind = parseKindArg(flags.kind, slot);
      if (typeof flags.id === "string" && flags.id.trim()) {
        validateSigId(flags.id.trim());
      }
      const pngBuf = await downloadSlotPng(server, sessionId, token, slot);
      const result = savePngToVault({
        vaultDir,
        pngBuf,
        slot,
        name: typeof flags.name === "string" ? flags.name : null,
        id: typeof flags.id === "string" ? flags.id : null,
        kind,
        setDefault: Boolean(flags.default),
        force: Boolean(flags.force),
        source: "session",
      });
      io.stdout(JSON.stringify(result, null, 2));
      return result;
    }

    case "import": {
      const pngPath = rest[0];
      if (!pngPath) {
        throw new CliError(
          "Usage: quicksign signatures import <png_path> [--name <label>] [--id <slug>] [--slot 1|2] [--kind signature|initials] [--default] [--force]",
          "invalid_args"
        );
      }
      const absPng = path.resolve(pngPath);
      if (!fs.existsSync(absPng)) {
        throw new CliError(`File not found: ${absPng}`, "file_not_found");
      }
      if (!fs.statSync(absPng).isFile()) {
        throw new CliError(`Not a regular file: ${absPng}`, "invalid_file");
      }
      const slot = parseSlotArg(flags.slot, 1);
      const kind = parseKindArg(flags.kind, slot);
      if (typeof flags.id === "string" && flags.id.trim()) {
        validateSigId(flags.id.trim());
      }
      const defaultName = path.parse(absPng).name || "导入签名";
      const pngBuf = fs.readFileSync(absPng);
      const result = savePngToVault({
        vaultDir,
        pngBuf,
        slot,
        name: typeof flags.name === "string" && flags.name.trim() ? flags.name : defaultName,
        id: typeof flags.id === "string" ? flags.id : null,
        kind,
        setDefault: Boolean(flags.default),
        force: Boolean(flags.force),
        source: "import",
      });
      io.stdout(JSON.stringify(result, null, 2));
      return result;
    }

    case "apply": {
      const sessionId = rest[0];
      if (!sessionId) {
        throw new CliError(
          "Usage: quicksign signatures apply <session_id> --token <wst> [--sign-token <sgt>] [--id <sig_id>] [--slot 1|2]",
          "invalid_args"
        );
      }
      const index = readSignaturesIndex(vaultDir);
      const hasExplicitSlot = Object.prototype.hasOwnProperty.call(flags, "slot");
      const explicitSigId = typeof flags.id === "string" && flags.id.trim() ? validateSigId(flags.id.trim()) : null;

      let entry;
      let targetSlot;
      if (explicitSigId) {
        entry = index.signatures.find((s) => s.id === explicitSigId);
        if (!entry) {
          throw new CliError(`Signature not found: ${explicitSigId}`, "signature_not_found");
        }
        targetSlot = hasExplicitSlot
          ? parseSlotArg(flags.slot)
          : entry.preferred_slot === 2
            ? 2
            : 1;
      } else {
        targetSlot = parseSlotArg(flags.slot, 1);
        const defaultId = index.defaults[String(targetSlot)];
        if (!defaultId) {
          throw new CliError(
            `No default signature configured for slot ${targetSlot}`,
            "signature_not_found"
          );
        }
        entry = index.signatures.find((s) => s.id === defaultId);
        if (!entry) {
          throw new CliError(
            `Default signature "${defaultId}" for slot ${targetSlot} was not found in index`,
            "signature_not_found"
          );
        }
      }

      const pngPath = resolveSafeSigPath(signaturesDir, entry.file);
      if (!fs.existsSync(pngPath)) {
        throw new CliError(`Signature PNG file missing: ${pngPath}`, "file_not_found");
      }
      const pngBuf = fs.readFileSync(pngPath);
      inspectSignaturePng(pngBuf);

      const server = getServerBase(flags, env);
      let signToken =
        (typeof flags["sign-token"] === "string" && flags["sign-token"].trim()) ||
        (env.QUICKSIGN_SIGN_TOKEN && env.QUICKSIGN_SIGN_TOKEN.trim()) ||
        "";
      if (!signToken) {
        const token = requireToken(flags, env);
        const sessionData = await fetchJson(
          `${server}/api/v1/sessions/${encodeURIComponent(sessionId)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        signToken = typeof sessionData.sign_token === "string" ? sessionData.sign_token.trim() : "";
        if (!signToken) {
          throw new CliError(
            "Server did not return sign_token for session; pass --sign-token <sgt> explicitly",
            "missing_sign_token"
          );
        }
      }

      const form = new FormData();
      form.append("file", new Blob([pngBuf], { type: "image/png" }), `${entry.id}.png`);
      const uploadUrl = `${server}/api/v1/sign/${encodeURIComponent(signToken)}/slots/${targetSlot}`;
      const uploadRes = await fetchJson(uploadUrl, {
        method: "POST",
        body: form,
      });

      const nowIso = utcNowIso();
      entry.last_used_at = nowIso;
      writeSignaturesIndex(vaultDir, index);

      const output = {
        ok: true,
        session_id: sessionId,
        slot: targetSlot,
        signature_id: entry.id,
        signature_name: entry.name,
        width: uploadRes.width ?? entry.width,
        height: uploadRes.height ?? entry.height,
        updated_at: uploadRes.updated_at ?? nowIso,
        signing_status: uploadRes.signing_status ?? "signed",
      };
      io.stdout(JSON.stringify(output, null, 2));
      return output;
    }

    case "default":
    case "set-default": {
      const sigId = rest[0];
      if (!sigId) {
        throw new CliError("Usage: quicksign signatures default <sig_id> [--slot 1|2]", "invalid_args");
      }
      validateSigId(sigId);
      const index = readSignaturesIndex(vaultDir);
      const entry = index.signatures.find((s) => s.id === sigId);
      if (!entry) {
        throw new CliError(`Signature not found: ${sigId}`, "signature_not_found");
      }
      const hasExplicitSlot = Object.prototype.hasOwnProperty.call(flags, "slot");
      const slot = hasExplicitSlot
        ? parseSlotArg(flags.slot)
        : entry.preferred_slot === 2
          ? 2
          : 1;
      index.defaults[String(slot)] = entry.id;
      writeSignaturesIndex(vaultDir, index);
      const output = {
        ok: true,
        slot,
        signature_id: entry.id,
        signature_name: entry.name,
        defaults: index.defaults,
      };
      io.stdout(JSON.stringify(output, null, 2));
      return output;
    }

    case "delete": {
      const sigId = rest[0];
      if (!sigId) {
        throw new CliError("Usage: quicksign signatures delete <sig_id>", "invalid_args");
      }
      validateSigId(sigId);
      const index = readSignaturesIndex(vaultDir);
      const idx = index.signatures.findIndex((s) => s.id === sigId);
      if (idx === -1) {
        throw new CliError(`Signature not found: ${sigId}`, "signature_not_found");
      }
      const [removed] = index.signatures.splice(idx, 1);
      const pngPath = resolveSafeSigPath(signaturesDir, removed.file);
      if (fs.existsSync(pngPath)) {
        fs.unlinkSync(pngPath);
      }
      for (const slotKey of ["1", "2"]) {
        if (index.defaults[slotKey] === sigId) {
          index.defaults[slotKey] = null;
        }
      }
      writeSignaturesIndex(vaultDir, index);
      const output = {
        deleted: true,
        signature_id: sigId,
        defaults: index.defaults,
        remaining_count: index.signatures.length,
      };
      io.stdout(JSON.stringify(output, null, 2));
      return output;
    }

    default:
      throw new CliError(
        `Unknown signatures action: ${action}. Expected list, save, import, apply, default, or delete.`,
        "invalid_args"
      );
  }
}

function cmdProfile(positionals, flags, env, io) {
  const action = positionals[0];
  const vaultDir = resolveVaultDir(flags, env);

  if (!action) {
    throw new CliError("Usage: quicksign profile <get|set|clear> [options]", "invalid_args");
  }

  switch (action) {
    case "get": {
      const state = readProfileFile(vaultDir);
      const output = {
        vault_dir: vaultDir,
        profile_path: state.profile_path,
        exists: state.exists,
        updated_at: state.updated_at,
        profile: state.profile,
      };
      io.stdout(JSON.stringify(output, null, 2));
      return output;
    }

    case "set": {
      const updates = {};
      let hasUpdates = false;

      if (typeof flags.json === "string") {
        const parsed = loadJsonArg(flags.json);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new CliError("Profile --json payload must be a JSON object", "invalid_json");
        }
        for (const [k, v] of Object.entries(parsed)) {
          const mappedKey = PROFILE_FLAG_TO_KEY[k] || k;
          if (!PROFILE_FIELDS.includes(mappedKey)) {
            throw new CliError(
              `Unknown profile field "${k}". Allowed fields: ${PROFILE_FIELDS.join(", ")}`,
              "invalid_args"
            );
          }
          if (v !== null && typeof v !== "string") {
            throw new CliError(
              `Profile field "${mappedKey}" must be a string or null`,
              "invalid_args"
            );
          }
          updates[mappedKey] = v === null ? "" : v;
          hasUpdates = true;
        }
      }

      for (const [flagName, key] of Object.entries(PROFILE_FLAG_TO_KEY)) {
        if (Object.prototype.hasOwnProperty.call(flags, flagName)) {
          const val = flags[flagName];
          if (typeof val !== "string") {
            throw new CliError(`Option --${flagName} requires a string value`, "invalid_args");
          }
          updates[key] = val;
          hasUpdates = true;
        }
      }

      if (!hasUpdates) {
        throw new CliError(
          "Usage: quicksign profile set [--name ...] [--name-en ...] [--email ...] [--phone ...] [--address ...] [--address-en ...] [--company ...] [--title ...] [--json <json|@file>]",
          "invalid_args"
        );
      }

      const currentState = readProfileFile(vaultDir);
      const merged = { ...(currentState.profile || {}) };
      for (const [key, val] of Object.entries(updates)) {
        const trimmed = val.trim();
        if (trimmed === "") {
          delete merged[key];
        } else {
          merged[key] = trimmed;
        }
      }

      const written = writeProfileFile(vaultDir, merged);
      const output = {
        ok: true,
        vault_dir: vaultDir,
        profile_path: written.profile_path,
        updated_at: written.updated_at,
        profile: written.profile,
      };
      io.stdout(JSON.stringify(output, null, 2));
      return output;
    }

    case "clear": {
      const profilePath = getProfilePath(vaultDir);
      const existed = fs.existsSync(profilePath);
      if (existed) {
        fs.unlinkSync(profilePath);
      }
      const output = {
        cleared: true,
        existed,
        vault_dir: vaultDir,
        profile_path: profilePath,
      };
      io.stdout(JSON.stringify(output, null, 2));
      return output;
    }

    default:
      throw new CliError(
        `Unknown profile action: ${action}. Expected get, set, or clear.`,
        "invalid_args"
      );
  }
}

function cmdQr(positionals, flags, io) {
  const url = positionals[0];
  if (!url) {
    throw new CliError("Usage: quicksign qr <url> [--ec L|M|Q|H] [--no-invert]", "invalid_args");
  }
  const ecLevel = typeof flags.ec === "string" ? flags.ec.toUpperCase() : "M";
  const rendered = renderQRText(url, { ecLevel, invert: !flags["no-invert"] });
  io.stdout(rendered);
  return rendered;
}

function printHelp(io) {
  io.stdout(`QuickSign CLI v${CLI_VERSION}

Usage:
  quicksign [--server <url>] [--vault-dir <dir>] <command> [options]

Environment:
  QUICKSIGN_API_URL          Default server URL (default: ${DEFAULT_SERVER})
  QUICKSIGN_WORKSPACE_TOKEN  Optional default workspace token
  QUICKSIGN_SIGN_TOKEN       Optional default sign token
  QUICKSIGN_HOME             Local vault directory (default: ~/.quicksign)

Commands:
  upload <file_path> [--cache-dir <dir>] [--qr]
      Upload PDF/DOCX/DOC contract, cache all page images locally, output JSON + text_blocks + local vault summary.

  set-fields <session_id> --token <wst> --json <json_or_@file> [--patch] [--delete-ids id1,id2] [--qr] [--mobile-url <url>]
      Replace (PUT) or incrementally update (PATCH) overlay fields without erasing uploaded signatures.

  status <session_id> --token <wst>
      Check signing_status, signature slots, sign_token, and field summary.

  export <session_id> --token <wst> --format pdf[,docx] --out-dir <dir> [--source-file <path>] [--save-slot 1|2] [--save-name <label>] [--destroy]
      Export signed PDF/DOCX without overwriting original; optionally save signature before destroying cloud session.

  destroy <session_id> --token <wst>
      Immediately and permanently destroy the cloud session and all files.

  signatures <action> ...  (alias: sig)
      list
          List locally saved signatures in ~/.quicksign/signatures (read-only).
      save <session_id> --token <wst> [--slot 1|2] [--name <label>] [--id <slug>] [--kind signature|initials] [--default] [--force]
          Download a signed slot PNG from an active session and save it locally.
      import <png_path> [--name <label>] [--id <slug>] [--slot 1|2] [--kind signature|initials] [--default] [--force]
          Import a local transparent PNG signature into the vault.
      apply <session_id> --token <wst> [--sign-token <sgt>] [--id <sig_id>] [--slot 1|2]
          Upload a saved local signature directly to a session slot without scanning a QR code.
      default <sig_id> [--slot 1|2]
          Set the default signature for slot 1 or slot 2.
      delete <sig_id>
          Delete a saved signature PNG and remove it from the vault index.

  profile <get|set|clear> [options]
      get
          Read locally saved signer profile fields (read-only).
      set [--name ...] [--name-en ...] [--email ...] [--phone ...] [--address ...] [--address-en ...] [--company ...] [--title ...] [--json <json|@file>]
          Update local signer profile fields (pass "" to clear a field).
      clear
          Delete local signer profile file.

  qr <url> [--ec L|M|Q|H] [--no-invert]
      Render a scannable Unicode half-block terminal QR code for any URL.`);
}

export async function runCli(
  argv,
  { env = process.env, stdout = (s) => console.log(s), stderr = (s) => console.error(s) } = {}
) {
  const io = { stdout, stderr };
  try {
    const { command, positionals, flags } = parseArgs(argv);
    if (flags.version || flags.v) {
      io.stdout(CLI_VERSION);
      return 0;
    }
    if (!command || flags.help || flags.h || command === "help") {
      printHelp(io);
      return 0;
    }

    switch (command) {
      case "upload":
        await cmdUpload(positionals, flags, env, io);
        return 0;
      case "set-fields":
        await cmdSetFields(positionals, flags, env, io);
        return 0;
      case "status":
        await cmdStatus(positionals, flags, env, io);
        return 0;
      case "export":
        await cmdExport(positionals, flags, env, io);
        return 0;
      case "destroy":
        await cmdDestroy(positionals, flags, env, io);
        return 0;
      case "signatures":
      case "sig":
        await cmdSignatures(positionals, flags, env, io);
        return 0;
      case "profile":
        cmdProfile(positionals, flags, env, io);
        return 0;
      case "qr":
        cmdQr(positionals, flags, io);
        return 0;
      default:
        throw new CliError(`Unknown command: ${command}`, "unknown_command");
    }
  } catch (err) {
    if (err instanceof CliError) {
      io.stderr(
        JSON.stringify(
          {
            error: err.code,
            message: err.message,
            ...err.details,
          },
          null,
          2
        )
      );
      return 1;
    }
    io.stderr(
      JSON.stringify(
        {
          error: "unexpected_error",
          message: err?.message || String(err),
        },
        null,
        2
      )
    );
    return 1;
  }
}

// Execute when invoked directly as a script
const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return pathToFileURL(fs.realpathSync(process.argv[1])).href === import.meta.url;
  } catch {
    return pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
  }
})();

if (isMain) {
  runCli(process.argv.slice(2)).then((code) => {
    if (code !== 0) process.exit(code);
  });
}
