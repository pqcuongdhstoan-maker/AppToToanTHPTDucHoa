import React, { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, Pencil, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  DIFFICULTY_LEVELS,
  EXAM_CATEGORIES,
  type AnswerVisibilityPolicy,
  type Assignment,
  type Classroom,
  type DifficultyLevel,
  type Exam,
  type ExamCategory,
  type GradeLevel,
  type ScoreVisibilityPolicy,
  type StudentRecord,
  type Submission,
} from '../../types';
import { apiFetch, formatVnDateTime, removeDiacritics, toLocalDateTimeInputValue } from '../../lib/api';
import {
  canonicalizeCategoryLabel,
  filterValidLessonIdsForGrade,
  matchesAssignmentFilter,
} from '../../lib/knttCatalog';
import { getCachedMediaUrl, preloadMediaIds, subscribeMediaCache } from '../../lib/mediaCache';
import { KnttLessonPicker } from '../common/KnttLessonPicker';
import { RichMathContent } from '../RichMathContent';

interface EnrichedAssignment extends Assignment {
  examTitle: string;
  examGrade: GradeLevel;
  examCategory?: ExamCategory;
  examLessonIds?: string[];
  examDifficulty: DifficultyLevel;
  examTopic: string;
  classNames: string[];
  individualCount: number;
  totalRecipients: number;
  submittedCount: number;
  inProgressCount: number;
  completionStatus: 'closed' | 'no_submission' | 'in_progress' | 'completed';
}

interface ProgressRow {
  studentId: string;
  studentCode: string;
  studentName: string;
  className: string;
  status: 'not_started' | 'in_progress' | 'submitted';
  attemptCount: number;
  submission: Submission | null;
}

interface AssignmentsPageProps {
  preselectedExamId?: string | null;
  onClearPreselectedExam: () => void;
  onDataChanged: () => void;
}

