import { GoogleGenAI } from '@google/genai';
import {
  AI_PROVIDERS,
  AI_PROVIDER_IDS,
  AI_STATUS_HINTS,
  AI_STATUS_MESSAGES,
  DEFAULT_AI_PROVIDER,
  DEFAULT_MODELS_BY_PROVIDER,
  classifyAiApiError,
  formatModelDisplayLabel,
  getDefaultModelForProvider,
  isCompatibleGeminiGenerationModel,
  isDeprecatedGeminiModel,
  isValidAiApiKeyFormat,
  isValidModelIdFormat,
  maskApiKey,
  normalizeAiApiKey,
  redactSecretText,
  sanitizeAiProviderId,
  stripModelPrefix,
  type AiConnectionStatusCode,
  type AiConnectionTestResult,
  type AiModelOption,
  type AiModelsFetchResult,
  type AiProviderId,
  type TeacherAiProviderPublicStatus,
  type TeacherAiSettingsPublic,
} from '../src/lib/aiProviders.ts';
import {
  decryptSecretForTeacher,
  encryptSecretForTeacher,
  type EncryptedSecret,
} from './cryptoUtils.ts';

export interface StoredTeacherAiProviderConfig {
  apiKeyEnc?: EncryptedSecret;
  keyHint?: string;
  model: string;
  cachedModels?: AiModelOption[];
  modelsUpdatedAt?: string;
  removedDeprecatedCount?: number;
  lastTestStatus?: AiConnectionStatusCode;
  lastTestMessage?: string;
  lastTestAt?: string;
  updatedAt?: string;
}

export interface StoredTeacherAiSettings {
  activeProvider: AiProviderId;
  providers: Partial<Record<AiProviderId, StoredTeacherAiProviderConfig>>;
  updatedAt: string;
}

export interface ResolvedAiCallConfig {
  provider: AiProviderId;
  apiKey: string;
  model: string;
  candidateModels: string[];
  source: 'teacher_vault' | 'admin_env' | 'override' | 'none';
}

export function getDefaultStoredTeacherAiSettings(): StoredTeacherAiSettings {
  return {
    activeProvider: DEFAULT_AI_PROVIDER,
    providers: {
      gemini: { model: getDefaultModelForProvider('gemini') },
      shopaikey: { model: getDefaultModelForProvider('shopaikey') },
    },
    updatedAt: new Date().toISOString(),
  };
}

export function ensureStoredTeacherAiSettings(
  raw?: StoredTeacherAiSettings | null,
): StoredTeacherAiSettings {
  const activeProvider = sanitizeAiProviderId(raw?.activeProvider);
  const geminiRaw = raw?.providers?.gemini;
  const shopRaw = raw?.providers?.shopaikey;

  const sanitizeModel = (provider: AiProviderId, candidate?: string): string => {
    const cleaned = stripModelPrefix(candidate || '');
    if (cleaned && isValidModelIdFormat(cleaned) && !isDeprecatedGeminiModel(cleaned)) {
      return cleaned;
    }
    return getDefaultModelForProvider(provider);
  };

  return {
    activeProvider,
    providers: {
      gemini: {
        ...(geminiRaw || {}),
        model: sanitizeModel('gemini', geminiRaw?.model),
      },
      shopaikey: {
        ...(shopRaw || {}),
        model: sanitizeModel('shopaikey', shopRaw?.model),
      },
    },
    updatedAt: raw?.updatedAt || new Date().toISOString(),
  };
}

export function hasAdminGeminiEnvKey(): boolean {
  const envKey = process.env.GEMINI_API_KEY?.trim() || '';
  return Boolean(envKey && envKey !== 'MY_GEMINI_API_KEY');
}

export function getTeacherSavedApiKey(
  stored: StoredTeacherAiSettings | undefined | null,
  provider: AiProviderId,
): string {
  const cfg = stored?.providers?.[provider];
  if (!cfg?.apiKeyEnc) return '';
  const dec = decryptSecretForTeacher(cfg.apiKeyEnc);
  return dec ? normalizeAiApiKey(dec) : '';
}

