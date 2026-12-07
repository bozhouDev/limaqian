import { t } from '../i18n/zh-CN';
import type {
  ApiErrorPayload,
  ExportFormat,
  FieldItem,
  MobileSignData,
  SessionCreateResponse,
  SlotNumber,
  WorkspaceData,
} from '../types/api';

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }

  get isExpiredOrDestroyed(): boolean {
    return this.status === 410 || this.code === 'session_expired_or_destroyed';
  }
}

async function parseError(res: Response): Promise<ApiError> {
  let code = 'unknown_error';
  let message: string = t.common.unknownError;

  try {
    const data = (await res.json()) as ApiErrorPayload;
    if (data) {
      if (typeof data.error === 'string') code = data.error;
      if (typeof data.message === 'string') {
        message = data.message;
      } else if (typeof data.detail === 'string') {
        message = data.detail;
      } else if (data.detail && typeof data.detail === 'object') {
        if (data.detail.error) code = data.detail.error;
        if (data.detail.message) message = data.detail.message;
      }
    }
  } catch {
    if (res.status === 410) {
      code = 'session_expired_or_destroyed';
      message = t.expired.message;
    } else if (res.status === 413) {
      code = 'file_too_large';
      message = t.home.errors.fileTooLarge;
    } else if (res.statusText) {
      message = res.statusText;
    }
  }

  if (res.status === 410 && !message) {
    message = t.expired.message;
  }

  return new ApiError(res.status, code, message);
}

/**
 * Normalize backend-returned API asset URLs so relative paths work seamlessly via Vite proxy or same-origin,
 * and append workspace token + optional cache buster cleanly.
 */
export function buildAssetUrl(
  rawUrl: string,
  token?: string,
  cacheBuster?: string | null
): string {
  if (!rawUrl) return '';
  let url = rawUrl;

  // If backend returned an absolute URL on the same API path (e.g. http://127.0.0.1:8000/api/...),
  // keep relative /api/... when running on a different dev port so Vite proxy handles it without CORS.
  try {
    if (/^https?:\/\//i.test(rawUrl)) {
      const parsed = new URL(rawUrl);
      if (parsed.pathname.startsWith('/api/')) {
        url = `${parsed.pathname}${parsed.search}`;
      }
    }
  } catch {
    // Keep rawUrl
  }

  const hasQuery = url.includes('?');
  const params = new URLSearchParams();
  if (token && !url.includes('token=')) {
    params.set('token', token);
  }
  if (cacheBuster) {
    params.set('t', cacheBuster);
  }
  const extra = params.toString();
  if (!extra) return url;
  return `${url}${hasQuery ? '&' : '?'}${extra}`;
}

/**
 * Construct browser-reachable mobile signing URL based on current origin when backend returns localhost/internal origin.
 */
export function resolveMobileSignUrl(rawUrl: string, signToken: string): string {
  if (typeof window === 'undefined') return rawUrl;
  const fallback = `${window.location.origin}/s/${signToken}`;
  if (!rawUrl) return fallback;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    // Use current browser origin so Vite dev (5173) or reverse-proxied host matches what the user opened.
    return `${window.location.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return fallback;
  }
}

export async function createSession(file: File): Promise<SessionCreateResponse> {
  const formData = new FormData();
  formData.append('file', file);

  let res: Response;
  try {
    res = await fetch('/api/v1/sessions', {
      method: 'POST',
      body: formData,
    });
  } catch {
    throw new ApiError(0, 'network_error', t.common.networkError);
  }

  if (!res.ok) {
    throw await parseError(res);
  }
  return (await res.json()) as SessionCreateResponse;
}

export async function getWorkspace(workspaceToken: string): Promise<WorkspaceData> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/workspace/${encodeURIComponent(workspaceToken)}`, {
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'network_error', t.common.networkError);
  }
  if (!res.ok) {
    throw await parseError(res);
  }
  return (await res.json()) as WorkspaceData;
}

export async function saveFields(
  sessionId: string,
  workspaceToken: string,
  fields: FieldItem[]
): Promise<{ fields: FieldItem[] }> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/fields`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${workspaceToken}`,
      },
      body: JSON.stringify({ fields }),
    });
  } catch {
    throw new ApiError(0, 'network_error', t.common.networkError);
  }
  if (!res.ok) {
    throw await parseError(res);
  }
  return (await res.json()) as { fields: FieldItem[] };
}

function extractDownloadFilename(
  disposition: string | null,
  originalFileName: string,
  format: ExportFormat
): string {
  if (disposition) {
    // Prefer RFC 5987 filename*=UTF-8''...
    const utf8Match = disposition.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
    if (utf8Match?.[1]) {
      try {
        return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ''));
      } catch {
        // fallback below
      }
    }
    const basicMatch = disposition.match(/filename\s*=\s*"?([^";\r\n]+)"?/i);
    if (basicMatch?.[1] && !basicMatch[1].startsWith('signed.')) {
      return basicMatch[1].trim();
    }
  }
  const stem = originalFileName.replace(/\.[^/.]+$/, '') || 'contract';
  return `${stem}-已签署.${format}`;
}

export async function exportDocument(
  sessionId: string,
  workspaceToken: string,
  format: ExportFormat,
  originalFileName: string
): Promise<{ filename: string }> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}/export`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${workspaceToken}`,
      },
      body: JSON.stringify({ format }),
    });
  } catch {
    throw new ApiError(0, 'network_error', t.common.networkError);
  }
  if (!res.ok) {
    throw await parseError(res);
  }

  const blob = await res.blob();
  const filename = extractDownloadFilename(
    res.headers.get('Content-Disposition'),
    originalFileName,
    format
  );

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);

  return { filename };
}

export async function destroySession(sessionId: string, workspaceToken: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${workspaceToken}`,
      },
    });
  } catch {
    throw new ApiError(0, 'network_error', t.common.networkError);
  }
  if (!res.ok && res.status !== 410) {
    throw await parseError(res);
  }
}

export async function getMobileSignInfo(signToken: string): Promise<MobileSignData> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/sign/${encodeURIComponent(signToken)}`, {
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'network_error', t.common.networkError);
  }
  if (!res.ok) {
    throw await parseError(res);
  }
  return (await res.json()) as MobileSignData;
}

export async function postMobileStatus(
  signToken: string,
  status: 'writing' | 'idle'
): Promise<void> {
  try {
    await fetch(`/api/v1/sign/${encodeURIComponent(signToken)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
  } catch {
    // Non-blocking status notification
  }
}

export async function submitMobileSignature(
  signToken: string,
  slot: SlotNumber,
  imageBase64: string
): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/v1/sign/${encodeURIComponent(signToken)}/slots/${slot}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_base64: imageBase64 }),
    });
  } catch {
    throw new ApiError(0, 'network_error', t.common.networkError);
  }
  if (!res.ok) {
    throw await parseError(res);
  }
}
