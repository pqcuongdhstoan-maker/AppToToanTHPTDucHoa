import React, { useEffect, useState } from 'react';
import { Check, ExternalLink, Eye, EyeOff, KeyRound, Settings, X } from 'lucide-react';
import {
  GEMINI_KEY_URL,
  GEMINI_MODELS,
  GEMINI_SETTINGS_EVENT,
  getGeminiApiKey,
  getGeminiModel,
  isValidGeminiKeyFormat,
  normalizeGeminiApiKey,
  saveGeminiSettings,
} from '../lib/geminiSettings';

/** Event name any component can dispatch to open the settings modal. */
export const OPEN_GEMINI_SETTINGS_EVENT = 'gemini-open-settings';

export function useGeminiKeyPresent(): boolean {
  const [present, setPresent] = useState(() => Boolean(getGeminiApiKey()));
  useEffect(() => {
    const sync = () => setPresent(Boolean(getGeminiApiKey()));
    window.addEventListener(GEMINI_SETTINGS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(GEMINI_SETTINGS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return present;
}

interface ApiKeyModalProps {
  open: boolean;
  onClose: () => void;
  /** Shown when the modal opened because a key is missing. */
  missingKeyNotice?: boolean;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({ open, onClose, missingKeyNotice }) => {
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(getGeminiModel());
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setApiKey(getGeminiApiKey());
      setModel(getGeminiModel());
      setShowKey(false);
      setError('');
    }
  }, [open]);

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const key = normalizeGeminiApiKey(apiKey);
    if (!key) {
      setError('Vui lòng nhập API key Gemini để sử dụng chức năng AI.');
      return;
    }
    if (!isValidGeminiKeyFormat(key)) {
      setError('API key không hợp lệ (không chứa khoảng trắng, dấu tiếng Việt và tối thiểu 16 ký tự).');
      return;
    }
    setApiKey(key);
    saveGeminiSettings(key, model);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4 no-print">
      <div className="w-full max-w-lg rounded-[24px] bg-white shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="rainbow-top-bar h-1 w-full" />
        <form onSubmit={handleSave} className="p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Thiết lập Model &amp; API Key</h3>
                <p className="text-xs text-slate-500">Key chỉ lưu trên trình duyệt của bạn.</p>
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

          {missingKeyNotice && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs font-medium text-amber-800">
              Chưa có API key. Hãy nhập key để dùng chức năng soạn đề bằng AI.
            </div>
          )}

          <div className="space-y-2">
            <div className="text-xs font-extrabold uppercase tracking-wider text-slate-500">Chọn Model AI</div>
            <div className="grid gap-2">
              {GEMINI_MODELS.map((m) => {
                const active = m.id === model;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setModel(m.id)}
                    className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition cursor-pointer ${
                      active
                        ? 'border-indigo-500 bg-indigo-50/60 ring-2 ring-indigo-200'
                        : 'border-slate-200 hover:border-indigo-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                        {m.label}
                        {m.isDefault && (
                          <span className="rounded-full bg-emerald-100 text-emerald-700 px-2 py-0.5 text-[10px] font-bold">
                            Mặc định
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">{m.id}</div>
                      <div className="text-xs text-slate-500 mt-0.5">{m.description}</div>
                    </div>
                    {active && <Check className="w-5 h-5 text-indigo-600 shrink-0" />}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500">
              Nếu model gặp lỗi/quá tải, hệ thống tự động thử lại với các model còn lại.
            </p>
          </div>

          <div>
            <label className="block text-xs font-extrabold uppercase tracking-wider text-slate-500 mb-1.5">
              Gemini API Key
            </label>
            <div className="relative">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setError('');
                }}
                autoComplete="off"
                spellCheck={false}
                placeholder="AIza... hoặc AQ...."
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
            <a
              href={GEMINI_KEY_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-rose-600 hover:text-rose-700"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Lấy API key tại aistudio.google.com/api-keys
            </a>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-sm font-medium text-rose-700">
              {error}
            </div>
          )}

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
              className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
            >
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

/** Always-visible header control: Settings (API Key) + red "get a key" hint. */
export const ApiKeyHeaderButton: React.FC<ApiKeyHeaderButtonProps> = ({ onClick }) => {
  const hasKey = useGeminiKeyPresent();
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
        <span
          className={`w-2 h-2 rounded-full ${hasKey ? 'bg-emerald-500' : 'bg-rose-500'}`}
          aria-label={hasKey ? 'Đã có API key' : 'Chưa có API key'}
        />
      </button>
      <a
        href={GEMINI_KEY_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="inline text-[10px] sm:text-xs leading-tight max-w-[78px] sm:max-w-none font-bold text-red-600 hover:text-red-700 underline-offset-2 hover:underline sm:whitespace-nowrap"
      >
        Lấy API key để sử dụng app
      </a>
    </div>
  );
};
