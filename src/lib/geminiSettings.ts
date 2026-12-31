// Client-side AI provider settings store (Google Gemini & ShopAIKey).
// API keys are encrypted and stored strictly SERVER-SIDE per authenticated teacher.
// This module caches ONLY masked public metadata (hasKey, keyHint, model, active models) in memory
// and NEVER writes plaintext API keys to localStorage or attaches keys to URLs/headers.

import { apiFetch } from './api';
import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_MODELS_BY_PROVIDER,
  GEMINI_KEY_URL,
  getDefaultModelForProvider,
  isValidAiApiKeyFormat,
  normalizeAiApiKey,
  type AiConnectionTestResult,
  type AiModelsFetchResult,
  type AiProviderId,
  type TeacherAiSettingsPublic,
} from './aiProviders';

export { GEMINI_KEY_URL };
export const GEMINI_MODELS = DEFAULT_MODELS_BY_PROVIDER.gemini;
export const DEFAULT_GEMINI_MODEL = getDefaultModelForProvider('gemini');

const LEGACY_KEY_STORAGE = 'gemini_api_key';
const LEGACY_MODEL_STORAGE = 'gemini_model';
export const GEMINI_SETTINGS_EVENT = 'gemini-settings-changed';

function buildDefaultPublicSettings(): TeacherAiSettingsPublic {
  return {
    activeProvider: DEFAULT_AI_PROVIDER,
    providers: {
      gemini: {
        hasKey: false,
        keyHint: '',
        model: getDefaultModelForProvider('gemini'),
        models: DEFAULT_MODELS_BY_PROVIDER.gemini,
      },
      shopaikey: {
        hasKey: false,
        keyHint: '',
        model: getDefaultModelForProvider('shopaikey'),
        models: DEFAULT_MODELS_BY_PROVIDER.shopaikey,
      },
    },
    envFallbackAvailableForGemini: false,
  };
}

let activeUserScope: string | null = null;
let scopeGeneration = 0;
let currentSettings: TeacherAiSettingsPublic = buildDefaultPublicSettings();
let settingsLoaded = false;
let loadingPromise: Promise<TeacherAiSettingsPublic | null> | null = null;

function notifyChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(GEMINI_SETTINGS_EVENT));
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
  scopeGeneration += 1;
  currentSettings = buildDefaultPublicSettings();
  settingsLoaded = false;
  loadingPromise = null;
  notifyChanged();
}

export function normalizeGeminiApiKey(raw: string): string {
  return normalizeAiApiKey(raw);
}

export function isValidGeminiKeyFormat(key: string): boolean {
  return isValidAiApiKeyFormat(key);
}

export function getAiSettingsPublic(): TeacherAiSettingsPublic {
  return currentSettings;
}

export function hasLoadedAiSettings(): boolean {
  return settingsLoaded;
}

export function getActiveAiProvider(): AiProviderId {
  return currentSettings.activeProvider || DEFAULT_AI_PROVIDER;
}

export function getActiveAiModel(provider?: AiProviderId): string {
  const target = provider || getActiveAiProvider();
  return currentSettings.providers[target]?.model || getDefaultModelForProvider(target);
}

export function getGeminiModel(): string {
  return getActiveAiModel(getActiveAiProvider());
}

export function hasConfiguredAiKey(provider?: AiProviderId): boolean {
  const target = provider || getActiveAiProvider();
  const status = currentSettings.providers[target];
  if (status?.hasKey) return true;
  if (target === 'gemini' && currentSettings.envFallbackAvailableForGemini) return true;
  return false;
}

/**
 * Deprecated compatibility shim: plaintext API keys are no longer stored in the browser
 * or exposed to frontend code. Use hasConfiguredAiKey() to check availability.
 */
export function getGeminiApiKey(): string {
  return hasConfiguredAiKey() ? '__SERVER_VAULT__' : '';
}

export async function refreshAiSettingsFromServer(
  force = false,
): Promise<TeacherAiSettingsPublic | null> {
  if (!activeUserScope || (!activeUserScope.includes('owner_admin') && !activeUserScope.includes('staff_'))) {
    return null;
  }
  if (!force && settingsLoaded) {
    return currentSettings;
  }
  if (!force && loadingPromise) {
    return loadingPromise;
  }

  const capturedGen = scopeGeneration;
  const p = apiFetch<{ settings: TeacherAiSettingsPublic }>('/api/teacher/ai-settings')
    .then((res) => {
      if (capturedGen !== scopeGeneration) return null;
      if (res?.settings) {
        currentSettings = res.settings;
        settingsLoaded = true;
        notifyChanged();
      }
      return currentSettings;
    })
    .catch(() => {
      if (capturedGen === scopeGeneration) {
        settingsLoaded = true;
      }
      return null;
    })
    .finally(() => {
      if (capturedGen === scopeGeneration) {
        loadingPromise = null;
      }
    });

  loadingPromise = p;
  return p;
}

