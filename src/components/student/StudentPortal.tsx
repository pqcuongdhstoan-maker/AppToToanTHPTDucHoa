import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Flag,
  Maximize2,
  Send,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  Assignment,
  AuthSession,
  Exam,
  Question,
  Submission,
  SubmissionAnswerValue,
  SubmitReason,
} from '../../types';
import { apiFetch, formatVnDateTime } from '../../lib/api';
import { MathText } from '../MathText';
import { PdfViewerCanvas } from '../exams/PdfViewerCanvas';

interface StudentAssignmentItem {
  id: string;
  title: string;
  examTitle: string;
  grade: number;
  category: string;
  source: 'manual' | 'ai' | 'pdf';
  questionCount: number;
  openAt: string;
  closeAt: string;
  durationMinutes: number;
  maxAttempts: number;
  attemptsUsed: number;
  attemptsRemaining: number;
  isOpen: boolean;
  closedManually: boolean;
  activeSubmissionId: string | null;
  activeDeadlineAt: string | null;
  latestSubmission: {
    id: string;
    submittedAt?: string;
    submitReason?: SubmitReason;
    canSeeScore: boolean;
    canSeeAnswers: boolean;
    score: number | null;
    maxScore: number;
  } | null;
}

interface StudentPortalProps {
  session: AuthSession;
  onLogout: () => void;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({ session, onLogout }) => {
  const [assignments, setAssignments] = useState<StudentAssignmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Pre-start rules confirmation modal
  const [confirmStartAsg, setConfirmStartAsg] = useState<StudentAssignmentItem | null>(null);

  // Active exam session state
  const [activeSession, setActiveSession] = useState<{
    submission: Submission;
    exam: Exam;
    assignment: Assignment;
    serverOffsetMs: number;
  } | null>(null);

  const [answers, setAnswers] = useState<Record<string, SubmissionAnswerValue>>({});
  const [flaggedIds, setFlaggedIds] = useState<string[]>([]);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [mobilePane, setMobilePane] = useState<'exam' | 'sheet'>('exam');

  // Offline & Sync Queue state
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [syncState, setSyncState] = useState<'saved' | 'saving' | 'pending_offline'>('saved');
  const pendingSaveRef = useRef<boolean>(false);
  const answersRef = useRef(answers);
  const flaggedRef = useRef(flaggedIds);
  const submittingRef = useRef(false);

  // Manual submit confirmation modal
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);

  // Post-submit / review modal
  const [reviewData, setReviewData] = useState<{
    assignmentTitle: string;
    submission: Submission;
    canSeeScore: boolean;
    canSeeAnswers: boolean;
    exam?: Exam;
  } | null>(null);

  answersRef.current = answers;
  flaggedRef.current = flaggedIds;

