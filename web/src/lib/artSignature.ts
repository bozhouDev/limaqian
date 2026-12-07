import { drawStroke, type Stroke, type StrokePoint, type TrimmedSignature } from './signatureCanvas';

export type ArtInkColor = '#000000' | '#0B3D91';

export interface ArtSignatureStyle {
  id: string;
  name: string;
  tag: string;
  description: string;
  sampleText: string;
  fontFamily: string;
  fontCssName: string;
  supportsFlourish: boolean;
  defaultSlant: number;        // degrees, e.g. -14 to 14 (positive = forward cursive rightward lean)
  defaultSpacing: number;      // -0.25 to 0.25 em ratio
  defaultStrokeWeight: number; // 0 to 2
}

export interface ArtSignatureOptions {
  text: string;
  styleId: string;
  color: ArtInkColor;
  flourish?: boolean;
  slant?: number;
  spacing?: number;
  strokeWeight?: number;
}

interface StyleRecipe {
  firstCharScale: number;
  charScales: number[];        // rhythmic scale multipliers for chars 1, 2, 3...
  charYOffsets: number[];      // em ratio vertical cadence (positive = lower)
  charRotations: number[];     // degrees micro-rotation per character
  baselineAngleDeg: number;    // negative = rising upward from left to right
  aspectX: number;             // horizontal stretch
  aspectY: number;             // vertical stretch
  flourishKind:
    | 'one-stroke'
    | 'flowing-tail'
    | 'executive-bar'
    | 'brush-press'
    | 'star-ribbon'
    | 'copperplate-swash';
  flourishWidthFactor: number;
  preferLatinRunBoost: number; // extra scale factor for contiguous Latin words
}

export const ART_SIGNATURE_STYLES: ArtSignatureStyle[] = [
  {
    id: 'one-stroke',
    name: '一笔签',
    tag: '推荐 · 一气呵成',
    description: '狂草连笔起势，首字放大错落，收尾回锋一气呵成',
    sampleText: '林清晏',
    fontFamily: "'Liu Jian Mao Cao', 'Zhi Mang Xing', cursive",
    fontCssName: 'Liu Jian Mao Cao',
    supportsFlourish: true,
    defaultSlant: 10,
    defaultSpacing: -0.2,
    defaultStrokeWeight: 0.45,
  },
  {
    id: 'flowing-cursive',
    name: '潇洒连笔',
    tag: '灵动行草',
    description: '行草字势连贯飘逸，高低错落有致，末笔轻盈提锋',
    sampleText: '顾景辞',
    fontFamily: "'Long Cang', 'Zhi Mang Xing', cursive",
    fontCssName: 'Long Cang',
    supportsFlourish: true,
    defaultSlant: 7,
    defaultSpacing: -0.07,
    defaultStrokeWeight: 0.4,
  },
  {
    id: 'executive',
    name: '商务行书',
    tag: '合同首选',
    description: '行书结构干练挺拔，端庄清晰易辨，适合正式签署',
    sampleText: '周明轩',
    fontFamily: "'hongleixingshu', 'Zhi Mang Xing', 'Ma Shan Zheng', cursive",
    fontCssName: 'hongleixingshu',
    supportsFlourish: true,
    defaultSlant: 5,
    defaultSpacing: -0.03,
    defaultStrokeWeight: 0.3,
  },
  {
    id: 'brush-calligraphy',
    name: '豪迈毛笔',
    tag: '大气磅礴',
    description: '浓墨毛笔书风，首字沉稳大气，笔画饱满顿挫有力',
    sampleText: '沈墨言',
    fontFamily: "'Ma Shan Zheng', 'Zhi Mang Xing', cursive",
    fontCssName: 'Ma Shan Zheng',
    supportsFlourish: true,
    defaultSlant: 2,
    defaultSpacing: -0.04,
    defaultStrokeWeight: 0.85,
  },
  {
    id: 'star-flair',
    name: '飘逸星签',
    tag: '锋芒舒展',
    description: '凌厉上扬斜势与修长字态，搭配飘带回锋极富张力',
    sampleText: '苏星河',
    fontFamily: "'Alex Brush', 'Zhi Mang Xing', 'Liu Jian Mao Cao', cursive",
    fontCssName: 'Zhi Mang Xing',
    supportsFlourish: true,
    defaultSlant: 12,
    defaultSpacing: -0.1,
    defaultStrokeWeight: 0.3,
  },
  {
    id: 'english-script',
    name: '花体花签',
    tag: '优雅花体',
    description: '欧美铜版花体优雅流畅，中英混排自动衔接连笔书风',
    sampleText: 'Alex Chen',
    fontFamily: "'Great Vibes', 'Long Cang', 'Liu Jian Mao Cao', cursive",
    fontCssName: 'Great Vibes',
    supportsFlourish: true,
    defaultSlant: 6,
    defaultSpacing: -0.02,
    defaultStrokeWeight: 0.2,
  },
];

