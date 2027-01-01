import React, { useEffect, useMemo, useState } from 'react';
import { Bot, Download, FileText, FileUp, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { WordExportModal } from '../exams/ai-tool/WordExportModal';
import {
  DIFFICULTY_LEVELS,
  EXAM_CATEGORIES,
  type DifficultyLevel,
  type Exam,
  type GradeLevel,
} from '../../types';
import { apiFetch, removeDiacritics } from '../../lib/api';
import {
  canonicalizeCategoryLabel,
  filterValidLessonIdsForGrade,
  formatKnttLessonsDisplay,
  normalizeCategoryKey,
} from '../../lib/knttCatalog';
import { KnttLessonPicker } from '../common/KnttLessonPicker';

interface EnrichedExam extends Exam {
  completionStatus: 'not_assigned' | 'no_submission' | 'in_progress' | 'completed';
  totalAssigned: number;
  totalSubmitted: number;
}

interface ExamsPageProps {
  canUseAi?: boolean;
  canAssign?: boolean;
  onOpenEditor: (kind: 'ai' | 'manual' | 'pdf' | 'word', exam?: Exam) => void;
  onAssignExam: (examId: string) => void;
  onDataChanged: () => void;
}

export const ExamsPage: React.FC<ExamsPageProps> = ({
  canUseAi = true,
  canAssign = true,
  onOpenEditor,
  onAssignExam,
  onDataChanged,
}) => {
  const [exams, setExams] = useState<EnrichedExam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Advanced Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState<'all' | GradeLevel>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | DifficultyLevel>('all');
  const [lessonFilterIds, setLessonFilterIds] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [confirmDelete, setConfirmDelete] = useState<EnrichedExam | null>(null);
  const [exportExam, setExportExam] = useState<EnrichedExam | null>(null);

  const loadExams = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ exams: EnrichedExam[] }>('/api/teacher/exams');
      setExams(res.exams);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách đề bài.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadExams();
  }, []);

  const filteredExams = useMemo(() => {
    const q = removeDiacritics(searchQuery.trim());
    return exams.filter((ex) => {
      if (gradeFilter !== 'all' && ex.grade !== gradeFilter) return false;
      if (categoryFilter !== 'all') {
        if (normalizeCategoryKey(canonicalizeCategoryLabel(ex.category)) !== normalizeCategoryKey(categoryFilter)) {
          return false;
        }
      }
      if (difficultyFilter !== 'all' && ex.difficulty !== difficultyFilter) return false;
      if (lessonFilterIds.length > 0) {
        const exLessons = ex.lessonIds || ex.knowledgeScope?.lessonIds || [];
        if (gradeFilter === 'all' || exLessons.length === 0) return false;
        if (!lessonFilterIds.some((id) => exLessons.includes(id))) return false;
      }
      if (statusFilter !== 'all' && ex.completionStatus !== statusFilter) return false;
      if (q) {
        const lessonDisplay = formatKnttLessonsDisplay(ex.grade, ex.lessonIds, ex.topic);
        const hay = removeDiacritics(`${ex.title} ${ex.topic} ${lessonDisplay} ${ex.difficulty} ${ex.category}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [exams, gradeFilter, categoryFilter, difficultyFilter, lessonFilterIds, statusFilter, searchQuery]);

  const activeFilterCount =
    (gradeFilter !== 'all' ? 1 : 0) +
    (categoryFilter !== 'all' ? 1 : 0) +
    (difficultyFilter !== 'all' ? 1 : 0) +
    (lessonFilterIds.length > 0 ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0) +
    (searchQuery.trim() ? 1 : 0);

  const resetFilters = () => {
    setSearchQuery('');
    setGradeFilter('all');
    setCategoryFilter('all');
    setDifficultyFilter('all');
    setLessonFilterIds([]);
    setStatusFilter('all');
  };

  const handleGradeFilterChange = (next: 'all' | GradeLevel) => {
    setGradeFilter(next);
    setLessonFilterIds((prev) => (next === 'all' ? [] : filterValidLessonIdsForGrade(next, prev)));
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    try {
      await apiFetch(`/api/teacher/exams/${confirmDelete.id}`, { method: 'DELETE' });
      setConfirmDelete(null);
      await loadExams();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xóa đề bài.');
    }
  };

  const statusLabel = (st: EnrichedExam['completionStatus']) => {
    if (st === 'completed') return 'Đã hoàn thành 100%';
    if (st === 'in_progress') return 'Đang thực hiện';
    if (st === 'no_submission') return 'Chưa có bài nộp';
    return 'Chưa giao bài';
  };

  return (
    <div className="space-y-6">
      {/* Header Row with EXACT 3 buttons in order: AI (cyan), Manual (indigo-blue), PDF (coral red) */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[32px] font-extrabold text-[#111827] tracking-tight">Tạo đề kiểm tra</h1>
          <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {canUseAi && (
            <button
              type="button"
              onClick={() => onOpenEditor('ai')}
              className="inline-flex items-center gap-2 rounded-2xl bg-[#00a8cc] hover:bg-[#0090b0] px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-cyan-500/20 transition cursor-pointer whitespace-nowrap"
            >
              <Bot className="w-5 h-5" />
              🤖 Tạo đề bằng AI
            </button>
          )}

          <button
            type="button"
            onClick={() => onOpenEditor('manual')}
            className="btn-primary-gradient inline-flex items-center gap-2 rounded-2xl px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-indigo-500/20 transition cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-5 h-5" />
            Tạo đề thủ công
          </button>

          <button
            type="button"
            onClick={() => onOpenEditor('word')}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#16a34a] hover:bg-[#15803d] px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-emerald-500/20 transition cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-4 h-4" />
            Nạp đề từ Word (.docx)
          </button>

          <button
            type="button"
            onClick={() => onOpenEditor('pdf')}
            className="inline-flex items-center gap-2 rounded-2xl bg-[#e63956] hover:bg-[#d12946] px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-rose-500/20 transition cursor-pointer whitespace-nowrap"
          >
            <FileUp className="w-4 h-4" />
            Nạp đề từ file PDF
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Advanced Filter Bar */}
      <div className="rounded-[22px] bg-white p-4 sm:p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-500">
            <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
            Bộ lọc nâng cao
          </div>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Xóa bộ lọc ({activeFilterCount})
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên đề, chủ đề..."
              className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>

          <select
            value={gradeFilter}
            onChange={(e) => handleGradeFilterChange(e.target.value === 'all' ? 'all' : (Number(e.target.value) as GradeLevel))}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">Tất cả khối</option>
            <option value={10}>Khối 10</option>
            <option value={11}>Khối 11</option>
            <option value={12}>Khối 12</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">Tất cả loại bài</option>
            {EXAM_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={difficultyFilter}
            onChange={(e) => setDifficultyFilter(e.target.value as 'all' | DifficultyLevel)}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">Tất cả mức độ</option>
            {DIFFICULTY_LEVELS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">Trạng thái hoàn thành</option>
            <option value="not_assigned">Chưa giao bài</option>
            <option value="no_submission">Chưa có bài nộp</option>
            <option value="in_progress">Đang thực hiện</option>
            <option value="completed">Đã hoàn thành 100%</option>
          </select>
        </div>

        <KnttLessonPicker
          idPrefix="exams-filter-scope"
          grade={gradeFilter === 'all' ? null : gradeFilter}
          onGradeSelectInsideMenu={(g) => handleGradeFilterChange(g)}
          selectedLessonIds={lessonFilterIds}
          onSelectedLessonIdsChange={setLessonFilterIds}
          filterMode={true}
        />
      </div>

      {/* Exams Table */}
      <div className="rounded-[22px] bg-white shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[960px]">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-slate-100 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                <th className="py-4 px-5">TÊN ĐỀ</th>
                <th className="py-4 px-4">KHỐI</th>
                <th className="py-4 px-4">LOẠI</th>
                <th className="py-4 px-4">SỐ CÂU</th>
                <th className="py-4 px-4">THỜI GIAN</th>
                <th className="py-4 px-4">SỐ LẦN LÀM</th>
                <th className="py-4 px-5 text-right">THAO TÁC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Đang tải kho đề...
                  </td>
                </tr>
              ) : filteredExams.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    Không có đề nào khớp bộ lọc hiện tại.
                  </td>
                </tr>
              ) : (
                filteredExams.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50/70 transition">
                    <td className="py-4 px-5 max-w-[340px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-slate-900">{ex.title}</span>
                        {ex.source === 'pdf' && (
                          <span className="inline-flex items-center rounded-full bg-[#eef2ff] px-2.5 py-0.5 text-xs font-bold text-[#4f46e5] whitespace-nowrap">
                            PDF · {ex.pdfPageCount || 1} trang
                          </span>
                        )}
                        {ex.source === 'word' && (
                          <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700 whitespace-nowrap">
                            Word · {ex.sections?.length || 1} phần
                          </span>
                        )}
                        {ex.status === 'draft' && (
                          <span className="text-xs font-bold text-amber-600">· Bản nháp</span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {formatKnttLessonsDisplay(ex.grade, ex.lessonIds, ex.topic)} · {ex.difficulty} · {statusLabel(ex.completionStatus)}
                        {ex.totalAssigned > 0 && ` (${ex.totalSubmitted}/${ex.totalAssigned})`}
                      </div>
                    </td>
                    <td className="py-4 px-4 whitespace-nowrap">
                      <span className="inline-flex items-center rounded-full bg-[#eef2ff] px-3 py-1 text-xs font-bold text-[#4338ca]">
                        Khối {ex.grade}
                      </span>
                    </td>
                    <td className="py-4 px-4 text-slate-700">{ex.category}</td>
                    <td className="py-4 px-4 font-semibold text-slate-800 tabular-nums">
                      {ex.source === 'pdf' && ex.pdfMode === 'general_essay' ? 'Bài chung' : ex.questions.length}
                    </td>
                    <td className="py-4 px-4 text-slate-700 whitespace-nowrap tabular-nums">
                      {ex.durationMinutes} phút
                    </td>
                    <td className="py-4 px-4 font-semibold text-slate-800 tabular-nums">{ex.maxAttempts}</td>
                    <td className="py-4 px-5">
                      <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenEditor(ex.source, ex)}
                          className="rounded-xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-3.5 py-2 text-xs font-bold text-slate-800 transition cursor-pointer"
                        >
                          Xem/Sửa
                        </button>
                        {ex.questions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExportExam(ex)}
                            title="Tải đề kiểm tra Word (.docx)"
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-2 text-xs font-bold text-emerald-800 transition cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Word
                          </button>
                        )}
                        {canAssign && (
                          <button
                            type="button"
                            onClick={() => onAssignExam(ex.id)}
                            className="rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] px-3.5 py-2 text-xs font-bold text-white transition cursor-pointer"
                          >
                            Giao bài
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(ex)}
                          className="rounded-xl bg-[#dc2646] hover:bg-[#be1b38] px-3.5 py-2 text-xs font-bold text-white transition cursor-pointer"
                        >
                          Xóa
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirm Delete */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">Xác nhận xóa đề bài</h3>
            <p className="text-sm text-slate-600">
              Thầy có chắc muốn xóa đề <strong className="text-slate-900">{confirmDelete.title}</strong>?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="rounded-xl bg-[#dc2646] hover:bg-[#be1b38] px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
              >
                Xóa đề
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Word (.docx) Export Modal for saved exams */}
      <WordExportModal
        open={Boolean(exportExam)}
        onClose={() => setExportExam(null)}
        exam={exportExam}
        savedExamId={exportExam?.id}
        defaultFormulaMode={exportExam?.source === 'ai' ? 'mathtype_ole' : 'omml'}
      />
    </div>
  );
};
