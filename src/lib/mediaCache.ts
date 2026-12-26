import { apiFetch, getAuthToken } from './api';

const mediaUrlCache = new Map<string, string>();
const inFlightIds = new Set<string>();
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function subscribeMediaCache(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function clearMediaCache(): void {
  mediaUrlCache.forEach((url) => {
    if (url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
  });
  mediaUrlCache.clear();
  inFlightIds.clear();
}

export function getCachedMediaUrl(mediaId: string | undefined): string | undefined {
  if (!mediaId) return undefined;
  return mediaUrlCache.get(mediaId);
}

export function setCachedMediaBlob(mediaId: string, blob: Blob): string {
  const existing = mediaUrlCache.get(mediaId);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  mediaUrlCache.set(mediaId, url);
  notifyListeners();
  return url;
}

function base64ToBlob(b64: string, mimeType: string): Blob {
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Loads up to hundreds of authorized media IDs in chunked batch requests (1 SQL query per batch).
 */
export async function preloadMediaIds(rawIds: string[]): Promise<void> {
  const missing = Array.from(
    new Set(
      rawIds.filter(
        (id) => Boolean(id) && !mediaUrlCache.has(id) && !inFlightIds.has(id),
      ),
    ),
  );
  if (missing.length === 0) return;

  missing.forEach((id) => inFlightIds.add(id));
  const CHUNK = 120;
  try {
    for (let i = 0; i < missing.length; i += CHUNK) {
      const slice = missing.slice(i, i + CHUNK);
      const res = await apiFetch<{
        items: Record<string, { mimeType: string; filename: string; dataBase64: string }>;
      }>('/api/media/batch', {
        method: 'POST',
        body: JSON.stringify({ ids: slice }),
      });
      const items = res.items || {};
      let updated = false;
      for (const [id, entry] of Object.entries(items)) {
        if (entry?.dataBase64 && !mediaUrlCache.has(id)) {
          const blob = base64ToBlob(entry.dataBase64, entry.mimeType || 'application/octet-stream');
          mediaUrlCache.set(id, URL.createObjectURL(blob));
          updated = true;
        }
      }
      if (updated) notifyListeners();
    }
  } catch (err) {
    console.warn('Batch media preload failed:', err);
  } finally {
    missing.forEach((id) => inFlightIds.delete(id));
  }
}

export async function fetchSingleMediaUrl(mediaId: string): Promise<string | null> {
  if (!mediaId) return null;
  const cached = mediaUrlCache.get(mediaId);
  if (cached) return cached;

  const headers: Record<string, string> = {};
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`/api/media/${encodeURIComponent(mediaId)}`, { headers });
  if (!res.ok) return null;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  mediaUrlCache.set(mediaId, url);
  notifyListeners();
  return url;
}

export interface UploadedImageResult {
  mediaId: string;
  mimeType: string;
  filename: string;
  byteLength?: number;
  sha256?: string;
}

export async function uploadTeacherImageFile(file: File): Promise<UploadedImageResult> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (file.type && !allowed.includes(file.type)) {
    throw new Error('Chỉ hỗ trợ ảnh định dạng PNG, JPG/JPEG hoặc WebP.');
  }
  if (file.size > 4 * 1024 * 1024) {
    throw new Error('Kích thước ảnh vượt quá 4MB. Vui lòng chọn ảnh nhỏ hơn.');
  }
  const fd = new FormData();
  fd.append('file', file);
  const res = await apiFetch<UploadedImageResult>('/api/teacher/media/upload', {
    method: 'POST',
    body: fd,
  });
  setCachedMediaBlob(res.mediaId, file);
  return res;
}

async function compressStudentPhotoIfNeeded(file: File): Promise<File> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  const needsConvert = Boolean(file.type && !allowed.includes(file.type));
  const needsShrink = file.size > 3.2 * 1024 * 1024;
  if (!needsConvert && !needsShrink) return file;

  if (typeof window === 'undefined' || typeof document === 'undefined') return file;
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode_failed'));
        el.src = objectUrl;
      });
      const maxDim = 2048;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (w > maxDim || h > maxDim) {
        const scale = Math.min(maxDim / w, maxDim / h);
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
      if (!blob) return file;
      const baseName = (file.name || 'bai-lam').replace(/\.[^.]+$/, '');
      return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return file;
  }
}

export async function uploadStudentImageFile(file: File): Promise<UploadedImageResult> {
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Chỉ hỗ trợ ảnh bài làm định dạng PNG, JPG/JPEG hoặc WebP.');
  }
  const processed = await compressStudentPhotoIfNeeded(file);
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (processed.type && !allowed.includes(processed.type)) {
    throw new Error('Chỉ hỗ trợ ảnh bài làm định dạng PNG, JPG/JPEG hoặc WebP.');
  }
  if (processed.size > 8 * 1024 * 1024) {
    throw new Error('Ảnh bài làm vượt quá 8MB sau khi nén. Vui lòng chọn ảnh nhỏ hơn.');
  }
  const fd = new FormData();
  fd.append('file', processed);
  const res = await apiFetch<UploadedImageResult>('/api/student/media/upload', {
    method: 'POST',
    body: fd,
  });
  setCachedMediaBlob(res.mediaId, processed);
  return res;
}