const STYLE_RECIPES: Record<string, StyleRecipe> = {
  'one-stroke': {
    firstCharScale: 1.34,
    charScales: [1.34, 0.92, 1.06, 0.94, 1.02],
    charYOffsets: [-0.04, 0.06, -0.02, 0.04, 0.0],
    charRotations: [-3.0, 1.8, -2.0, 1.4, -1.0],
    baselineAngleDeg: -2.4,
    aspectX: 1.04,
    aspectY: 1.05,
    flourishKind: 'one-stroke',
    flourishWidthFactor: 1.0,
    preferLatinRunBoost: 1.02,
  },
  'flowing-cursive': {
    firstCharScale: 1.15,
    charScales: [1.15, 0.96, 1.03, 0.95, 1.0],
    charYOffsets: [-0.03, 0.05, -0.03, 0.04, -0.01],
    charRotations: [-2.0, 1.6, -1.8, 1.2, -1.0],
    baselineAngleDeg: -2.0,
    aspectX: 1.0,
    aspectY: 1.02,
    flourishKind: 'flowing-tail',
    flourishWidthFactor: 0.88,
    preferLatinRunBoost: 1.0,
  },
  executive: {
    firstCharScale: 1.08,
    charScales: [1.08, 0.99, 1.0, 0.99, 1.0],
    charYOffsets: [-0.015, 0.015, 0.0, 0.01, 0.0],
    charRotations: [-0.8, 0.5, -0.5, 0.4, 0.0],
    baselineAngleDeg: -1.1,
    aspectX: 0.98,
    aspectY: 1.02,
    flourishKind: 'executive-bar',
    flourishWidthFactor: 0.86,
    preferLatinRunBoost: 0.98,
  },
  'brush-calligraphy': {
    firstCharScale: 1.22,
    charScales: [1.22, 0.95, 1.02, 0.96, 1.0],
    charYOffsets: [-0.03, 0.04, -0.01, 0.03, 0.0],
    charRotations: [-1.5, 1.2, -1.0, 0.8, -0.6],
    baselineAngleDeg: -1.2,
    aspectX: 1.02,
    aspectY: 1.0,
    flourishKind: 'brush-press',
    flourishWidthFactor: 1.28,
    preferLatinRunBoost: 0.96,
  },
  'star-flair': {
    firstCharScale: 1.32,
    charScales: [1.32, 0.88, 1.08, 0.9, 1.02],
    charYOffsets: [-0.05, 0.05, -0.03, 0.03, -0.01],
    charRotations: [-3.6, 2.0, -2.6, 1.6, -1.8],
    baselineAngleDeg: -3.6,
    aspectX: 0.94,
    aspectY: 1.12,
    flourishKind: 'star-ribbon',
    flourishWidthFactor: 0.92,
    preferLatinRunBoost: 1.08,
  },
  'english-script': {
    firstCharScale: 1.12,
    charScales: [1.12, 0.98, 1.02, 0.97, 1.0],
    charYOffsets: [-0.02, 0.02, -0.01, 0.02, 0.0],
    charRotations: [-1.4, 0.8, -1.0, 0.6, 0.0],
    baselineAngleDeg: -1.6,
    aspectX: 1.0,
    aspectY: 1.04,
    flourishKind: 'copperplate-swash',
    flourishWidthFactor: 0.82,
    preferLatinRunBoost: 1.14,
  },
};

const GENERIC_FONT_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
]);

// Compact preload probe: all 6 preset sample names + top common surnames + Latin
// Keeps initial WOFF2 chunk transfer fast (~250KB) while new characters load on demand.
const BASE_PRELOAD_PROBE = '林清晏顾景辞周明轩沈墨言苏星河张王李刘陈AlexChenAaBbCc';

const BASE_FONT_SIZE = 120;
const loadedProbeCache = new Set<string>();
const canvasRenderGen = new WeakMap<CanvasRenderingContext2D, number>();

export function getArtSignatureStyle(styleId: string): ArtSignatureStyle {
  return ART_SIGNATURE_STYLES.find((s) => s.id === styleId) ?? ART_SIGNATURE_STYLES[0];
}