export function setEncryptedKeyOnProviderConfig(
  cfg: StoredTeacherAiProviderConfig,
  rawApiKey: string,
): void {
  const normalized = normalizeAiApiKey(rawApiKey);
  cfg.apiKeyEnc = encryptSecretForTeacher(normalized);
  cfg.keyHint = maskApiKey(normalized);
  cfg.updatedAt = new Date().toISOString();
}

export function clearKeyOnProviderConfig(cfg: StoredTeacherAiProviderConfig): void {
  delete cfg.apiKeyEnc;
  delete cfg.keyHint;
  delete cfg.lastTestStatus;
  delete cfg.lastTestMessage;
  delete cfg.lastTestAt;
  cfg.updatedAt = new Date().toISOString();
}

function getActiveModelListForPublic(
  provider: AiProviderId,
  cfg?: StoredTeacherAiProviderConfig,
): AiModelOption[] {
  const live = Array.isArray(cfg?.cachedModels)
    ? cfg!.cachedModels!.filter((m) => m && m.id && isCompatibleGeminiGenerationModel(m.id))
    : [];
  if (live.length > 0) return live;
  return DEFAULT_MODELS_BY_PROVIDER[provider];
}

export function buildPublicTeacherAiSettings(
  raw: StoredTeacherAiSettings | undefined | null,
  isAdmin: boolean,
): TeacherAiSettingsPublic {
  const settings = ensureStoredTeacherAiSettings(raw);
  const providers = {} as Record<AiProviderId, TeacherAiProviderPublicStatus>;

  for (const id of AI_PROVIDER_IDS) {
    const cfg = settings.providers[id];
    const hasKey = Boolean(cfg?.apiKeyEnc);
    providers[id] = {
      hasKey,
      keyHint: hasKey ? cfg?.keyHint || '****' : '',
      model: cfg?.model || getDefaultModelForProvider(id),
      models: getActiveModelListForPublic(id, cfg),
      modelsUpdatedAt: cfg?.modelsUpdatedAt,
      removedDeprecatedCount: cfg?.removedDeprecatedCount,
      lastTestStatus: cfg?.lastTestStatus,
      lastTestMessage: cfg?.lastTestMessage,
      lastTestAt: cfg?.lastTestAt,
    };
  }

  return {
    activeProvider: settings.activeProvider,
    providers,
    envFallbackAvailableForGemini: Boolean(isAdmin && hasAdminGeminiEnvKey()),
  };
}

/**
 * Strictly creates a @google/genai client targeting ONLY allowlisted provider origins.
 * Never accepts arbitrary custom URLs from clients (SSRF-safe).
 * Never sets vertexai: true for ShopAIKey.
 */
export function createGenAiClient(params: {
  provider: AiProviderId;
  apiKey: string;
  useVertexExpress?: boolean;
  timeoutMs?: number;
}): GoogleGenAI {
  const provider = sanitizeAiProviderId(params.provider);
  const apiKey = normalizeAiApiKey(params.apiKey);
  const def = AI_PROVIDERS[provider];

  if (provider === 'shopaikey') {
    return new GoogleGenAI({
      apiKey,
      httpOptions: {
        baseUrl: def.baseUrl, // strictly https://api.shopaikey.com
        ...(params.timeoutMs ? { timeout: params.timeoutMs } : {}),
      },
    });
  }

  const httpOptions = params.timeoutMs ? { timeout: params.timeoutMs } : undefined;
  if (params.useVertexExpress) {
    return new GoogleGenAI({
      vertexai: true,
      apiKey,
      ...(httpOptions ? { httpOptions } : {}),
    });
  }
  return new GoogleGenAI({
    apiKey,
    ...(httpOptions ? { httpOptions } : {}),
  });
}

/**
 * Resolves the effective API key for a single provider without EVER falling back
 * to another provider (e.g. ShopAIKey NEVER falls back to GEMINI_API_KEY).
 */
