import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Eye,
  History,
  Lock,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  AnswerPublishAuditEntry,
  AnswerPublishConfig,
  AnswerPublishContentMode,
  AnswerPublishSummary,
  AnswerPublishTimingMode,
  Exam,
  ScoreVisibilityPolicy,
} from '../../types';
import { apiFetch, formatVnDateTime } from '../../lib/api';
import { preloadMediaIds } from '../../lib/mediaCache';
import { QuestionCardView } from '../QuestionCardView';

interface ReadinessIssue {
  questionId: string;
  label: string;
  sectionKey?: string;
  type: string;
  detail: string;
}

interface ReadinessReport {
  hasSnapshot: boolean;
  source: Exam['source'] | null;
  totalQuestions: number;
  approvedAnswerCount: number;
  solutionCount: number;
  missingAnswerItems: ReadinessIssue[];
  unapprovedItems: ReadinessIssue[];
  missingSolutionItems: ReadinessIssue[];
  blockingReasons: string[];
  canPublishAnswersOnly: boolean;
  canPublishFull: boolean;
}

interface ConcurrentWarning {
  id: string;
  title: string;
  classNames: string[];
  individualCount: number;
  closeAt: string;
  recipientCount: number;
}

interface PublishDetailResponse {
  serverTime: string;
  assignment: {
    id: string;
    title: string;
    examId: string;
    examTitle: string;
    examCode: string | null;
    classNames: string[];
    individualRecipients: { id: string; fullName: string; code: string; className: string }[];
    openAt: string;
    closeAt: string;
    closedManually: boolean;
    durationMinutes: number;
    maxAttempts: number;
    showScorePolicy: ScoreVisibilityPolicy;
    showAnswerPolicy: string;
    showSolutionPolicy: string;
    totalRecipients: number;
    hasSnapshot: boolean;
  };
  summary: AnswerPublishSummary;
  readiness: ReadinessReport;
  concurrentWarnings: ConcurrentWarning[];
  config: AnswerPublishConfig | null;
}

interface PreviewResponse {
  assignmentTitle: string;
  examTitle: string;
  examCode: string | null;
  contentMode: AnswerPublishContentMode;
  canSeeScore: boolean;
  canSeeAnswers: boolean;
  canSeeSolutions: boolean;
  readiness: ReadinessReport;
  exam: Exam;
}

interface AnswerPublishModalProps {
  assignmentId: string;
  onClose: () => void;
  onUpdated: (assignmentId: string, summary: AnswerPublishSummary) => void;
}