function extractNamedFamilies(fontFamilyStack: string): string[] {
  return fontFamilyStack
    .split(',')
    .map((part) => part.trim().replace(/^['"]|['"]$/g, ''))
    .filter((name) => name.length > 0 && !GENERIC_FONT_FAMILIES.has(name.toLowerCase()));
}

function getUniqueChars(input: string): string {
  const seen = new Set<string>();
  let out = '';
  for (const ch of input) {
    if (ch.trim().length === 0) continue;
    if (!seen.has(ch)) {
      seen.add(ch);
      out += ch;
    }
  }
  return out;
}

function waitWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T | void> {
  return Promise.race([
    promise,
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    }),
  ]);
}

function isFontReadyForText(style: ArtSignatureStyle, text: string): boolean {
  if (typeof document === 'undefined' || !('fonts' in document)) return true;
  const probe = getUniqueChars(text);
  if (!probe) return true;
  const families = extractNamedFamilies(style.fontFamily);
  // Check primary family (plus fallback for CJK if primary is Latin-only like Great Vibes)
  const hasCjk = /[\u3400-\u9fff\uf900-\ufaff]/.test(probe);
  const hasLatin = /[A-Za-z0-9]/.test(probe);

  for (const family of families) {
    const isLatinOnly = family === 'Great Vibes' || family === 'Alex Brush';
    if (isLatinOnly && !hasLatin) continue;
    if (!isLatinOnly && !hasCjk && hasLatin && families[0] !== family) continue;
    try {
      const sample = isLatinOnly ? probe.replace(/[^\x20-\x7e]/g, '') : probe;
      if (sample && !document.fonts.check(`400 48px "${family}"`, sample)) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Ensure preset calligraphy fonts are downloaded and decoded before rendering or exporting.
 * Passes explicit character probes so unicode-range sliced WOFF2 chunks are guaranteed loaded.
 */
export async function ensureArtFontsLoaded(styleId?: string, text?: string): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return;
  }

  const targetStyles = styleId
    ? [getArtSignatureStyle(styleId)]
    : ART_SIGNATURE_STYLES;

  const families = new Set<string>();
  let probeRaw = text ? `${text} ` : '';
  for (const style of targetStyles) {
    probeRaw += style.sampleText;
    for (const family of extractNamedFamilies(style.fontFamily)) {
      families.add(family);
    }
  }
  if (!text) {
    probeRaw += BASE_PRELOAD_PROBE;
  } else {
    probeRaw += 'AaBbCc';
  }

  const probeText = getUniqueChars(probeRaw) || '林清晏Alex';
  const latinProbe = probeText.replace(/[^\x20-\x7e]/g, '') || 'AlexChen';

  const tasks: Promise<unknown>[] = [];
  for (const family of families) {
    const isLatinOnly = family === 'Great Vibes' || family === 'Alex Brush';
    const effectiveProbe = isLatinOnly ? latinProbe : probeText;
    const cacheKey = `${family}::${effectiveProbe}`;
    if (loadedProbeCache.has(cacheKey)) {
      continue;
    }

    const loadTask = document.fonts
      .load(`400 64px "${family}"`, effectiveProbe)
      .then((faces) => {
        if (faces.length > 0) {
          loadedProbeCache.add(cacheKey);
        }
      })
      .catch(() => {
        // Gracefully tolerate individual slice failures
      });
    tasks.push(loadTask);
  }

  if (tasks.length > 0) {
    await waitWithTimeout(Promise.allSettled(tasks), 4500);
  }
  await waitWithTimeout(document.fonts.ready, 1500);
}

// ---------------------------------------------------------------------------
// Text Tokenization & Calligraphy Layout
// ---------------------------------------------------------------------------

interface SignatureToken {
  text: string;
  kind: 'cjk' | 'latin' | 'space';
}

interface PlacedToken {
  token: SignatureToken;
  x: number;          // center X in design space
  y: number;          // baseline Y in design space
  fontSize: number;
  rotationRad: number;
  width: number;
  ascent: number;
  descent: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface FlourishStroke {
  stroke: Stroke;
  alpha: number;
}

function isCjkChar(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    (cp >= 0x3400 && cp <= 0x9fff) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0xac00 && cp <= 0xd7af)
  );
}

function normalizeSignatureText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 24);
}

function tokenizeSignature(text: string): SignatureToken[] {
  const tokens: SignatureToken[] = [];
  let latinBuf = '';

  const flushLatin = () => {
    if (latinBuf.length > 0) {
      tokens.push({ text: latinBuf, kind: 'latin' });
      latinBuf = '';
    }
  };

  for (const ch of text) {
    if (ch === ' ') {
      flushLatin();
      if (tokens.length > 0 && tokens[tokens.length - 1].kind !== 'space') {
        tokens.push({ text: ' ', kind: 'space' });
      }
    } else if (isCjkChar(ch)) {
      flushLatin();
      tokens.push({ text: ch, kind: 'cjk' });
    } else {
      latinBuf += ch;
    }
  }
  flushLatin();
  return tokens;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
}

function createEmptyBounds(): Bounds {
  return {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  };
}

function expandBounds(b: Bounds, x: number, y: number, pad = 0): void {
  if (x - pad < b.minX) b.minX = x - pad;
  if (x + pad > b.maxX) b.maxX = x + pad;
  if (y - pad < b.minY) b.minY = y - pad;
  if (y + pad > b.maxY) b.maxY = y + pad;
}

function applyGlobalPointTransform(
  x: number,
  y: number,
  slantRad: number,
  baselineRad: number,
  aspectX: number,
  aspectY: number
): { x: number; y: number } {
  // 1. Apply aspect stretch
  let px = x * aspectX;
  let py = y * aspectY;
  // 2. Apply cursive horizontal slant (positive slant leans top right -> x' = x - y * tan(slant))
  const skew = Math.tan(slantRad);
  px = px - py * skew;
  // 3. Apply subtle global baseline tilt
  const cos = Math.cos(baselineRad);
  const sin = Math.sin(baselineRad);
  return {
    x: px * cos - py * sin,
    y: px * sin + py * cos,
  };
}

