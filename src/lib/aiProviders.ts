// Shared AI provider definitions, active model catalogs, deprecation rules,
// key normalization/masking, and Vietnamese error classification.
// Safe for both browser and server (zero Node-only imports, zero secrets).

export type AiProviderId = 'gemini' | 'shopaikey';

export const AI_PROVIDER_IDS: readonly AiProviderId[] = ['gemini', 'shopaikey'] as const;

export interface AiModelOption {
  id: string;
  label: string;
  description: string;
  isDefault?: boolean;
  source?: 'catalog' | 'live';
}

export interface AiProviderDefinition {
  id: AiProviderId;
  label: string;
  shortLabel: string;
  description: string;
  /** Undefined means official Google GenAI SDK default endpoint. */
  baseUrl?: string;
  /** Origin used for server-side model discovery (fixed allowlist, never from client). */
  apiOrigin: string;
  keyUrl: string;
  keyLinkLabel: string;
  docsUrl: string;
  keyPlaceholder: string;
  isThirdParty: boolean;
}

export const SHOPAIKEY_BASE_URL = 'https://api.shopaikey.com';
export const SHOPAIKEY_DOCS_URL = 'https://shopaikey.com/docs/google-genai';
export const GEMINI_OFFICIAL_ORIGIN = 'https://generativelanguage.googleapis.com';
export const GEMINI_KEY_URL = 'https://aistudio.google.com/api-keys';

export const AI_PROVIDERS: Record<AiProviderId, AiProviderDefinition> = {
  gemini: {
    id: 'gemini',
    label: 'Google Gemini (Chính thức)',
    shortLabel: 'Google Gemini',
    description: 'Kết nối trực tiếp tới máy chủ chính thức của Google AI.',
    baseUrl: undefined,
    apiOrigin: GEMINI_OFFICIAL_ORIGIN,
    keyUrl: GEMINI_KEY_URL,
    keyLinkLabel: 'Lấy API key tại aistudio.google.com/api-keys',
    docsUrl: 'https://ai.google.dev/gemini-api/docs',
    keyPlaceholder: 'AIza... hoặc AQ....',
    isThirdParty: false,
  },
  shopaikey: {
    id: 'shopaikey',
    label: 'ShopAIKey',
    shortLabel: 'ShopAIKey',
    description: 'Cổng tương thích Google GenAI qua https://api.shopaikey.com.',
    baseUrl: SHOPAIKEY_BASE_URL,
    apiOrigin: SHOPAIKEY_BASE_URL,
    keyUrl: 'https://shopaikey.com',
    keyLinkLabel: 'Quản lý API key & credit tại shopaikey.com',
    docsUrl: SHOPAIKEY_DOCS_URL,
    keyPlaceholder: 'sk-...',
    isThirdParty: true,
  },
};

export type AiConnectionStatusCode =
  | 'ok'
  | 'invalid_key'
  | 'quota_exceeded'
  | 'insufficient_credit'
  | 'unsupported_model'
  | 'overloaded'
  | 'permission_denied'
  | 'network_error'
  | 'missing_key'
  | 'unknown_error';

export const AI_STATUS_MESSAGES: Record<AiConnectionStatusCode, string> = {
  ok: 'Kết nối thành công.',
  invalid_key: 'API Key không hợp lệ.',
  quota_exceeded: 'Hết hạn mức sử dụng.',
  insufficient_credit: 'Không đủ credit.',
  unsupported_model: 'Model không được hỗ trợ.',
  overloaded: 'Máy chủ đang quá tải.',
  permission_denied: 'Chưa được cấp quyền.',
  network_error: 'Không thể kết nối tới máy chủ nhà cung cấp.',
  missing_key: 'Chưa có API Key cho nhà cung cấp đang chọn.',
  unknown_error: 'Không thể kết nối API.',
};

