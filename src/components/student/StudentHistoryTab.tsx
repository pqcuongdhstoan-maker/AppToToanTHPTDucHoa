import React, { useMemo, useState } from 'react';
import { BookOpen, Camera, Clock, Eye, Play, RefreshCw, Search } from 'lucide-react';
import type { StudentHistoryItem } from '../../types';
import { formatVnDateTime, removeDiacritics } from '../../lib/api';

interface StudentHistoryTabProps {
  items: StudentHistoryItem[];
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onOpenDetail: (item: StudentHistoryItem) => void;
  onContinueAttempt: (assignmentId: string) => void;
  formatDurationVi: (sec: number | null | undefined) => string;
}

function statusBadgeClass(code: StudentHistoryItem['statusCode']): string {
  switch (code) {
    case 'in_progress':
      return 'bg-amber-100 text-amber-900 border-amber-300';
    case 'graded':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'pending_essay':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'auto_submitted':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'unpublished':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    default:
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
  }
}

export const StudentHistoryTab: React.FC<StudentHistoryTabProps> = ({
  items,
  loading,
  error,
  onRefresh,
  onOpenDetail,
  onContinueAttempt,
  formatDurationVi,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [semesterFilter, setSemesterFilter] = useState('all');
  const [timeFilter, setTimeFilter] = useState('all');

  const semesterOptions = useMemo(() => {
    const s = new Set<string>();
    items.forEach((it) => {
      if (it.semester) s.add(it.semester);
    });
    return Array.from(s).sort();
  }, [items]);

  const filtered = useMemo(() => {
    const q = removeDiacritics(search.trim());
    const nowMs = Date.now();
    return items.filter((it) => {
      if (q) {
        const hay = removeDiacritics(`${it.assignmentTitle} ${it.examTitle} ${it.className} ${it.category}`);
        if (!hay.includes(q)) return false;
      }
      if (statusFilter !== 'all' && it.statusCode !== statusFilter) return false;
      if (semesterFilter !== 'all' && it.semester !== semesterFilter) return false;
      if (timeFilter !== 'all') {
        const refIso = it.submittedAt || it.startedAt;
        if (!refIso) return false;
        const tMs = new Date(refIso).getTime();
        if (!Number.isFinite(tMs)) return false;
        const days = Number(timeFilter);
        if (nowMs - tMs > days * 24 * 60 * 60 * 1000) return false;
      }
      return true;
    });
  }, [items, search, semesterFilter, statusFilter, timeFilter]);

  const fmtTime = (iso: string | null) => {
    if (!iso) return 'Chưa có dữ liệu';
    const out = formatVnDateTime(iso);
    return out === '—' ? 'Chưa có dữ liệu' : out;
  };

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="rounded-[22px] bg-white p-4 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên bài, đợt giao, lớp..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 py-2 text-xs sm:text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Lọc theo trạng thái"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm text-slate-700 font-medium"
        >
          <option value="all">Mọi trạng thái</option>
          <option value="in_progress">Đang làm</option>
          <option value="submitted">Đã nộp</option>
          <option value="auto_submitted">Tự động nộp</option>
          <option value="pending_essay">Chờ chấm</option>
          <option value="graded">Đã chấm</option>
          <option value="unpublished">Chưa công bố</option>
        </select>
        <select
          value={semesterFilter}
          onChange={(e) => setSemesterFilter(e.target.value)}
          aria-label="Lọc theo học kì"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm text-slate-700 font-medium"
        >
          <option value="all">Mọi học kì</option>
          {semesterOptions.map((sem) => (
            <option key={sem} value={sem}>
              {sem}
            </option>
          ))}
        </select>
        <select
          value={timeFilter}
          onChange={(e) => setTimeFilter(e.target.value)}
          aria-label="Lọc theo thời gian"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm text-slate-700 font-medium"
        >
          <option value="all">Toàn thời gian</option>
          <option value="7">7 ngày gần đây</option>
          <option value="30">30 ngày gần đây</option>
          <option value="90">90 ngày gần đây</option>
        </select>
        <button
          type="button"
          onClick={onRefresh}
          title="Tải lại lịch sử"
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-2 text-xs font-bold text-slate-700 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Làm mới
        </button>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-[22px] bg-white p-10 text-center text-slate-400">
          Đang tải lịch sử làm bài...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[22px] bg-white p-10 text-center text-slate-400">
          {items.length === 0
            ? 'Em chưa có lượt làm bài nào được ghi nhận.'
            : 'Không tìm thấy lượt làm bài nào khớp bộ lọc hiện tại.'}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((it) => {
            const spentText =
              it.timeSpentSeconds !== null && it.timeSpentSeconds !== undefined
                ? formatDurationVi(it.timeSpentSeconds)
                : 'Chưa có dữ liệu';
            return (
              <div
                key={it.submissionId}
                className="rounded-[20px] bg-white p-4 sm:p-5 shadow-[0_6px_24px_rgba(30,41,59,0.04)] border border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                      {it.assignmentTitle}
                    </h3>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                      Lần {it.attemptNumber}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusBadgeClass(it.statusCode)}`}
                    >
                      {it.statusLabel}
                    </span>
                    {it.cameraRequired && !it.cameraExempt && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                        <Camera className="w-3 h-3" />
                        Camera suốt bài
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                    <span>Đề: <strong className="text-slate-700">{it.examTitle || 'Chưa có dữ liệu'}</strong></span>
                    <span>Lớp: <strong className="text-slate-700">{it.className || 'Chưa có dữ liệu'}</strong></span>
                    <span>Học kì: <strong className="text-slate-700">{it.semester || 'Chưa có dữ liệu'}</strong></span>
                    {it.assignmentClosed && (
                      <span className="font-semibold text-slate-400">· Đợt bài đã đóng</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                    <span>Bắt đầu: <strong>{fmtTime(it.startedAt)}</strong></span>
                    <span>Nộp bài: <strong>{fmtTime(it.submittedAt)}</strong></span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-indigo-500" />
                      Thời gian thực tế: <strong>{spentText}</strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {it.canContinue && (
                    <button
                      type="button"
                      onClick={() => onContinueAttempt(it.assignmentId)}
                      className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Tiếp tục
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenDetail(it)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer whitespace-nowrap ${
                      it.canSeeAnswers || it.canSeeSolutions
                        ? 'bg-blue-600 hover:bg-blue-700 text-white'
                        : 'bg-[#f1f3f9] hover:bg-[#e2e6f0] text-slate-800'
                    }`}
                  >
                    {it.canSeeAnswers || it.canSeeSolutions ? (
                      <BookOpen className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Eye className="w-3.5 h-3.5 shrink-0" />
                    )}
                    {it.canSeeSolutions
                      ? 'Xem đáp án và lời giải'
                      : it.canSeeAnswers
                        ? 'Xem đáp án'
                        : 'Xem chi tiết'}
                  </button>
                  {it.status === 'submitted' && !it.canSeeAnswers && !it.canSeeSolutions && (
                    <span className="text-[11px] text-slate-500 font-medium">
                      {it.answerPublishMessage || 'Giáo viên chưa công bố đáp án'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
