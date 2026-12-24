// Gemini API key & model preference — stored ONLY in this browser's localStorage.
// The key is sent to our server solely on AI exam-generation requests
// (headers X-Gemini-Api-Key / X-Gemini-Model) and is never persisted server-side.

export interface GeminiModelOption {
  id: string;
  label: string;
  description: string;
  isDefault?: boolean;
}

// Display order required by AI_INSTRUCTIONS.md
export const GEMINI_MODELS: GeminiModelOption[] = [
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash',
    description: 'Nhanh, tiết kiệm quota (mặc định)',
    isDefault: true,
  },
  {
    id: 'gemini-3-pro-preview',
    label: 'Gemini 3 Pro',
    description: 'Suy luận mạnh, phù hợp đề khó',
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    description: 'Ổn định, dự phòng khi model mới quá tải',
  },
];

export const DEFAULT_GEMINI_MODEL = GEMINI_MODELS[0].id;
export const GEMINI_KEY_URL = 'https://aistudio.google.com/api-keys';

const LEGACY_KEY_STORAGE = 'gemini_api_key';
const LEGACY_MODEL_STORAGE = 'gemini_model';
export const GEMINI_SETTINGS_EVENT = 'gemini-settings-changed';

// Active authenticated user scope in memory (e.g. 'real:owner_admin', 'real:staff_tch_xxx').
// Never falls back to legacy unscoped keys for non-admin staff teachers!
let activeUserScope: string | null = null;

function safeGet(name: string): string {
  try {
    return localStorage.getItem(name) || '';
  } catch {
    return '';
  }
}

function getScopedStorageKey(base: string): string | null {
  if (!activeUserScope) return null;
  return `${base}::${activeUserScope}`;
}

export function getActiveStorageScope(): string | null {
  return activeUserScope;
}

export function setGeminiSettingsScope(scope: string | null): void {
  activeUserScope = scope ? scope.trim() : null;
  // One-time safe migration of pre-multitenant browser API key ONLY for primary Admin account
  // so Admin never loses their saved key while Staff Teachers NEVER inherit Admin's key.
  if (activeUserScope === 'real:owner_admin' || activeUserScope === 'demo:owner_admin') {
    try {
      const legacyKey = localStorage.getItem(LEGACY_KEY_STORAGE);
      const legacyModel = localStorage.getItem(LEGACY_MODEL_STORAGE);
      const adminKeyName = `${LEGACY_KEY_STORAGE}::real:owner_admin`;
      const adminModelName = `${LEGACY_MODEL_STORAGE}::real:owner_admin`;
      if (legacyKey && !localStorage.getItem(adminKeyName)) {
        localStorage.setItem(adminKeyName, normalizeGeminiApiKey(legacyKey));
      }
      if (legacyModel && !localStorage.getItem(adminModelName)) {
        localStorage.setItem(adminModelName, legacyModel);
      }
      if (legacyKey !== null) localStorage.removeItem(LEGACY_KEY_STORAGE);
      if (legacyModel !== null) localStorage.removeItem(LEGACY_MODEL_STORAGE);
    } catch {
      // ignore storage errors
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(GEMINI_SETTINGS_EVENT));
  }
}

export function normalizeGeminiApiKey(raw: string): string {
  let k = raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  k = k.replace(/^(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_API_KEY|API_KEY)\s*=\s*/i, '').trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    k = k.slice(1, -1).trim();
  }
  return k;
}

export function getGeminiApiKey(): string {
  const keyName = getScopedStorageKey(LEGACY_KEY_STORAGE);
  if (!keyName) return '';
  return normalizeGeminiApiKey(safeGet(keyName));
}

export function getGeminiModel(): string {
  const modelName = getScopedStorageKey(LEGACY_MODEL_STORAGE);
  if (!modelName) return DEFAULT_GEMINI_MODEL;
  const stored = safeGet(modelName);
  return GEMINI_MODELS.some((m) => m.id === stored) ? stored : DEFAULT_GEMINI_MODEL;
}

export function saveGeminiSettings(apiKey: string, model: string): void {
  const keyName = getScopedStorageKey(LEGACY_KEY_STORAGE);
  const modelName = getScopedStorageKey(LEGACY_MODEL_STORAGE);
  if (!keyName || !modelName) return;
  try {
    localStorage.setItem(keyName, normalizeGeminiApiKey(apiKey));
    localStorage.setItem(modelName, model);
  } catch {
    // storage unavailable (private mode) — ignore
  }
  window.dispatchEvent(new Event(GEMINI_SETTINGS_EVENT));
}

export function clearGeminiApiKey(): void {
  const keyName = getScopedStorageKey(LEGACY_KEY_STORAGE);
  if (!keyName) return;
  try {
    localStorage.removeItem(keyName);
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(GEMINI_SETTINGS_EVENT));
}

export function isValidGeminiKeyFormat(key: string): boolean {
  const cleaned = normalizeGeminiApiKey(key);
  // Supports both classic AIza... keys and newer Google AQ.... keys (which contain dots)
  return /^[!-~]{16,}$/.test(cleaned);
}