export const AI_STATUS_HINTS: Record<AiConnectionStatusCode, string> = {
  ok: 'Cấu hình sẵn sàng để soạn đề, tạo câu tương tự và nhận dạng ảnh/PDF.',
  invalid_key: 'Kiểm tra lại chuỗi API Key vừa dán, đảm bảo không thiếu ký tự và đúng nhà cung cấp.',
  quota_exceeded: 'Tài khoản đã chạm giới hạn lượt gọi/ngày hoặc hạn mức sử dụng. Chờ hồi hạn mức hoặc nâng hạn mức tại nhà cung cấp.',
  insufficient_credit: 'Số dư credit tại nhà cung cấp không đủ. Vui lòng nạp thêm credit hoặc kiểm tra gói sử dụng.',
  unsupported_model: 'Model đã ngừng hoạt động hoặc chưa mở cho API Key này. Bấm "Cập nhật danh sách model" và chọn model khác.',
  overloaded: 'Dịch vụ đang tạm thời quá tải hoặc phản hồi chậm. Vui lòng thử lại sau ít phút hoặc chọn model nhẹ hơn.',
  permission_denied: 'API Key chưa được cấp quyền dùng model/API này hoặc đang bị khóa. Kiểm tra quyền khóa trên trang quản trị nhà cung cấp.',
  network_error: 'Không liên lạc được tới máy chủ API. Kiểm tra kết nối mạng hoặc thử lại sau.',
  missing_key: 'Nhập API Key cho nhà cung cấp đang chọn rồi kiểm tra kết nối.',
  unknown_error: 'Vui lòng kiểm tra lại cấu hình API Key, model và thử kiểm tra kết nối lại.',
};

// Curated active models (discontinued models such as gemini-3-pro-preview,
// gemini-3.1-flash-lite-preview, gemini-2.5-pro, gemini-2.5-flash, 2.0/1.5 are strictly excluded).
export const DEFAULT_MODELS_BY_PROVIDER: Record<AiProviderId, AiModelOption[]> = {
  gemini: [
    {
      id: 'gemini-3-flash-preview',
      label: 'Gemini 3 Flash Preview',
      description: 'Nhanh, hỗ trợ ảnh/PDF và JSON có cấu trúc (mặc định)',
      isDefault: true,
      source: 'catalog',
    },
    {
      id: 'gemini-3.1-pro-preview',
      label: 'Gemini 3.1 Pro Preview',
      description: 'Suy luận Toán nâng cao, phù hợp đề khó (thay thế Gemini 3 Pro)',
      source: 'catalog',
    },
    {
      id: 'gemini-3.6-flash',
      label: 'Gemini 3.6 Flash',
      description: 'Phiên bản Flash ổn định thế hệ mới',
      source: 'catalog',
    },
    {
      id: 'gemini-3.5-flash-lite',
      label: 'Gemini 3.5 Flash-Lite',
      description: 'Nhẹ, tiết kiệm chi phí (thay thế Gemini 2.5 Flash)',
      source: 'catalog',
    },
    {
      id: 'gemini-3.1-flash-lite',
      label: 'Gemini 3.1 Flash-Lite',
      description: 'Tốc độ cao, phù hợp tác vụ cơ bản',
      source: 'catalog',
    },
  ],
  shopaikey: [
    {
      id: 'gemini-3-flash-preview',
      label: 'Gemini 3 Flash Preview',
      description: 'Nhanh, hỗ trợ ảnh/PDF và cấu trúc đề (mặc định)',
      isDefault: true,
      source: 'catalog',
    },
    {
      id: 'gemini-3.1-pro-preview',
      label: 'Gemini 3.1 Pro Preview',
      description: 'Suy luận mạnh cho bài toán khó và hình học không gian',
      source: 'catalog',
    },
    {
      id: 'gemini-3.6-flash',
      label: 'Gemini 3.6 Flash',
      description: 'Model Flash thế hệ mới tương thích chuẩn Google GenAI',
      source: 'catalog',
    },
    {
      id: 'gemini-3.5-flash-lite',
      label: 'Gemini 3.5 Flash-Lite',
      description: 'Nhẹ, tiết kiệm credit',
      source: 'catalog',
    },
  ],
};