function formatVnInputFromIso(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

function actionLabel(action: AnswerPublishAuditEntry['action']): string {
  switch (action) {
    case 'publish':
      return 'Công bố đáp án';
    case 'schedule':
      return 'Đặt lịch công bố';
    case 'update':
      return 'Cập nhật cấu hình';
    case 'cancel_schedule':
      return 'Hủy lịch hẹn';
    case 'revoke':
      return 'Thu hồi công bố';
    case 'suspend_on_reopen':
      return 'Tạm ngừng (mở lại/gia hạn)';
    default:
      return action;
  }
}

function scorePolicyLabel(p: ScoreVisibilityPolicy): string {
  if (p === 'after_submit') return 'Ngay sau khi nộp bài';
  if (p === 'after_close') return 'Sau khi hết hạn đóng bài';
  return 'Khi giáo viên công bố điểm';
}

function legacyPolicyLabel(p: string): string {
  if (p === 'after_submit') return 'Ngay sau khi nộp bài';
  if (p === 'after_close') return 'Sau khi hết hạn đóng bài';
  if (p === 'teacher_publish') return 'Khi giáo viên công bố';
  if (p === 'never') return 'Không hiển thị';
  return p;
}

export const AnswerPublishModal: React.FC<AnswerPublishModalProps> = ({
  assignmentId,
  onClose,
  onUpdated,
}) => {
  const [data, setData] = useState<PublishDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [contentMode, setContentMode] = useState<AnswerPublishContentMode>('answers_and_solutions');
  const [timingMode, setTimingMode] = useState<AnswerPublishTimingMode>('after_close');
  const [scheduledAtInput, setScheduledAtInput] = useState('');
  const [allowPartialSolutions, setAllowPartialSolutions] = useState(false);
  const [confirmWithoutSnapshot, setConfirmWithoutSnapshot] = useState(false);

  const [showConfirmSave, setShowConfirmSave] = useState(false);
  const [showConfirmRevoke, setShowConfirmRevoke] = useState(false);
  const [showConfirmCancelSchedule, setShowConfirmCancelSchedule] = useState(false);
  const [showAuditLog, setShowAuditLog] = useState(false);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewResponse | null>(null);

  const loadDetail = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<PublishDetailResponse>(
        `/api/teacher/assignments/${encodeURIComponent(assignmentId)}/answer-publish`,
      );
      setData(res);
      if (res.config) {
        setContentMode(res.config.contentMode);
        if (res.config.status === 'published' || res.config.status === 'scheduled') {
          setTimingMode(res.config.timingMode);
        } else {
          setTimingMode(res.summary.eligible ? 'immediate' : 'after_close');
        }
        setAllowPartialSolutions(Boolean(res.config.allowPartialSolutions));
        if (res.config.scheduledAt) {
          setScheduledAtInput(formatVnInputFromIso(res.config.scheduledAt));
        } else {
          const baseMs = Math.max(
            new Date(res.serverTime).getTime() + 60 * 60 * 1000,
            new Date(res.assignment.closeAt).getTime() + 5 * 60 * 1000,
          );
          setScheduledAtInput(formatVnInputFromIso(new Date(baseMs).toISOString()));
        }
      } else {
        // Default first configuration: "Đáp án và lời giải chi tiết"
        setContentMode('answers_and_solutions');
        setTimingMode(res.summary.eligible ? 'immediate' : 'after_close');
        setAllowPartialSolutions(false);
        const baseMs = Math.max(
          new Date(res.serverTime).getTime() + 60 * 60 * 1000,
          new Date(res.assignment.closeAt).getTime() + 5 * 60 * 1000,
        );
        setScheduledAtInput(formatVnInputFromIso(new Date(baseMs).toISOString()));
      }
      setConfirmWithoutSnapshot(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải cấu hình công bố đáp án.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [assignmentId]);

  const isEditingExisting = Boolean(
    data?.config && (data.config.status === 'published' || data.config.status === 'scheduled'),
  );

  const primaryButtonLabel = useMemo(() => {
    if (isEditingExisting) return 'Lưu thay đổi';
    if (timingMode === 'immediate') return 'Công bố ngay';
    return 'Lưu lịch';
  }, [isEditingExisting, timingMode]);

  const scopeSummaryText = useMemo(() => {
    if (!data) return '';
    const parts: string[] = [];
    if (data.assignment.classNames.length > 0) {
      parts.push(`Lớp ${data.assignment.classNames.join(', ')}`);
    }
    if (data.assignment.individualRecipients.length > 0) {
      parts.push(`${data.assignment.individualRecipients.length} học sinh riêng lẻ`);
    }
    return parts.join(' + ') || `${data.assignment.totalRecipients} học sinh`;
  }, [data]);

  const handleOpenPreview = async () => {
    if (!data) return;
    setPreviewLoading(true);
    setError('');
    try {
      const res = await apiFetch<PreviewResponse>(
        `/api/teacher/assignments/${encodeURIComponent(assignmentId)}/answer-publish/preview?contentMode=${contentMode}`,
      );
      const ids: string[] = [];
      if (res.exam?.mediaMap) {
        Object.values(res.exam.mediaMap).forEach((m) => {
          if (m.mediaId) ids.push(m.mediaId);
        });
      }
      if (ids.length > 0) {
        preloadMediaIds(ids);
      }
      setPreviewData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mở bản xem trước.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleRequestSave = () => {
    if (!data) return;
    setError('');
    setNotice('');
    if (data.readiness.approvedAnswerCount === 0) {
      setError(data.readiness.blockingReasons[0] || 'Chưa có câu hỏi nào có đáp án đã duyệt để công bố.');
      return;
    }
    if (!data.readiness.hasSnapshot && !confirmWithoutSnapshot) {
      setError('Thầy vui lòng tích xác nhận đối chiếu đề không có bản chụp gốc (examSnapshot).');
      return;
    }
    if (
      contentMode === 'answers_and_solutions' &&
      data.readiness.missingSolutionItems.length > 0 &&
      !allowPartialSolutions
    ) {
      setError(
        `Còn ${data.readiness.missingSolutionItems.length} câu chưa có lời giải. Thầy hãy chọn "Chỉ đáp án" hoặc tích xác nhận công bố các lời giải hiện có.`,
      );
      return;
    }
    if (timingMode === 'immediate' && !data.summary.eligible) {
      setError(`Chưa thể công bố ngay: ${data.summary.waitingReasons.join(' ') || 'Đợt giao bài chưa đóng.'}`);
      return;
    }
    if (timingMode === 'scheduled' && !scheduledAtInput) {
      setError('Vui lòng chọn ngày giờ hẹn công bố (giờ Việt Nam).');
      return;
    }
    setShowConfirmSave(true);
  };

  const handleCommitSave = async () => {
    if (!data || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        serverTime: string;
        summary: AnswerPublishSummary;
        config: AnswerPublishConfig;
      }>(`/api/teacher/assignments/${encodeURIComponent(assignmentId)}/answer-publish`, {
        method: 'POST',
        body: JSON.stringify({
          contentMode,
          timingMode,
          scheduledAt: timingMode === 'scheduled' ? scheduledAtInput : undefined,
          allowPartialSolutions,
          confirmWithoutSnapshot,
          expectedVersion: data.config?.version || 0,
        }),
      });
      setShowConfirmSave(false);
      setData((prev) =>
        prev ? { ...prev, serverTime: res.serverTime, summary: res.summary, config: res.config } : prev,
      );
      onUpdated(assignmentId, res.summary);
      setNotice(
        timingMode === 'immediate'
          ? 'Đã công bố thành công. Chỉ học sinh đủ điều kiện trong đúng đợt giao này mới xem được.'
          : 'Đã lưu lịch công bố thành công. Hệ thống sẽ tự động kiểm tra điều kiện theo giờ máy chủ.',
      );
    } catch (err) {
      setShowConfirmSave(false);
      setError(err instanceof Error ? err.message : 'Không thể lưu cấu hình công bố (giữ nguyên trạng thái trước đó).');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelSchedule = async () => {
    if (!data || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        serverTime: string;
        summary: AnswerPublishSummary;
        config: AnswerPublishConfig;
      }>(`/api/teacher/assignments/${encodeURIComponent(assignmentId)}/answer-publish/cancel-schedule`, {
        method: 'POST',
      });
      setShowConfirmCancelSchedule(false);
      setData((prev) =>
        prev ? { ...prev, serverTime: res.serverTime, summary: res.summary, config: res.config } : prev,
      );
      onUpdated(assignmentId, res.summary);
      setNotice('Đã hủy lịch hẹn công bố.');
    } catch (err) {
      setShowConfirmCancelSchedule(false);
      setError(err instanceof Error ? err.message : 'Không thể hủy lịch hẹn.');
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async () => {
    if (!data || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        serverTime: string;
        summary: AnswerPublishSummary;
        config: AnswerPublishConfig;
      }>(`/api/teacher/assignments/${encodeURIComponent(assignmentId)}/answer-publish/revoke`, {
        method: 'POST',
      });
      setShowConfirmRevoke(false);
      setData((prev) =>
        prev ? { ...prev, serverTime: res.serverTime, summary: res.summary, config: res.config } : prev,
      );
      onUpdated(assignmentId, res.summary);
      setNotice('Đã thu hồi công bố. Mọi lượt xem tiếp theo đã bị chặn; bài làm và điểm giữ nguyên.');
    } catch (err) {
      setShowConfirmRevoke(false);
      setError(err instanceof Error ? err.message : 'Không thể thu hồi công bố.');
    } finally {
      setSaving(false);
    }
  };

  const legacyDiffers = Boolean(
    data &&
      !data.summary.configured &&
      ((data.assignment.showAnswerPolicy &&
        data.assignment.showAnswerPolicy !== 'never' &&
        data.assignment.showAnswerPolicy !== 'teacher_publish') ||
        (data.assignment.showSolutionPolicy &&
          data.assignment.showSolutionPolicy !== 'never' &&
          data.assignment.showSolutionPolicy !== 'teacher_publish')),
  );

  return (
    <div className="fixed inset-0 z-[60] bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
        <div className="rainbow-top-bar h-1 w-full shrink-0" />
        <div className="p-5 sm:p-6 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 flex items-center gap-2" data-icon3d-host="true">
              <BookOpen className="w-5 h-5 text-[#4d6b2d] shrink-0" data-icon3d="glyph" />
              <span>Công bố đáp án và lời giải</span>
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Mở hộp thoại này chưa làm thay đổi dữ liệu. Quyền xem điểm tách biệt hoàn toàn với quyền xem đáp án và lời giải.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 overflow-y-auto space-y-4">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-400">Đang kiểm tra trạng thái và dữ liệu đề của đợt giao...</div>
          ) : !data ? (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700">
              {error || 'Không tải được dữ liệu đợt giao bài.'}
            </div>
          ) : (
            <>
              {error && (
                <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs sm:text-sm font-medium text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{error}</span>
                </div>
              )}
              {notice && (
                <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-800 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                  <span>{notice}</span>
                </div>
              )}

              {/* Scope summary */}
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs sm:text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
                  <div>
                    <span className="text-slate-500">Đợt giao:</span>{' '}
                    <strong className="text-slate-900">{data.assignment.title}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Đề bài:</span>{' '}
                    <strong className="text-slate-900">{data.assignment.examTitle}</strong>
                    {data.assignment.examCode && (
                      <span className="ml-1.5 inline-flex rounded-md bg-indigo-100 px-1.5 py-0.5 text-[11px] font-bold text-indigo-800">
                        Mã {data.assignment.examCode}
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500">Lớp / học sinh nhận:</span>{' '}
                    <strong className="text-slate-900">{scopeSummaryText}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Đã nộp:</span>{' '}
                    <strong className="text-slate-900 tabular-nums">
                      {data.summary.submittedStudentCount}/{data.summary.totalRecipients} học sinh
                    </strong>
                    {data.summary.activeAttemptCount > 0 && (
                      <span className="ml-1.5 text-amber-700 font-bold">
                        ({data.summary.activeAttemptCount} đang làm)
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500">Hạn đóng bài (VN):</span>{' '}
                    <strong className="text-slate-900 tabular-nums">{formatVnDateTime(data.assignment.closeAt)}</strong>{' '}
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        data.summary.assignmentClosed ? 'bg-slate-200 text-slate-700' : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {data.summary.assignmentClosed ? 'Đã đóng' : 'Đang mở'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Chính sách điểm riêng:</span>{' '}
                    <strong className="text-slate-800">{scorePolicyLabel(data.assignment.showScorePolicy)}</strong>
                  </div>
                </div>
                {data.assignment.individualRecipients.length > 0 && (
                  <div className="pt-1 border-t border-slate-200/80 text-xs text-slate-600">
                    <strong>Học sinh được giao riêng:</strong>{' '}
                    {data.assignment.individualRecipients
                      .map((s) => `${s.fullName}${s.className ? ` (${s.className})` : ''}`)
                      .join(', ')}
                  </div>
                )}
                <div className="pt-1 border-t border-slate-200/80 text-[11px] text-slate-600 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>
                    <strong>Phạm vi người xem:</strong> Chỉ học sinh thuộc đúng đợt giao này, đã nộp bài hợp lệ và không còn lượt đang chạy khi đợt đã đóng thực sự.
                  </span>
                </div>
              </div>

              {/* Legacy policy conflict notice */}
              {legacyDiffers && (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-950 space-y-1">
                  <div className="font-extrabold flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                    Cấu hình cũ đang áp dụng cho đợt giao này
                  </div>
                  <p>
                    Đợt giao cũ chưa dùng bảng công bố mới nên đang giữ quyền xem cũ: Đáp án ({legacyPolicyLabel(data.assignment.showAnswerPolicy)}), Lời giải ({legacyPolicyLabel(data.assignment.showSolutionPolicy)}). Khi thầy bấm lưu tại đây, hệ thống sẽ chuyển sang dùng cấu hình công bố mới làm nguồn trạng thái duy nhất.
                  </p>
                </div>
              )}

              {/* Suspended warning */}
              {data.summary.effectiveState === 'suspended' && (
                <div className="rounded-2xl bg-orange-50 border border-orange-300 px-4 py-3 text-xs text-orange-950">
                  <strong>Đã tạm ngừng công bố:</strong>{' '}
                  {data.summary.suspendedReason || 'Đợt giao bài đã được mở lại hoặc gia hạn. Thầy vui lòng công bố lại khi đợt đóng hoàn toàn.'}
                </div>
              )}

              {/* Waiting eligibility banner */}
              {data.summary.effectiveState === 'waiting_eligibility' && (
                <div className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 text-xs text-amber-950 space-y-1">
                  <div className="font-extrabold">Đang chờ đủ điều kiện an toàn để mở đáp án</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {data.summary.waitingReasons.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Concurrent same-exam warnings (same teacher only) */}
              {data.concurrentWarnings.length > 0 && (
                <div className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 text-xs text-amber-950 space-y-1">
                  <div className="font-extrabold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    Cảnh báo nguy cơ chia sẻ đáp án
                  </div>
                  <p>
                    Thầy đang có {data.concurrentWarnings.length} đợt giao khác dùng chung đề này và vẫn chưa đóng (cấu hình của các đợt đó không bị thay đổi):
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {data.concurrentWarnings.map((w) => (
                      <li key={w.id}>
                        <strong>{w.title}</strong> ({w.classNames.join(', ') || `${w.recipientCount} HS`} · đóng lúc{' '}
                        {formatVnDateTime(w.closeAt)})
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Readiness check */}
              <div className="rounded-2xl border border-slate-200 p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-extrabold text-slate-900">
                    Kiểm tra phiên bản đề đã giao ({data.readiness.totalQuestions} câu)
                  </div>
                  <div className="flex flex-wrap gap-2 tabular-nums">
                    <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 font-bold text-emerald-800">
                      Có đáp án duyệt: {data.readiness.approvedAnswerCount}/{data.readiness.totalQuestions}
                    </span>
                    <span className="rounded-full bg-sky-50 border border-sky-200 px-2.5 py-0.5 font-bold text-sky-800">
                      Có lời giải: {data.readiness.solutionCount}/{data.readiness.totalQuestions}
                    </span>
                  </div>
                </div>

                {!data.readiness.hasSnapshot && (
                  <label className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmWithoutSnapshot}
                      onChange={(e) => setConfirmWithoutSnapshot(e.target.checked)}
                      className="mt-0.5 accent-amber-600"
                    />
                    <span>
                      <strong>Lưu ý:</strong> Đợt giao này không lưu bản chụp đề gốc (examSnapshot). Thầy xác nhận đối chiếu trực tiếp với đề hiện có trong kho trước khi công bố.
                    </span>
                  </label>
                )}

                {data.readiness.missingAnswerItems.length > 0 && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-900 space-y-1">
                    <div className="font-bold">
                      Thiếu đáp án ({data.readiness.missingAnswerItems.length} câu — không tự gọi AI tạo đáp án):
                    </div>
                    <ul className="list-disc pl-4 space-y-0.5 max-h-24 overflow-y-auto">
                      {data.readiness.missingAnswerItems.map((it) => (
                        <li key={it.questionId}>
                          <strong>{it.label}:</strong> {it.detail}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {data.readiness.unapprovedItems.length > 0 && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-950 space-y-1">
                    <div className="font-bold">
                      Đáp án chưa duyệt ({data.readiness.unapprovedItems.length} câu — sẽ bị ẩn tự động):
                    </div>
                    <div className="text-[11px]">
                      {data.readiness.unapprovedItems.map((it) => it.label).join(', ')}
                    </div>
                  </div>
                )}

                {data.readiness.missingSolutionItems.length > 0 && (
                  <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-sky-950 space-y-2">
                    <div className="font-bold">
                      Thiếu lời giải chi tiết ({data.readiness.missingSolutionItems.length} câu):{' '}
                      <span className="font-normal">
                        {data.readiness.missingSolutionItems.map((it) => it.label).join(', ')}
                      </span>
                    </div>
                    {contentMode === 'answers_and_solutions' && (
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={allowPartialSolutions}
                          onChange={(e) => setAllowPartialSolutions(e.target.checked)}
                          className="mt-0.5 accent-[#556b2f]"
                        />
                        <span>
                          Xác nhận công bố các lời giải đã duyệt hiện có (những câu còn thiếu sẽ hiện{' '}
                          <em>&ldquo;Chưa có lời giải cho câu này&rdquo;</em>).
                        </span>
                      </label>
                    )}
                  </div>
                )}
              </div>

              {/* Content selection */}
              <div className="space-y-2">
                <div className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                  1. Nội dung công bố
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label
                    className={`rounded-2xl border-2 p-3.5 cursor-pointer transition flex items-start gap-2.5 ${
                      contentMode === 'answers_only'
                        ? 'border-[#556b2f] bg-[#eef4e7]'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <input
                      type="radio"
                      name="ap-content"
                      checked={contentMode === 'answers_only'}
                      onChange={() => setContentMode('answers_only')}
                      className="mt-1 accent-[#556b2f]"
                    />
                    <div className="text-xs sm:text-sm">
                      <div className="font-extrabold text-slate-900">Chỉ đáp án</div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Máy chủ loại bỏ hoàn toàn nội dung và hình ảnh lời giải. Có thể bổ sung lời giải sau.
                      </p>
                    </div>
                  </label>
                  <label
                    className={`rounded-2xl border-2 p-3.5 cursor-pointer transition flex items-start gap-2.5 ${
                      contentMode === 'answers_and_solutions'
                        ? 'border-[#556b2f] bg-[#eef4e7]'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <input
                      type="radio"
                      name="ap-content"
                      checked={contentMode === 'answers_and_solutions'}
                      onChange={() => setContentMode('answers_and_solutions')}
                      className="mt-1 accent-[#556b2f]"
                    />
                    <div className="text-xs sm:text-sm">
                      <div className="font-extrabold text-slate-900">Đáp án và lời giải chi tiết</div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Hiển thị đáp án đúng đã duyệt kèm lời giải (không tự công bố điểm hay nhận xét riêng).
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              {/* Timing selection */}
              <div className="space-y-2">
                <div className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                  2. Thời điểm công bố (Giờ máy chủ · Asia/Ho_Chi_Minh)
                </div>
                <div className="space-y-2">
                  <label
                    className={`rounded-2xl border-2 p-3.5 flex items-start gap-2.5 transition ${
                      !data.summary.eligible
                        ? 'border-slate-200 bg-slate-50 opacity-70 cursor-not-allowed'
                        : timingMode === 'immediate'
                          ? 'border-[#556b2f] bg-[#eef4e7] cursor-pointer'
                          : 'border-slate-200 hover:border-slate-300 bg-white cursor-pointer'
                    }`}
                  >
                    <input
                      type="radio"
                      name="ap-timing"
                      disabled={!data.summary.eligible}
                      checked={timingMode === 'immediate'}
                      onChange={() => setTimingMode('immediate')}
                      className="mt-1 accent-[#556b2f]"
                    />
                    <div className="text-xs sm:text-sm flex-1">
                      <div className="font-extrabold text-slate-900">Công bố ngay</div>
                      {!data.summary.eligible ? (
                        <p className="text-xs text-rose-700 mt-0.5">
                          Chưa đủ điều kiện:{' '}
                          {data.summary.waitingReasons.length > 0
                            ? data.summary.waitingReasons.join(' ')
                            : 'Đợt giao bài chưa đóng hoặc vẫn còn học sinh đang làm.'}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-600 mt-0.5">
                          Đợt đã đóng và không còn lượt đang chạy. Học sinh đã nộp sẽ xem được ngay sau khi xác nhận.
                        </p>
                      )}
                    </div>
                  </label>

                  <label
                    className={`rounded-2xl border-2 p-3.5 cursor-pointer flex items-start gap-2.5 transition ${
                      timingMode === 'after_close'
                        ? 'border-[#556b2f] bg-[#eef4e7]'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <input
                      type="radio"
                      name="ap-timing"
                      checked={timingMode === 'after_close'}
                      onChange={() => setTimingMode('after_close')}
                      className="mt-1 accent-[#556b2f]"
                    />
                    <div className="text-xs sm:text-sm">
                      <div className="font-extrabold text-slate-900">Khi đợt giao kết thúc</div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Tự động có hiệu lực ở máy chủ khi đợt giao đóng hoàn toàn và không còn lượt đang làm (kể cả khi thầy đã thoát trình duyệt).
                      </p>
                    </div>
                  </label>

                  <label
                    className={`rounded-2xl border-2 p-3.5 cursor-pointer flex items-start gap-2.5 transition ${
                      timingMode === 'scheduled'
                        ? 'border-[#556b2f] bg-[#eef4e7]'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <input
                      type="radio"
                      name="ap-timing"
                      checked={timingMode === 'scheduled'}
                      onChange={() => setTimingMode('scheduled')}
                      className="mt-1 accent-[#556b2f]"
                    />
                    <div className="text-xs sm:text-sm flex-1 space-y-2">
                      <div>
                        <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                          <CalendarClock className="w-4 h-4 text-blue-600" />
                          Hẹn ngày giờ (Giờ Việt Nam)
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Mốc hẹn phải ở tương lai và không sớm hơn hạn đóng bài. Nếu gia hạn làm mốc hẹn chưa an toàn, hệ thống giữ trạng thái chờ.
                        </p>
                      </div>
                      {timingMode === 'scheduled' && (
                        <input
                          type="datetime-local"
                          value={scheduledAtInput}
                          onChange={(e) => setScheduledAtInput(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          className="w-full sm:w-auto min-w-[240px] h-10 px-3 rounded-xl border border-blue-300 bg-white text-sm font-semibold text-slate-800 focus:outline-none focus:border-blue-600"
                        />
                      )}
                    </div>
                  </label>
                </div>
              </div>

              {/* Manage existing schedule / revocation */}
              {data.config && (data.config.status === 'scheduled' || data.config.status === 'published') && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {data.config.status === 'scheduled' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setShowConfirmCancelSchedule(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 px-3.5 py-2 text-xs font-bold text-amber-900 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Hủy lịch hẹn
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setShowConfirmRevoke(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-300 px-3.5 py-2 text-xs font-bold text-rose-800 cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    Thu hồi công bố
                  </button>
                </div>
              )}

              {/* Audit history */}
              {data.config?.auditLogs && data.config.auditLogs.length > 0 && (
                <div className="border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowAuditLog((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" />
                    {showAuditLog ? 'Ẩn lịch sử thay đổi' : `Xem lịch sử thay đổi (${data.config.auditLogs.length})`}
                  </button>
                  {showAuditLog && (
                    <div className="mt-2 max-h-40 overflow-y-auto space-y-1.5">
                      {[...data.config.auditLogs].reverse().map((log) => (
                        <div
                          key={log.id}
                          className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-700 flex flex-wrap justify-between gap-2"
                        >
                          <div>
                            <strong>{actionLabel(log.action)}</strong> · {log.actorDisplayName} ({log.actorUsername})
                            {log.note ? <div className="text-slate-500">{log.note}</div> : null}
                            {log.scheduledAt ? (
                              <div className="text-blue-700">Mốc hẹn: {formatVnDateTime(log.scheduledAt)}</div>
                            ) : null}
                          </div>
                          <span className="tabular-nums text-slate-500 shrink-0">{formatVnDateTime(log.at)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Inline confirmation boxes */}
              {showConfirmSave && (
                <div className="rounded-2xl bg-blue-50 border-2 border-blue-400 p-4 space-y-3">
                  <div className="text-sm font-extrabold text-blue-950">Xác nhận {primaryButtonLabel.toLowerCase()}</div>
                  <p className="text-xs text-blue-900">
                    Nội dung: <strong>{contentMode === 'answers_only' ? 'Chỉ đáp án' : 'Đáp án và lời giải chi tiết'}</strong>.
                    Phạm vi nhận: <strong>{scopeSummaryText}</strong> ({data.assignment.totalRecipients} học sinh trong riêng đợt giao{' '}
                    <strong>{data.assignment.title}</strong>).
                    {timingMode === 'scheduled' && scheduledAtInput ? (
                      <> Thời điểm mở (giờ VN): <strong>{scheduledAtInput.replace('T', ' ')}</strong>.</>
                    ) : timingMode === 'after_close' ? (
                      <> Mở tự động khi đợt giao kết thúc và không còn lượt đang chạy.</>
                    ) : (
                      <> Mở ngay cho các em đã nộp hợp lệ.</>
                    )}
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setShowConfirmSave(false)}
                      className="rounded-xl bg-white border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      Quay lại
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleCommitSave}
                      className="rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-4 py-2 text-xs font-bold text-white cursor-pointer"
                    >
                      {saving ? 'Đang lưu...' : `Xác nhận ${primaryButtonLabel.toLowerCase()}`}
                    </button>
                  </div>
                </div>
              )}

              {showConfirmCancelSchedule && (
                <div className="rounded-2xl bg-amber-50 border-2 border-amber-400 p-4 space-y-2.5">
                  <div className="text-sm font-extrabold text-amber-950">Xác nhận hủy lịch hẹn công bố</div>
                  <p className="text-xs text-amber-900">
                    Lịch hẹn cũ sẽ bị vô hiệu hóa hoàn toàn. Đợt giao quay về trạng thái <strong>Chưa công bố</strong>.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setShowConfirmCancelSchedule(false)}
                      className="rounded-xl bg-white border border-slate-200 px-3.5 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      Giữ lịch
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleCancelSchedule}
                      className="rounded-xl bg-amber-600 hover:bg-amber-700 px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer"
                    >
                      {saving ? 'Đang hủy...' : 'Xác nhận hủy lịch'}
                    </button>
                  </div>
                </div>
              )}

              {showConfirmRevoke && (
                <div className="rounded-2xl bg-rose-50 border-2 border-rose-400 p-4 space-y-2.5">
                  <div className="text-sm font-extrabold text-rose-950">Xác nhận thu hồi công bố</div>
                  <p className="text-xs text-rose-900">
                    Học sinh sẽ bị chặn xem ở mọi lần mở tiếp theo và đóng màn hình đang xem khi ứng dụng làm mới trạng thái. Không xóa đề, bài làm hay điểm số (không thể thu hồi nội dung học sinh đã sao chép trước đó).
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setShowConfirmRevoke(false)}
                      className="rounded-xl bg-white border border-slate-200 px-3.5 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      Giữ nguyên
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleRevoke}
                      className="rounded-xl bg-rose-600 hover:bg-rose-700 px-3.5 py-1.5 text-xs font-bold text-white cursor-pointer"
                    >
                      {saving ? 'Đang thu hồi...' : 'Xác nhận thu hồi'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:p-5 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            disabled={!data || previewLoading || data.readiness.approvedAnswerCount === 0}
            onClick={handleOpenPreview}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 disabled:opacity-50 px-3.5 py-2.5 text-xs font-bold text-slate-800 cursor-pointer"
          >
            <Eye className="w-4 h-4 text-blue-600" />
            {previewLoading ? 'Đang tải...' : 'Xem trước như học sinh'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl bg-slate-200 hover:bg-slate-300 px-4 py-2.5 text-xs font-bold text-slate-800 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={!data || loading || saving}
              onClick={handleRequestSave}
              className="rounded-xl bg-[#556b2f] hover:bg-[#445724] disabled:opacity-50 px-5 py-2.5 text-xs font-bold text-white cursor-pointer shadow-xs"
            >
              {primaryButtonLabel}
            </button>
          </div>
        </div>
      </div>

      {/* Teacher-only Read-only Student Preview Modal */}
      {previewData && (
        <div className="fixed inset-0 z-[75] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full shrink-0" />
            <div className="p-5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h4 className="text-base sm:text-lg font-extrabold text-slate-900">
                  Xem trước như học sinh: {previewData.assignmentTitle}
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Chế độ:{' '}
                  <strong>
                    {previewData.contentMode === 'answers_only' ? 'Chỉ đáp án' : 'Đáp án và lời giải chi tiết'}
                  </strong>
                  {previewData.examCode ? ` · Mã đề ${previewData.examCode}` : ''} · Bản xem trước chỉ dành cho giáo viên, không tạo lượt làm và không đổi trạng thái.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewData(null)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4">
              {previewData.exam.questions.map((q) => (
                <QuestionCardView
                  key={`preview_${q.id}`}
                  question={q}
                  mediaMap={previewData.exam.mediaMap}
                  tableMap={previewData.exam.tableMap}
                  mode="student_result"
                  canSeeScore={false}
                  canSeeAnswers={true}
                  canSeeSolutions={previewData.canSeeSolutions}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
