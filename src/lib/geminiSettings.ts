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

const KEY_STORAGE = 'gemini_api_key';
const MODEL_STORAGE = 'gemini_model';
export const GEMINI_SETTINGS_EVENT = 'gemini-settings-changed';

function safeGet(name: string): string {
  try {
    return localStorage.getItem(name) || '';
  } catch {
    return '';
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
  return normalizeGeminiApiKey(safeGet(KEY_STORAGE));
}

export function getGeminiModel(): string {
  const stored = safeGet(MODEL_STORAGE);
  return GEMINI_MODELS.some((m) => m.id === stored) ? stored : DEFAULT_GEMINI_MODEL;
}

export function saveGeminiSettings(apiKey: string, model: string): void {
  try {
    localStorage.setItem(KEY_STORAGE, normalizeGeminiApiKey(apiKey));
    localStorage.setItem(MODEL_STORAGE, model);
  } catch {
    // storage unavailable (private mode) — ignore
  }
  window.dispatchEvent(new Event(GEMINI_SETTINGS_EVENT));
}

export function clearGeminiApiKey(): void {
  try {
    localStorage.removeItem(KEY_STORAGE);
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