function measureTokenMetrics(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSize: number,
  fontFamily: string
): { width: number; left: number; right: number; ascent: number; descent: number } {
  ctx.font = `400 ${fontSize}px ${fontFamily}`;
  const m = ctx.measureText(text);
  const width = Math.max(m.width, fontSize * 0.32);
  const left = typeof m.actualBoundingBoxLeft === 'number' && Number.isFinite(m.actualBoundingBoxLeft)
    ? m.actualBoundingBoxLeft
    : width * 0.5;
  const right = typeof m.actualBoundingBoxRight === 'number' && Number.isFinite(m.actualBoundingBoxRight)
    ? m.actualBoundingBoxRight
    : width * 0.5;
  const ascent = typeof m.actualBoundingBoxAscent === 'number' && m.actualBoundingBoxAscent > 0
    ? m.actualBoundingBoxAscent
    : fontSize * 0.78;
  const descent = typeof m.actualBoundingBoxDescent === 'number' && m.actualBoundingBoxDescent >= 0
    ? Math.max(m.actualBoundingBoxDescent, fontSize * 0.14)
    : fontSize * 0.22;

  return { width, left, right, ascent, descent };
}

// ---------------------------------------------------------------------------
// Cubic Bezier Variable-Width Calligraphic Flourish Builders
// ---------------------------------------------------------------------------

interface Vec2 {
  x: number;
  y: number;
}

function evalCubic(p0: Vec2, c1: Vec2, c2: Vec2, p3: Vec2, u: number): Vec2 {
  const inv = 1 - u;
  const inv2 = inv * inv;
  const u2 = u * u;
  return {
    x: inv2 * inv * p0.x + 3 * inv2 * u * c1.x + 3 * inv * u2 * c2.x + u2 * u * p3.x,
    y: inv2 * inv * p0.y + 3 * inv2 * u * c1.y + 3 * inv * u2 * c2.y + u2 * u * p3.y,
  };
}

function buildCubicStroke(
  segments: Array<{ p0: Vec2; c1: Vec2; c2: Vec2; p3: Vec2; steps: number }>,
  widthAt: (uGlobal: number) => number,
  color: string
): Stroke {
  const points: StrokePoint[] = [];
  const totalSteps = segments.reduce((sum, s) => sum + s.steps, 0);
  let stepIndex = 0;

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const startI = segIdx === 0 ? 0 : 1;
    for (let i = startI; i <= seg.steps; i++) {
      const localU = i / seg.steps;
      const globalU = totalSteps > 0 ? stepIndex / totalSteps : 0;
      const pt = evalCubic(seg.p0, seg.c1, seg.c2, seg.p3, localU);
      points.push({
        x: pt.x,
        y: pt.y,
        t: stepIndex * 10,
        w: Math.max(widthAt(globalU), 0.75),
      });
      stepIndex++;
    }
  }

  return { color, points };
}

