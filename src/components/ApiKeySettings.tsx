import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  PlugZap,
  RefreshCw,
  Server,
  Settings,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  AI_PROVIDERS,
  AI_PROVIDER_IDS,
  DEFAULT_MODELS_BY_PROVIDER,
  getDefaultModelForProvider,
  isDeprecatedGeminiModel,
  isValidAiApiKeyFormat,
  isValidModelIdFormat,
  normalizeAiApiKey,
  stripModelPrefix,
  type AiConnectionStatusCode,
  type AiConnectionTestResult,
  type AiModelOption,
  type AiProviderId,
  type TeacherAiSettingsPublic,
} from '../lib/aiProviders';
import {
  GEMINI_SETTINGS_EVENT,
  clearLegacyLocalApiKey,
  deleteAiProviderKeyOnServer,
  fetchAiModelsFromServer,
  getAiSettingsPublic,
  getLegacyLocalApiKeyForMigration,
  hasConfiguredAiKey,
  refreshAiSettingsFromServer,
  saveAiSettingsToServer,
  testAiConnectionOnServer,
} from '../lib/geminiSettings';

/** Event name any component can dispatch to open the settings modal. */
export const OPEN_GEMINI_SETTINGS_EVENT = 'gemini-open-settings';

export function useGeminiKeyPresent(): boolean {
  const [present, setPresent] = useState(() => hasConfiguredAiKey());
  useEffect(() => {
    const sync = () => setPresent(hasConfiguredAiKey());
    window.addEventListener(GEMINI_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(GEMINI_SETTINGS_EVENT, sync);
  }, []);
  return present;
}

function useActiveProvider(): AiProviderId {
  const [provider, setProvider] = useState<AiProviderId>(() => getAiSettingsPublic().activeProvider);
  useEffect(() => {
    const sync = () => setProvider(getAiSettingsPublic().activeProvider);
    window.addEventListener(GEMINI_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(GEMINI_SETTINGS_EVENT, sync);
  }, []);
  return provider;
}

function getStatusVisual(code: AiConnectionStatusCode): {
  container: string;
  title: string;
  icon: 'ok' | 'warn' | 'error';
} {
  switch (code) {
    case 'ok':
      return {
        container: 'bg-emerald-50 border-emerald-200 text-emerald-900',
        title: 'text-emerald-700',
        icon: 'ok',
      };
    case 'insufficient_credit':
      return {
        container: 'bg-orange-50 border-orange-200 text-orange-900',
        title: 'text-orange-700',
        icon: 'warn',
      };
    case 'quota_exceeded':
    case 'unsupported_model':
    case 'overloaded':
    case 'missing_key':
      return {
        container: 'bg-amber-50 border-amber-200 text-amber-900',
        title: 'text-amber-800',
        icon: 'warn',
      };
    default:
      return {
        container: 'bg-rose-50 border-rose-200 text-rose-900',
        title: 'text-rose-700',
        icon: 'error',
      };
  }
}

interface ApiKeyModalProps {
  open: boolean;
  onClose: () => void;
  /** Shown when the modal opened because a key is missing. */
  missingKeyNotice?: boolean;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({ open, onClose, missingKeyNotice }) => {
  const [serverSettings, setServerSettings] = useState<TeacherAiSettingsPublic>(() =>
    getAiSettingsPublic(),
  );
  const [selectedProvider, setSelectedProvider] = useState<AiProviderId>('gemini');
  const [draftKeys, setDraftKeys] = useState<Record<AiProviderId, string>>({
    gemini: '',
    shopaikey: '',
  });
  const [draftModels, setDraftModels] = useState<Record<AiProviderId, string>>({
    gemini: getDefaultModelForProvider('gemini'),
    shopaikey: getDefaultModelForProvider('shopaikey'),
  });
  const [modelsByProvider, setModelsByProvider] = useState<Record<AiProviderId, AiModelOption[]>>({
    gemini: DEFAULT_MODELS_BY_PROVIDER.gemini,
    shopaikey: DEFAULT_MODELS_BY_PROVIDER.shopaikey,
  });
  const [modelMeta, setModelMeta] = useState<
    Record<AiProviderId, { updatedAt?: string; removedDeprecated?: number; warning?: string }>
  >({
    gemini: {},
    shopaikey: {},
  });
  const [testResults, setTestResults] = useState<
    Partial<Record<AiProviderId, AiConnectionTestResult>>
  >({});

  const [showKey, setShowKey] = useState(false);
  const [showCustomModel, setShowCustomModel] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingKey, setDeletingKey] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [legacyKey, setLegacyKey] = useState('');
  const [error, setError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    setShowKey(false);
    setShowCustomModel(false);
    setConfirmDelete(false);
    setError('');
    setSaveSuccess('');
    setTestResults({});
    setDraftKeys({ gemini: '', shopaikey: '' });
    setLegacyKey(getLegacyLocalApiKeyForMigration());

    const applyPublic = (s: TeacherAiSettingsPublic) => {
      setServerSettings(s);
      setSelectedProvider(s.activeProvider);
      setDraftModels({
        gemini: s.providers.gemini.model || getDefaultModelForProvider('gemini'),
        shopaikey: s.providers.shopaikey.model || getDefaultModelForProvider('shopaikey'),
      });
      setModelsByProvider({
        gemini: s.providers.gemini.models?.length
          ? s.providers.gemini.models
          : DEFAULT_MODELS_BY_PROVIDER.gemini,
        shopaikey: s.providers.shopaikey.models?.length
          ? s.providers.shopaikey.models
          : DEFAULT_MODELS_BY_PROVIDER.shopaikey,
      });
      setModelMeta({
        gemini: {
          updatedAt: s.providers.gemini.modelsUpdatedAt,
          removedDeprecated: s.providers.gemini.removedDeprecatedCount,
        },
        shopaikey: {
          updatedAt: s.providers.shopaikey.modelsUpdatedAt,
          removedDeprecated: s.providers.shopaikey.removedDeprecatedCount,
        },
      });
    };

    applyPublic(getAiSettingsPublic());
    setLoadingSettings(true);
    refreshAiSettingsFromServer(true)
      .then((fresh) => {
        if (!cancelled && fresh) {
          applyPublic(fresh);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSettings(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const providerDef = AI_PROVIDERS[selectedProvider];
  const providerStatus = serverSettings.providers[selectedProvider];
  const currentModels = modelsByProvider[selectedProvider];
  const currentModel = draftModels[selectedProvider];
  const currentDraftKey = draftKeys[selectedProvider];
  const currentMeta = modelMeta[selectedProvider];
  const currentTest = testResults[selectedProvider];
  const hasServerKey = Boolean(providerStatus?.hasKey);
  const hasEnvFallback =
    selectedProvider === 'gemini' && Boolean(serverSettings.envFallbackAvailableForGemini);
  const hasAnyKeyForProvider = hasServerKey || hasEnvFallback || Boolean(normalizeAiApiKey(currentDraftKey));

  const syncFromSettingsResponse = (s: TeacherAiSettingsPublic, pId: AiProviderId) => {
    setServerSettings(s);
    setModelsByProvider((prev) => ({
      ...prev,
      [pId]: s.providers[pId].models?.length ? s.providers[pId].models : DEFAULT_MODELS_BY_PROVIDER[pId],
    }));
    setModelMeta((prev) => ({
      ...prev,
      [pId]: {
        ...prev[pId],
        updatedAt: s.providers[pId].modelsUpdatedAt,
        removedDeprecated: s.providers[pId].removedDeprecatedCount,
      },
    }));
  };

  const handleSelectProvider = (pId: AiProviderId) => {
    setSelectedProvider(pId);
    setShowKey(false);
    setConfirmDelete(false);
    setError('');
    setSaveSuccess('');
  };

  const handleRefreshModels = async () => {
    setError('');
    setSaveSuccess('');
    setLoadingModels(true);
    const typedKey = normalizeAiApiKey(currentDraftKey);
    try {
      const res = await fetchAiModelsFromServer(selectedProvider, typedKey || undefined);
      setModelsByProvider((prev) => ({
        ...prev,
        [selectedProvider]: res.models?.length ? res.models : DEFAULT_MODELS_BY_PROVIDER[selectedProvider],
      }));
      setModelMeta((prev) => ({
        ...prev,
        [selectedProvider]: {
          updatedAt: res.updatedAt,
          removedDeprecated: res.removedDeprecatedCount,
          warning: res.warning,
        },
      }));
      if (res.settings) {
        setServerSettings(res.settings);
      }
      if (res.models?.length && !res.models.some((m) => m.id === currentModel)) {
        setDraftModels((prev) => ({
          ...prev,
          [selectedProvider]: res.models[0].id,
        }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể cập nhật danh sách model.';
      setError(msg);
    } finally {
      setLoadingModels(false);
    }
  };

  const handleTestConnection = async () => {
    setError('');
    setSaveSuccess('');
    const typedKey = normalizeAiApiKey(currentDraftKey);
    if (typedKey && !isValidAiApiKeyFormat(typedKey)) {
      setError('API Key không hợp lệ (không chứa khoảng trắng, dấu tiếng Việt và dài 16–256 ký tự).');
      return;
    }
    const cleanModel = stripModelPrefix(currentModel);
    if (!cleanModel || !isValidModelIdFormat(cleanModel)) {
      setError('Tên model không hợp lệ.');
      return;
    }
    if (!typedKey && !hasServerKey && !hasEnvFallback) {
      setTestResults((prev) => ({
        ...prev,
        [selectedProvider]: {
          ok: false,
          code: 'missing_key',
          message: 'Chưa có API Key cho nhà cung cấp đang chọn.',
          hint: 'Nhập API Key vào ô bên dưới rồi bấm kiểm tra lại.',
          provider: selectedProvider,
          modelUsed: cleanModel,
        },
      }));
      return;
    }

    setTesting(true);
    try {
      const res = await testAiConnectionOnServer({
        provider: selectedProvider,
        model: cleanModel,
        apiKey: typedKey || undefined,
      });
      setTestResults((prev) => ({ ...prev, [selectedProvider]: res }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [selectedProvider]: {
          ok: false,
          code: 'network_error',
          message: 'Không thể kết nối tới máy chủ nhà cung cấp.',
          hint: 'Kiểm tra kết nối mạng hoặc thử lại sau.',
          provider: selectedProvider,
          modelUsed: cleanModel,
          detail: err instanceof Error ? err.message : undefined,
        },
      }));
    } finally {
      setTesting(false);
    }
  };

  const handleDeleteSavedKey = async () => {
    setError('');
    setSaveSuccess('');
    setDeletingKey(true);
    try {
      const updated = await deleteAiProviderKeyOnServer(selectedProvider);
      syncFromSettingsResponse(updated, selectedProvider);
      setDraftKeys((prev) => ({ ...prev, [selectedProvider]: '' }));
      setTestResults((prev) => {
        const next = { ...prev };
        delete next[selectedProvider];
        return next;
      });
      setConfirmDelete(false);
      setSaveSuccess(`Đã xóa API Key ${providerDef.shortLabel} khỏi tài khoản của bạn.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa API Key.');
    } finally {
      setDeletingKey(false);
    }
  };

  const handleMigrateLegacyKey = async () => {
    if (!legacyKey) return;
    setError('');
    setSaveSuccess('');
    setSaving(true);
    try {
      const updated = await saveAiSettingsToServer({
        activeProvider: 'gemini',
        model: draftModels.gemini || getDefaultModelForProvider('gemini'),
        apiKey: legacyKey,
      });
      clearLegacyLocalApiKey();
      setLegacyKey('');
      syncFromSettingsResponse(updated, 'gemini');
      setSelectedProvider('gemini');
      setSaveSuccess('Đã mã hóa khóa Gemini cũ trên máy chủ và xóa bản rõ khỏi trình duyệt.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể chuyển khóa cũ lên máy chủ.');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSaveSuccess('');

    const typedKey = normalizeAiApiKey(currentDraftKey);
    if (typedKey && !isValidAiApiKeyFormat(typedKey)) {
      setError('API Key không hợp lệ (không chứa khoảng trắng, dấu tiếng Việt và dài 16–256 ký tự).');
      return;
    }
    const cleanModel = stripModelPrefix(currentModel);
    if (!cleanModel || !isValidModelIdFormat(cleanModel)) {
      setError('Tên model không hợp lệ.');
      return;
    }
    if (isDeprecatedGeminiModel(cleanModel)) {
      setError(`Model "${cleanModel}" đã ngừng hoạt động. Vui lòng chọn model khác đang được hỗ trợ.`);
      return;
    }
    if (!typedKey && !hasServerKey && !hasEnvFallback) {
      setError(`Vui lòng nhập API Key cho ${providerDef.shortLabel} trước khi lưu.`);
      return;
    }

    setSaving(true);
    try {
      const updated = await saveAiSettingsToServer({
        activeProvider: selectedProvider,
        model: cleanModel,
        ...(typedKey ? { apiKey: typedKey } : {}),
      });
      if (selectedProvider === 'gemini' && typedKey && legacyKey) {
        clearLegacyLocalApiKey();
        setLegacyKey('');
      }
      setServerSettings(updated);
      setDraftKeys((prev) => ({ ...prev, [selectedProvider]: '' }));
      setSaveSuccess(`Đã lưu cấu hình ${providerDef.shortLabel} an toàn trên máy chủ.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu thiết lập API.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4 no-print">
      <div className="w-full max-w-xl rounded-[24px] bg-white shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="rainbow-top-bar h-1 w-full" />
        <form onSubmit={handleSave} className="p-5 sm:p-6 space-y-5">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Thiết lập Model &amp; API Key</h3>
                <p className="text-xs text-slate-500 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Khóa được mã hóa riêng theo từng giáo viên tại máy chủ.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {missingKeyNotice && !hasAnyKeyForProvider && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs font-medium text-amber-800">
              Chưa có API Key cho nhà cung cấp đang chọn. Vui lòng chọn Google Gemini hoặc ShopAIKey rồi nhập khóa để sử dụng chức năng AI.
            </div>
          )}

          {legacyKey && !serverSettings.providers.gemini.hasKey && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 space-y-2 text-xs text-amber-900">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                Phát hiện API Key Gemini cũ còn lưu trên trình duyệt này
              </div>
              <p className="leading-relaxed">
                Để bảo mật riêng theo tài khoản giáo viên, hãy chuyển khóa lên máy chủ (mã hóa AES-256-GCM) và xóa bản lưu trong trình duyệt.
              </p>
              <button
                type="button"
                disabled={saving}
                onClick={handleMigrateLegacyKey}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white px-3 py-1.5 font-bold cursor-pointer"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Chuyển khóa cũ lên máy chủ &amp; xóa khỏi trình duyệt
              </button>
            </div>
          )}

          {/* 1. Provider Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                1. Nhà cung cấp API
              </span>
              {loadingSettings && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Đang tải...
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {AI_PROVIDER_IDS.map((pId) => {
                const def = AI_PROVIDERS[pId];
                const st = serverSettings.providers[pId];
                const active = pId === selectedProvider;
                const configured =
                  st?.hasKey || (pId === 'gemini' && serverSettings.envFallbackAvailableForGemini);
                const isActiveSaved = serverSettings.activeProvider === pId;
                return (
                  <button
                    key={pId}
                    type="button"
                    onClick={() => handleSelectProvider(pId)}
                    className={`rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                      active
                        ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-200'
                        : 'border-slate-200 hover:border-indigo-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
                          <Server className={`w-4 h-4 shrink-0 ${active ? 'text-indigo-600' : 'text-slate-400'}`} />
                          <span>{def.shortLabel}</span>
                          {isActiveSaved && (
                            <span className="rounded-full bg-indigo-100 text-indigo-700 px-1.5 py-0.5 text-[10px] font-bold">
                              Đang dùng
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 line-clamp-2">
                          {def.baseUrl ? def.baseUrl : 'API chính thức Google AI'}
                        </div>
                      </div>
                      <span
                        className={`mt-1 w-2.5 h-2.5 rounded-full shrink-0 ${
                          configured ? 'bg-emerald-500' : 'bg-slate-300'
                        }`}
                        title={configured ? 'Đã có API Key' : 'Chưa lưu API Key'}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Third-party endpoint & privacy notice for ShopAIKey */}
          {providerDef.isThirdParty && (
            <div className="rounded-2xl bg-amber-50/80 border border-amber-200 px-4 py-3 space-y-2 text-xs text-amber-950">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold">
                  Base URL cố định:{' '}
                  <code className="rounded bg-white/90 border border-amber-200 px-1.5 py-0.5 font-mono text-[11px] text-slate-800">
                    {providerDef.baseUrl}
                  </code>
                </div>
                <a
                  href={providerDef.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-bold text-indigo-700 hover:underline"
                >
                  <ExternalLink className="w-3 h-3" />
                  Tài liệu kỹ thuật
                </a>
              </div>
              <p className="text-[11px] leading-relaxed text-amber-900">
                <strong>Lưu ý bảo mật dữ liệu:</strong> ShopAIKey là cổng dịch vụ bên thứ ba (tương thích Google GenAI). Tuyệt đối không đưa họ tên, lớp, số điện thoại hoặc dữ liệu cá nhân học sinh vào yêu cầu/tệp nguồn khi chưa được phép. Khi gặp lỗi, ứng dụng <strong>không tự động chuyển dữ liệu sang Google Gemini</strong>.
              </p>
            </div>
          )}

          {/* 2. Compatible Model Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                2. Chọn Model tương thích ({providerDef.shortLabel})
              </span>
              <button
                type="button"
                disabled={loadingModels}
                onClick={handleRefreshModels}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-60 px-2.5 py-1.5 text-[11px] font-bold text-indigo-700 transition cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingModels ? 'animate-spin' : ''}`} />
                Cập nhật danh sách model
              </button>
            </div>

            {currentMeta.warning && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-amber-800">
                {currentMeta.warning}
              </div>
            )}

            <div className="grid gap-2 max-h-[210px] overflow-y-auto pr-0.5">
              {currentModels.map((m) => {
                const active = m.id === currentModel;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setDraftModels((prev) => ({ ...prev, [selectedProvider]: m.id }));
                      setShowCustomModel(false);
                      setError('');
                    }}
                    className={`flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                      active
                        ? 'border-indigo-500 bg-indigo-50/60 ring-2 ring-indigo-200'
                        : 'border-slate-200 hover:border-indigo-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5 flex-wrap">
                        <span>{m.label}</span>
                        {m.isDefault && (
                          <span className="rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 text-[10px] font-bold">
                            Đề xuất
                          </span>
                        )}
                        {m.source === 'live' && (
                          <span className="rounded-full bg-sky-100 text-sky-700 px-2 py-0.5 text-[10px] font-bold">
                            Trực tiếp
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">{m.id}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{m.description}</div>
                    </div>
                    {active && <Check className="w-5 h-5 text-indigo-600 shrink-0" />}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 flex-wrap">
              <span>
                Đã tự động loại bỏ các model ngừng hoạt động
                {typeof currentMeta.removedDeprecated === 'number' && currentMeta.removedDeprecated > 0
                  ? ` (đã lọc ${currentMeta.removedDeprecated} model cũ)`
                  : ''}
                .
              </span>
              <button
                type="button"
                onClick={() => setShowCustomModel((v) => !v)}
                className="font-bold text-indigo-600 hover:underline cursor-pointer"
              >
                {showCustomModel ? 'Ẩn nhập mã model' : 'Nhập mã model khác'}
              </button>
            </div>

            {showCustomModel && (
              <input
                type="text"
                value={currentModel}
                onChange={(e) => {
                  setDraftModels((prev) => ({ ...prev, [selectedProvider]: e.target.value }));
                  setError('');
                }}
                placeholder="Ví dụ: gemini-3.6-flash"
                autoComplete="off"
                spellCheck={false}
                className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono focus:outline-none focus:border-indigo-500"
              />
            )}
          </div>

          {/* 3. API Key Input */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                3. API Key ({providerDef.shortLabel})
              </label>
              {hasServerKey && !confirmDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:text-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Xóa khóa đã lưu
                </button>
              )}
              {hasServerKey && confirmDelete && (
                <div className="inline-flex items-center gap-1.5 text-[11px]">
                  <span className="text-rose-700 font-semibold">Xác nhận xóa?</span>
                  <button
                    type="button"
                    disabled={deletingKey}
                    onClick={handleDeleteSavedKey}
                    className="rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-2 py-0.5 font-bold cursor-pointer"
                  >
                    {deletingKey ? 'Đang xóa...' : 'Xóa'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 px-2 py-0.5 font-bold cursor-pointer"
                  >
                    Hủy
                  </button>
                </div>
              )}
            </div>

            {hasServerKey && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-800 flex items-center justify-between gap-2 flex-wrap">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Đã lưu an toàn trên máy chủ:{' '}
                  <code className="font-mono font-bold">{providerStatus.keyHint}</code>
                </span>
                {providerStatus.lastTestMessage && (
                  <span className="text-emerald-700/90">Lần kiểm tra gần nhất: {providerStatus.lastTestMessage}</span>
                )}
              </div>
            )}

            {!hasServerKey && hasEnvFallback && (
              <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-[11px] text-sky-900">
                Máy chủ đang có sẵn biến môi trường <code className="font-mono font-semibold">GEMINI_API_KEY</code> dành riêng cho quản trị viên. Nhập khóa riêng nếu muốn ghi đè.
              </div>
            )}

            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={currentDraftKey}
                onChange={(e) => {
                  setDraftKeys((prev) => ({ ...prev, [selectedProvider]: e.target.value }));
                  setError('');
                  setSaveSuccess('');
                }}
                autoComplete="new-password"
                spellCheck={false}
                placeholder={
                  hasServerKey
                    ? 'Để trống để giữ khóa đã lưu, hoặc dán khóa mới để thay thế'
                    : providerDef.keyPlaceholder
                }
                className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-200 text-sm font-mono focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Ẩn key' : 'Hiện key'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <a
                href={providerDef.keyUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-600 hover:text-rose-700"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {providerDef.keyLinkLabel}
              </a>
              <button
                type="button"
                disabled={testing}
                onClick={handleTestConnection}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 bg-white hover:bg-indigo-50 disabled:opacity-60 px-3.5 py-2 text-xs font-extrabold text-indigo-700 transition cursor-pointer"
              >
                {testing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5" />
                )}
                Kiểm tra kết nối API
              </button>
            </div>
          </div>

          {/* Connection test status feedback */}
          {currentTest && (() => {
            const vis = getStatusVisual(currentTest.code);
            return (
              <div className={`rounded-xl border px-4 py-3 text-xs space-y-1 ${vis.container}`}>
                <div className={`font-extrabold flex items-center gap-1.5 ${vis.title}`}>
                  {vis.icon === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : vis.icon === 'warn' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{currentTest.message}</span>
                  {typeof currentTest.latencyMs === 'number' && (
                    <span className="ml-auto font-mono text-[11px] opacity-80">
                      {currentTest.latencyMs} ms
                    </span>
                  )}
                </div>
                <div className="leading-relaxed opacity-90">
                  {currentTest.hint}
                  {currentTest.modelUsed ? ` (Model: ${currentTest.modelUsed})` : ''}
                </div>
                {currentTest.detail && (
                  <div className="font-mono text-[10px] opacity-80 break-words">
                    Chi tiết: {currentTest.detail}
                  </div>
                )}
              </div>
            );
          })()}

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          {saveSuccess && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-medium text-emerald-700">
              {saveSuccess}
            </div>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Cấu hình đang lưu được áp dụng tự động cho toàn bộ chức năng AI (tạo đề từ yêu cầu, tạo câu tương tự, tạo đề theo cấu trúc tệp nguồn, nhận dạng ảnh/PDF quét và thay thế từng câu hỏi). Hệ thống <strong>không bao giờ tự chuyển dữ liệu sang nhà cung cấp khác</strong> khi gặp lỗi.
          </p>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
            >
              Để sau
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-bold text-white disabled:opacity-60 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Lưu thiết lập
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface ApiKeyHeaderButtonProps {
  onClick: () => void;
}

/** Always-visible header control: Settings (API Key) + active provider indicator + key link. */
export const ApiKeyHeaderButton: React.FC<ApiKeyHeaderButtonProps> = ({ onClick }) => {
  const hasKey = useGeminiKeyPresent();
  const activeProvider = useActiveProvider();
  const providerDef = AI_PROVIDERS[activeProvider];
  return (
    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-1.5 rounded-2xl bg-[#f3f5f9] hover:bg-[#e7ebf3] border border-slate-200/80 px-2.5 sm:px-4 py-2 sm:py-2.5 text-xs sm:text-sm font-extrabold text-slate-800 transition cursor-pointer whitespace-nowrap shrink-0"
      >
        <Settings className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        <span className="hidden sm:inline">Settings (API Key)</span>
        <span className="sm:hidden">API Key</span>
        <span className="hidden md:inline rounded-full bg-white border border-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
          {providerDef.shortLabel === 'Google Gemini' ? 'Gemini' : 'ShopAIKey'}
        </span>
        <span
          className={`w-2 h-2 rounded-full ${hasKey ? 'bg-emerald-500' : 'bg-rose-500'}`}
          aria-label={hasKey ? 'Đã có API key' : 'Chưa có API key'}
        />
      </button>
      <a
        href={providerDef.keyUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="hidden sm:inline text-xs leading-tight font-bold text-red-600 hover:text-red-700 underline-offset-2 hover:underline sm:whitespace-nowrap"
      >
        Lấy API key để sử dụng app
      </a>
    </div>
  );
};

/** Compact mobile-only API key shortcut rendered on its own slim row to prevent header overflow. */
export const ApiKeyMobileLink: React.FC = () => {
  const activeProvider = useActiveProvider();
  const providerDef = AI_PROVIDERS[activeProvider];
  return (
    <a
      href={providerDef.keyUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="text-[11px] leading-tight font-bold text-red-600 hover:text-red-700 underline-offset-2 hover:underline whitespace-nowrap"
    >
      Lấy API key để sử dụng app
    </a>
  );
};
