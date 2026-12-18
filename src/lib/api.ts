import { getGeminiApiKey, getGeminiModel } from './geminiSettings';

// In-memory Bearer token only (NEVER persisted in localStorage or sessionStorage)
let authTokenMemory = '';

export function setAuthToken(token: string): void {
  authTokenMemory = token;
}

export function getAuthToken(): string {
  return authTokenMemory;
}

export function clearAuthToken(): void {
  authTokenMemory = '';
}

export async function apiFetch<T = any>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (authTokenMemory) {
    headers.set('Authorization', `Bearer ${authTokenMemory}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (url.startsWith('/api/teacher-ai-tool/')) {
    const geminiKey = getGeminiApiKey();
    if (geminiKey) {
      headers.set('X-Gemini-Api-Key', geminiKey);
      headers.set('X-Gemini-Model', getGeminiModel());
    }
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    let message = `Lỗi máy chủ (${res.status})`;
    if (contentType.includes('application/json')) {
      try {
        const data = await res.json();
        if (data?.error) message = data.error;
      } catch {
        // ignore parse error
      }
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.blob()) as unknown as T;
}

export async function fetchAuthorizedPdfBytes(fileId: string): Promise<ArrayBuffer> {
  const headers: Record<string, string> = {};
  if (authTokenMemory) {
    headers.Authorization = `Bearer ${authTokenMemory}`;
  }
  const res = await fetch(`/api/pdfs/${encodeURIComponent(fileId)}`, { headers });
  if (!res.ok) {
    let msg = 'Không thể tải tệp PDF.';
    try {
      const data = await res.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.arrayBuffer();
}

export function formatVnDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

export function formatVnDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('day')}/${get('month')}/${get('year')}`;
}

export function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function removeDiacritics(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}