function generateStyleFlourishes(
  recipe: StyleRecipe,
  placed: PlacedToken[],
  glyphBounds: Bounds,
  color: ArtInkColor,
  strokeWeight: number
): FlourishStroke[] {
  if (placed.length === 0) return [];

  const last = placed[placed.length - 1];
  const rawW = Math.max(glyphBounds.maxX - glyphBounds.minX, BASE_FONT_SIZE * 0.9);
  const H = Math.max(glyphBounds.maxY - glyphBounds.minY, BASE_FONT_SIZE * 0.85);
  const spanW = Math.max(rawW, H * 1.45);
  const baseW = BASE_FONT_SIZE * (0.042 + clamp(strokeWeight, 0, 2) * 0.011) * recipe.flourishWidthFactor;

  const exitX = last.maxX - last.width * 0.08;
  const exitY = last.y + last.descent * 0.22;
  const bottomY = glyphBounds.maxY;
  const strokes: FlourishStroke[] = [];

  if (recipe.flourishKind === 'one-stroke') {
    // Sleek, aerodynamic one-stroke return flourish (一气呵成回锋拖尾):
    // Tucked directly into the lower-right exit of the final character with zero detached gap,
    // sweeps swiftly right into a low calligraphic turn, then slices back cleanly beneath the name
    // with rich mid-turn ink weight tapering to a crisp razor dry-brush tip.
    const startX = last.x + last.width * 0.24;
    const startY = last.y + last.descent * 0.16;
    const outX = glyphBounds.maxX + H * 0.26;
    const turnY = bottomY + H * 0.095;
    const endLeftX = glyphBounds.minX + spanW * 0.06;
    const endLeftY = bottomY + H * 0.075;

    strokes.push({
      alpha: 0.96,
      stroke: buildCubicStroke(
        [
          {
            p0: { x: startX, y: startY },
            c1: { x: startX + H * 0.24, y: startY + H * 0.01 },
            c2: { x: outX + H * 0.06, y: startY + H * 0.06 },
            p3: { x: outX - H * 0.02, y: turnY },
            steps: 18,
          },
          {
            p0: { x: outX - H * 0.02, y: turnY },
            c1: { x: outX - H * 0.26, y: turnY + H * 0.045 },
            c2: { x: glyphBounds.minX + spanW * 0.44, y: bottomY + H * 0.125 },
            p3: { x: endLeftX, y: endLeftY },
            steps: 30,
          },
        ],
        (u) => {
          if (u < 0.16) return baseW * (0.28 + (u / 0.16) * 0.62);
          if (u < 0.38) return baseW * (0.9 + 0.12 * Math.sin(((u - 0.16) / 0.22) * Math.PI));
          const t = (u - 0.38) / 0.62;
          return baseW * Math.max(0.09, 0.9 * Math.pow(1 - t, 1.65));
        },
        color
      ),
    });
  } else if (recipe.flourishKind === 'flowing-tail') {
    // Light, airy upturned calligraphic exit stroke (轻盈提笔收锋)
    const tailLen = Math.min(H * 0.62, spanW * 0.36);
    strokes.push({
      alpha: 0.92,
      stroke: buildCubicStroke(
        [
          {
            p0: { x: exitX - H * 0.05, y: exitY - H * 0.02 },
            c1: { x: exitX + tailLen * 0.36, y: exitY + H * 0.08 },
            c2: { x: exitX + tailLen * 0.72, y: exitY - H * 0.06 },
            p3: { x: exitX + tailLen, y: exitY - H * 0.2 },
            steps: 22,
          },
        ],
        (u) => {
          const swell = u < 0.22 ? 0.55 + (u / 0.22) * 0.4 : 0.95 * Math.pow(1 - (u - 0.22) / 0.78, 1.65);
          return baseW * Math.max(0.1, swell);
        },
        color
      ),
    });
  } else if (recipe.flourishKind === 'executive-bar') {
    // Crisp, understated executive underline stroke (干练利落短收笔)
    const startX = glyphBounds.minX + spanW * 0.18;
    const endX = glyphBounds.maxX + H * 0.22;
    const barY = bottomY + H * 0.13;
    strokes.push({
      alpha: 0.92,
      stroke: buildCubicStroke(
        [
          {
            p0: { x: startX, y: barY + H * 0.04 },
            c1: { x: startX + (endX - startX) * 0.35, y: barY + H * 0.01 },
            c2: { x: startX + (endX - startX) * 0.72, y: barY - H * 0.02 },
            p3: { x: endX, y: barY - H * 0.07 },
            steps: 24,
          },
        ],
        (u) => {
          if (u < 0.15) return baseW * (0.28 + (u / 0.15) * 0.62);
          if (u < 0.55) return baseW * 0.88;
          const t = (u - 0.55) / 0.45;
          return baseW * Math.max(0.12, 0.88 * Math.pow(1 - t, 1.5));
        },
        color
      ),
    });
  } else if (recipe.flourishKind === 'brush-press') {
    // Bold calligraphic terminal press & sweep (浓墨顿笔收锋)
    const sweepLen = Math.min(H * 0.46, spanW * 0.28);
    strokes.push({
      alpha: 0.96,
      stroke: buildCubicStroke(
        [
          {
            p0: { x: exitX - H * 0.06, y: exitY - H * 0.04 },
            c1: { x: exitX + sweepLen * 0.22, y: exitY + H * 0.11 },
            c2: { x: exitX + sweepLen * 0.65, y: exitY + H * 0.1 },
            p3: { x: exitX + sweepLen, y: exitY - H * 0.05 },
            steps: 20,
          },
        ],
        (u) => {
          if (u < 0.25) return baseW * (0.72 + (u / 0.25) * 0.46);
          const t = (u - 0.25) / 0.75;
          return baseW * Math.max(0.14, 1.18 * Math.pow(1 - t, 1.45));
        },
        color
      ),
    });
  } else if (recipe.flourishKind === 'star-ribbon') {
    // Iconic celebrity ribbon-sweep under-flourish (飘带式下划回锋)
    const apexX = glyphBounds.maxX + H * 0.28;
    const apexY = exitY + H * 0.04;
    const leftTurnX = glyphBounds.minX + spanW * 0.14;
    const leftTurnY = bottomY + H * 0.145;
    const flickEndX = glyphBounds.minX + spanW * 0.78;
    const flickEndY = bottomY + H * 0.085;

    strokes.push({
      alpha: 0.95,
      stroke: buildCubicStroke(
        [
          {
            p0: { x: exitX - H * 0.04, y: exitY - H * 0.06 },
            c1: { x: exitX + H * 0.16, y: exitY - H * 0.08 },
            c2: { x: apexX + H * 0.05, y: apexY - H * 0.02 },
            p3: { x: apexX - H * 0.04, y: apexY + H * 0.085 },
            steps: 16,
          },
          {
            p0: { x: apexX - H * 0.04, y: apexY + H * 0.085 },
            c1: { x: apexX - H * 0.32, y: bottomY + H * 0.18 },
            c2: { x: leftTurnX + spanW * 0.14, y: leftTurnY + H * 0.04 },
            p3: { x: leftTurnX, y: leftTurnY },
            steps: 22,
          },
          {
            p0: { x: leftTurnX, y: leftTurnY },
            c1: { x: leftTurnX + spanW * 0.16, y: leftTurnY - H * 0.055 },
            c2: { x: flickEndX - spanW * 0.16, y: flickEndY + H * 0.03 },
            p3: { x: flickEndX, y: flickEndY - H * 0.035 },
            steps: 20,
          },
        ],
        (u) => {
          if (u < 0.22) return baseW * (0.35 + (u / 0.22) * 0.58);
          if (u < 0.62) return baseW * (0.93 - (u - 0.22) * 0.65);
          const t = (u - 0.62) / 0.38;
          return baseW * Math.max(0.1, 0.67 * Math.pow(1 - t, 1.55));
        },
        color
      ),
    });
  } else if (recipe.flourishKind === 'copperplate-swash') {
    // Graceful copperplate hairline-swell-hairline under-swash (欧美花体优雅拖尾)
    const startX = glyphBounds.minX + spanW * 0.2;
    const endX = glyphBounds.maxX + H * 0.24;
    const swashY = bottomY + H * 0.15;
    strokes.push({
      alpha: 0.9,
      stroke: buildCubicStroke(
        [
          {
            p0: { x: startX, y: swashY + H * 0.02 },
            c1: { x: startX + (endX - startX) * 0.25, y: swashY + H * 0.12 },
            c2: { x: startX + (endX - startX) * 0.72, y: swashY - H * 0.08 },
            p3: { x: endX, y: swashY - H * 0.13 },
            steps: 28,
          },
        ],
        (u) => baseW * (0.16 + 0.68 * Math.pow(Math.sin(u * Math.PI), 1.35)),
        color
      ),
    });
  }

  return strokes;
}

