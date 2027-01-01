import React, { useMemo, useState } from 'react';
import { Award, BookOpen, Eye, RefreshCw, Search } from 'lucide-react';
import type { StudentGradeItem } from '../../types';
import { formatVnDateTime, removeDiacritics } from '../../lib/api';

interface StudentGradesTabProps {
  items: StudentGradeItem[];
  loading: boolean;
  error: string;
  onRefresh: () => void;
  onOpenDetail: (item: StudentGradeItem) => void;
}

export const StudentGradesTab: React.FC<StudentGradesTabProps> = ({
  items,
  loading,
  error,
  onRefresh,
  onOpenDetail,
}) => {
  const [search, setSearch] = useState('');
  const [semesterFilter, setSemesterFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [timeFilter, setTimeFilter] = useState('all');

  const semesterOptions = useMemo(() => {
    const s = new Set<string>();
    items.forEach((it) => {
      if (it.semester) s.add(it.semester);
    });
    return Array.from(s).sort();
  }, [items]);

  const categoryOptions = useMemo(() => {
    const s = new Set<string>();
    items.forEach((it) => {
      if (it.category) s.add(it.category);
    });
    return Array.from(s).sort();
  }, [items]);

  const filtered = useMemo(() => {
    const q = removeDiacritics(search.trim());
    const nowMs = Date.now();
    return items.filter((it) => {
      if (q) {
        const hay = removeDiacritics(`${it.assignmentTitle} ${it.examTitle} ${it.category} ${it.className}`);
        if (!hay.includes(q)) return false;
      }
      if (semesterFilter !== 'all' && it.semester !== semesterFilter) return false;
      if (categoryFilter !== 'all' && it.category !== categoryFilter) return false;
      if (timeFilter !== 'all') {
        if (!it.submittedAt) return false;
        const tMs = new Date(it.submittedAt).getTime();
        if (!Number.isFinite(tMs)) return false;
        const days = Number(timeFilter);
        if (nowMs - tMs > days * 24 * 60 * 60 * 1000) return false;
      }
      return true;
    });
  }, [categoryFilter, items, search, semesterFilter, timeFilter]);

  const fmtDate = (iso: string | null) => {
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
            placeholder="Tìm bài kiểm tra, loại bài..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 py-2 text-xs sm:text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white"
          />
        </div>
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
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Lọc theo loại bài"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm text-slate-700 font-medium"
        >
          <option value="all">Mọi loại bài</option>
          {categoryOptions.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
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
          title="Tải lại bảng điểm"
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
          Đang tải bảng điểm...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[22px] bg-white p-10 text-center text-slate-400">
          {items.length === 0
            ? 'Em chưa có bài nộp nào trong bảng điểm.'
            : 'Không tìm thấy kết quả nào khớp bộ lọc hiện tại.'}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((it) => {
            const hasNumericScore = it.canSeeScore && !it.pendingEssayGrading && typeof it.score === 'number';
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
                    {it.category && (
                      <span className="text-xs text-slate-500">· {it.category}</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
                    <span>Ngày nộp: <strong className="text-slate-700">{fmtDate(it.submittedAt)}</strong></span>
                    <span>Học kì: <strong className="text-slate-700">{it.semester || 'Chưa có dữ liệu'}</strong></span>
                    {it.className && <span>Lớp: <strong className="text-slate-700">{it.className}</strong></span>}
                  </div>
                  {it.canSeeScore && it.teacherFeedback && (
                    <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 max-w-2xl">
                      <strong>Nhận xét:</strong> {it.teacherFeedback}
                    </div>
                  )}
                  {it.canSeeScore && it.sectionScores && it.sectionScores.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-0.5 tabular-nums">
                      {it.sectionScores.map((sec) => (
                        <span
                          key={sec.part}
                          className="rounded-lg bg-indigo-50/80 border border-indigo-100 px-2.5 py-1 text-[11px] font-bold text-indigo-800"
                        >
                          Phần {sec.part}: {sec.pending ? 'Chờ chấm' : `${sec.score}/${sec.maxScore}`}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right min-w-[100px] tabular-nums">
                    {it.pendingEssayGrading ? (
                      <span className="inline-flex rounded-full bg-amber-100 border border-amber-300 px-3 py-1 text-xs font-extrabold text-amber-900">
                        Chờ chấm
                      </span>
                    ) : hasNumericScore ? (
                      <div className="inline-flex items-baseline gap-1 text-[#3b4cca]">
                        <Award className="w-4 h-4 self-center text-indigo-500" />
                        <span className="text-2xl font-extrabold">{it.score}</span>
                        <span className="text-xs font-bold text-slate-500">/ {it.maxScore}</span>
                      </div>
                    ) : (
                      <span className="inline-flex rounded-full bg-slate-100 border border-slate-200 px-3 py-1 text-xs font-bold text-slate-600">
                        Chưa công bố
                      </span>
                    )}
                  </div>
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
                        : 'Chi tiết'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
