import React, { useEffect, useRef, useState } from 'react';
import { Download, FolderOpen, Loader2, Save, Trash2, Upload, X } from 'lucide-react';
import type { DrawingScene, SavedDrawingRecord } from '../types';
import { apiFetch, formatVnDateTime } from '../../../lib/api';
import { getActiveStorageScope } from '../../../lib/geminiSettings';
import { triggerFileDownload } from '../engine/exportEngine';

interface SaveLoadModalProps {
  mode: 'save' | 'save_as' | 'open';
  currentDrawingId: string | null;
  currentTitle: string;
  scene: DrawingScene;
  onClose: () => void;
  onSaved: (record: SavedDrawingRecord) => void;
  onLoaded: (record: SavedDrawingRecord) => void;
}

function getScopedLocalFallbackKey(): string | null {
  const scope = getActiveStorageScope();
  if (!scope) return null;
  return `apptotoan_ve_hinh_local_drawings_v2::${scope}`;
}

function loadLocalDrawings(): SavedDrawingRecord[] {
  try {
    const key = getScopedLocalFallbackKey();
    if (!key) return [];
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalDrawings(list: SavedDrawingRecord[]): void {
  try {
    const key = getScopedLocalFallbackKey();
    if (!key) return;
    window.localStorage.setItem(key, JSON.stringify(list.slice(0, 40)));
  } catch {
    // ignore quota errors
  }
}

export function validateImportedSceneJson(raw: unknown): { ok: true; title: string; scene: DrawingScene } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Tệp bản vẽ không đúng định dạng JSON.' };
  }
  const serialized = JSON.stringify(raw);
  if (serialized.length > 3 * 1024 * 1024) {
    return { ok: false, error: 'Tệp bản vẽ quá lớn (tối đa 3MB).' };
  }
  if (/<script|javascript:|onerror=|onload=/i.test(serialized)) {
    return { ok: false, error: 'Tệp bản vẽ chứa nội dung không an toàn và đã bị từ chối.' };
  }
  const rec = raw as any;
  const scene = rec.scene && typeof rec.scene === 'object' ? rec.scene : rec;
  if (scene.schemaVersion !== 1 || !Array.isArray(scene.objects) || !scene.viewport) {
    return { ok: false, error: 'Tệp không đúng cấu trúc bản vẽ Vẽ hình (schemaVersion: 1).' };
  }
  const title = typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim().slice(0, 120) : 'Bản vẽ đã nhập';
  return { ok: true, title, scene: scene as DrawingScene };
}