// ---------------------------------------------------------------------------
// Core Layout & Rendering Engine
// ---------------------------------------------------------------------------

function renderArtSignatureInternal(
  ctx: CanvasRenderingContext2D,
  options: ArtSignatureOptions,
  logicalWidth: number,
  logicalHeight: number,
  scale: number
): void {
  if (logicalWidth <= 0 || logicalHeight <= 0 || scale <= 0) return;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, Math.round(logicalWidth * scale), Math.round(logicalHeight * scale));

  const cleanedText = normalizeSignatureText(options.text);
  if (!cleanedText) {
    ctx.restore();
    return;
  }

  const style = getArtSignatureStyle(options.styleId);
  const recipe = STYLE_RECIPES[style.id] ?? STYLE_RECIPES['one-stroke'];
  const color: ArtInkColor = options.color === '#0B3D91' ? '#0B3D91' : '#000000';
  const showFlourish = style.supportsFlourish && (options.flourish ?? true);
  const slantDeg = clamp(options.slant ?? style.defaultSlant, -18, 18);
  const spacingRatio = clamp(options.spacing ?? style.defaultSpacing, -0.28, 0.28);
  const strokeWeight = clamp(options.strokeWeight ?? style.defaultStrokeWeight, 0, 2);

  const slantRad = (slantDeg * Math.PI) / 180;
  const baselineRad = (recipe.baselineAngleDeg * Math.PI) / 180;

  const tokens = tokenizeSignature(cleanedText);
  const nonSpaceTokens = tokens.filter((t) => t.kind !== 'space');
  const isCompactName = nonSpaceTokens.length <= 5;
  const isAllLatin = nonSpaceTokens.every((t) => t.kind === 'latin');

  // Measure and position each token in canonical design space
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  const placed: PlacedToken[] = [];
  const glyphBounds = createEmptyBounds();
  let cursorX = 0;
  let visibleIndex = 0;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === 'space') {
      cursorX += BASE_FONT_SIZE * (isAllLatin ? 0.34 : 0.28);
      continue;
    }

    let scaleFactor = 1.0;
    let yOffsetEm = 0;
    let rotDeg = 0;

    if (token.kind === 'cjk') {
      if (isCompactName) {
        scaleFactor = recipe.charScales[visibleIndex] ?? 0.96;
        yOffsetEm = recipe.charYOffsets[visibleIndex] ?? 0;
        rotDeg = recipe.charRotations[visibleIndex] ?? 0;
      } else {
        // Long Chinese names: gentle hero emphasis on first char only, clean readability for the rest
        scaleFactor = visibleIndex === 0 ? Math.min(recipe.firstCharScale, 1.15) : 0.98;
        yOffsetEm = visibleIndex % 2 === 0 ? -0.015 : 0.02;
        rotDeg = visibleIndex % 2 === 0 ? -1.0 : 0.8;
      }
    } else {
      // Latin word run: preserve seamless cursive connectivity!
      scaleFactor = recipe.preferLatinRunBoost * (visibleIndex === 0 && nonSpaceTokens.length <= 3 ? 1.04 : 0.98);
      yOffsetEm = visibleIndex === 0 ? -0.01 : 0.01;
      rotDeg = 0;
    }

    const fontSize = BASE_FONT_SIZE * scaleFactor;
    const metrics = measureTokenMetrics(ctx, token.text, fontSize, style.fontFamily);

    // Extra spacing between tokens (tight negative kerning for CJK cursive signatures)
    if (placed.length > 0 && tokens[i - 1]?.kind !== 'space') {
      const effectiveSpacing = token.kind === 'latin' ? Math.max(spacingRatio, -0.04) : spacingRatio;
      cursorX += BASE_FONT_SIZE * effectiveSpacing;
    }

    const centerX = cursorX + metrics.width * 0.5;
    const baselineY = BASE_FONT_SIZE * yOffsetEm;
    const rotRad = (rotDeg * Math.PI) / 180;

    // Conservative visual ink overhang margin for sweeping cursive strokes
    const overhangX = fontSize * (token.kind === 'latin' ? 0.14 : 0.11);
    const overhangY = fontSize * 0.1;

    const minX = centerX - Math.max(metrics.left, metrics.width * 0.5) - overhangX;
    const maxX = centerX + Math.max(metrics.right, metrics.width * 0.5) + overhangX;
    const minY = baselineY - metrics.ascent - overhangY;
    const maxY = baselineY + metrics.descent + overhangY;

    placed.push({
      token,
      x: centerX,
      y: baselineY,
      fontSize,
      rotationRad: rotRad,
      width: metrics.width,
      ascent: metrics.ascent,
      descent: metrics.descent,
      minX: centerX - metrics.width * 0.5,
      maxX: centerX + metrics.width * 0.5,
      minY: baselineY - metrics.ascent,
      maxY: baselineY + metrics.descent,
    });

    expandBounds(glyphBounds, minX, minY);
    expandBounds(glyphBounds, maxX, maxY);

    cursorX += metrics.width;
    visibleIndex++;
  }

  if (placed.length === 0) {
    ctx.restore();
    return;
  }

  // Generate flourishes in design space relative to actual glyph bounds
  const flourishes = showFlourish
    ? generateStyleFlourishes(recipe, placed, glyphBounds, color, strokeWeight)
    : [];

  // Compute total bounding box AFTER global slant / baseline / aspect transform
  const totalBounds = createEmptyBounds();
  const sampleCorners = (b: Bounds) => {
    const pts = [
      { x: b.minX, y: b.minY },
      { x: b.maxX, y: b.minY },
      { x: b.minX, y: b.maxY },
      { x: b.maxX, y: b.maxY },
    ];
    for (const pt of pts) {
      const t = applyGlobalPointTransform(
        pt.x,
        pt.y,
        slantRad,
        baselineRad,
        recipe.aspectX,
        recipe.aspectY
      );
      expandBounds(totalBounds, t.x, t.y);
    }
  };
  sampleCorners(glyphBounds);

  for (const item of flourishes) {
    for (const pt of item.stroke.points) {
      const t = applyGlobalPointTransform(
        pt.x,
        pt.y,
        slantRad,
        baselineRad,
        recipe.aspectX,
        recipe.aspectY
      );
      expandBounds(totalBounds, t.x, t.y, pt.w * 0.75 + 4);
    }
  }

  const totalW = Math.max(totalBounds.maxX - totalBounds.minX, 1);
  const totalH = Math.max(totalBounds.maxY - totalBounds.minY, 1);

  // Adaptive padding: tighter on compact style preview cards, balanced on main canvas/export
  const isMiniPreview = logicalHeight < 96 || logicalWidth < 210;
  const padXRatio = isMiniPreview ? 0.06 : 0.085;
  const padYRatio = isMiniPreview ? 0.08 : 0.115;

  const availW = logicalWidth * (1 - 2 * padXRatio);
  const availH = logicalHeight * (1 - 2 * padYRatio);

  let fitScale = Math.min(availW / totalW, availH / totalH);

  // Prevent a single narrow character from bloating excessively on very wide canvases
  if (nonSpaceTokens.length === 1 && cleanedText.length === 1) {
    const maxSingleScale = (availH * 0.86) / totalH;
    fitScale = Math.min(fitScale, maxSingleScale);
  }

  const centerDesignX = (totalBounds.minX + totalBounds.maxX) * 0.5;
  const centerDesignY = (totalBounds.minY + totalBounds.maxY) * 0.5;

  // Apply unified physical-pixel transform:
  // canvas center -> fitScale -> global baseline rotation -> cursive slant -> aspect scale
  ctx.scale(scale, scale);
  ctx.translate(logicalWidth * 0.5, logicalHeight * 0.5);
  ctx.scale(fitScale, fitScale);
  ctx.translate(-centerDesignX, -centerDesignY);

  // Apply the exact same global transform matrix used in applyGlobalPointTransform:
  // p' = R(baselineRad) * SkewX(-tan(slantRad)) * Scale(aspectX, aspectY) * p
  ctx.rotate(baselineRad);
  ctx.transform(1, 0, -Math.tan(slantRad), 1, 0, 0);
  ctx.scale(recipe.aspectX, recipe.aspectY);

  // 1. Render subtle ligatures behind glyphs, and primary flourishes cleanly
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Render glyphs
  for (const item of placed) {
    ctx.save();
    ctx.translate(item.x, item.y);
    if (item.rotationRad !== 0) {
      ctx.rotate(item.rotationRad);
    }
    ctx.font = `400 ${item.fontSize}px ${style.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';

    if (strokeWeight > 0.04) {
      const lw = strokeWeight * item.fontSize * 0.022;
      ctx.lineWidth = lw;
      ctx.strokeText(item.token.text, 0, 0);
      // Slight calligraphic nib press for rich brush depth
      if (strokeWeight >= 0.7) {
        ctx.fillText(item.token.text, lw * 0.22, lw * 0.16);
      }
    }
    ctx.fillText(item.token.text, 0, 0);
    ctx.restore();
  }

  // Render calligraphic flourishes using the shared variable-width Bezier pen engine
  for (const item of flourishes) {
    ctx.save();
    ctx.globalAlpha = item.alpha;
    drawStroke(ctx, item.stroke);
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Render an artistic signature onto any target 2D canvas context.
 * Automatically scales and centers 1~20+ CJK/Latin characters without clipping.
 * If a newly typed character's WOFF2 unicode-range slice is not yet loaded,
 * triggers background loading and safely repaints once ready.
 */
export function renderArtSignatureToCanvas(
  ctx: CanvasRenderingContext2D,
  options: ArtSignatureOptions,
  logicalWidth: number,
  logicalHeight: number,
  scale: number
): void {
  const nextGen = (canvasRenderGen.get(ctx) ?? 0) + 1;
  canvasRenderGen.set(ctx, nextGen);

  renderArtSignatureInternal(ctx, options, logicalWidth, logicalHeight, scale);

  const cleanedText = normalizeSignatureText(options.text);
  if (!cleanedText) return;

  const style = getArtSignatureStyle(options.styleId);
  if (!isFontReadyForText(style, cleanedText)) {
    void ensureArtFontsLoaded(style.id, cleanedText).then(() => {
      if (canvasRenderGen.get(ctx) !== nextGen) return;
      if (ctx.canvas.width === 0 || ctx.canvas.height === 0) return;
      renderArtSignatureInternal(ctx, options, logicalWidth, logicalHeight, scale);
    });
  }
}

/**
 * Render an artistic signature at high DPI on an offscreen transparent canvas
 * (after awaiting exact font loading) and auto-trim transparent borders
 * with tight safety padding.
 */
export async function exportTrimmedArtSignature(
  options: ArtSignatureOptions
): Promise<TrimmedSignature | null> {
  const cleanedText = normalizeSignatureText(options.text);
  if (!cleanedText) {
    return null;
  }

  // Guarantee exact font slices for the user's input text are loaded before rendering
  await ensureArtFontsLoaded(options.styleId, cleanedText);

  const logicalW = 1200;
  const logicalH = 480;
  const scale = 2; // 2400 x 960 physical px (~300+ DPI crispness)
  const fullW = logicalW * scale;
  const fullH = logicalH * scale;

  const offscreen = document.createElement('canvas');
  offscreen.width = fullW;
  offscreen.height = fullH;
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  renderArtSignatureInternal(
    ctx,
    { ...options, text: cleanedText },
    logicalW,
    logicalH,
    scale
  );

  const imgData = ctx.getImageData(0, 0, fullW, fullH);
  const data = imgData.data;

  let minX = fullW;
  let minY = fullH;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < fullH; y++) {
    const rowOffset = y * fullW * 4;
    for (let x = 0; x < fullW; x++) {
      const alpha = data[rowOffset + x * 4 + 3];
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  // Tight safety padding (~12 logical px scaled)
  const pad = Math.round(12 * scale);
  const cropX = Math.max(0, minX - pad);
  const cropY = Math.max(0, minY - pad);
  const cropRight = Math.min(fullW, maxX + 1 + pad);
  const cropBottom = Math.min(fullH, maxY + 1 + pad);

  const cropW = Math.max(1, cropRight - cropX);
  const cropH = Math.max(1, cropBottom - cropY);

  const trimmed = document.createElement('canvas');
  trimmed.width = cropW;
  trimmed.height = cropH;
  const tCtx = trimmed.getContext('2d');
  if (!tCtx) return null;

  tCtx.drawImage(offscreen, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

  return {
    dataUrl: trimmed.toDataURL('image/png'),
    width: cropW,
    height: cropH,
  };
}
