export type LocalSignatureSource = 'handwrite' | 'art' | 'upload';

export interface SavedLocalSignature {
  id: string;
  label: string;
  source: LocalSignatureSource;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: string;
  lastUsedAt: string;
}

export type LocalStorageErrorCode =
  | 'unavailable'
  | 'quota_exceeded'
  | 'invalid_image'
  | 'unknown';

export interface SaveLocalSignatureInput {
  dataUrl: string;
  width?: number;
  height?: number;
  label?: string;
  source: LocalSignatureSource;
}

export interface SaveLocalSignatureResult {
  ok: boolean;
  signature?: SavedLocalSignature;
  items: SavedLocalSignature[];
  deduplicated?: boolean;
  error?: LocalStorageErrorCode;
}

export const STORAGE_KEY = 'quicksign:saved_signatures:v1';
export const MAX_SAVED_SIGNATURES = 5;
export const MAX_STORED_WIDTH = 1600;

const STORAGE_PROBE_KEY = 'quicksign:__storage_probe__';
const VALID_SOURCES: ReadonlySet<string> = new Set(['handwrite', 'art', 'upload']);

function getDefaultStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    // Blocked by privacy / sandbox policy
  }
  return null;
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

function generateLocalSignatureId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `lsig_${Date.now().toString(36)}_${rand}`;
}

function sortByLastUsedDesc(items: SavedLocalSignature[]): SavedLocalSignature[] {
  return [...items].sort((a, b) => {
    const ta = Date.parse(a.lastUsedAt) || 0;
    const tb = Date.parse(b.lastUsedAt) || 0;
    if (tb !== ta) return tb - ta;
    const ca = Date.parse(a.createdAt) || 0;
    const cb = Date.parse(b.createdAt) || 0;
    return cb - ca;
  });
}

function isValidPngDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^data:image\/png(?:;[^,]+)*;base64,[A-Za-z0-9+/=\s]+$/i.test(value.trim())
  );
}

function sanitizeStoredItems(raw: unknown): SavedLocalSignature[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const cleaned: SavedLocalSignature[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id.trim() || seenIds.has(obj.id)) continue;
    if (!isValidPngDataUrl(obj.dataUrl)) continue;

    const source: LocalSignatureSource =
      typeof obj.source === 'string' && VALID_SOURCES.has(obj.source)
        ? (obj.source as LocalSignatureSource)
        : 'handwrite';
    const label =
      typeof obj.label === 'string' && obj.label.trim().length > 0
        ? obj.label.trim().slice(0, 40)
        : '本地签名';
    const width =
      typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width > 0
        ? Math.round(obj.width)
        : 0;
    const height =
      typeof obj.height === 'number' && Number.isFinite(obj.height) && obj.height > 0
        ? Math.round(obj.height)
        : 0;
    const nowIso = new Date().toISOString();
    const createdAt =
      typeof obj.createdAt === 'string' && !Number.isNaN(Date.parse(obj.createdAt))
        ? obj.createdAt
        : nowIso;
    const lastUsedAt =
      typeof obj.lastUsedAt === 'string' && !Number.isNaN(Date.parse(obj.lastUsedAt))
        ? obj.lastUsedAt
        : createdAt;

    seenIds.add(obj.id);
    cleaned.push({
      id: obj.id,
      label,
      source,
      dataUrl: obj.dataUrl.trim(),
      width,
      height,
      createdAt,
      lastUsedAt,
    });
  }

  return sortByLastUsedDesc(cleaned).slice(0, MAX_SAVED_SIGNATURES);
}

/**
 * Safely check whether browser localStorage can be read and written.
 */
export function isLocalStorageAvailable(storage?: Storage | null): boolean {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(STORAGE_PROBE_KEY, '1');
    target.removeItem(STORAGE_PROBE_KEY);
    return true;
  } catch (err) {
    // MDN standard check: QuotaExceededError with existing keys means storage is enabled, just full
    try {
      return isQuotaError(err) && target.length > 0;
    } catch {
      return false;
    }
  }
}