  const loadAssignments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ assignments: StudentAssignmentItem[] }>('/api/student/assignments');
      setAssignments(res.assignments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách bài tập được giao.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAssignments();
  }, [loadAssignments]);

  // Network online/offline listeners
  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => {
      setIsOffline(false);
      if (pendingSaveRef.current && activeSession) {
        flushSaveToServer(activeSession.submission.id);
      }
    };
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, [activeSession]);

  const flushSaveToServer = useCallback(async (submissionId: string) => {
    if (!navigator.onLine) {
      pendingSaveRef.current = true;
      setSyncState('pending_offline');
      return;
    }
    setSyncState('saving');
    try {
      await apiFetch(`/api/student/submissions/${submissionId}/save-answer`, {
        method: 'POST',
        body: JSON.stringify({
          answers: answersRef.current,
          flaggedQuestionIds: flaggedRef.current,
        }),
      });
      pendingSaveRef.current = false;
      setSyncState('saved');
    } catch (err: any) {
      if (err?.status === 409) {
        // Auto-submitted on server (timeout or teacher closed)
        setActiveSession(null);
        await loadAssignments();
        setError(err.message || 'Bài làm đã được hệ thống tự động nộp.');
      } else {
        pendingSaveRef.current = true;
        setSyncState('pending_offline');
      }
    }
  }, [loadAssignments]);

  // Retry offline unsaved answers every 5 seconds
  useEffect(() => {
    if (!activeSession) return;
    const timer = setInterval(() => {
      if (pendingSaveRef.current && navigator.onLine) {
        flushSaveToServer(activeSession.submission.id);
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [activeSession, flushSaveToServer]);

  const submitExam = useCallback(
    async (reason: SubmitReason) => {
      if (!activeSession || submittingRef.current) return;
      if (!navigator.onLine) {
        setError('Hiện đang mất kết nối mạng. Không thể xác nhận nộp bài khi chưa kết nối lại máy chủ.');
        return;
      }
      submittingRef.current = true;
      setShowSubmitConfirm(false);
      setError('');
      try {
        const res = await apiFetch<{
          submission: Submission;
          canSeeScore: boolean;
          canSeeAnswers: boolean;
          exam?: Exam;
        }>(`/api/student/submissions/${activeSession.submission.id}/submit`, {
          method: 'POST',
          body: JSON.stringify({
            answers: answersRef.current,
            reason,
          }),
        });

        if (document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }

        const title = activeSession.assignment.title;
        setActiveSession(null);
        setReviewData({
          assignmentTitle: title,
          submission: res.submission,
          canSeeScore: res.canSeeScore,
          canSeeAnswers: res.canSeeAnswers,
          exam: res.exam,
        });
        await loadAssignments();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Chưa thể xác nhận nộp bài. Vui lòng thử lại.');
      } finally {
        submittingRef.current = false;
      }
    },
    [activeSession, loadAssignments],
  );

  // Server-authoritative countdown timer
  useEffect(() => {
    if (!activeSession) return;
    const deadlineMs = new Date(activeSession.submission.deadlineAt).getTime();
    const tick = () => {
      const approxServerNow = Date.now() + activeSession.serverOffsetMs;
      const remain = Math.max(0, Math.floor((deadlineMs - approxServerNow) / 1000));
      setSecondsLeft(remain);
      if (remain <= 0 && !submittingRef.current) {
        submitExam('timeout');
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [activeSession, submitExam]);

  // Tab switch detection strictly via document.visibilityState === 'hidden' (NEVER blur alone!)
  useEffect(() => {
    if (!activeSession) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && !submittingRef.current) {
        submitExam('tab_switch');
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [activeSession, submitExam]);

  const startOrResumeExam = async (asg: StudentAssignmentItem) => {
    setConfirmStartAsg(null);
    setError('');
    try {
      // Request fullscreen if browser supports it
      try {
        if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Ignore if iframe or device blocks fullscreen
      }

      const res = await apiFetch<{
        submission: Submission;
        exam: Exam;
        assignment: Assignment;
        serverTime: string;
      }>(`/api/student/assignments/${asg.id}/start`, { method: 'POST' });

      const offsetMs = new Date(res.serverTime).getTime() - Date.now();
      setAnswers(res.submission.answers || {});
      setFlaggedIds(res.submission.flaggedQuestionIds || []);
      setSyncState('saved');
      setMobilePane('exam');
      setActiveSession({
        submission: res.submission,
        exam: res.exam,
        assignment: res.assignment,
        serverOffsetMs: offsetMs,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể bắt đầu làm bài.');
      await loadAssignments();
    }
  };

  const openReview = async (submissionId: string) => {
    setError('');
    try {
      const res = await apiFetch<{
        assignmentTitle: string;
        submission: Submission;
        canSeeScore: boolean;
        canSeeAnswers: boolean;
        exam: Exam;
      }>(`/api/student/submissions/${submissionId}/review`);
      setReviewData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mở kết quả bài làm.');
    }
  };

  const updateAnswer = (qId: string, value: SubmissionAnswerValue) => {
    setAnswers((prev) => {
      const next = { ...prev, [qId]: value };
      answersRef.current = next;
      return next;
    });
    if (activeSession) {
      flushSaveToServer(activeSession.submission.id);
    }
  };

  const toggleFlag = (qId: string) => {
    setFlaggedIds((prev) => {
      const next = prev.includes(qId) ? prev.filter((x) => x !== qId) : [...prev, qId];
      flaggedRef.current = next;
      return next;
    });
    if (activeSession) {
      flushSaveToServer(activeSession.submission.id);
    }
  };

  const isQuestionAnswered = (q: Question, ans?: SubmissionAnswerValue): boolean => {
    if (!ans) return false;
    if (q.type === 'mcq') return Boolean(ans.choice);
    if (q.type === 'short_answer') return Boolean(ans.shortText?.trim());
    if (q.type === 'essay') return Boolean(ans.essayText?.trim());
    if (q.type === 'true_false') {
      const tf = ans.tf || {};
      return Object.keys(tf).length > 0;
    }
    return false;
  };

  const unansweredCount = useMemo(() => {
    if (!activeSession) return 0;
    return activeSession.exam.questions.filter((q) => !isQuestionAnswered(q, answers[q.id])).length;
  }, [activeSession, answers]);

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  };

  const reasonLabel = (r?: SubmitReason) => {
    if (r === 'manual') return 'Nộp chủ động';
    if (r === 'timeout') return 'Hết thời gian tự nộp';
    if (r === 'tab_switch') return 'Rời trang thi (chuyển tab) — hệ thống tự nộp';
    if (r === 'teacher_closed') return 'Giáo viên đóng bài';
    return 'Đã nộp';
  };

  // =========================================================================
  // ACTIVE EXAM TAKING SCREEN
  // =========================================================================
  if (activeSession) {
    const { exam, assignment } = activeSession;
    const isPdfExam = exam.source === 'pdf' && Boolean(exam.pdfStudentFileId);

    return (
      <div className="min-h-screen flex flex-col bg-[#f4f6fd]">
        <div className="rainbow-top-bar h-1 w-full sticky top-0 z-30" />

        {/* Sticky Exam Top Bar with Always-Visible Countdown */}
        <header className="sticky top-1 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="min-w-0">
            <div className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
              {assignment.title}
            </div>
            <div className="text-xs text-slate-500">
              {session.displayName} · Khối {exam.grade}
              {syncState === 'saving' && ' · Đang lưu lên máy chủ...'}
              {syncState === 'saved' && ' · Đã lưu tự động'}
              {syncState === 'pending_offline' && ' · Chờ có mạng để đồng bộ'}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div
              className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2 font-mono text-base sm:text-lg font-extrabold tabular-nums ${
                secondsLeft <= 120
                  ? 'bg-rose-100 text-rose-700 border border-rose-300'
                  : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
              }`}
            >
              <Clock className="w-5 h-5" />
              {formatTimer(secondsLeft)}
            </div>

            <button
              type="button"
              onClick={() => setShowSubmitConfirm(true)}
              className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-2xl px-4 sm:px-5 py-2.5 text-sm font-bold text-white shadow-md cursor-pointer whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              Nộp bài
            </button>
          </div>
        </header>

        {/* Offline Banner */}
        {(isOffline || syncState === 'pending_offline') && (
          <div className="bg-amber-100 border-b border-amber-300 px-4 py-2.5 text-xs font-bold text-amber-950 flex items-center justify-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            Mất kết nối mạng — các câu em vừa chọn đang được giữ tạm và sẽ tự động gửi lên máy chủ ngay khi có mạng trở lại.
          </div>
        )}

        {error && (
          <div className="bg-rose-50 border-b border-rose-200 px-4 py-2.5 text-xs font-bold text-rose-700 text-center">
            {error}
          </div>
        )}

        {/* Mobile Tab Switcher (Same page — never triggers visibilitychange!) */}
        <div className="lg:hidden bg-white border-b border-slate-200 px-4 py-2 flex gap-2">
          <button
            type="button"
            onClick={() => setMobilePane('exam')}
            className={`flex-1 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              mobilePane === 'exam' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Xem đề
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('sheet')}
            className={`flex-1 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              mobilePane === 'sheet' ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            Trả lời ({exam.questions.length - unansweredCount}/{exam.questions.length})
          </button>
        </div>

        {/* Main 2-Column Exam Workspace */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          {/* Left Column: Exam Content (PDF.js original student pages OR Manual/AI questions) */}
          <div
            className={`lg:col-span-7 ${
              mobilePane === 'exam' ? 'block' : 'hidden lg:block'
            }`}
          >
            {isPdfExam ? (
              <div className="h-[calc(100vh-170px)] sticky top-[96px]">
                <PdfViewerCanvas fileId={exam.pdfStudentFileId} interactiveRedact={false} />
              </div>
            ) : (
              <div className="space-y-4">
                {exam.questions.map((q, idx) => (
                  <div
                    id={`question-card-${q.id}`}
                    key={q.id}
                    className="rounded-[22px] bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="font-bold text-slate-900 text-base">
                        <span className="text-indigo-700 mr-2">Câu {idx + 1} ({q.points}đ):</span>
                        <MathText text={q.prompt} />
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleFlag(q.id)}
                        className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold shrink-0 cursor-pointer ${
                          flaggedIds.includes(q.id)
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                        }`}
                      >
                        <Flag className="w-3.5 h-3.5" />
                        {flaggedIds.includes(q.id) ? 'Đã đánh dấu' : 'Đánh dấu'}
                      </button>
                    </div>

                    {q.imageDataUrl && (
                      <img src={q.imageDataUrl} alt={`Hình câu ${idx + 1}`} className="max-h-64 rounded-xl border" />
                    )}

                    <QuestionAnswerControl
                      question={q}
                      value={answers[q.id]}
                      onChange={(val) => updateAnswer(q.id, val)}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right Column: Answer Sheet & Color-Coded Navigator */}
          <div
            className={`lg:col-span-5 ${
              mobilePane === 'sheet' ? 'block' : 'hidden lg:block'
            }`}
          >
            <div className="rounded-[22px] bg-white p-5 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 sticky top-[96px] max-h-[calc(100vh-120px)] flex flex-col">
              <div className="pb-3 border-b border-slate-100 space-y-2.5 shrink-0">
                <div className="flex items-center justify-between">
                  <h2 className="font-extrabold text-slate-900 text-base">Phiếu trả lời</h2>
                  <span className="text-xs font-bold text-indigo-700 tabular-nums">
                    Đã làm {exam.questions.length - unansweredCount}/{exam.questions.length}
                  </span>
                </div>

                {/* Color legend + Question Navigator Grid */}
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-3 rounded bg-indigo-600 inline-block" /> Đã làm
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-3 rounded bg-slate-200 inline-block" /> Chưa làm
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-3 rounded bg-amber-400 inline-block" /> Đánh dấu
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1">
                  {exam.questions.map((q, idx) => {
                    const done = isQuestionAnswered(q, answers[q.id]);
                    const flagged = flaggedIds.includes(q.id);
                    const cls = flagged
                      ? 'bg-amber-400 text-slate-950'
                      : done
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200';
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          const el = document.getElementById(
                            isPdfExam ? `sheet-q-${q.id}` : `question-card-${q.id}`,
                          );
                          el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }}
                        className={`w-9 h-9 rounded-xl text-xs font-extrabold tabular-nums transition cursor-pointer ${cls}`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Scrollable Answer Sheet Rows (especially essential for PDF exams!) */}
              <div className="flex-1 overflow-y-auto pt-4 space-y-4">
                {exam.questions.map((q, idx) => (
                  <div
                    id={`sheet-q-${q.id}`}
                    key={q.id}
                    className="rounded-2xl border border-slate-200 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-sm text-indigo-700">
                        Câu {idx + 1}{' '}
                        <span className="text-xs font-medium text-slate-500">({q.points}đ)</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleFlag(q.id)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold cursor-pointer ${
                          flaggedIds.includes(q.id)
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        <Flag className="w-3 h-3" />
                        {flaggedIds.includes(q.id) ? 'Đã đánh dấu' : 'Đánh dấu'}
                      </button>
                    </div>
                    <QuestionAnswerControl
                      question={q}
                      value={answers[q.id]}
                      compact={isPdfExam}
                      onChange={(val) => updateAnswer(q.id, val)}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Manual Submit Check Modal */}
        {showSubmitConfirm && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-[26px] bg-white shadow-2xl p-6 space-y-4">
              <h3 className="text-xl font-extrabold text-slate-900">Kiểm tra trước khi nộp bài</h3>
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-sm space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-600">Tổng số câu:</span>
                  <strong className="tabular-nums">{exam.questions.length}</strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Đã trả lời:</span>
                  <strong className="text-emerald-700 tabular-nums">
                    {exam.questions.length - unansweredCount}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Còn trống:</span>
                  <strong className={unansweredCount > 0 ? 'text-rose-600 tabular-nums' : 'text-slate-800'}>
                    {unansweredCount}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Câu đã đánh dấu xem lại:</span>
                  <strong className="text-amber-700 tabular-nums">{flaggedIds.length}</strong>
                </div>
              </div>

              {unansweredCount > 0 && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs font-semibold text-amber-900">
                  Em vẫn còn <strong>{unansweredCount} câu chưa làm</strong>. Em có muốn quay lại làm thêm hay nộp bài ngay?
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowSubmitConfirm(false)}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Quay lại làm tiếp
                </button>
                <button
                  type="button"
                  onClick={() => submitExam('manual')}
                  className="btn-primary-gradient rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
                >
                  Xác nhận nộp bài
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // STUDENT ASSIGNMENTS LIST DASHBOARD
  // =========================================================================
  return (
    <div className="min-h-screen bg-[#f4f6fd] flex flex-col">
      <div className="rainbow-top-bar h-1 w-full" />
      <header className="bg-white border-b border-slate-100 px-4 sm:px-8 h-[72px] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="brand-icon-gradient w-10 h-10 rounded-xl flex items-center justify-center text-white text-xl font-bold">
            ∑
          </div>
          <div>
            <div className="font-extrabold text-slate-900 leading-tight text-sm max-w-[260px]">HỆ THỐNG QUẢN LÝ LỚP HỌC &amp; ÔN LUYỆN TOÁN THPT</div>
            <div className="text-xs font-bold text-[#00a8cc]">
              Cổng Học sinh{session.mode === 'demo' ? ' (Dùng thử)' : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden sm:inline text-sm font-bold text-slate-700">{session.displayName}</span>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-2xl bg-[#f3f5f9] hover:bg-[#e7ebf3] border border-slate-200 px-4 py-2 text-xs sm:text-sm font-extrabold text-slate-800 cursor-pointer"
          >
            Đăng xuất
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-8 space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">Bài tập được giao cho em</h1>
          <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
          <p className="text-sm text-slate-500 mt-2">
            Học sinh: <strong>{session.displayName}</strong> · Tài khoản:{' '}
            <span className="font-mono">{session.username}</span>
          </p>
        </div>

        {error && (
          <div className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm font-medium text-rose-700">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-[22px] bg-white p-10 text-center text-slate-400">
            Đang tải danh sách bài tập...
          </div>
        ) : assignments.length === 0 ? (
          <div className="rounded-[22px] bg-white p-10 text-center text-slate-400">
            Hiện tại chưa có bài tập nào được giao cho em.
          </div>
        ) : (
          <div className="space-y-4">
            {assignments.map((asg) => {
              const hasActive = Boolean(asg.activeSubmissionId);
              const canStart = asg.isOpen && (hasActive || asg.attemptsRemaining > 0);
              return (
                <div
                  key={asg.id}
                  className="rounded-[22px] bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(30,41,59,0.05)] border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-extrabold text-slate-900">{asg.title}</h2>
                      <span className="text-xs font-bold text-indigo-700">· Khối {asg.grade}</span>
                      <span className="text-xs text-slate-500">· {asg.category}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
                      <span>Hạn nộp: <strong>{formatVnDateTime(asg.closeAt)}</strong></span>
                      <span>Thời gian: <strong>{asg.durationMinutes} phút</strong></span>
                      <span>
                        Lượt còn lại: <strong>{asg.attemptsRemaining}/{asg.maxAttempts}</strong>
                      </span>
                    </div>
                    {asg.latestSubmission && (
                      <div className="text-xs font-bold text-emerald-700 pt-1 flex flex-wrap items-center gap-2">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          Đã nộp lúc {formatVnDateTime(asg.latestSubmission.submittedAt)} (
                          {reasonLabel(asg.latestSubmission.submitReason)})
                        </span>
                        {asg.latestSubmission.canSeeScore && asg.latestSubmission.score !== null && (
                          <span className="text-indigo-700">
                            · Điểm: {asg.latestSubmission.score}/{asg.latestSubmission.maxScore}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {asg.latestSubmission && (
                      <button
                        type="button"
                        onClick={() => openReview(asg.latestSubmission!.id)}
                        className="inline-flex items-center gap-1.5 rounded-2xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-4 py-2.5 text-xs font-bold text-slate-800 cursor-pointer"
                      >
                        <Eye className="w-4 h-4" />
                        Xem kết quả
                      </button>
                    )}

                    {canStart ? (
                      <button
                        type="button"
                        onClick={() => (hasActive ? startOrResumeExam(asg) : setConfirmStartAsg(asg))}
                        className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-2xl px-5 py-3 text-sm font-bold text-white shadow-md cursor-pointer whitespace-nowrap"
                      >
                        <FileText className="w-4 h-4" />
                        {hasActive ? 'Tiếp tục làm bài' : 'Bắt đầu làm bài'}
                      </button>
                    ) : (
                      <span className="text-xs font-bold text-slate-400 px-3 py-2">
                        {asg.closedManually
                          ? 'Đợt bài đã đóng'
                          : asg.attemptsRemaining === 0
                            ? 'Đã hoàn thành'
                            : 'Ngoài thời gian mở'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Pre-Start Rules Warning Modal */}
      {confirmStartAsg && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full" />
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 text-amber-600">
                  <AlertTriangle className="w-6 h-6 shrink-0" />
                  <h3 className="text-lg font-extrabold text-slate-900">Quy tắc làm bài trước khi bắt đầu</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmStartAsg(null)}
                  className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs sm:text-sm text-amber-950 space-y-2">
                <p>
                  <strong>1. Thời gian làm bài ({confirmStartAsg.durationMinutes} phút):</strong> Máy chủ tính giờ và tự động nộp ngay khi hết thời lượng hoặc đến giờ đóng bài (lấy mốc đến trước).
                </p>
                <p>
                  <strong>2. Chế độ toàn màn hình &amp; Chống rời trang:</strong> Hệ thống sẽ mở chế độ toàn màn hình (nếu thiết bị hỗ trợ). Nếu em <strong>chuyển tab hoặc thu nhỏ trình duyệt làm trang thi bị ẩn</strong> trong lúc đang thi, hệ thống sẽ <strong>tự động nộp bài ngay lập tức</strong>, khóa bài và ghi nhận lý do gửi thầy Cường.
                </p>
                <p>
                  <strong>3. Lưu tự động:</strong> Mỗi câu em chọn đều được lưu tức thời trên máy chủ. Nếu tải lại trang, bài làm và thời hạn còn lại vẫn được giữ nguyên.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmStartAsg(null)}
                  className="rounded-xl bg-slate-100 hover:bg-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Để sau
                </button>
                <button
                  type="button"
                  onClick={() => startOrResumeExam(confirmStartAsg)}
                  className="btn-primary-gradient inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-xs font-bold text-white cursor-pointer"
                >
                  <Maximize2 className="w-4 h-4" />
                  Tôi đã hiểu · Bắt đầu làm bài
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Submission Result & Review Modal */}
      {reviewData && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full shrink-0" />
            <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900">
                  Kết quả: {reviewData.assignmentTitle}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Nộp lúc: {formatVnDateTime(reviewData.submission.submittedAt)} ·{' '}
                  {reasonLabel(reviewData.submission.submitReason)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewData(null)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {reviewData.canSeeScore && reviewData.submission.totalScore !== null ? (
                <div className="rounded-2xl bg-indigo-50 border border-indigo-200 p-5 text-center">
                  <div className="text-xs font-bold uppercase text-indigo-700">Điểm bài làm của em</div>
                  <div className="text-4xl font-extrabold text-[#3b4cca] mt-1 tabular-nums">
                    {reviewData.submission.totalScore} / {reviewData.submission.maxScore}
                  </div>
                  {reviewData.submission.teacherFeedback && (
                    <p className="mt-2 text-sm text-slate-700">
                      Nhận xét của thầy: {reviewData.submission.teacherFeedback}
                    </p>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-600 text-center">
                  Bài làm của em đã được máy chủ ghi nhận thành công. Điểm sẽ hiển thị theo thời điểm giáo viên quy định.
                </div>
              )}

              {reviewData.canSeeAnswers && reviewData.exam && (
                <div className="space-y-3">
                  <h4 className="font-extrabold text-sm text-slate-900">Đáp án &amp; Lời giải chi tiết</h4>
                  {reviewData.exam.questions.map((q, idx) => (
                    <div key={q.id} className="rounded-2xl border border-slate-200 p-4 space-y-2 text-sm">
                      <div className="font-bold text-slate-900">
                        Câu {idx + 1}: <MathText text={q.prompt} />
                      </div>
                      {q.type === 'mcq' && (
                        <div className="text-xs space-y-1">
                          <div>
                            Em chọn: <strong>{reviewData.submission.answers[q.id]?.choice || 'Bỏ trống'}</strong>
                          </div>
                          {q.correctAnswer && (
                            <div className="text-emerald-700 font-bold">Đáp án đúng: {q.correctAnswer}</div>
                          )}
                        </div>
                      )}
                      {q.type === 'short_answer' && (
                        <div className="text-xs space-y-1">
                          <div>
                            Em nhập: <strong>{reviewData.submission.answers[q.id]?.shortText || 'Bỏ trống'}</strong>
                          </div>
                          {q.correctAnswer && (
                            <div className="text-emerald-700 font-bold">Đáp án đúng: {q.correctAnswer}</div>
                          )}
                        </div>
                      )}
                      {q.solution && (
                        <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                          <strong>Lời giải:</strong> <MathText text={q.solution} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface QuestionAnswerControlProps {
  question: Question;
  value?: SubmissionAnswerValue;
  compact?: boolean;
  onChange: (val: SubmissionAnswerValue) => void;
}

const QuestionAnswerControl: React.FC<QuestionAnswerControlProps> = ({
  question,
  value,
  compact = false,
  onChange,
}) => {
  if (question.type === 'mcq' && question.options) {
    return (
      <div className={compact ? 'grid grid-cols-4 gap-2' : 'grid grid-cols-1 sm:grid-cols-2 gap-2.5'}>
        {question.options.map((opt) => {
          const selected = value?.choice === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              onClick={() => onChange({ ...value, choice: opt.key })}
              className={`rounded-xl border px-3.5 py-2.5 text-left text-sm transition cursor-pointer flex items-center gap-2.5 ${
                selected
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-900 font-bold ring-2 ring-indigo-500/20'
                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
              }`}
            >
              <span
                className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0 ${
                  selected ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {opt.key}
              </span>
              {!compact && <MathText text={opt.text} />}
            </button>
          );
        })}
      </div>
    );
  }

  if (question.type === 'true_false' && question.subItems) {
    return (
      <div className="space-y-2">
        {question.subItems.map((sub) => {
          const current = value?.tf?.[sub.key];
          return (
            <div
              key={sub.key}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-sm"
            >
              <div className="flex-1 min-w-[140px]">
                <strong className="text-indigo-700 mr-1.5">{sub.key})</strong>
                {!compact && <MathText text={sub.text} />}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...value, tf: { ...(value?.tf || {}), [sub.key]: true } })
                  }
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                    current === true
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-700'
                  }`}
                >
                  Đúng
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onChange({ ...value, tf: { ...(value?.tf || {}), [sub.key]: false } })
                  }
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                    current === false
                      ? 'bg-rose-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-700'
                  }`}
                >
                  Sai
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  if (question.type === 'short_answer') {
    return (
      <div>
        <input
          type="text"
          value={value?.shortText || ''}
          onChange={(e) => onChange({ ...value, shortText: e.target.value })}
          placeholder="Nhập kết quả trả lời ngắn..."
          className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-900 focus:outline-none focus:border-indigo-500"
        />
      </div>
    );
  }

  return (
    <div>
      <textarea
        rows={compact ? 5 : 4}
        value={value?.essayText || ''}
        onChange={(e) => onChange({ ...value, essayText: e.target.value })}
        placeholder="Trình bày lời giải tự luận chi tiết của em tại đây..."
        className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm focus:outline-none focus:border-indigo-500"
      />
    </div>
  );
};
