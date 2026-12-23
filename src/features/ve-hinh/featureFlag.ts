/**
 * Feature switch for the standalone "Vẽ hình" (Geometry & Diagram Studio) module.
 * - Enabled by default across local, preview, and official production environments.
 * - Still supports instant emergency disable via `VITE_ENABLE_VE_HINH=false`,
 *   query parameter `?veHinh=0`, or `localStorage` (`apptotoan_feature_ve_hinh=false`).
 */

export const VE_HINH_STORAGE_FLAG_KEY = 'apptotoan_feature_ve_hinh';

export function isVeHinhEnabled(): boolean {
  const envVal = String((import.meta as any).env?.VITE_ENABLE_VE_HINH ?? '').trim().toLowerCase();
  if (envVal === 'false' || envVal === '0') return false;
  if (envVal === 'true' || envVal === '1') return true;

  if (typeof window !== 'undefined') {
    try {
      const qFlag = new URLSearchParams(window.location.search).get('veHinh')?.trim().toLowerCase();
      if (qFlag === '0' || qFlag === 'false') return false;
      if (qFlag === '1' || qFlag === 'true') return true;
      const localVal = String(window.localStorage.getItem(VE_HINH_STORAGE_FLAG_KEY) ?? '').trim().toLowerCase();
      if (localVal === 'false' || localVal === '0') return false;
      if (localVal === 'true' || localVal === '1') return true;
    } catch {
      // Ignore storage access restrictions
    }
  }

  return true;
}