/**
 * List saved browser-local signatures ordered by most recently used first.
 * Never throws, even if storage is disabled or corrupted.
 */
export function listSavedSignatures(storage?: Storage | null): SavedLocalSignature[] {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return [];
  try {
    const raw = target.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return sanitizeStoredItems(parsed);
  } catch {
    return [];
  }
}

function persistItems(
  target: Storage,
  items: SavedLocalSignature[]
): { ok: true } | { ok: false; error: LocalStorageErrorCode } {
  try {
    target.setItem(STORAGE_KEY, JSON.stringify(items));
    return { ok: true };
  } catch (err) {
    if (isQuotaError(err)) {
      return { ok: false, error: 'quota_exceeded' };
    }
    return { ok: false, error: 'unknown' };
  }
}

/**
 * Downsample an oversized PNG dataURL to maxWidth (preserving transparency and aspect ratio).
 * Falls back gracefully when running outside a DOM environment.
 */
export async function downsampleSignatureDataUrl(
  dataUrl: string,
  fallbackWidth = 0,
  fallbackHeight = 0,
  maxWidth = MAX_STORED_WIDTH
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const trimmed = dataUrl.trim();
  if (!isValidPngDataUrl(trimmed)) {
    return null;
  }

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return {
      dataUrl: trimmed,
      width: Math.max(0, Math.round(fallbackWidth)),
      height: Math.max(0, Math.round(fallbackHeight)),
    };
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || Math.max(0, Math.round(fallbackWidth));
      const natH = img.naturalHeight || Math.max(0, Math.round(fallbackHeight));
      if (natW <= 0 || natH <= 0) {
        resolve(null);
        return;
      }

      if (natW <= maxWidth) {
        resolve({ dataUrl: trimmed, width: natW, height: natH });
        return;
      }

      const ratio = maxWidth / natW;
      const targetW = Math.max(1, Math.round(maxWidth));
      const targetH = Math.max(1, Math.round(natH * ratio));

      try {
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: trimmed, width: natW, height: natH });
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const scaledDataUrl = canvas.toDataURL('image/png');
        resolve({ dataUrl: scaledDataUrl, width: targetW, height: targetH });
      } catch {
        resolve({ dataUrl: trimmed, width: natW, height: natH });
      }
    };
    img.onerror = () => {
      resolve(null);
    };
    img.src = trimmed;
  });
}

/**
 * Save a signature PNG into browser localStorage with automatic downsampling (<= 1600px width),
 * identical-dataUrl deduplication, LRU eviction (max 5), and safe quota/incognito handling.
 */