export function resolveEffectiveProviderApiKey(params: {
  provider: AiProviderId;
  savedSettings?: StoredTeacherAiSettings | null;
  isAdmin: boolean;
  overrideKey?: string;
}): { apiKey: string; source: ResolvedAiCallConfig['source'] } {
  const provider = sanitizeAiProviderId(params.provider);
  const override = normalizeAiApiKey(params.overrideKey || '');
  if (override) {
    return { apiKey: override, source: 'override' };
  }
  const saved = getTeacherSavedApiKey(params.savedSettings, provider);
  if (saved) {
    return { apiKey: saved, source: 'teacher_vault' };
  }
  if (provider === 'gemini' && params.isAdmin && hasAdminGeminiEnvKey()) {
    return { apiKey: process.env.GEMINI_API_KEY!.trim(), source: 'admin_env' };
  }
  return { apiKey: '', source: 'none' };
}

/**
 * Builds a fallback chain strictly within the SAME provider using active (non-deprecated) models.
 * Never crosses over to a different provider.
 */
export function buildSameProviderModelChain(
  provider: AiProviderId,
  preferredModel?: string,
  cachedModels?: AiModelOption[],
): string[] {
  const catalogIds = DEFAULT_MODELS_BY_PROVIDER[provider].map((m) => m.id);
  const liveIds = Array.isArray(cachedModels)
    ? cachedModels.map((m) => stripModelPrefix(m.id)).filter((id) => isCompatibleGeminiGenerationModel(id))
    : [];
  const preferredClean = stripModelPrefix(preferredModel || '');
  const out: string[] = [];
  const pushUnique = (id: string) => {
    if (!id || !isValidModelIdFormat(id) || isDeprecatedGeminiModel(id)) return;
    if (!out.includes(id)) out.push(id);
  };

  if (preferredClean && isCompatibleGeminiGenerationModel(preferredClean)) {
    pushUnique(preferredClean);
  }
  for (const id of catalogIds) pushUnique(id);
  for (const id of liveIds) pushUnique(id);
  if (out.length === 0) out.push(getDefaultModelForProvider(provider));
  return out;
}

export function resolveTeacherActiveAiConfig(params: {
  savedSettings?: StoredTeacherAiSettings | null;
  isAdmin: boolean;
  legacyHeaderKey?: string;
  legacyHeaderModel?: string;
}): ResolvedAiCallConfig {
  const settings = ensureStoredTeacherAiSettings(params.savedSettings);
  const provider = settings.activeProvider;
  const providerCfg = settings.providers[provider];

  // Only allow legacy browser header key for official Gemini when teacher has not yet saved a server key.
  const allowLegacyHeader = provider === 'gemini' && !providerCfg?.apiKeyEnc && Boolean(params.legacyHeaderKey);
  const { apiKey, source } = resolveEffectiveProviderApiKey({
    provider,
    savedSettings: settings,
    isAdmin: params.isAdmin,
    overrideKey: allowLegacyHeader ? params.legacyHeaderKey : undefined,
  });

  const modelCandidate =
    allowLegacyHeader && params.legacyHeaderModel && isCompatibleGeminiGenerationModel(params.legacyHeaderModel)
      ? stripModelPrefix(params.legacyHeaderModel)
      : providerCfg?.model || getDefaultModelForProvider(provider);

  return {
    provider,
    apiKey,
    model: modelCandidate,
    candidateModels: buildSameProviderModelChain(provider, modelCandidate, providerCfg?.cachedModels),
    source,
  };
}

function modelPriorityScore(modelId: string, provider: AiProviderId): number {
  const catalogIdx = DEFAULT_MODELS_BY_PROVIDER[provider].findIndex((m) => m.id === modelId);
  if (catalogIdx >= 0) return catalogIdx;
  if (/^gemini-3\.(\d+)-flash/i.test(modelId)) return 20;
  if (/^gemini-3\.(\d+)-pro/i.test(modelId)) return 25;
  if (/^gemini-3-/i.test(modelId)) return 30;
  if (/^gemini-4/i.test(modelId)) return 15;
  return 50;
}

/**
 * Fetches live compatible models from the provider's /v1beta/models endpoint.
 * Sends API key ONLY in x-goog-api-key header (never in URL query string).
 * Strictly removes discontinued/deprecated and non-text models.
 */