export const DEFAULT_AI_PROVIDER: AiProviderId = 'gemini';

export function isValidAiProviderId(raw: unknown): raw is AiProviderId {
  return raw === 'gemini' || raw === 'shopaikey';
}

export function sanitizeAiProviderId(raw: unknown): AiProviderId {
  return raw === 'shopaikey' ? 'shopaikey' : 'gemini';
}

export function getDefaultModelForProvider(provider: AiProviderId): string {
  return DEFAULT_MODELS_BY_PROVIDER[provider][0].id;
}

export function stripModelPrefix(raw: string): string {
  return String(raw || '').trim().replace(/^models\//i, '');
}

const EXACT_DEPRECATED_MODELS = new Set<string>([
  'gemini-3-pro-preview',
  'gemini-3.1-flash-lite-preview',
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-pro',
  'gemini-pro-vision',
  'gemini-ultra',
]);

const DEPRECATED_MODEL_PATTERNS: RegExp[] = [
  /^gemini-1\./i,
  /^gemini-2\.0-/i,
  /^gemini-2\.5-(?:pro|flash)/i,
  /^gemini-3-pro-preview(?:$|[-.])/i,
  /^gemini-3\.1-flash-lite-preview(?:$|[-.])/i,
  /-(?:001|002)$/i,
  /-exp(?:$|[-.])/i,
  /-03-25$/i,
  /-05-06$/i,
  /-05-20$/i,
  /-06-05$/i,
  /-09-2025$/i,
  /-10-2025$/i,
  /-12-2024$/i,
];

const NON_TEXT_GENERATION_MODEL_RE =
  /(?:embedding|embed-|aqa|imagen|veo|tts|audio|live|robotics|computer-use|deep-research|nano-banana|lyria|dialog|transcribe|moderation|rerank|-image|image-generation|customtools)/i;

export function isDeprecatedGeminiModel(rawModelId: string): boolean {
  const id = stripModelPrefix(rawModelId).toLowerCase();
  if (!id) return true;
  if (EXACT_DEPRECATED_MODELS.has(id)) return true;
  return DEPRECATED_MODEL_PATTERNS.some((re) => re.test(id));
}

export function isCompatibleGeminiGenerationModel(rawModelId: string): boolean {
  const id = stripModelPrefix(rawModelId).toLowerCase();
  if (!id || !id.startsWith('gemini-')) return false;
  if (isDeprecatedGeminiModel(id)) return false;
  if (NON_TEXT_GENERATION_MODEL_RE.test(id)) return false;
  return true;
}

export function isValidModelIdFormat(raw: string): boolean {
  const id = stripModelPrefix(raw);
  return /^[a-zA-Z0-9._-]{3,100}$/.test(id);
}

export function formatModelDisplayLabel(modelId: string): string {
  const clean = stripModelPrefix(modelId);
  const catalogMatch =
    DEFAULT_MODELS_BY_PROVIDER.gemini.find((m) => m.id === clean) ||
    DEFAULT_MODELS_BY_PROVIDER.shopaikey.find((m) => m.id === clean);
  if (catalogMatch) return catalogMatch.label;
  return clean
    .split('-')
    .map((part) => {
      if (part === 'gemini') return 'Gemini';
      if (part === 'pro') return 'Pro';
      if (part === 'flash') return 'Flash';
      if (part === 'lite') return 'Lite';
      if (part === 'preview') return 'Preview';
      return part;
    })
    .join(' ');
}

export function normalizeAiApiKey(raw: string): string {
  let k = String(raw || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  k = k
    .replace(/^(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_API_KEY|SHOPAIKEY_API_KEY|API_KEY)\s*=\s*/i, '')
    .trim();
  if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
    k = k.slice(1, -1).trim();
  }
  return k;
}

export function isValidAiApiKeyFormat(raw: string): boolean {
  const cleaned = normalizeAiApiKey(raw);
  return /^[!-~]{16,256}$/.test(cleaned);
}

export function maskApiKey(raw: string): string {
  const cleaned = normalizeAiApiKey(raw);
  if (!cleaned) return '';
  if (cleaned.length <= 8) return '****';
  const prefix = cleaned.slice(0, Math.min(4, cleaned.length - 4));
  const suffix = cleaned.slice(-4);
  return `${prefix}***...${suffix}`;
}

export function redactSecretText(raw: string, knownKey?: string): string {
  let text = String(raw || '');
  if (knownKey && knownKey.trim().length >= 8) {
    text = text.split(knownKey.trim()).join('[REDACTED]');
  }
  text = text
    .replace(/AIza[A-Za-z0-9_\-.]{8,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[A-Za-z0-9_\-.]{8,}/g, '[REDACTED_KEY]')
    .replace(/sk-[A-Za-z0-9_\-.]{8,}/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9_\-.]{12,}/gi, '$1[REDACTED_TOKEN]')
    .replace(/([?&](?:key|api_key|apiKey|token)=)[^&\s"']+/gi, '$1[REDACTED]');
  return text.trim();
}

export interface ClassifiedAiError {
  code: AiConnectionStatusCode;
  message: string;
  hint: string;
  httpStatus?: number;
  detail?: string;
}

function extractErrorParts(err: unknown): { httpStatus?: number; statusText: string; message: string } {
  let httpStatus: number | undefined;
  let statusText = '';
  let message = '';

  if (err && typeof err === 'object') {
    const obj = err as Record<string, any>;
    const candidateStatus = Number(obj.status ?? obj.statusCode ?? obj.code ?? obj.error?.code);
    if (Number.isFinite(candidateStatus) && candidateStatus >= 100 && candidateStatus <= 599) {
      httpStatus = candidateStatus;
    }
    if (typeof obj.error?.status === 'string') statusText = obj.error.status;
    else if (typeof obj.status === 'string') statusText = obj.status;
    if (typeof obj.error?.message === 'string') message = obj.error.message;
    else if (typeof obj.message === 'string') message = obj.message;
    else message = String(err);
  } else {
    message = String(err || '');
  }

  const trimmed = message.trim();
  const jsonStart = trimmed.indexOf('{');
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart)) as {
        error?: { code?: number; status?: string; message?: string };
        message?: string;
        code?: number | string;
        status?: string;
      };
      if (parsed.error) {
        if (!httpStatus && typeof parsed.error.code === 'number' && parsed.error.code >= 100 && parsed.error.code <= 599) {
          httpStatus = parsed.error.code;
        }
        if (parsed.error.status) statusText = String(parsed.error.status);
        if (parsed.error.message) message = String(parsed.error.message);
      } else {
        if (!httpStatus && typeof parsed.code === 'number' && parsed.code >= 100 && parsed.code <= 599) {
          httpStatus = parsed.code;
        }
        if (parsed.status) statusText = String(parsed.status);
        if (parsed.message) message = String(parsed.message);
      }
    } catch {
      // keep raw message
    }
  }

  return { httpStatus, statusText, message };
}