export async function saveLocalSignature(
  input: SaveLocalSignatureInput,
  storage?: Storage | null
): Promise<SaveLocalSignatureResult> {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target || !isLocalStorageAvailable(target)) {
    return {
      ok: false,
      items: target ? listSavedSignatures(target) : [],
      error: 'unavailable',
    };
  }

  const normalized = await downsampleSignatureDataUrl(
    input.dataUrl,
    input.width ?? 0,
    input.height ?? 0,
    MAX_STORED_WIDTH
  );
  if (!normalized) {
    return {
      ok: false,
      items: listSavedSignatures(target),
      error: 'invalid_image',
    };
  }

  const existing = listSavedSignatures(target);
  const nowIso = new Date().toISOString();
  const cleanLabel = (input.label ?? '').trim().slice(0, 40);

  const duplicate = existing.find((item) => item.dataUrl === normalized.dataUrl);
  let savedEntry: SavedLocalSignature;
  let candidateList: SavedLocalSignature[];
  let deduplicated = false;

  if (duplicate) {
    deduplicated = true;
    savedEntry = {
      ...duplicate,
      label: cleanLabel || duplicate.label,
      width: normalized.width || duplicate.width,
      height: normalized.height || duplicate.height,
      lastUsedAt: nowIso,
    };
    candidateList = sortByLastUsedDesc([
      savedEntry,
      ...existing.filter((item) => item.id !== duplicate.id),
    ]).slice(0, MAX_SAVED_SIGNATURES);
  } else {
    savedEntry = {
      id: generateLocalSignatureId(),
      label:
        cleanLabel ||
        (input.source === 'art'
          ? '艺术签名'
          : input.source === 'upload'
            ? '本地签名'
            : '手写签名'),
      source: input.source,
      dataUrl: normalized.dataUrl,
      width: normalized.width,
      height: normalized.height,
      createdAt: nowIso,
      lastUsedAt: nowIso,
    };
    candidateList = sortByLastUsedDesc([savedEntry, ...existing]).slice(
      0,
      MAX_SAVED_SIGNATURES
    );
  }

  // Persist; if quota is tight, progressively evict oldest items to try fitting the new entry.
  let attempt = candidateList;
  while (attempt.length >= 1) {
    const res = persistItems(target, attempt);
    if (res.ok) {
      return {
        ok: true,
        signature: savedEntry,
        items: attempt,
        deduplicated,
      };
    }
    if (res.error !== 'quota_exceeded' || attempt.length === 1) {
      return {
        ok: false,
        items: existing,
        error: res.error,
      };
    }
    // Drop the oldest item (last in sorted array) and retry
    attempt = attempt.slice(0, -1);
  }

  return {
    ok: false,
    items: existing,
    error: 'quota_exceeded',
  };
}

/**
 * Mark a saved signature as just used (updates lastUsedAt and moves it to the top).
 */
export function touchSavedSignature(
  id: string,
  storage?: Storage | null
): SavedLocalSignature[] {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return [];
  const existing = listSavedSignatures(target);
  const idx = existing.findIndex((item) => item.id === id);
  if (idx === -1) return existing;

  const nowIso = new Date().toISOString();
  const touched: SavedLocalSignature = {
    ...existing[idx],
    lastUsedAt: nowIso,
  };
  const updated = sortByLastUsedDesc([
    touched,
    ...existing.filter((item) => item.id !== id),
  ]);
  persistItems(target, updated);
  return updated;
}

/**
 * Delete a single saved signature by id.
 */
export function deleteSavedSignature(
  id: string,
  storage?: Storage | null
): SavedLocalSignature[] {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return [];
  const existing = listSavedSignatures(target);
  const next = existing.filter((item) => item.id !== id);
  if (next.length === 0) {
    try {
      target.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    return [];
  }
  persistItems(target, next);
  return next;
}

/**
 * Remove all saved signatures from browser localStorage.
 */
export function clearSavedSignatures(storage?: Storage | null): boolean {
  const target = storage === undefined ? getDefaultStorage() : storage;
  if (!target) return false;
  try {
    target.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch a same-origin signature PNG URL (e.g. desktop slot image synced from phone)
 * and convert it into a normalized PNG dataURL + dimensions.
 */
export async function fetchImageUrlAsDataUrl(
  url: string
): Promise<{ dataUrl: string; width: number; height: number }> {
  const trimmedUrl = url.trim();
  if (!trimmedUrl) {
    throw new Error('Signature image URL is required');
  }

  let fetchUrl = trimmedUrl;
  if (typeof window !== 'undefined' && window.location?.origin) {
    let parsed: URL;
    try {
      parsed = new URL(trimmedUrl, window.location.origin);
    } catch {
      throw new Error('Invalid signature image URL');
    }
    if (parsed.origin !== window.location.origin) {
      throw new Error('Cross-origin signature image URL is not allowed');
    }
    fetchUrl = parsed.toString();
  }

  const res = await fetch(fetchUrl, {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch signature image (${res.status})`);
  }
  const blob = await res.blob();
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Invalid FileReader result'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image blob'));
    reader.readAsDataURL(blob);
  });

  const normalized = await downsampleSignatureDataUrl(rawDataUrl, 0, 0, MAX_STORED_WIDTH);
  if (!normalized) {
    throw new Error('Invalid PNG signature image');
  }
  return normalized;
}