export const AssignmentsPage: React.FC<AssignmentsPageProps> = ({
  preselectedExamId,
  onClearPreselectedExam,
  onDataChanged,
}) => {
  const [assignments, setAssignments] = useState<EnrichedAssignment[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [students, setStudents] = useState<(StudentRecord & { className: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Advanced Filters (Grade, KNTT Lessons, Category, Difficulty, Status, Search)
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState<GradeLevel | null>(null);
  const [lessonFilterIds, setLessonFilterIds] = useState<string[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | DifficultyLevel>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Create Assignment Modal
  const [showCreate, setShowCreate] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formExamId, setFormExamId] = useState('');
  const [formGrade, setFormGrade] = useState<GradeLevel>(12);
  const [formCategory, setFormCategory] = useState<ExamCategory>('Bài tập về nhà');
  const [formLessonIds, setFormLessonIds] = useState<string[]>([]);
  const [formDifficulty, setFormDifficulty] = useState<DifficultyLevel>('Thông hiểu');
  const [formClassIds, setFormClassIds] = useState<string[]>([]);
  const [formStudentIds, setFormStudentIds] = useState<string[]>([]);
  const [studentSearchInModal, setStudentSearchInModal] = useState('');
  const [formOpenAt, setFormOpenAt] = useState('');
  const [formCloseAt, setFormCloseAt] = useState('');
  const [formDuration, setFormDuration] = useState(90);
  const [formMaxAttempts, setFormMaxAttempts] = useState(1);
  const [formScorePolicy, setFormScorePolicy] = useState<ScoreVisibilityPolicy>('after_submit');
  const [formAnswerPolicy, setFormAnswerPolicy] = useState<AnswerVisibilityPolicy>('after_close');
  const [formSolutionPolicy, setFormSolutionPolicy] = useState<AnswerVisibilityPolicy>('after_close');

  // Edit Assignment Metadata Modal (never edits source exam or reopens closed assignment!)
  const [editingAsg, setEditingAsg] = useState<EnrichedAssignment | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editGrade, setEditGrade] = useState<GradeLevel>(12);
  const [editCategory, setEditCategory] = useState<ExamCategory>('Bài tập về nhà');
  const [editLessonIds, setEditLessonIds] = useState<string[]>([]);
  const [editDifficulty, setEditDifficulty] = useState<DifficultyLevel>('Thông hiểu');

  // Progress Modal
  const [progressData, setProgressData] = useState<{
    assignment: Assignment;
    exam: Exam | null;
    rows: ProgressRow[];
  } | null>(null);
  const [gradingRow, setGradingRow] = useState<ProgressRow | null>(null);
  const [essayScoreInput, setEssayScoreInput] = useState('');
  const [essayQuestionInputs, setEssayQuestionInputs] = useState<Record<string, string>>({});
  const [feedbackInput, setFeedbackInput] = useState('');
  const [publishParentInput, setPublishParentInput] = useState(false);
  const [, setMediaTick] = useState(0);

  useEffect(() => {
    return subscribeMediaCache(() => setMediaTick((n) => n + 1));
  }, []);

  useEffect(() => {
    if (!gradingRow?.submission) return;
    const ids: string[] = [];
    Object.values(gradingRow.submission.answers || {}).forEach((ans) => {
      ans.attachments?.forEach((att) => {
        if (att.mediaId) ids.push(att.mediaId);
      });
    });
    if (progressData?.exam?.mediaMap) {
      Object.values(progressData.exam.mediaMap).forEach((m) => {
        if (m.mediaId) ids.push(m.mediaId);
      });
    }
    if (ids.length > 0) preloadMediaIds(ids);
  }, [gradingRow?.submission?.id, progressData?.exam?.id]);

  // Confirm close modal
  const [confirmClose, setConfirmClose] = useState<EnrichedAssignment | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError('');
    try {
      const [asgRes, exRes, clsRes, stuRes] = await Promise.all([
        apiFetch<{ assignments: EnrichedAssignment[] }>('/api/teacher/assignments'),
        apiFetch<{ exams: Exam[] }>('/api/teacher/exams'),
        apiFetch<{ classrooms: Classroom[] }>('/api/teacher/years-classes'),
        apiFetch<{ students: (StudentRecord & { className: string })[] }>('/api/teacher/students'),
      ]);
      setAssignments(asgRes.assignments);
      setExams(exRes.exams);
      setClassrooms(clsRes.classrooms);
      setStudents(stuRes.students);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách giao bài.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  // Open Create modal automatically when preselectedExamId comes from ExamsPage "Giao bài"
  useEffect(() => {
    if (preselectedExamId && exams.length > 0) {
      const found = exams.find((e) => e.id === preselectedExamId);
      if (found) {
        openCreateModal(found.id);
      }
      onClearPreselectedExam();
    }
  }, [preselectedExamId, exams]);

  const openCreateModal = (initialExamId?: string) => {
    const chosenExam = exams.find((e) => e.id === initialExamId) || exams[0];
    const now = new Date();
    const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    setFormExamId(chosenExam?.id || '');
    setFormTitle(chosenExam?.title || '');
    setFormGrade((chosenExam?.grade || 12) as GradeLevel);
    setFormCategory(chosenExam?.category ? canonicalizeCategoryLabel(chosenExam.category) : 'Bài tập về nhà');
    setFormLessonIds(
      chosenExam
        ? filterValidLessonIdsForGrade(chosenExam.grade, chosenExam.lessonIds || chosenExam.knowledgeScope?.lessonIds || [])
        : [],
    );
    setFormDifficulty(chosenExam?.difficulty || 'Thông hiểu');
    setFormDuration(chosenExam?.durationMinutes || 90);
    setFormMaxAttempts(chosenExam?.maxAttempts || 1);
    setFormClassIds([]);
    setFormStudentIds([]);
    setFormOpenAt(toLocalDateTimeInputValue(now));
    setFormCloseAt(toLocalDateTimeInputValue(nextWeek));
    setFormScorePolicy('after_submit');
    setFormAnswerPolicy('after_close');
    setFormSolutionPolicy('after_close');
    setShowCreate(true);
    setError('');
  };

  const handleSelectExamInModal = (id: string) => {
    setFormExamId(id);
    const ex = exams.find((e) => e.id === id);
    if (ex) {
      setFormTitle(ex.title);
      setFormGrade(ex.grade);
      setFormCategory(canonicalizeCategoryLabel(ex.category));
      setFormLessonIds(
        filterValidLessonIdsForGrade(ex.grade, ex.lessonIds || ex.knowledgeScope?.lessonIds || []),
      );
      setFormDifficulty(ex.difficulty);
      setFormDuration(ex.durationMinutes);
      setFormMaxAttempts(ex.maxAttempts);
    }
  };

  const openEditAssignmentModal = (asg: EnrichedAssignment) => {
    setEditingAsg(asg);
    setEditTitle(asg.title);
    setEditGrade(asg.examGrade);
    setEditCategory(canonicalizeCategoryLabel(asg.examCategory));
    setEditLessonIds(filterValidLessonIdsForGrade(asg.examGrade, asg.examLessonIds || []));
    setEditDifficulty(asg.examDifficulty);
    setError('');
  };

  const handleSaveEditAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAsg) return;
    setError('');
    try {
      await apiFetch(`/api/teacher/assignments/${editingAsg.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: editTitle.trim(),
          examGrade: editGrade,
          examCategory: editCategory,
          examLessonIds: editLessonIds,
          examDifficulty: editDifficulty,
        }),
      });
      setEditingAsg(null);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể cập nhật thông tin đợt giao bài.');
    }
  };

  const deduplicatedRecipientCount = useMemo(() => {
    const set = new Set<string>();
    formClassIds.forEach((cid) => {
      students.filter((s) => s.classId === cid).forEach((s) => set.add(s.id));
    });
    formStudentIds.forEach((sid) => set.add(sid));
    return set.size;
  }, [formClassIds, formStudentIds, students]);

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/teacher/assignments', {
        method: 'POST',
        body: JSON.stringify({
          title: formTitle.trim(),
          examId: formExamId,
          classIds: formClassIds,
          studentIds: formStudentIds,
          openAt: new Date(formOpenAt).toISOString(),
          closeAt: new Date(formCloseAt).toISOString(),
          durationMinutes: formDuration,
          maxAttempts: formMaxAttempts,
          showScorePolicy: formScorePolicy,
          showAnswerPolicy: formAnswerPolicy,
          showSolutionPolicy: formSolutionPolicy,
          examGrade: formGrade,
          examCategory: formCategory,
          examLessonIds: formLessonIds,
          examDifficulty: formDifficulty,
        }),
      });
      setShowCreate(false);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo đợt giao bài.');
    }
  };

  const openProgress = async (asgId: string) => {
    setError('');
    try {
      const res = await apiFetch<{ assignment: Assignment; exam: Exam | null; rows: ProgressRow[] }>(
        `/api/teacher/assignments/${asgId}/progress`,
      );
      setProgressData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải tiến độ làm bài.');
    }
  };

  const handleCloseAssignment = async () => {
    if (!confirmClose) return;
    try {
      await apiFetch(`/api/teacher/assignments/${confirmClose.id}/close`, { method: 'POST' });
      setConfirmClose(null);
      await loadAll();
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể đóng bài.');
    }
  };

  const handleSaveGrade = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gradingRow?.submission) return;
    try {
      const essayQs = progressData?.exam?.questions.filter((q) => q.type === 'essay') || [];
      const hasPerQ = essayQs.length > 0 && Object.values(essayQuestionInputs).some((v) => v !== '');
      const essayQuestionScores: Record<string, number> | undefined = hasPerQ
        ? Object.fromEntries(
            essayQs
              .filter((q) => essayQuestionInputs[q.id] !== undefined && essayQuestionInputs[q.id] !== '')
              .map((q) => [q.id, Math.max(0, Number(essayQuestionInputs[q.id]))]),
          )
        : undefined;

      await apiFetch(`/api/teacher/submissions/${gradingRow.submission.id}/grade-essay`, {
        method: 'POST',
        body: JSON.stringify({
          essayQuestionScores,
          essayScore: !hasPerQ ? (essayScoreInput === '' ? null : Number(essayScoreInput)) : undefined,
          teacherFeedback: feedbackInput,
          publishedToParent: publishParentInput,
        }),
      });
      setGradingRow(null);
      if (progressData) {
        await openProgress(progressData.assignment.id);
      }
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu điểm.');
    }
  };

  const exportGradebookExcel = () => {
    if (!progressData) return;
    const rows = progressData.rows.map((r, idx) => ({
      STT: idx + 1,
      'Mã HS': r.studentCode,
      'Họ và tên': r.studentName,
      Lớp: r.className,
      'Trạng thái':
        r.status === 'submitted' ? 'Đã nộp' : r.status === 'in_progress' ? 'Đang làm' : 'Chưa làm',
      'Điểm trắc nghiệm': r.submission ? r.submission.autoScore : '',
      'Điểm tự luận': r.submission?.essayScore ?? '',
      'Tổng điểm': r.submission?.totalScore ?? '',
      'Thang điểm': r.submission?.maxScore ?? 10,
      'Thời điểm nộp': r.submission?.submittedAt ? formatVnDateTime(r.submission.submittedAt) : '',
      'Lý do nộp': formatReason(r.submission?.submitReason),
      'Nhận xét GV': r.submission?.teacherFeedback || '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'BangDiem');
    XLSX.writeFile(wb, `BangDiem_${progressData.assignment.title.slice(0, 28)}.xlsx`);
  };

  const formatReason = (reason?: string) => {
    if (reason === 'manual') return 'Nộp chủ động';
    if (reason === 'timeout') return 'Hết giờ tự nộp';
    if (reason === 'tab_switch') return 'Chuyển tab tự nộp';
    if (reason === 'teacher_closed') return 'GV đóng bài';
    return '—';
  };

  const filteredAssignments = useMemo(() => {
    return assignments.filter((a) =>
      matchesAssignmentFilter(a, {
        grade: gradeFilter,
        lessonIds: lessonFilterIds,
        category: categoryFilter,
        difficulty: difficultyFilter,
        status: statusFilter,
        query: searchQuery,
      }),
    );
  }, [assignments, gradeFilter, lessonFilterIds, categoryFilter, difficultyFilter, statusFilter, searchQuery]);

  const activeFilterCount =
    (gradeFilter !== null ? 1 : 0) +
    (lessonFilterIds.length > 0 ? 1 : 0) +
    (categoryFilter !== 'all' ? 1 : 0) +
    (difficultyFilter !== 'all' ? 1 : 0) +
    (statusFilter !== 'all' ? 1 : 0) +
    (searchQuery.trim() ? 1 : 0);

  const handleFilterGradeChange = (nextGrade: GradeLevel | null) => {
    setGradeFilter(nextGrade);
    // In assignment filter mode, changing grade only clears incompatible lesson filter IDs!
    setLessonFilterIds((prev) => (nextGrade ? filterValidLessonIdsForGrade(nextGrade, prev) : []));
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-[32px] font-extrabold text-[#111827] tracking-tight">Giao bài</h1>
          <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
        </div>

        <button
          type="button"
          onClick={() => openCreateModal()}
          className="btn-primary-gradient inline-flex items-center gap-2 rounded-2xl px-5 py-3 text-sm sm:text-base font-bold text-white shadow-md shadow-indigo-500/20 transition cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-5 h-5" />
          Giao bài mới
        </button>
      </div>

      {error && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Advanced Filters */}
      <div className="rounded-[22px] bg-white p-4 sm:p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-3">
        <div className="flex items-center justify-between">
          <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-500">
            <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
            Bộ lọc nâng cao đợt giao bài
          </div>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setGradeFilter(null);
                setLessonFilterIds([]);
                setCategoryFilter('all');
                setDifficultyFilter('all');
                setStatusFilter('all');
              }}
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
              placeholder="Tìm tên đợt, tên lớp..."
              className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>

          <select
            aria-label="Lọc theo khối"
            value={gradeFilter ?? 'all'}
            onChange={(e) =>
              handleFilterGradeChange(e.target.value === 'all' ? null : (Number(e.target.value) as GradeLevel))
            }
            className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">Tất cả khối</option>
            <option value={10}>Khối 10</option>
            <option value={11}>Khối 11</option>
            <option value={12}>Khối 12</option>
          </select>

          <select
            aria-label="Lọc theo loại bài"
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
            aria-label="Lọc theo mức độ"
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
            aria-label="Lọc theo trạng thái hoàn thành"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-800 focus:outline-none focus:border-indigo-500"
          >
            <option value="all">Trạng thái hoàn thành</option>
            <option value="no_submission">Chưa có bài nộp</option>
            <option value="in_progress">Đang thực hiện</option>
            <option value="completed">Đã hoàn thành 100%</option>
            <option value="closed">Đã đóng bài</option>
          </select>
        </div>

        {/* Unified 2-Column KNTT Lesson Filter (replaces "Tất cả chủ đề Toán") */}
        <div>
          <KnttLessonPicker
            idPrefix="assignments-filter-scope"
            grade={gradeFilter}
            onGradeSelectInsideMenu={(g) => handleFilterGradeChange(g)}
            selectedLessonIds={lessonFilterIds}
            onSelectedLessonIdsChange={setLessonFilterIds}
            filterMode={true}
          />
        </div>
      </div>

      {/* Assignments Table matching Screenshot 6 */}
      <div className="rounded-[22px] bg-white shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[920px]">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-slate-100 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                <th className="py-4 px-5">ĐỢT GIAO</th>
                <th className="py-4 px-5">GIAO CHO</th>
                <th className="py-4 px-5">THỜI GIAN</th>
                <th className="py-4 px-5">TIẾN ĐỘ</th>
                <th className="py-4 px-5 text-right">THAO TÁC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    Đang tải danh sách đợt giao bài...
                  </td>
                </tr>
              ) : filteredAssignments.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    Chưa có đợt giao bài nào khớp bộ lọc.
                  </td>
                </tr>
              ) : (
                filteredAssignments.map((a) => {
                  const pct = a.totalRecipients > 0 ? Math.round((a.submittedCount / a.totalRecipients) * 100) : 0;
                  return (
                    <tr key={a.id} className="hover:bg-slate-50/70 transition">
                      <td className="py-4 px-5 max-w-[360px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-extrabold text-slate-900">{a.title}</span>
                          {a.examCategory && (
                            <span className="inline-flex items-center rounded-full bg-teal-50 border border-teal-200 px-2 py-0.5 text-[11px] font-bold text-teal-800 whitespace-nowrap">
                              {a.examCategory}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {a.examTitle} · Khối {a.examGrade} · {a.examDifficulty} · {a.examTopic}
                        </div>
                      </td>
                      <td className="py-4 px-5 text-slate-700">
                        {a.classNames.length > 0 && (
                          <div className="font-semibold text-slate-900">{a.classNames.join(', ')}</div>
                        )}
                        {a.individualCount > 0 && (
                          <div className="text-xs text-slate-500">+ {a.individualCount} học sinh riêng lẻ</div>
                        )}
                      </td>
                      <td className="py-4 px-5 text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        <div>Mở: {formatVnDateTime(a.openAt)}</div>
                        <div className="mt-0.5">Đóng: {formatVnDateTime(a.closeAt)}</div>
                      </td>
                      <td className="py-4 px-5 min-w-[180px]">
                        <div className="text-sm font-bold text-slate-800 tabular-nums">
                          {a.submittedCount}/{a.totalRecipients} đã nộp
                          {a.closedManually && <span className="ml-2 text-xs text-rose-600">(Đã đóng)</span>}
                        </div>
                        <div className="mt-2 h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4] transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </td>
                      <td className="py-4 px-5">
                        <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditAssignmentModal(a)}
                            className="inline-flex items-center gap-1 rounded-xl bg-slate-100 hover:bg-slate-200 px-3 py-2 text-xs font-bold text-slate-700 transition cursor-pointer"
                            title="Sửa thông tin bài học / loại bài của đợt giao"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Sửa
                          </button>
                          <button
                            type="button"
                            onClick={() => openProgress(a.id)}
                            className="rounded-xl bg-[#00a8cc] hover:bg-[#0090b0] px-4 py-2 text-xs font-bold text-white transition cursor-pointer"
                          >
                            Tiến độ
                          </button>
                          <button
                            type="button"
                            disabled={a.closedManually}
                            onClick={() => setConfirmClose(a)}
                            className="rounded-xl bg-[#f59e0b] hover:bg-[#d97706] disabled:opacity-45 px-4 py-2 text-xs font-bold text-slate-900 transition cursor-pointer"
                          >
                            {a.closedManually ? 'Đã đóng' : 'Đóng bài'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Assignment Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full shrink-0" />
            <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
              <h3 className="text-xl font-extrabold text-slate-900">Giao bài mới</h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateAssignment} className="p-6 overflow-y-auto space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Chọn đề bài *</label>
                <select
                  required
                  value={formExamId}
                  onChange={(e) => handleSelectExamInModal(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm font-semibold focus:outline-none focus:border-indigo-500"
                >
                  <option value="" disabled>
                    Chọn đề trong kho
                  </option>
                  {exams.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      [Khối {ex.grade}] {ex.title} ({ex.source === 'pdf' ? 'PDF' : ex.source === 'word' ? `Word · ${ex.questions.length} câu` : `${ex.questions.length} câu`})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Tên đợt giao bài *</label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>

              {/* Assignment-scoped Grade, Category & KNTT Lessons (auto-filled from chosen exam, independently saved!) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Khối lớp</label>
                  <select
                    value={formGrade}
                    onChange={(e) => {
                      const nextG = Number(e.target.value) as GradeLevel;
                      if (nextG !== formGrade && formLessonIds.length > 0) {
                        if (!window.confirm('Đổi khối sẽ bỏ các bài học đã chọn của khối cũ. Tiếp tục?')) return;
                      }
                      setFormGrade(nextG);
                      setFormLessonIds((prev) => filterValidLessonIdsForGrade(nextG, prev));
                    }}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    <option value={10}>Khối 10</option>
                    <option value={11}>Khối 11</option>
                    <option value={12}>Khối 12</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Loại bài</label>
                  <select
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value as ExamCategory)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    {EXAM_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Mức độ</label>
                  <select
                    value={formDifficulty}
                    onChange={(e) => setFormDifficulty(e.target.value as DifficultyLevel)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    {DIFFICULTY_LEVELS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <KnttLessonPicker
                idPrefix="assignment-create-scope"
                grade={formGrade}
                selectedLessonIds={formLessonIds}
                onSelectedLessonIdsChange={setFormLessonIds}
                label="Chương và bài học của đợt giao"
              />

              {/* Select Classes */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Giao cho lớp</label>
                <div className="flex flex-wrap gap-2">
                  {classrooms.map((c) => {
                    const checked = formClassIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setFormClassIds((prev) =>
                            checked ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                          )
                        }
                        className={`rounded-xl px-3.5 py-2 text-xs font-bold border transition cursor-pointer ${
                          checked
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        Lớp {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Select Individual Students */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Hoặc chọn học sinh riêng lẻ (tự động loại trùng nếu đã nằm trong lớp chọn)
                </label>
                <input
                  type="text"
                  value={studentSearchInModal}
                  onChange={(e) => setStudentSearchInModal(e.target.value)}
                  placeholder="Gõ tên hoặc mã học sinh..."
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs mb-2 focus:outline-none focus:border-indigo-500"
                />
                <div className="max-h-32 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                  {students
                    .filter((s) =>
                      !studentSearchInModal.trim()
                        ? true
                        : removeDiacritics(`${s.code} ${s.fullName}`).includes(
                            removeDiacritics(studentSearchInModal),
                          ),
                    )
                    .slice(0, 30)
                    .map((s) => {
                      const checked = formStudentIds.includes(s.id);
                      return (
                        <label
                          key={s.id}
                          className="flex items-center gap-2.5 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setFormStudentIds((prev) =>
                                checked ? prev.filter((id) => id !== s.id) : [...prev, s.id],
                              )
                            }
                          />
                          <span className="font-mono text-slate-500">{s.code}</span>
                          <span className="font-bold text-slate-800">{s.fullName}</span>
                          <span className="text-slate-400 ml-auto">{s.className}</span>
                        </label>
                      );
                    })}
                </div>
                <div className="mt-1.5 text-xs font-bold text-indigo-700">
                  Tổng người nhận duy nhất sau khi loại trùng: {deduplicatedRecipientCount} học sinh
                </div>
              </div>

              {/* Time & Duration & Attempts */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Giờ mở (Giờ VN 24h)</label>
                  <input
                    type="datetime-local"
                    required
                    value={formOpenAt}
                    onChange={(e) => setFormOpenAt(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Giờ đóng (Giờ VN 24h)</label>
                  <input
                    type="datetime-local"
                    required
                    value={formCloseAt}
                    onChange={(e) => setFormCloseAt(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Thời lượng (phút)</label>
                  <input
                    type="number"
                    min={1}
                    max={300}
                    required
                    value={formDuration}
                    onChange={(e) => setFormDuration(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Số lần làm tối đa</label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    required
                    value={formMaxAttempts}
                    onChange={(e) => setFormMaxAttempts(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>

              {/* Visibility policies */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Thời điểm xem điểm</label>
                  <select
                    value={formScorePolicy}
                    onChange={(e) => setFormScorePolicy(e.target.value as ScoreVisibilityPolicy)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    <option value="after_submit">Ngay sau khi nộp bài</option>
                    <option value="after_close">Sau khi hết hạn đóng bài</option>
                    <option value="teacher_publish">Khi giáo viên công bố</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Thời điểm xem đáp án</label>
                  <select
                    value={formAnswerPolicy}
                    onChange={(e) => setFormAnswerPolicy(e.target.value as AnswerVisibilityPolicy)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    <option value="after_submit">Ngay sau khi nộp bài</option>
                    <option value="after_close">Sau khi hết hạn đóng bài</option>
                    <option value="teacher_publish">Khi giáo viên công bố</option>
                    <option value="never">Không hiển thị đáp án</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Thời điểm xem lời giải</label>
                  <select
                    value={formSolutionPolicy}
                    onChange={(e) => setFormSolutionPolicy(e.target.value as AnswerVisibilityPolicy)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    <option value="after_submit">Ngay sau khi nộp bài</option>
                    <option value="after_close">Sau khi hết hạn đóng bài</option>
                    <option value="teacher_publish">Khi giáo viên công bố</option>
                    <option value="never">Không hiển thị lời giải</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={deduplicatedRecipientCount === 0}
                  className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                >
                  Xác nhận giao bài ({deduplicatedRecipientCount} HS)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Progress & Excel Export & Essay Grading Modal */}
      {progressData && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full shrink-0" />
            <div className="p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900">
                  Tiến độ: {progressData.assignment.title}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tổng {progressData.rows.length} học sinh · Đã nộp:{' '}
                  {progressData.rows.filter((r) => r.status === 'submitted').length} · Đang làm:{' '}
                  {progressData.rows.filter((r) => r.status === 'in_progress').length} · Chưa làm:{' '}
                  {progressData.rows.filter((r) => r.status === 'not_started').length}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={exportGradebookExcel}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2.5 text-xs font-bold text-white cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Xuất bảng điểm Excel
                </button>
                <button
                  type="button"
                  onClick={() => setProgressData(null)}
                  className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="overflow-auto flex-1">
              <table className="w-full text-left border-collapse min-w-[820px]">
                <thead className="sticky top-0 bg-[#f8fafc] border-b border-slate-100 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-3.5 px-4">HỌC SINH</th>
                    <th className="py-3.5 px-4">LỚP</th>
                    <th className="py-3.5 px-4">TRẠNG THÁI</th>
                    <th className="py-3.5 px-4">ĐIỂM</th>
                    <th className="py-3.5 px-4">THỜI ĐIỂM NỘP</th>
                    <th className="py-3.5 px-4">LÝ DO NỘP</th>
                    <th className="py-3.5 px-4 text-right">CHẤM / PHỤ HUYNH</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {progressData.rows.map((r) => (
                    <tr key={r.studentId} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-900">{r.studentName}</div>
                        <div className="font-mono text-xs text-slate-400">{r.studentCode}</div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700">{r.className}</td>
                      <td className="py-3.5 px-4 font-bold text-xs">
                        {r.status === 'submitted' ? (
                          <span className="text-emerald-700">Đã nộp</span>
                        ) : r.status === 'in_progress' ? (
                          <span className="text-amber-600">Đang làm</span>
                        ) : (
                          <span className="text-slate-400">Chưa làm</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-extrabold text-indigo-700 tabular-nums">
                        {r.submission?.pendingEssayGrading ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-extrabold text-amber-800">
                              Chờ chấm tự luận
                            </span>
                            <div className="text-[11px] font-semibold text-slate-500">
                              TN tạm tính: {r.submission.autoScore}
                            </div>
                          </div>
                        ) : r.submission?.totalScore !== null && r.submission?.totalScore !== undefined ? (
                          `${r.submission.totalScore}/${r.submission.maxScore}`
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 tabular-nums">
                        {formatVnDateTime(r.submission?.submittedAt)}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {formatReason(r.submission?.submitReason)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {r.submission?.status === 'submitted' && (
                          <button
                            type="button"
                            onClick={() => {
                              setGradingRow(r);
                              setEssayScoreInput(
                                r.submission?.essayScore !== null && r.submission?.essayScore !== undefined
                                  ? String(r.submission.essayScore)
                                  : '',
                              );
                              const initQInputs: Record<string, string> = {};
                              const essayQs = progressData?.exam?.questions.filter((q) => q.type === 'essay') || [];
                              for (const eq of essayQs) {
                                const prev = r.submission?.essayQuestionScores?.[eq.id];
                                initQInputs[eq.id] = prev !== undefined ? String(prev) : '';
                              }
                              setEssayQuestionInputs(initQInputs);
                              setFeedbackInput(r.submission?.teacherFeedback || '');
                              setPublishParentInput(Boolean(r.submission?.publishedToParent));
                            }}
                            className="rounded-xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-3 py-1.5 text-xs font-bold text-slate-800 cursor-pointer"
                          >
                            Chấm / Công bố
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Manual Essay Grading & Parent Publish Sub-Modal */}
      {gradingRow && gradingRow.submission && (() => {
        const essayQuestions = progressData?.exam?.questions.filter((q) => q.type === 'essay') || [];
        const computedEssaySum = essayQuestions.length > 0
          ? Math.round(
              essayQuestions.reduce((acc, q) => acc + (Number(essayQuestionInputs[q.id]) || 0), 0) * 100,
            ) / 100
          : essayScoreInput !== ''
            ? Number(essayScoreInput)
            : 0;
        const hasEnteredEssay =
          essayQuestions.length > 0
            ? essayQuestions.some((q) => essayQuestionInputs[q.id] !== undefined && essayQuestionInputs[q.id] !== '')
            : essayScoreInput !== '';
        const previewTotal = hasEnteredEssay
          ? Math.min(
              gradingRow.submission.maxScore,
              Math.round((gradingRow.submission.autoScore + computedEssaySum) * 100) / 100,
            )
          : null;

        return (
          <div className="fixed inset-0 z-[60] bg-slate-950/65 flex items-center justify-center p-4">
            <form
              onSubmit={handleSaveGrade}
              className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-[24px] bg-white shadow-2xl overflow-hidden"
            >
              <div className="p-5 border-b border-slate-100 flex items-center justify-between shrink-0">
                <div>
                  <h4 className="text-lg font-extrabold text-slate-900">
                    Chấm bài: {gradingRow.studentName}
                  </h4>
                  <p className="text-xs text-slate-500">
                    Điểm trắc nghiệm tự chấm: <strong className="text-indigo-700">{gradingRow.submission.autoScore}</strong>
                    {previewTotal !== null && (
                      <>
                        {' · '}Tổng dự kiến:{' '}
                        <strong className="text-emerald-700">
                          {previewTotal} / {gradingRow.submission.maxScore}
                        </strong>
                      </>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setGradingRow(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto space-y-4">
                {essayQuestions.length > 0 ? (
                  <div className="space-y-3">
                    {essayQuestions.map((eq) => {
                      const ans = gradingRow.submission!.answers[eq.id];
                      const atts = ans?.attachments || [];
                      return (
                        <div key={eq.id} className="rounded-2xl border border-slate-200 p-4 space-y-2.5 bg-slate-50/60">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-sm font-extrabold text-indigo-800">
                              {eq.sectionKey ? `Phần ${eq.sectionKey} – ` : ''}Câu {eq.originalNumber ?? eq.number} (Tối đa {eq.points}đ)
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-bold text-slate-600">Chấm điểm:</span>
                              <input
                                type="number"
                                step="0.05"
                                min={0}
                                max={eq.points}
                                value={essayQuestionInputs[eq.id] ?? ''}
                                onChange={(e) =>
                                  setEssayQuestionInputs((prev) => ({ ...prev, [eq.id]: e.target.value }))
                                }
                                placeholder={`0 – ${eq.points}`}
                                className="w-24 h-9 px-2.5 rounded-xl border border-indigo-300 bg-white text-sm font-extrabold text-indigo-800 tabular-nums"
                              />
                            </div>
                          </div>

                          <div className="text-xs text-slate-700">
                            <RichMathContent text={eq.prompt} mediaMap={progressData?.exam?.mediaMap} enableLightbox />
                            {eq.essaySubItems?.map((es) => (
                              <div key={es.key} className="pl-3 mt-1">
                                <strong>{es.key})</strong>{' '}
                                <RichMathContent text={es.text} mediaMap={progressData?.exam?.mediaMap} enableLightbox />
                              </div>
                            ))}
                          </div>

                          {eq.gradingRubric && (
                            <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-950">
                              <div className="font-extrabold mb-0.5">Hướng dẫn chấm (GV):</div>
                              <RichMathContent text={eq.gradingRubric} mediaMap={progressData?.exam?.mediaMap} enableLightbox />
                            </div>
                          )}

                          <div className="rounded-xl bg-white border border-slate-200 p-3 text-xs space-y-2">
                            <div className="font-bold text-slate-600">Bài làm của học sinh:</div>
                            <div className="text-slate-900 whitespace-pre-wrap">
                              {ans?.essayText ? (
                                <RichMathContent text={ans.essayText} enableLightbox />
                              ) : (
                                <span className="text-slate-400">(Không có nội dung chữ)</span>
                              )}
                            </div>
                            {atts.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {atts.map((att) => {
                                  const url = getCachedMediaUrl(att.mediaId);
                                  return url ? (
                                    <a
                                      key={att.mediaId}
                                      href={url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="block rounded-lg border border-slate-200 overflow-hidden"
                                      title={att.filename}
                                    >
                                      <img src={url} alt={att.filename} className="max-h-36 object-contain" />
                                    </a>
                                  ) : (
                                    <span key={att.mediaId} className="text-[11px] text-slate-400">
                                      Đang tải {att.filename}...
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Điểm phần tự luận (để trống nếu đề không có tự luận)
                    </label>
                    <input
                      type="number"
                      step="0.25"
                      min={0}
                      max={gradingRow.submission.maxScore}
                      value={essayScoreInput}
                      onChange={(e) => setEssayScoreInput(e.target.value)}
                      placeholder="Ví dụ: 8.5"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Nhận xét của giáo viên</label>
                  <textarea
                    rows={3}
                    value={feedbackInput}
                    onChange={(e) => setFeedbackInput(e.target.value)}
                    placeholder="Nhận xét bài làm..."
                    className="w-full p-3 rounded-xl border border-slate-200 text-sm"
                  />
                </div>

                <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={publishParentInput}
                    onChange={(e) => setPublishParentInput(e.target.checked)}
                  />
                  Công bố điểm bài này cho phụ huynh em {gradingRow.studentName}
                </label>
              </div>

              <div className="p-4 border-t border-slate-100 flex justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setGradingRow(null)}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn-primary-gradient rounded-xl px-5 py-2 text-xs font-bold text-white cursor-pointer"
                >
                  Xác nhận &amp; Lưu điểm
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Edit Assignment Metadata Modal (does not mutate original exam or reopen closed assignment) */}
      {editingAsg && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full shrink-0" />
            <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Chỉnh sửa thông tin đợt giao bài</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Chỉ cập nhật thông tin trên đợt giao này — không sửa đề gốc, không thay đổi học sinh nhận bài hay trạng thái đóng/mở.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingAsg(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEditAssignment} className="p-6 overflow-y-auto space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Tên đợt giao bài *</label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Khối lớp</label>
                  <select
                    value={editGrade}
                    onChange={(e) => {
                      const nextG = Number(e.target.value) as GradeLevel;
                      if (nextG !== editGrade && editLessonIds.length > 0) {
                        if (!window.confirm('Đổi khối sẽ bỏ các bài học đã chọn của khối cũ. Tiếp tục?')) return;
                      }
                      setEditGrade(nextG);
                      setEditLessonIds((prev) => filterValidLessonIdsForGrade(nextG, prev));
                    }}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    <option value={10}>Khối 10</option>
                    <option value={11}>Khối 11</option>
                    <option value={12}>Khối 12</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Loại bài</label>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as ExamCategory)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    {EXAM_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Mức độ</label>
                  <select
                    value={editDifficulty}
                    onChange={(e) => setEditDifficulty(e.target.value as DifficultyLevel)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-200 bg-white text-sm"
                  >
                    {DIFFICULTY_LEVELS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <KnttLessonPicker
                idPrefix="assignment-edit-scope"
                grade={editGrade}
                selectedLessonIds={editLessonIds}
                onSelectedLessonIdsChange={setEditLessonIds}
                label="Chương và bài học của đợt giao"
              />

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingAsg(null)}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
                >
                  Lưu thay đổi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Close Assignment Modal */}
      {confirmClose && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-[24px] bg-white shadow-2xl p-6 space-y-4">
            <h3 className="text-lg font-extrabold text-slate-900">Xác nhận đóng đợt giao bài</h3>
            <p className="text-sm text-slate-600">
              Đóng đợt <strong className="text-slate-900">{confirmClose.title}</strong> sẽ khóa không cho học sinh mở mới và tự động nộp các bài đang làm dở. Thầy chắc chắn muốn đóng?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClose(null)}
                className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleCloseAssignment}
                className="rounded-xl bg-[#f59e0b] hover:bg-[#d97706] px-5 py-2.5 text-xs font-bold text-slate-900 cursor-pointer"
              >
                Xác nhận đóng bài
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