export const SaveLoadModal: React.FC<SaveLoadModalProps> = ({
  mode,
  currentDrawingId,
  currentTitle,
  scene,
  onClose,
  onSaved,
  onLoaded,
}) => {
  const [title, setTitle] = useState(
    mode === 'save_as'
      ? `${currentTitle || 'Bản vẽ'} (Bản sao)`
      : currentTitle || 'Bản vẽ hình học mới',
  );
  const [drawings, setDrawings] = useState<SavedDrawingRecord[]>([]);
  const [loading, setLoading] = useState(mode === 'open');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [storageNote, setStorageNote] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchList = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ drawings: SavedDrawingRecord[] }>('/api/teacher/drawings');
      setDrawings(res.drawings || []);
    } catch {
      const local = loadLocalDrawings();
      setDrawings(local);
      setStorageNote('Không kết nối được máy chủ; đang hiển thị các bản vẽ lưu tạm trên trình duyệt máy này.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (mode === 'open') {
      fetchList();
    }
  }, [mode]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Vui lòng nhập tên bản vẽ.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      let record: SavedDrawingRecord;
      if (mode === 'save' && currentDrawingId && !currentDrawingId.startsWith('local_')) {
        record = await apiFetch<SavedDrawingRecord>(`/api/teacher/drawings/${encodeURIComponent(currentDrawingId)}`, {
          method: 'PUT',
          body: JSON.stringify({ title: cleanTitle, scene }),
        });
      } else {
        record = await apiFetch<SavedDrawingRecord>('/api/teacher/drawings', {
          method: 'POST',
          body: JSON.stringify({ title: cleanTitle, scene }),
        });
      }
      onSaved(record);
      onClose();
    } catch (err) {
      // Safe fallback: let teacher save locally or download file without losing work!
      const msg = err instanceof Error ? err.message : 'Không thể lưu lên máy chủ.';
      setError(`${msg} Bạn có thể thử lại, lưu tạm trên máy này hoặc xuất tệp .vhjson để không mất hình vẽ.`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLocalFallback = () => {
    const cleanTitle = title.trim() || 'Bản vẽ hình học';
    const now = new Date().toISOString();
    const localList = loadLocalDrawings();
    const record: SavedDrawingRecord = {
      id: mode === 'save' && currentDrawingId?.startsWith('local_')
        ? currentDrawingId
        : `local_${Date.now().toString(36)}`,
      title: cleanTitle,
      version: 1,
      ownerKey: 'local',
      ownerName: 'Lưu trên trình duyệt này',
      createdAt: now,
      updatedAt: now,
      scene,
    };
    const next = [record, ...localList.filter((d) => d.id !== record.id)];
    saveLocalDrawings(next);
    onSaved(record);
    onClose();
  };

  const handleExportVhJson = () => {
    const payload = {
      format: 'apptotoan-ve-hinh',
      version: 1,
      title: title.trim() || currentTitle || 'ban-ve',
      exportedAt: new Date().toISOString(),
      scene,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const safeName = (title.trim() || 'ban-ve').replace(/[^a-zA-Z0-9À-ỹ _-]/g, '').replace(/\s+/g, '_');
    triggerFileDownload(blob, `${safeName || 'ban-ve'}.vhjson`);
  };

  const handleImportVhJson = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    try {
      if (file.size > 3 * 1024 * 1024) {
        setError('Tệp bản vẽ vượt quá giới hạn 3MB.');
        return;
      }
      const text = await file.text();
      const parsed = JSON.parse(text);
      const checked = validateImportedSceneJson(parsed);
      if (!checked.ok) {
        setError(checked.error);
        return;
      }
      const now = new Date().toISOString();
      onLoaded({
        id: `imported_${Date.now().toString(36)}`,
        title: checked.title,
        version: 1,
        ownerKey: 'imported',
        ownerName: 'Nhập từ tệp',
        createdAt: now,
        updatedAt: now,
        scene: checked.scene,
      });
      onClose();
    } catch {
      setError('Không thể đọc tệp .vhjson. Vui lòng kiểm tra định dạng tệp.');
    }
  };

  const handleDeleteDrawing = async (rec: SavedDrawingRecord) => {
    try {
      if (rec.id.startsWith('local_')) {
        const next = loadLocalDrawings().filter((d) => d.id !== rec.id);
        saveLocalDrawings(next);
        setDrawings(next);
      } else {
        await apiFetch(`/api/teacher/drawings/${encodeURIComponent(rec.id)}`, { method: 'DELETE' });
        setDrawings((prev) => prev.filter((d) => d.id !== rec.id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa bản vẽ này.');
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2">
            {mode === 'open' ? (
              <FolderOpen className="w-5 h-5 text-blue-600" />
            ) : (
              <Save className="w-5 h-5 text-blue-600" />
            )}
            <h3 className="text-base font-extrabold text-slate-900">
              {mode === 'open'
                ? 'Mở bản vẽ đã lưu'
                : mode === 'save_as'
                  ? 'Lưu thành bản sao'
                  : 'Lưu bản vẽ độc lập'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
              {error}
            </div>
          )}
          {storageNote && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-xs text-amber-800">
              {storageNote}
            </div>
          )}

          {mode !== 'open' ? (
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Tên bản vẽ
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="VD: Hình chóp S.ABCD đáy hình bình hành"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
                  autoFocus
                />
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Bản vẽ được lưu tách biệt theo tài khoản giáo viên (gồm đầy đủ đối tượng, quan hệ động, góc nhìn 3D và kiểu nét), độc lập với mọi đề thi.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportVhJson}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Tải tệp .vhjson
                  </button>
                  {error && (
                    <button
                      type="button"
                      onClick={handleSaveLocalFallback}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 px-3 py-2 text-xs font-bold text-amber-900 cursor-pointer"
                    >
                      Lưu tạm máy này
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-5 py-2 text-xs font-bold text-white cursor-pointer"
                  >
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    {mode === 'save_as' ? 'Lưu bản sao' : 'Lưu bản vẽ'}
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-600">
                  Kho bản vẽ của giáo viên ({drawings.length})
                </span>
                <label className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 py-1.5 text-xs font-bold text-indigo-800 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  Nhập tệp .vhjson
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".vhjson,application/json"
                    className="hidden"
                    onChange={(e) => handleImportVhJson(e.target.files?.[0])}
                  />
                </label>
              </div>

              {loading ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" />
                  Đang tải danh sách bản vẽ...
                </div>
              ) : drawings.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 rounded-xl border border-dashed border-slate-200">
                  Chưa có bản vẽ nào được lưu. Bạn có thể vẽ mới rồi bấm <strong>Lưu bản vẽ</strong> hoặc nhập tệp <code>.vhjson</code>.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {drawings.map((rec) => (
                    <div
                      key={rec.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 truncate">{rec.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {rec.scene.objects.length} đối tượng · Phiên bản {rec.version} · Cập nhật {formatVnDateTime(rec.updatedAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onLoaded(rec);
                            onClose();
                          }}
                          className="rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
                        >
                          Mở
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteDrawing(rec)}
                          title="Xóa bản vẽ"
                          className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
