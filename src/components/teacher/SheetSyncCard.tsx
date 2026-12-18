import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, FileSpreadsheet, Link2, RefreshCw, Save } from 'lucide-react';
import { apiFetch, formatVnDateTime } from '../../lib/api';

interface SheetConfig {
  url: string;
  lastSyncedAt?: string;
  lastSyncSummary?: string;
}

interface PreviewItem {
  rowNumber: number;
  className: string;
  grade: number;
  schoolYearName: string;
  action: 'create' | 'update' | 'unchanged';
  newYear: boolean;
}

interface PreviewResult {
  totalDataRows: number;
  items: PreviewItem[];
  skipped: { rowNumber: number; reason: string }[];
  summary: { create: number; update: number; unchanged: number; newYears: number };
}

interface SheetSyncCardProps {
  onSynced: () => void;
}

const ACTION_LABEL: Record<PreviewItem['action'], { text: string; cls: string }> = {
  create: { text: 'Thêm mới', cls: 'bg-emerald-50 text-emerald-700' },
  update: { text: 'Cập nhật khối', cls: 'bg-amber-50 text-amber-700' },
  unchanged: { text: 'Không đổi', cls: 'bg-slate-100 text-slate-500' },
};

export const SheetSyncCard: React.FC<SheetSyncCardProps> = ({ onSynced }) => {
  const [config, setConfig] = useState<SheetConfig | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'preview' | 'sync'>('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<PreviewResult | null>(null);

  useEffect(() => {
    apiFetch<{ config: SheetConfig | null }>('/api/teacher/sheet-sync/config')
      .then((res) => {
        setConfig(res.config);
        setUrl(res.config?.url || '');
      })
      .catch(() => {});
  }, []);

  const run = async (kind: 'save' | 'preview' | 'sync', fn: () => Promise<void>) => {
    setBusy(kind);
    setError('');
    setMessage('');
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đã xảy ra lỗi.');
    } finally {
      setBusy('');
    }
  };

  const saveLink = () =>
    run('save', async () => {
      const res = await apiFetch<{ config: SheetConfig | null }>('/api/teacher/sheet-sync/config', {
        method: 'PUT',
        body: JSON.stringify({ url: url.trim() }),
      });
      setConfig(res.config);
      setPreview(null);
      setMessage(res.config ? 'Đã lưu liên kết Google Sheet.' : 'Đã ngắt kết nối Google Sheet.');
    });

  const previewSheet = () =>
    run('preview', async () => {
      const res = await apiFetch<PreviewResult>('/api/teacher/sheet-sync/preview', {
        method: 'POST',
        body: JSON.stringify({ url: url.trim() }),
      });
      setPreview(res);
    });

  const syncSheet = () =>
    run('sync', async () => {
      const res = await apiFetch<{ summary: string; config: SheetConfig }>('/api/teacher/sheet-sync/sync', {
        method: 'POST',
        body: JSON.stringify({ url: url.trim() }),
      });
      setConfig(res.config);
      setPreview(null);
      setMessage(res.summary);
      onSynced();
    });

  const hasUrl = url.trim().length > 0;

  return (
    <div className="rounded-[22px] bg-white p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-emerald-50 p-2.5 text-emerald-600">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Kết nối danh sách lớp từ Google Sheet</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Sheet cần có dòng tiêu đề: <strong>Lớp</strong>, <strong>Khối</strong> (tùy chọn),{' '}
              <strong>Năm học</strong> (tùy chọn). Chia sẻ ở chế độ “Bất kỳ ai có đường liên kết – Người xem”.
            </p>
          </div>
        </div>
        {config?.lastSyncedAt && (
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Đồng bộ lần cuối: {formatVnDateTime(config.lastSyncedAt)}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[260px]">
          <Link2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://docs.google.com/spreadsheets/d/..."
            className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
          />
        </div>
        <button
          type="button"
          onClick={saveLink}
          disabled={busy !== '' || (url.trim() === (config?.url || ''))}
          className="inline-flex items-center gap-2 rounded-xl bg-[#f1f3f9] hover:bg-[#e5e8f2] disabled:opacity-50 px-4 h-11 text-xs font-bold text-slate-800 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {busy === 'save' ? 'Đang lưu...' : 'Lưu liên kết'}
        </button>
        <button
          type="button"
          onClick={previewSheet}
          disabled={busy !== '' || !hasUrl}
          className="inline-flex items-center gap-2 rounded-xl bg-[#f1f3f9] hover:bg-[#e5e8f2] disabled:opacity-50 px-4 h-11 text-xs font-bold text-slate-800 cursor-pointer"
        >
          <ExternalLink className="w-4 h-4" />
          {busy === 'preview' ? 'Đang đọc...' : 'Xem trước'}
        </button>
        <button
          type="button"
          onClick={syncSheet}
          disabled={busy !== '' || !hasUrl}
          className="btn-primary-gradient inline-flex items-center gap-2 rounded-xl disabled:opacity-50 px-5 h-11 text-xs font-bold text-white cursor-pointer"
        >
          <RefreshCw className={`w-4 h-4 ${busy === 'sync' ? 'animate-spin' : ''}`} />
          {busy === 'sync' ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-sm font-medium text-emerald-700">
          {message}
        </div>
      )}
      {!message && config?.lastSyncSummary && !preview && (
        <p className="text-xs text-slate-500">Kết quả lần trước: {config.lastSyncSummary}</p>
      )}

      {preview && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 text-xs font-bold">
            <span className="rounded-full bg-emerald-50 text-emerald-700 px-3 py-1">
              Thêm mới: {preview.summary.create}
            </span>
            <span className="rounded-full bg-amber-50 text-amber-700 px-3 py-1">
              Cập nhật: {preview.summary.update}
            </span>
            <span className="rounded-full bg-slate-100 text-slate-600 px-3 py-1">
              Không đổi: {preview.summary.unchanged}
            </span>
            <span className="rounded-full bg-indigo-50 text-indigo-700 px-3 py-1">
              Năm học mới: {preview.summary.newYears}
            </span>
            <span className="rounded-full bg-rose-50 text-rose-700 px-3 py-1">
              Bỏ qua: {preview.skipped.length}
            </span>
          </div>

          <div className="max-h-64 overflow-auto rounded-xl border border-slate-100">
            <table className="w-full text-left text-sm border-collapse">
              <thead className="sticky top-0 bg-[#f8fafc] text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2.5 px-4">Dòng</th>
                  <th className="py-2.5 px-4">Lớp</th>
                  <th className="py-2.5 px-4">Khối</th>
                  <th className="py-2.5 px-4">Năm học</th>
                  <th className="py-2.5 px-4">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.items.map((it) => (
                  <tr key={`${it.rowNumber}-${it.className}`}>
                    <td className="py-2 px-4 text-slate-400 tabular-nums">{it.rowNumber}</td>
                    <td className="py-2 px-4 font-bold text-slate-900">{it.className}</td>
                    <td className="py-2 px-4">Khối {it.grade}</td>
                    <td className="py-2 px-4 tabular-nums">
                      {it.schoolYearName}
                      {it.newYear && <span className="ml-1.5 text-[10px] font-bold text-indigo-600">(mới)</span>}
                    </td>
                    <td className="py-2 px-4">
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${ACTION_LABEL[it.action].cls}`}>
                        {ACTION_LABEL[it.action].text}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {preview.skipped.length > 0 && (
            <ul className="rounded-xl bg-rose-50/60 border border-rose-100 px-4 py-2.5 text-xs text-rose-700 space-y-1 max-h-32 overflow-auto">
              {preview.skipped.map((s) => (
                <li key={`${s.rowNumber}-${s.reason}`}>
                  Dòng {s.rowNumber}: {s.reason}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-slate-500">
            Đồng bộ chỉ thêm/cập nhật lớp, không xóa lớp, học sinh hay bài nộp hiện có.
          </p>
        </div>
      )}
    </div>
  );
};