export async function saveAiSettingsToServer(payload: {
  activeProvider: AiProviderId;
  model: string;
  apiKey?: string;
  clearKey?: boolean;
}): Promise<TeacherAiSettingsPublic> {
  const capturedGen = scopeGeneration;
  const res = await apiFetch<{ settings: TeacherAiSettingsPublic }>('/api/teacher/ai-settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  if (capturedGen === scopeGeneration && res?.settings) {
    currentSettings = res.settings;
    settingsLoaded = true;
    notifyChanged();
  }
  return res.settings;
}

export async function deleteAiProviderKeyOnServer(
  provider: AiProviderId,
): Promise<TeacherAiSettingsPublic> {
  const capturedGen = scopeGeneration;
  const res = await apiFetch<{ settings: TeacherAiSettingsPublic }>(
    `/api/teacher/ai-settings/${encodeURIComponent(provider)}`,
    { method: 'DELETE' },
  );
  if (capturedGen === scopeGeneration && res?.settings) {
    currentSettings = res.settings;
    settingsLoaded = true;
    notifyChanged();
  }
  return res.settings;
}

export async function fetchAiModelsFromServer(
  provider: AiProviderId,
  apiKey?: string,
): Promise<AiModelsFetchResult & { settings?: TeacherAiSettingsPublic }> {
  const capturedGen = scopeGeneration;
  const res = await apiFetch<AiModelsFetchResult & { settings?: TeacherAiSettingsPublic }>(
    '/api/teacher/ai-settings/models',
    {
      method: 'POST',
      body: JSON.stringify({
        provider,
        ...(apiKey ? { apiKey: normalizeAiApiKey(apiKey) } : {}),
      }),
    },
  );
  if (capturedGen === scopeGeneration && res?.settings) {
    currentSettings = res.settings;
    settingsLoaded = true;
    notifyChanged();
  }
  return res;
}

export async function testAiConnectionOnServer(payload: {
  provider: AiProviderId;
  model: string;
  apiKey?: string;
}): Promise<AiConnectionTestResult> {
  const res = await apiFetch<AiConnectionTestResult>('/api/teacher/ai-settings/test', {
    method: 'POST',
    body: JSON.stringify({
      provider: payload.provider,
      model: payload.model,
      ...(payload.apiKey ? { apiKey: normalizeAiApiKey(payload.apiKey) } : {}),
    }),
  });
  // Refresh public masked metadata if we tested the server-saved key
  if (!payload.apiKey) {
    void refreshAiSettingsFromServer(true);
  }
  return res;
}

/**
 * Checks whether an older version of the app left a plaintext Gemini key in this browser's localStorage,
 * strictly scoped to the currently signed-in teacher (Staff teachers NEVER read Admin's legacy key).
 */
export function getLegacyLocalApiKeyForMigration(): string {
  try {
    const scopedName = getScopedStorageKey(LEGACY_KEY_STORAGE);
    if (!scopedName) return '';
    const scopedVal = localStorage.getItem(scopedName) || '';
    if (scopedVal) return normalizeAiApiKey(scopedVal);
    if (activeUserScope === 'real:owner_admin' || activeUserScope === 'demo:owner_admin') {
      const legacyVal = localStorage.getItem(LEGACY_KEY_STORAGE) || '';
      if (legacyVal) return normalizeAiApiKey(legacyVal);
    }
  } catch {
    // ignore storage errors
  }
  return '';
}

export function clearLegacyLocalApiKey(): void {
  try {
    const scopedKey = getScopedStorageKey(LEGACY_KEY_STORAGE);
    const scopedModel = getScopedStorageKey(LEGACY_MODEL_STORAGE);
    if (scopedKey) localStorage.removeItem(scopedKey);
    if (scopedModel) localStorage.removeItem(LEGACY_MODEL_STORAGE);
    if (activeUserScope === 'real:owner_admin' || activeUserScope === 'demo:owner_admin') {
      localStorage.removeItem(LEGACY_KEY_STORAGE);
      localStorage.removeItem(LEGACY_MODEL_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
}