export async function fetchCompatibleModelsForProvider(
  rawProvider: AiProviderId,
  rawApiKey: string,
): Promise<AiModelsFetchResult> {
  const provider = sanitizeAiProviderId(rawProvider);
  const def = AI_PROVIDERS[provider];
  const apiKey = normalizeAiApiKey(rawApiKey);
  const updatedAt = new Date().toISOString();

  if (!apiKey) {
    return {
      provider,
      models: DEFAULT_MODELS_BY_PROVIDER[provider],
      updatedAt,
      removedDeprecatedCount: 0,
      source: 'catalog',
      warning: 'Chưa có API Key nên đang hiển thị danh sách model tương thích chuẩn.',
    };
  }

  if (!isValidAiApiKeyFormat(apiKey)) {
    const err = new Error(AI_STATUS_MESSAGES.invalid_key) as Error & { status?: number };
    err.status = 401;
    throw err;
  }

  const endpoint =
    provider === 'gemini'
      ? `${def.apiOrigin}/v1beta/models?pageSize=100`
      : `${def.apiOrigin}/v1beta/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      const classified = classifyAiApiError(
        { status: res.status, message: bodyText || res.statusText },
        provider,
        apiKey,
      );
      const err = new Error(classified.message) as Error & {
        status?: number;
        code?: AiConnectionStatusCode;
        hint?: string;
        detail?: string;
      };
      err.status = res.status;
      err.code = classified.code;
      err.hint = classified.hint;
      err.detail = classified.detail;
      throw err;
    }

    const payload = (await res.json()) as {
      models?: Array<{
        name?: string;
        displayName?: string;
        description?: string;
        supportedGenerationMethods?: string[];
      }>;
      data?: Array<{ id?: string; owned_by?: string }>;
    };

    const seen = new Set<string>();
    const active: AiModelOption[] = [];
    let removedDeprecatedCount = 0;

    if (Array.isArray(payload.models)) {
      for (const item of payload.models) {
        const id = stripModelPrefix(item?.name || '');
        if (!id || seen.has(id)) continue;
        seen.add(id);

        if (!id.toLowerCase().startsWith('gemini-')) continue;
        if (isDeprecatedGeminiModel(id)) {
          removedDeprecatedCount++;
          continue;
        }
        if (
          Array.isArray(item.supportedGenerationMethods) &&
          item.supportedGenerationMethods.length > 0 &&
          !item.supportedGenerationMethods.includes('generateContent')
        ) {
          continue;
        }
        if (!isCompatibleGeminiGenerationModel(id)) continue;

        const catalogMatch = DEFAULT_MODELS_BY_PROVIDER[provider].find((m) => m.id === id);
        active.push({
          id,
          label: catalogMatch?.label || (item.displayName?.trim() || formatModelDisplayLabel(id)),
          description:
            catalogMatch?.description ||
            redactSecretText(String(item.description || 'Hỗ trợ tạo nội dung qua Google GenAI'), apiKey).slice(0, 120),
          isDefault: false,
          source: 'live',
        });
      }
    } else if (Array.isArray(payload.data)) {
      // Defensive handling if gateway returns { data: [{ id }] }
      for (const item of payload.data) {
        const id = stripModelPrefix(item?.id || '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (!id.toLowerCase().startsWith('gemini-')) continue;
        if (isDeprecatedGeminiModel(id)) {
          removedDeprecatedCount++;
          continue;
        }
        if (!isCompatibleGeminiGenerationModel(id)) continue;
        const catalogMatch = DEFAULT_MODELS_BY_PROVIDER[provider].find((m) => m.id === id);
        active.push({
          id,
          label: catalogMatch?.label || formatModelDisplayLabel(id),
          description: catalogMatch?.description || `Hỗ trợ chuẩn Google GenAI trên ${def.shortLabel}`,
          isDefault: false,
          source: 'live',
        });
      }
    }

    active.sort((a, b) => {
      const diff = modelPriorityScore(a.id, provider) - modelPriorityScore(b.id, provider);
      if (diff !== 0) return diff;
      return b.id.localeCompare(a.id, 'en', { numeric: true });
    });

    if (active.length === 0) {
      return {
        provider,
        models: DEFAULT_MODELS_BY_PROVIDER[provider],
        updatedAt,
        removedDeprecatedCount,
        source: 'catalog',
        warning:
          removedDeprecatedCount > 0
            ? `Đã loại bỏ ${removedDeprecatedCount} model ngừng hoạt động. Không tìm thấy model mới đang mở từ phản hồi trực tiếp nên tạm giữ danh sách chuẩn.`
            : 'Nhà cung cấp không trả về danh sách model Gemini tương thích nên đang hiển thị danh sách chuẩn.',
      };
    }

    active[0].isDefault = true;
    return {
      provider,
      models: active,
      updatedAt,
      removedDeprecatedCount,
      source: 'live',
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tests the selected provider + model + API key with a minimal request BEFORE saving.
 * Never logs keys, never echoes keys, never switches to another provider on failure.
 */
export async function testAiProviderConnection(params: {
  provider: AiProviderId;
  model?: string;
  apiKey: string;
}): Promise<AiConnectionTestResult> {
  const provider = sanitizeAiProviderId(params.provider);
  const apiKey = normalizeAiApiKey(params.apiKey);
  const model = stripModelPrefix(params.model || '') || getDefaultModelForProvider(provider);

  if (!apiKey) {
    return {
      ok: false,
      code: 'missing_key',
      message: AI_STATUS_MESSAGES.missing_key,
      hint: AI_STATUS_HINTS.missing_key,
      provider,
      modelUsed: model,
    };
  }
  if (!isValidAiApiKeyFormat(apiKey)) {
    return {
      ok: false,
      code: 'invalid_key',
      message: AI_STATUS_MESSAGES.invalid_key,
      hint: AI_STATUS_HINTS.invalid_key,
      provider,
      modelUsed: model,
    };
  }
  if (!isValidModelIdFormat(model) || isDeprecatedGeminiModel(model)) {
    return {
      ok: false,
      code: 'unsupported_model',
      message: AI_STATUS_MESSAGES.unsupported_model,
      hint: AI_STATUS_HINTS.unsupported_model,
      provider,
      modelUsed: model,
      detail: `Model "${model}" đã ngừng hoạt động hoặc không hợp lệ.`,
    };
  }

  // Vertex express fallback applies ONLY to official Google Gemini AQ.* keys, never ShopAIKey.
  const endpointModes: boolean[] =
    provider === 'gemini' && apiKey.startsWith('AQ.') ? [false, true] : [false];

  const startedAt = Date.now();
  let lastClassified = classifyAiApiError('Không thể kết nối API.', provider, apiKey);

  for (let i = 0; i < endpointModes.length; i++) {
    const useVertexExpress = endpointModes[i];
    const hasNextMode = i < endpointModes.length - 1;
    try {
      const ai = createGenAiClient({
        provider,
        apiKey,
        useVertexExpress,
        timeoutMs: 15000,
      });
      const response = await ai.models.generateContent({
        model,
        contents: 'Trả lời duy nhất 1 từ: OK',
        config: {
          maxOutputTokens: 64,
          temperature: 0,
        },
      });
      const latencyMs = Date.now() - startedAt;
      const text = (response.text || '').trim();
      if (!text && !response.candidates?.length) {
        return {
          ok: false,
          code: 'unknown_error',
          message: AI_STATUS_MESSAGES.unknown_error,
          hint: AI_STATUS_HINTS.unknown_error,
          provider,
          modelUsed: model,
          latencyMs,
          detail: 'Máy chủ trả về phản hồi rỗng.',
        };
      }
      return {
        ok: true,
        code: 'ok',
        message: AI_STATUS_MESSAGES.ok,
        hint: AI_STATUS_HINTS.ok,
        provider,
        modelUsed: model,
        latencyMs,
      };
    } catch (err) {
      lastClassified = classifyAiApiError(err, provider, apiKey);
      if (hasNextMode && (lastClassified.code === 'invalid_key' || lastClassified.code === 'permission_denied')) {
        continue;
      }
      break;
    }
  }

  return {
    ok: false,
    code: lastClassified.code,
    message: lastClassified.message,
    hint: lastClassified.hint,
    provider,
    modelUsed: model,
    latencyMs: Date.now() - startedAt,
    detail: lastClassified.detail,
  };
}