export function classifyAiApiError(
  err: unknown,
  _provider: AiProviderId,
  knownKey?: string,
): ClassifiedAiError {
  const { httpStatus, statusText, message } = extractErrorParts(err);
  const safeDetail = redactSecretText(message, knownKey).slice(0, 180);
  const combined = `${httpStatus || ''} ${statusText} ${safeDetail}`;

  const make = (code: AiConnectionStatusCode, includeDetail = true): ClassifiedAiError => ({
    code,
    message: AI_STATUS_MESSAGES[code],
    hint: AI_STATUS_HINTS[code],
    httpStatus,
    detail: includeDetail && safeDetail ? safeDetail : undefined,
  });

  // 1. Insufficient credit / balance (distinct from rate/quota limits)
  if (
    httpStatus === 402 ||
    /insufficient[\s_-]*credit|insufficient[\s_-]*balance|insufficient[\s_-]*funds|out of credit|no credit|credit balance|payment required|top[\s_-]*up|not enough credit|hết credit|không đủ credit|số dư không đủ/i.test(
      combined,
    )
  ) {
    return make('insufficient_credit');
  }

  // 2. Invalid / missing / malformed API key
  if (
    httpStatus === 401 ||
    /API_KEY_INVALID|api key not valid|invalid[\s_-]*api[\s_-]*key|invalid[\s_-]*key|invalid[\s_-]*token|incorrect api key|malformed api key|expired api key|key not found|bad api key|UNAUTHENTICATED|\bUnauthorized\b|api key không hợp lệ/i.test(
      combined,
    )
  ) {
    return make('invalid_key');
  }

  // 3. Permission / access denied / account disabled / billing not enabled
  if (
    httpStatus === 403 ||
    /PERMISSION_DENIED|permission[\s_-]*denied|\bforbidden\b|access[\s_-]*denied|not authorized|not allowed|caller does not have permission|account (?:is )?(?:suspended|disabled|blocked)|key (?:is )?(?:disabled|blocked|revoked)|billing (?:is )?(?:disabled|not enabled)|chưa được cấp quyền/i.test(
      combined,
    )
  ) {
    return make('permission_denied');
  }

  // 4. Unsupported / retired / unknown model
  if (
    httpStatus === 404 ||
    /model[\s_-]*not[\s_-]*found|models\/[^\s]+ is not found|is not supported for generateContent|unsupported model|model.*(?:not found|does not exist|not supported|deprecated|retired|shut down|no longer available)|NOT_FOUND|invalid model|unknown model|ngừng hoạt động|không được hỗ trợ/i.test(
      combined,
    )
  ) {
    return make('unsupported_model');
  }

  // 5. Overloaded / transient upstream capacity or gateway timeout
  if (
    httpStatus === 502 ||
    httpStatus === 503 ||
    httpStatus === 504 ||
    httpStatus === 529 ||
    /\boverloaded\b|\bunavailable\b|service unavailable|high demand|capacity|server busy|temporarily unavailable|deadline[\s_-]*exceeded|ETIMEDOUT|quá tải/i.test(
      combined,
    )
  ) {
    return make('overloaded');
  }

  // 6. Quota / rate limit exceeded
  if (
    httpStatus === 429 ||
    /RESOURCE_EXHAUSTED|quota[\s_-]*exceeded|exceeded your current quota|insufficient[\s_-]*quota|rate[\s_-]*limit|too many requests|daily limit|monthly limit|spend limit|hard limit|hết hạn mức/i.test(
      combined,
    )
  ) {
    return make('quota_exceeded');
  }

  // 7. Network / DNS / abort
  if (
    /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|AbortError|TimeoutError|socket hang up|network error|timeout/i.test(
      combined,
    )
  ) {
    return make('network_error');
  }

  return make('unknown_error');
}

export interface TeacherAiProviderPublicStatus {
  hasKey: boolean;
  keyHint: string;
  model: string;
  models: AiModelOption[];
  modelsUpdatedAt?: string;
  removedDeprecatedCount?: number;
  lastTestStatus?: AiConnectionStatusCode;
  lastTestMessage?: string;
  lastTestAt?: string;
}

export interface TeacherAiSettingsPublic {
  activeProvider: AiProviderId;
  providers: Record<AiProviderId, TeacherAiProviderPublicStatus>;
  /** True only for primary Admin when server env GEMINI_API_KEY is configured. Never applies to ShopAIKey. */
  envFallbackAvailableForGemini: boolean;
}

export interface AiConnectionTestResult {
  ok: boolean;
  code: AiConnectionStatusCode;
  message: string;
  hint: string;
  provider: AiProviderId;
  modelUsed: string;
  latencyMs?: number;
  detail?: string;
}

export interface AiModelsFetchResult {
  provider: AiProviderId;
  models: AiModelOption[];
  updatedAt: string;
  removedDeprecatedCount: number;
  source: 'live' | 'catalog';
  warning?: string;
}
