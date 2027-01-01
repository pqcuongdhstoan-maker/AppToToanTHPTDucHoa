import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  FileText,
  Flag,
  History,
  ImagePlus,
  KeyRound,
  Keyboard,
  Loader2,
  Maximize2,
  Send,
  Trash2,
  WifiOff,
  X,
  ZoomIn,
} from 'lucide-react';
import type {
  AnswerPublishEffectiveState,
  Assignment,
  AuthSession,
  Exam,
  ExamMediaItem,
  Question,
  SectionScoreBreakdown,
  StudentAttachmentRef,
  StudentGradeItem,
  StudentHistoryItem,
  Submission,
  SubmissionAnswerValue,
  SubmitReason,
} from '../../types';
import { apiFetch, formatVnDateTime } from '../../lib/api';
import {
  clearMediaCache,
  getCachedMediaUrl,
  preloadMediaIds,
  subscribeMediaCache,
  uploadStudentImageFile,
} from '../../lib/mediaCache';
import { RichMathContent } from '../RichMathContent';
import { QuestionCardView } from '../QuestionCardView';
import { FounderFooter } from '../common/FounderFooter';
import { PdfViewerCanvas } from '../exams/PdfViewerCanvas';
import { ChangePasswordModal } from './ChangePasswordModal';
import { StudentHistoryTab } from './StudentHistoryTab';
import { StudentGradesTab } from './StudentGradesTab';
import { useCameraProctor } from './useCameraProctor';
import { CameraProctorOverlay } from './CameraProctorOverlay';

const STUDENT_MATH_SNIPPETS: { label: string; tex: string }[] = [
  { label: 'a/b', tex: '$\\frac{a}{b}$' },
  { label: '√x', tex: '$\\sqrt{x}$' },
  { label: 'x²', tex: '$x^{2}$' },
  { label: 'aₙ', tex: '$a_{n}$' },
  { label: 'log', tex: '$\\log_{a} b$' },
  { label: '∫', tex: '$\\int_{a}^{b} f(x)\\,dx$' },
  { label: '≤', tex: '$\\le$' },
  { label: '≥', tex: '$\\ge$' },
  { label: '≠', tex: '$\\ne$' },
  { label: '⇔', tex: '$\\Leftrightarrow$' },
  { label: '⇒', tex: '$\\Rightarrow$' },
  { label: '⊥', tex: '$\\perp$' },
  { label: 'π', tex: '$\\pi$' },
  { label: '°', tex: '$^\\circ$' },
];

interface StudentAssignmentItem {
  id: string;
  title: string;
  examTitle: string;
  examCode?: string;
  grade: number;
  category: string;
  source: 'manual' | 'ai' | 'pdf' | 'word';
  questionCount: number;
  openAt: string;
  closeAt: string;
  durationMinutes: number;
  maxAttempts: number;
  attemptsUsed: number;
  attemptsRemaining: number;
  isOpen: boolean;
  closedManually: boolean;
  requireCamera?: boolean;
  cameraExempt?: boolean;
  cameraRetentionDays?: number;
  cameraSupportContact?: string;
  activeSubmissionId: string | null;
  activeStartedAt?: string | null;
  activeDeadlineAt: string | null;
  activeCameraRequired?: boolean;
  activeHasSnapshot?: boolean;
  answerPublishState?: AnswerPublishEffectiveState;
  latestSubmission: {
    id: string;
    startedAt?: string;
    submittedAt?: string;
    timeSpentSeconds?: number | null;
    submitReason?: SubmitReason;
    canSeeScore: boolean;
    canSeeAnswers: boolean;
    canSeeSolutions?: boolean;
    answerPublishState?: AnswerPublishEffectiveState;
    answerPublishMessage?: string;
    score: number | null;
    autoScore?: number | null;
    pendingEssayGrading?: boolean;
    maxScore: number;
  } | null;
}

function formatDurationVi(totalSec: number | null | undefined): string {
  if (totalSec === null || totalSec === undefined || !Number.isFinite(totalSec)) return '';
  const sec = Math.max(0, Math.round(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return s > 0 ? `${h} giờ ${m} phút ${s} giây` : `${h} giờ ${m} phút`;
  }
  if (m > 0) {
    return s > 0 ? `${m} phút ${s} giây` : `${m} phút`;
  }
  return `${s} giây`;
}

interface StudentPortalProps {
  session: AuthSession;
  onLogout: () => void;
}

type StudentTab = 'assignments' | 'history' | 'grades';

const LEGACY_REMOVED_PATH_RE = /^\/?(thu-vien|library|da-luu|saved|bang-tin|news)(\/|$)/i;

export const StudentPortal: React.FC<StudentPortalProps> = ({ session, onLogout }) => {
  const [activeTab, setActiveTab] = useState<StudentTab>('assignments');
  const [showChangePassword, setShowChangePassword] = useState(false);

  const [assignments, setAssignments] = useState<StudentAssignmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // History & Grades states (isolated so errors never break exam taking!)
  const [historyItems, setHistoryItems] = useState<StudentHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [gradesItems, setGradesItems] = useState<StudentGradeItem[]>([]);
  const [gradesLoading, setGradesLoading] = useState(false);
  const [gradesError, setGradesError] = useState('');

  // Pre-start rules confirmation modal
  const [confirmStartAsg, setConfirmStartAsg] = useState<StudentAssignmentItem | null>(null);
  const [cameraTargetAsg, setCameraTargetAsg] = useState<StudentAssignmentItem | null>(null);
  const [cameraStartingBusy, setCameraStartingBusy] = useState(false);
  const [cameraExamLocked, setCameraExamLocked] = useState(false);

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
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [dashboardOffsetMs, setDashboardOffsetMs] = useState<number>(0);
  const [dashboardNowMs, setDashboardNowMs] = useState<number>(() => Date.now());
  const [reviewLightbox, setReviewLightbox] = useState<{ url: string; name: string } | null>(null);
  const [, setReviewCacheTick] = useState<number>(0);
  const [mobilePane, setMobilePane] = useState<'exam' | 'sheet'>('exam');

  // Offline & Sync Queue state
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [syncState, setSyncState] = useState<'saved' | 'saving' | 'pending_offline'>('saved');
  const pendingSaveRef = useRef<boolean>(false);
  const answersRef = useRef(answers);
  const flaggedRef = useRef(flaggedIds);
  const submittingRef = useRef(false);
  // Guard so opening OS file-chooser for essay photo attachment NEVER triggers false tab_switch auto-submit
  const filePickerOpenRef = useRef(false);
  const filePickerTimerRef = useRef<number | null>(null);

  const beginSafeFilePicker = useCallback(() => {
    filePickerOpenRef.current = true;
    if (filePickerTimerRef.current) window.clearTimeout(filePickerTimerRef.current);
    filePickerTimerRef.current = window.setTimeout(() => {
      filePickerOpenRef.current = false;
    }, 90000);
  }, []);

  const endSafeFilePicker = useCallback(() => {
    window.setTimeout(() => {
      filePickerOpenRef.current = false;
      if (filePickerTimerRef.current) {
        window.clearTimeout(filePickerTimerRef.current);
        filePickerTimerRef.current = null;
      }
    }, 1200);
  }, []);

  useEffect(() => {
    const onFocusBack = () => {
      if (filePickerOpenRef.current) {
        endSafeFilePicker();
      }
    };
    window.addEventListener('focus', onFocusBack);
    return () => window.removeEventListener('focus', onFocusBack);
  }, [endSafeFilePicker]);

  // Manual submit confirmation modal
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);

  // Post-submit / review modal
  const [reviewNotice, setReviewNotice] = useState('');
  const [reviewData, setReviewData] = useState<{
    assignmentTitle: string;
    examCode?: string;
    durationMinutes?: number;
    attemptNumber?: number;
    semester?: string;
    className?: string;
    sectionScores?: SectionScoreBreakdown[];
    submission: Submission;
    canSeeScore: boolean;
    canSeeAnswers: boolean;
    canSeeSolutions: boolean;
    answerPublishState?: AnswerPublishEffectiveState;
    answerPublishMessage?: string;
    exam?: Exam;
  } | null>(null);

  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;
  answersRef.current = answers;
  flaggedRef.current = flaggedIds;

  // Redirect legacy removed paths/hashes (/thu-vien, /da-luu, /bang-tin) cleanly back to Giao bài
  useEffect(() => {
    try {
      const pathClean = window.location.pathname || '';
      const hashClean = (window.location.hash || '').replace(/^#/, '');
      if (LEGACY_REMOVED_PATH_RE.test(pathClean) || LEGACY_REMOVED_PATH_RE.test(hashClean)) {
        window.history.replaceState(null, '', '/');
        setActiveTab('assignments');
      }
    } catch {
      // ignore history API errors
    }
  }, []);

  const camera = useCameraProctor({
    onBeforePermissionPrompt: beginSafeFilePicker,
    onAfterPermissionPrompt: endSafeFilePicker,
    onCameraLostDuringExam: async () => {
      setCameraExamLocked(true);
      const cur = activeSessionRef.current;
      if (cur && navigator.onLine) {
        try {
          await apiFetch(`/api/student/submissions/${cur.submission.id}/save-answer`, {
            method: 'POST',
            body: JSON.stringify({
              answers: answersRef.current,
              flaggedQuestionIds: flaggedRef.current,
              cameraPreLockFlush: true,
            }),
          });
          pendingSaveRef.current = false;
          setSyncState('saved');
        } catch {
          pendingSaveRef.current = true;
          setSyncState('pending_offline');
        }
      }
    },
    onCameraRestoredDuringExam: () => {
      setCameraExamLocked(false);
    },
  });

  const handleLogoutSafe = useCallback(() => {
    camera.stopCamera();
    setReviewData(null);
    setReviewNotice('');
    clearMediaCache();
    onLogout();
  }, [camera, onLogout]);

  useEffect(() => {
    return subscribeMediaCache(() => setReviewCacheTick((n) => n + 1));
  }, []);

  const loadAssignments = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ assignments: StudentAssignmentItem[]; serverTime?: string }>('/api/student/assignments');
      setAssignments(res.assignments);
      if (res.serverTime) {
        setDashboardOffsetMs(new Date(res.serverTime).getTime() - Date.now());
      }
      setDashboardNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tải danh sách bài tập được giao.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const res = await apiFetch<{ items: StudentHistoryItem[] }>('/api/student/history');
      setHistoryItems(Array.isArray(res.items) ? res.items : []);
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Không thể tải lịch sử làm bài.');
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const loadGrades = useCallback(async () => {
    setGradesLoading(true);
    setGradesError('');
    try {
      const res = await apiFetch<{ items: StudentGradeItem[] }>('/api/student/grades');
      setGradesItems(Array.isArray(res.items) ? res.items : []);
    } catch (err) {
      setGradesError(err instanceof Error ? err.message : 'Không thể tải bảng điểm.');
    } finally {
      setGradesLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAssignments();
  }, [loadAssignments]);

  useEffect(() => {
    if (activeTab === 'history') {
      loadHistory();
    } else if (activeTab === 'grades') {
      loadGrades();
    }
  }, [activeTab, loadGrades, loadHistory]);

  // Live 1-second tick on student dashboard whenever any assignment is currently in progress
  const hasAnyActiveOnDashboard = useMemo(
    () => !activeSession && assignments.some((a) => Boolean(a.activeSubmissionId && a.activeDeadlineAt)),
    [activeSession, assignments],
  );
  useEffect(() => {
    if (!hasAnyActiveOnDashboard) return;
    const id = window.setInterval(() => setDashboardNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasAnyActiveOnDashboard]);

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
        camera.stopCamera();
        setCameraExamLocked(false);
        setCameraTargetAsg(null);
        setActiveSession(null);
        await loadAssignments();
        setError(err.message || 'Bài làm đã được hệ thống tự động nộp.');
      } else if (err?.status === 423) {
        setCameraExamLocked(true);
        pendingSaveRef.current = true;
        setSyncState('pending_offline');
        setError(err.message || 'Camera đang bị gián đoạn. Vui lòng kết nối lại camera để tiếp tục.');
      } else {
        pendingSaveRef.current = true;
        setSyncState('pending_offline');
      }
    }
  }, [camera, loadAssignments]);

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
      // Immediately stop camera when locking submission (never keep recording during sync!)
      camera.stopCamera();
      setCameraExamLocked(false);
      setCameraTargetAsg(null);
      try {
        const res = await apiFetch<{
          submission: Submission;
          canSeeScore: boolean;
          canSeeAnswers: boolean;
          canSeeSolutions?: boolean;
          durationMinutes?: number;
          sectionScores?: SectionScoreBreakdown[];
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
        const durMin = res.durationMinutes ?? activeSession.assignment.durationMinutes;
        setActiveSession(null);
        setReviewData({
          assignmentTitle: title,
          durationMinutes: durMin,
          attemptNumber: res.submission.attemptNumber,
          sectionScores: res.sectionScores,
          submission: res.submission,
          canSeeScore: res.canSeeScore,
          canSeeAnswers: res.canSeeAnswers,
          canSeeSolutions: Boolean(res.canSeeSolutions ?? res.canSeeAnswers),
          exam: res.exam,
        });
        await loadAssignments();
        if (activeTab === 'history') loadHistory();
        if (activeTab === 'grades') loadGrades();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Chưa thể xác nhận nộp bài. Vui lòng thử lại.');
      } finally {
        submittingRef.current = false;
      }
    },
    [activeSession, activeTab, camera, loadAssignments, loadGrades, loadHistory],
  );

  // Server-authoritative countdown & elapsed time tracker
  useEffect(() => {
    if (!activeSession) return;
    const deadlineMs = new Date(activeSession.submission.deadlineAt).getTime();
    const startedMs = new Date(activeSession.submission.startedAt).getTime();
    const maxSec = Math.max(60, (activeSession.assignment.durationMinutes || 45) * 60);
    const tick = () => {
      const approxServerNow = Date.now() + activeSession.serverOffsetMs;
      const remain = Math.max(0, Math.floor((deadlineMs - approxServerNow) / 1000));
      const spent = Number.isFinite(startedMs)
        ? Math.min(maxSec, Math.max(0, Math.floor((approxServerNow - startedMs) / 1000)))
        : Math.max(0, maxSec - remain);
      setSecondsLeft(remain);
      setElapsedSeconds(spent);
      if (remain <= 0 && !submittingRef.current) {
        submitExam('timeout');
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [activeSession, submitExam]);

  // Tab switch detection strictly via document.visibilityState === 'hidden' (NEVER blur alone, and guarded during essay file picker!)
  useEffect(() => {
    if (!activeSession) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && !submittingRef.current && !filePickerOpenRef.current) {
        submitExam('tab_switch');
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [activeSession, submitExam]);

  // Preload all authorized exam media (formulas & illustrations) in 1 batch request!
  useEffect(() => {
    const map = activeSession?.exam.mediaMap || reviewData?.exam?.mediaMap;
    const ids: string[] = [];
    if (map) {
      Object.values(map).forEach((m) => {
        if (m.mediaId) ids.push(m.mediaId);
      });
    }
    const subAnswers = activeSession ? answers : reviewData?.submission.answers || {};
    Object.values(subAnswers).forEach((a) => {
      a.attachments?.forEach((att) => {
        if (att.mediaId) ids.push(att.mediaId);
      });
    });
    if (ids.length > 0) preloadMediaIds(ids);
  }, [activeSession?.exam.id, reviewData?.submission.id]);

  const startOrResumeExam = async (asg: StudentAssignmentItem, withCameraPayload = false) => {
    setConfirmStartAsg(null);
    setError('');
    const needsCamera = Boolean(
      asg.activeSubmissionId
        ? asg.activeCameraRequired
        : asg.requireCamera && !asg.cameraExempt,
    );

    if (needsCamera && !withCameraPayload) {
      setCameraTargetAsg(asg);
      camera.beginFlow({
        isResume: Boolean(asg.activeSubmissionId),
        hasSnapshot: Boolean(asg.activeHasSnapshot),
      });
      return;
    }

    if (withCameraPayload) {
      setCameraStartingBusy(true);
      camera.setPhase('starting');
    }

    try {
      // Request fullscreen non-blocking (never await: some browsers/webviews hang requestFullscreen() forever!)
      try {
        if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
          Promise.resolve(document.documentElement.requestFullscreen()).catch(() => {});
        }
      } catch {
        // Ignore if iframe or device blocks fullscreen
      }

      const bodyPayload = withCameraPayload ? camera.getStartPayload() : {};
      const res = await apiFetch<{
        submission: Submission;
        exam: Exam;
        assignment: Assignment;
        serverTime: string;
      }>(`/api/student/assignments/${asg.id}/start`, {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      });

      const offsetMs = new Date(res.serverTime).getTime() - Date.now();
      setAnswers(res.submission.answers || {});
      setFlaggedIds(res.submission.flaggedQuestionIds || []);
      setSyncState('saved');
      setMobilePane('exam');
      setCameraExamLocked(false);
      setActiveSession({
        submission: res.submission,
        exam: res.exam,
        assignment: res.assignment,
        serverOffsetMs: offsetMs,
      });

      if (withCameraPayload) {
        // IMPORTANT: transitions to exam monitoring WITHOUT stopping stream or unmounting <video>!
        camera.enterExamMode(res.submission.id);
      } else if (camera.phase !== 'idle') {
        camera.stopCamera();
        setCameraTargetAsg(null);
      }
    } catch (err: any) {
      if (withCameraPayload) {
        camera.setErrorMsg(err instanceof Error ? err.message : 'Không thể bắt đầu làm bài.');
        camera.setPhase(camera.isResumeFlow && camera.hasExistingSnapshot ? 'align' : 'review');
      } else {
        setError(err instanceof Error ? err.message : 'Không thể bắt đầu làm bài.');
      }
      await loadAssignments();
    } finally {
      if (withCameraPayload) {
        setCameraStartingBusy(false);
      }
    }
  };

  const openReview = async (submissionId: string) => {
    setError('');
    setReviewNotice('');
    try {
      const res = await apiFetch<{
        assignmentTitle: string;
        examCode?: string;
        durationMinutes?: number;
        attemptNumber?: number;
        semester?: string;
        className?: string;
        sectionScores?: SectionScoreBreakdown[];
        submission: Submission;
        canSeeScore: boolean;
        canSeeAnswers: boolean;
        canSeeSolutions?: boolean;
        answerPublishState?: AnswerPublishEffectiveState;
        answerPublishMessage?: string;
        exam?: Exam;
      }>(`/api/student/submissions/${submissionId}/review`);
      if (!res.canSeeAnswers && !res.canSeeSolutions) {
        clearMediaCache();
      }
      setReviewData({
        ...res,
        canSeeSolutions: Boolean(res.canSeeSolutions),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mở kết quả bài làm.');
    }
  };

  // Re-verify answer-publish permission while review modal is open (auto-closes on revoke/suspend!)
  useEffect(() => {
    if (!reviewData) return;
    if (!reviewData.canSeeAnswers && !reviewData.canSeeSolutions) return;
    const subId = reviewData.submission.id;
    let cancelled = false;
    const recheck = async () => {
      try {
        const res = await apiFetch<{
          assignmentTitle: string;
          examCode?: string;
          durationMinutes?: number;
          attemptNumber?: number;
          semester?: string;
          className?: string;
          sectionScores?: SectionScoreBreakdown[];
          submission: Submission;
          canSeeScore: boolean;
          canSeeAnswers: boolean;
          canSeeSolutions?: boolean;
          answerPublishState?: AnswerPublishEffectiveState;
          answerPublishMessage?: string;
          exam?: Exam;
        }>(`/api/student/submissions/${encodeURIComponent(subId)}/review`);
        if (cancelled) return;
        const nextAns = Boolean(res.canSeeAnswers);
        const nextSol = Boolean(res.canSeeSolutions);
        if (!nextAns && !nextSol) {
          clearMediaCache();
          setReviewData(null);
          setReviewNotice(res.answerPublishMessage || 'Giáo viên đã thu hồi hoặc tạm ngừng công bố đáp án.');
          loadAssignments();
          if (activeTab === 'history') loadHistory();
          if (activeTab === 'grades') loadGrades();
          return;
        }
        if (reviewData.canSeeSolutions && !nextSol) {
          clearMediaCache();
        }
        setReviewData({ ...res, canSeeSolutions: nextSol });
      } catch {
        // Ignore transient network failures; keep current screen until next check
      }
    };
    const timer = window.setInterval(recheck, 12000);
    const onFocus = () => {
      recheck();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [reviewData?.submission.id, reviewData?.canSeeAnswers, reviewData?.canSeeSolutions, activeTab, loadAssignments, loadHistory, loadGrades]);

  const handleContinueFromHistory = async (assignmentId: string) => {
    let target = assignments.find((a) => a.id === assignmentId);
    if (!target) {
      await loadAssignments();
      setActiveTab('assignments');
      return;
    }
    setActiveTab('assignments');
    await startOrResumeExam(target);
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
    if (q.type === 'short_answer') return ans.shortText !== undefined && ans.shortText.trim() !== '';
    if (q.type === 'essay') {
      return Boolean(
        ans.essayText?.trim() ||
          (ans.attachments && ans.attachments.length > 0) ||
          ans.attachmentDataUrl,
      );
    }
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
  // UNIFIED RETURN TREE (keeps CameraProctorOverlay & <video> continuously mounted across prep -> exam!)
  // =========================================================================
  const totalDurationSec = activeSession ? Math.max(60, (activeSession.assignment.durationMinutes || 45) * 60) : 60;
  const remainRatio = activeSession ? Math.max(0, Math.min(100, (secondsLeft / totalDurationSec) * 100)) : 100;
  const timerToneCls =
    secondsLeft <= 120
      ? 'bg-rose-100 text-rose-700 border border-rose-300 animate-pulse'
      : secondsLeft <= 300
        ? 'bg-amber-100 text-amber-900 border border-amber-300'
        : 'bg-indigo-50 text-indigo-800 border border-indigo-200';
  const progressBarCls =
    secondsLeft <= 120 ? 'bg-rose-500' : secondsLeft <= 300 ? 'bg-amber-500' : 'bg-indigo-600';

  const tabItems: Array<{ key: StudentTab; label: string; icon: React.ReactNode }> = [
    { key: 'assignments', label: 'Giao bài', icon: <ClipboardList className="w-4 h-4 shrink-0" /> },
    { key: 'history', label: 'Lịch sử làm bài', icon: <History className="w-4 h-4 shrink-0" /> },
    { key: 'grades', label: 'Xem điểm', icon: <Award className="w-4 h-4 shrink-0" /> },
  ];

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActiveTab(tabItems[(idx + 1) % tabItems.length].key);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveTab(tabItems[(idx - 1 + tabItems.length) % tabItems.length].key);
    }
  };

  return (
    <>
      {activeSession ? (() => {
        const { exam, assignment } = activeSession;
        const isPdfExam = exam.source === 'pdf' && Boolean(exam.pdfStudentFileId);
        return (
          <div className="min-h-screen flex flex-col bg-[#F5F5FC]">
        <div className="rainbow-top-bar h-1 w-full sticky top-0 z-30" />

        {/* Sticky Exam Top Bar with Always-Visible Duration, Elapsed & Countdown Timer */}
        <header className="sticky top-1 z-20 bg-white border-b border-slate-200 shadow-xs">
          <div className="px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                {assignment.title}
              </div>
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                <span>{session.displayName} · Khối {exam.grade}</span>
                <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-bold text-slate-700 tabular-nums">
                  <Clock className="w-3 h-3 text-indigo-600" />
                  Thời gian làm bài: {assignment.durationMinutes} phút
                </span>
                <span className="font-semibold text-slate-600 tabular-nums">
                  Đã làm: {formatTimer(elapsedSeconds)}
                </span>
                <span>
                  {syncState === 'saving' && '· Đang lưu lên máy chủ...'}
                  {syncState === 'saved' && '· Đã lưu tự động'}
                  {syncState === 'pending_offline' && '· Chờ có mạng để đồng bộ'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
              <div
                className={`inline-flex items-center gap-2 rounded-2xl px-3.5 sm:px-4 py-1.5 sm:py-2 tabular-nums ${timerToneCls}`}
                title={`Thời gian làm bài: ${assignment.durationMinutes} phút · Đã làm: ${formatTimer(elapsedSeconds)}`}
              >
                <Clock className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                <div className="leading-tight">
                  <div className="text-[10px] font-bold uppercase tracking-wide opacity-80">
                    Còn lại / {assignment.durationMinutes}p
                  </div>
                  <div className="font-mono text-base sm:text-lg font-extrabold">
                    {formatTimer(secondsLeft)}
                  </div>
                </div>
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
          </div>
          {/* Thin remaining-time progress strip */}
          <div className="h-1 w-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full transition-all duration-1000 ${progressBarCls}`}
              style={{ width: `${remainRatio}%` }}
            />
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
            Danh sách câu hỏi ({exam.questions.length - unansweredCount}/{exam.questions.length})
          </button>
        </div>

        {/* Main 2-Column Exam Workspace (locked visually if camera interrupted while server also enforces 423!) */}
        <div
          className={`flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 p-4 sm:p-6 max-w-[1680px] w-full mx-auto ${
            cameraExamLocked ? 'pointer-events-none select-none blur-sm opacity-40' : ''
          }`}
        >
          {/* Left Column: Exam Content (PDF.js original student pages OR Manual/AI/Word cards) */}
          <div
            className={`${isPdfExam ? 'lg:col-span-7' : 'lg:col-span-8'} ${
              mobilePane === 'exam' ? 'block' : 'hidden lg:block'
            }`}
          >
            {isPdfExam ? (
              <div className="h-[calc(100vh-170px)] sticky top-[96px]">
                <PdfViewerCanvas fileId={exam.pdfStudentFileId} interactiveRedact={false} />
              </div>
            ) : (
              <div className="space-y-5">
                {exam.sections && exam.sections.length > 0 ? (
                  exam.sections.map((sec) => {
                    const secQuestions = exam.questions.filter((q) => q.sectionKey === sec.key);
                    if (secQuestions.length === 0) return null;
                    return (
                      <div key={sec.key} className="space-y-4">
                        <div className="rounded-2xl bg-gradient-to-r from-[#eef2ff] to-[#ecfeff] border border-indigo-200/70 p-4 space-y-1">
                          <div className="font-extrabold text-sm sm:text-base text-indigo-950">{sec.title}</div>
                          {sec.instructions && (
                            <div className="text-xs text-slate-700 whitespace-pre-wrap">{sec.instructions}</div>
                          )}
                        </div>
                        {secQuestions.map((q) => (
                          <QuestionCardView
                            key={q.id}
                            question={q}
                            mediaMap={exam.mediaMap}
                            tableMap={exam.tableMap}
                            mode="student_taking"
                            canSeeAnswers={false}
                            canSeeSolutions={false}
                            studentAnswer={answers[q.id]}
                            onStudentAnswerChange={(val) => updateAnswer(q.id, val)}
                            onBeforeFilePicker={beginSafeFilePicker}
                            onAfterFilePicker={endSafeFilePicker}
                            flagged={flaggedIds.includes(q.id)}
                            onToggleFlag={() => toggleFlag(q.id)}
                          />
                        ))}
                      </div>
                    );
                  })
                ) : (
                  exam.questions.map((q) => (
                    <QuestionCardView
                      key={q.id}
                      question={q}
                      mediaMap={exam.mediaMap}
                      tableMap={exam.tableMap}
                      mode="student_taking"
                      canSeeAnswers={false}
                      canSeeSolutions={false}
                      studentAnswer={answers[q.id]}
                      onStudentAnswerChange={(val) => updateAnswer(q.id, val)}
                      onBeforeFilePicker={beginSafeFilePicker}
                      onAfterFilePicker={endSafeFilePicker}
                      flagged={flaggedIds.includes(q.id)}
                      onToggleFlag={() => toggleFlag(q.id)}
                    />
                  ))
                )}
              </div>
            )}
          </div>

          {/* Right Column: Answer Sheet & Color-Coded Navigator */}
          <div
            className={`${isPdfExam ? 'lg:col-span-5' : 'lg:col-span-4'} ${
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

                {/* Compact Time Summary inside Answer Sheet */}
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between gap-2 text-xs tabular-nums">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600">
                    <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    Thời lượng: <strong className="text-slate-900">{assignment.durationMinutes} phút</strong>
                  </span>
                  <span className={`font-mono font-extrabold ${secondsLeft <= 120 ? 'text-rose-600' : 'text-indigo-700'}`}>
                    Còn {formatTimer(secondsLeft)}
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
                        {q.sectionKey ? `P.${q.sectionKey} · ` : ''}Câu {q.originalNumber ?? idx + 1}{' '}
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
                      mediaMap={exam.mediaMap}
                      value={answers[q.id]}
                      compact
                      onChange={(val) => updateAnswer(q.id, val)}
                      onBeforeFilePicker={beginSafeFilePicker}
                      onAfterFilePicker={endSafeFilePicker}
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
                <div className="pt-1.5 mt-1.5 border-t border-slate-200 space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Thời gian làm bài quy định:</span>
                    <strong className="text-slate-800 tabular-nums">{assignment.durationMinutes} phút</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Thời gian đã làm:</span>
                    <strong className="text-indigo-700 tabular-nums">{formatDurationVi(elapsedSeconds)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Thời gian còn lại:</span>
                    <strong className={`font-mono tabular-nums ${secondsLeft <= 120 ? 'text-rose-600' : 'text-slate-800'}`}>
                      {formatTimer(secondsLeft)}
                    </strong>
                  </div>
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
      })() : (
    <div className="min-h-screen bg-[#f3f7fd] flex flex-col">
      <div className="rainbow-top-bar h-1 w-full" />
      <header className="bg-white border-b border-slate-100 px-4 sm:px-8 h-[72px] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0" data-icon3d-host="true">
          <div
            data-icon3d="box"
            className="brand-icon-gradient w-10 h-10 rounded-xl flex items-center justify-center text-white text-xl font-bold shrink-0"
          >
            <span>∑</span>
          </div>
          <div className="min-w-0">
            <div className="font-extrabold text-slate-900 leading-tight text-xs sm:text-sm max-w-[260px]">
              HỆ THỐNG QUẢN LÝ LỚP HỌC &amp; ÔN LUYỆN TOÁN THPT
            </div>
            <div className="text-[11px] sm:text-xs font-bold text-[#00a8cc]">
              Cổng Học sinh{session.mode === 'demo' ? ' (Dùng thử)' : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <span className="hidden md:inline text-sm font-bold text-slate-700">{session.displayName}</span>
          <button
            type="button"
            onClick={() => setShowChangePassword(true)}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 sm:px-3.5 py-2 text-xs sm:text-sm font-bold text-indigo-800 cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="hidden sm:inline">Đổi mật khẩu</span>
          </button>
          <button
            type="button"
            onClick={handleLogoutSafe}
            className="rounded-2xl bg-[#f3f5f9] hover:bg-[#e7ebf3] border border-slate-200 px-3 sm:px-4 py-2 text-xs sm:text-sm font-extrabold text-slate-800 cursor-pointer"
          >
            Đăng xuất
          </button>
        </div>
      </header>

      {/* Navigation bar: EXACTLY 3 equal-width tabs (Giao bài, Lịch sử làm bài, Xem điểm) */}
      <nav
        aria-label="Điều hướng Cổng Học sinh"
        className="bg-white border-b border-slate-200/80 shadow-[0_2px_10px_rgba(30,41,59,0.03)]"
      >
        <div
          role="tablist"
          className="max-w-5xl mx-auto px-3 sm:px-8 grid grid-cols-3 gap-1.5 sm:gap-3 py-2"
        >
          {tabItems.map((tab, idx) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                aria-current={active ? 'page' : undefined}
                tabIndex={active ? 0 : -1}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-2 rounded-xl px-1.5 sm:px-4 py-2 sm:py-2.5 text-[11px] sm:text-sm leading-tight text-center font-extrabold transition cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-[#4f46e5] to-[#06b6d4] text-white shadow-sm'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-8 space-y-6">
        {activeTab === 'assignments' && (
          <>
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
                  const showCameraBadge = hasActive
                    ? Boolean(asg.activeCameraRequired)
                    : Boolean(asg.requireCamera && !asg.cameraExempt);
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
                          {showCameraBadge && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 text-[11px] font-extrabold text-indigo-700">
                              <Camera className="w-3.5 h-3.5" />
                              Camera suốt bài
                            </span>
                          )}
                          {asg.requireCamera && asg.cameraExempt && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">
                              Đã miễn trừ camera
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-600 tabular-nums">
                          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 font-extrabold text-indigo-800">
                            <Clock className="w-3.5 h-3.5 text-indigo-600" />
                            Thời gian làm bài: {asg.durationMinutes} phút
                          </span>
                          {hasActive && asg.activeDeadlineAt && (() => {
                            const remSec = Math.max(
                              0,
                              Math.floor(
                                (new Date(asg.activeDeadlineAt).getTime() - (dashboardNowMs + dashboardOffsetMs)) / 1000,
                              ),
                            );
                            return (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2.5 py-0.5 font-extrabold text-amber-900 font-mono">
                                Đang làm · Còn {formatTimer(remSec)}
                              </span>
                            );
                          })()}
                          <span>Hạn nộp: <strong>{formatVnDateTime(asg.closeAt)}</strong></span>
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
                            {asg.latestSubmission.timeSpentSeconds !== null &&
                              asg.latestSubmission.timeSpentSeconds !== undefined && (
                                <span className="text-slate-600">
                                  · Thời gian đã làm: <strong className="text-slate-800">{formatDurationVi(asg.latestSubmission.timeSpentSeconds)}</strong>
                                </span>
                              )}
                            {asg.latestSubmission.pendingEssayGrading ? (
                              <span className="text-amber-700">
                                · Chờ chấm tự luận
                                {asg.latestSubmission.canSeeScore && asg.latestSubmission.autoScore !== null && asg.latestSubmission.autoScore !== undefined
                                  ? ` (Điểm TN tạm tính: ${asg.latestSubmission.autoScore})`
                                  : ''}
                              </span>
                            ) : (
                              asg.latestSubmission.canSeeScore &&
                              asg.latestSubmission.score !== null && (
                                <span className="text-indigo-700">
                                  · Điểm: {asg.latestSubmission.score}/{asg.latestSubmission.maxScore}
                                </span>
                              )
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {asg.latestSubmission && (
                          <div className="flex flex-wrap items-center gap-2">
                            {asg.latestSubmission.canSeeAnswers || asg.latestSubmission.canSeeSolutions ? (
                              <button
                                type="button"
                                onClick={() => openReview(asg.latestSubmission!.id)}
                                className="inline-flex items-center gap-1.5 rounded-2xl bg-blue-600 hover:bg-blue-700 px-4 py-2.5 text-xs font-bold text-white cursor-pointer whitespace-nowrap"
                              >
                                <BookOpen className="w-4 h-4 shrink-0" />
                                {asg.latestSubmission.canSeeSolutions
                                  ? 'Xem đáp án và lời giải'
                                  : 'Xem đáp án'}
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openReview(asg.latestSubmission!.id)}
                                  className="inline-flex items-center gap-1.5 rounded-2xl bg-[#f1f3f9] hover:bg-[#e2e6f0] px-4 py-2.5 text-xs font-bold text-slate-800 cursor-pointer"
                                >
                                  <Eye className="w-4 h-4" />
                                  Xem kết quả
                                </button>
                                <span className="text-[11px] font-semibold text-slate-500">
                                  {asg.latestSubmission.answerPublishMessage || 'Giáo viên chưa công bố đáp án'}
                                </span>
                              </>
                            )}
                          </div>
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
          </>
        )}

        {activeTab === 'history' && (
          <div className="space-y-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">Lịch sử làm bài</h1>
              <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
              <p className="text-sm text-slate-500 mt-2">
                Tất cả các lượt làm bài của <strong>{session.displayName}</strong> theo múi giờ Việt Nam.
              </p>
            </div>
            <StudentHistoryTab
              items={historyItems}
              loading={historyLoading}
              error={historyError}
              onRefresh={loadHistory}
              onOpenDetail={(it) => openReview(it.submissionId)}
              onContinueAttempt={handleContinueFromHistory}
              formatDurationVi={formatDurationVi}
            />
          </div>
        )}

        {activeTab === 'grades' && (
          <div className="space-y-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">Xem điểm</h1>
              <div className="mt-2 h-1 w-16 rounded-full bg-gradient-to-r from-[#6366f1] to-[#06b6d4]" />
              <p className="text-sm text-slate-500 mt-2">
                Chỉ hiển thị điểm đã được giáo viên công bố cho tài khoản <strong>{session.username}</strong>.
              </p>
            </div>
            <StudentGradesTab
              items={gradesItems}
              loading={gradesLoading}
              error={gradesError}
              onRefresh={loadGrades}
              onOpenDetail={(it) => openReview(it.submissionId)}
            />
          </div>
        )}
      </main>
      <FounderFooter />

      {/* Revocation / suspension toast if teacher closes review while student was viewing */}
      {reviewNotice && (
        <div className="fixed bottom-4 right-4 z-[80] max-w-md rounded-2xl bg-amber-50 border-2 border-amber-400 shadow-xl p-4 flex items-start gap-2.5 text-xs sm:text-sm text-amber-950">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <div className="font-extrabold">Đã đóng màn hình xem đáp án</div>
            <p className="mt-0.5">{reviewNotice}</p>
          </div>
          <button
            type="button"
            onClick={() => setReviewNotice('')}
            className="p-1 rounded-lg hover:bg-amber-100 text-amber-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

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
                {confirmStartAsg.requireCamera && !confirmStartAsg.cameraExempt && (
                  <p className="text-indigo-900 font-semibold">
                    <strong>4. Giám sát camera:</strong> Đợt kiểm tra này yêu cầu giữ camera bật suốt lượt thi và lưu 01 ảnh xác nhận đầu bài (không thu âm, không lưu video). Bước tiếp theo sẽ hướng dẫn em mở camera.
                  </p>
                )}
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
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-[26px] bg-white shadow-2xl overflow-hidden">
            <div className="rainbow-top-bar h-1 w-full shrink-0" />
            <div className="p-6 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-xl font-extrabold text-slate-900 flex flex-wrap items-center gap-2">
                  <span>Kết quả: {reviewData.assignmentTitle}</span>
                  {reviewData.examCode && (
                    <span className="inline-flex rounded-lg bg-indigo-100 px-2 py-0.5 text-xs font-bold text-indigo-800">
                      Mã đề {reviewData.examCode}
                    </span>
                  )}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    Nộp lúc: {formatVnDateTime(reviewData.submission.submittedAt)} ·{' '}
                    {reasonLabel(reviewData.submission.submitReason)}
                  </span>
                  {(() => {
                    const spentSec =
                      reviewData.submission.startedAt && reviewData.submission.submittedAt
                        ? Math.max(
                            0,
                            Math.round(
                              (new Date(reviewData.submission.submittedAt).getTime() -
                                new Date(reviewData.submission.startedAt).getTime()) /
                                1000,
                            ),
                          )
                        : null;
                    return (
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 font-bold text-indigo-800 tabular-nums">
                        <Clock className="w-3 h-3 text-indigo-600" />
                        {spentSec !== null
                          ? `Thời gian làm bài: ${formatDurationVi(spentSec)}${reviewData.durationMinutes ? ` / ${reviewData.durationMinutes} phút` : ''}`
                          : reviewData.durationMinutes
                            ? `Thời gian làm bài: ${reviewData.durationMinutes} phút`
                            : ''}
                      </span>
                    );
                  })()}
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
              {reviewData.submission.pendingEssayGrading ? (
                <div className="rounded-2xl bg-amber-50 border border-amber-200 p-5 text-center space-y-1.5">
                  <div className="inline-flex rounded-full bg-amber-200/70 px-3 py-1 text-xs font-extrabold uppercase text-amber-900">
                    Chờ chấm tự luận
                  </div>
                  {reviewData.canSeeScore && reviewData.submission.autoScore !== null && (
                    <div className="text-lg font-extrabold text-indigo-800 pt-1 tabular-nums">
                      Điểm trắc nghiệm tạm tính: {reviewData.submission.autoScore}
                    </div>
                  )}
                  <p className="text-xs text-amber-900">
                    Phần tự luận đang chờ giáo viên chấm điểm và xác nhận. Tổng điểm cuối cùng sẽ hiển thị sau khi giáo viên hoàn tất chấm tự luận.
                  </p>
                </div>
              ) : reviewData.canSeeScore && reviewData.submission.totalScore !== null ? (
                <div className="rounded-2xl bg-indigo-50 border border-indigo-200 p-5 text-center space-y-1">
                  <div className="text-xs font-bold uppercase text-indigo-700">Điểm bài làm của em</div>
                  <div className="text-4xl font-extrabold text-[#3b4cca] mt-1 tabular-nums">
                    {reviewData.submission.totalScore} / {reviewData.submission.maxScore}
                  </div>
                  {reviewData.submission.essayScore !== null && (
                    <div className="text-xs font-semibold text-slate-600 tabular-nums">
                      Trắc nghiệm: <strong>{reviewData.submission.autoScore}</strong> · Tự luận:{' '}
                      <strong>{reviewData.submission.essayScore}</strong>
                    </div>
                  )}
                  {reviewData.submission.teacherFeedback && (
                    <p className="mt-2 text-sm text-slate-700">
                      Nhận xét của thầy: {reviewData.submission.teacherFeedback}
                    </p>
                  )}
                  {reviewData.sectionScores && reviewData.sectionScores.length > 0 && (
                    <div className="flex flex-wrap justify-center gap-2 pt-3 tabular-nums">
                      {reviewData.sectionScores.map((sec) => (
                        <span
                          key={sec.part}
                          className="rounded-xl bg-white border border-indigo-200 px-3 py-1.5 text-xs font-bold text-indigo-900"
                        >
                          {sec.label}: {sec.pending ? 'Chờ chấm' : `${sec.score} / ${sec.maxScore}`}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-600 text-center">
                  Bài làm của em đã được máy chủ ghi nhận thành công. Điểm sẽ hiển thị theo thời điểm giáo viên quy định.
                </div>
              )}

              {(reviewData.canSeeAnswers || reviewData.canSeeSolutions) && reviewData.exam ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-extrabold text-sm text-slate-900">
                      {reviewData.canSeeAnswers && reviewData.canSeeSolutions
                        ? 'Đáp án và lời giải chi tiết'
                        : reviewData.canSeeAnswers
                          ? 'Chỉ đáp án (chưa công bố lời giải)'
                          : 'Lời giải chi tiết'}
                    </h4>
                    {reviewData.attemptNumber !== undefined && (
                      <span className="text-xs font-semibold text-slate-500">
                        Lần nộp #{reviewData.attemptNumber}
                      </span>
                    )}
                  </div>
                  {reviewData.exam.questions.map((q) => (
                    <QuestionCardView
                      key={`rev_${q.id}`}
                      question={q}
                      mediaMap={reviewData.exam?.mediaMap}
                      tableMap={reviewData.exam?.tableMap}
                      mode="student_result"
                      canSeeScore={reviewData.canSeeScore}
                      canSeeAnswers={reviewData.canSeeAnswers}
                      canSeeSolutions={reviewData.canSeeSolutions}
                      studentAnswer={reviewData.submission.answers[q.id]}
                      studentQuestionScore={reviewData.submission.questionScores?.[q.id]}
                    />
                  ))}
                </div>
              ) : (
                <>
                  <div className="rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 text-xs sm:text-sm text-slate-600 text-center">
                    {reviewData.answerPublishMessage || 'Giáo viên chưa công bố đáp án.'}
                  </div>
                  {(() => {
                  const submittedEssays = Object.entries(reviewData.submission.answers || {}).filter(
                    ([, ans]) =>
                      Boolean(ans?.essayText?.trim()) || (ans?.attachments && ans.attachments.length > 0),
                  );
                  if (submittedEssays.length === 0) return null;
                  return (
                    <div className="space-y-3">
                      <h4 className="font-extrabold text-sm text-slate-900">
                        Bài tự luận &amp; ảnh bài làm em đã nộp
                      </h4>
                      {submittedEssays.map(([qId, ans], idx) => {
                        const matchedQ = reviewData.exam?.questions.find((q) => q.id === qId);
                        const qTitle = matchedQ
                          ? `${matchedQ.labelPrefix || 'Câu'} ${matchedQ.originalNumber ?? matchedQ.number}`
                          : `Câu tự luận ${idx + 1}`;
                        return (
                          <div
                            key={qId}
                            className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-sm"
                          >
                            <div className="font-extrabold text-indigo-800">{qTitle}</div>
                            {ans.essayText?.trim() && (
                              <div className="whitespace-pre-wrap text-slate-800">
                                <RichMathContent text={ans.essayText} enableLightbox />
                              </div>
                            )}
                            {ans.attachments && ans.attachments.length > 0 && (
                              <div className="flex flex-wrap gap-2 pt-1">
                                {ans.attachments.map((att) => {
                                  const u = getCachedMediaUrl(att.mediaId);
                                  return u ? (
                                    <button
                                      key={att.mediaId}
                                      type="button"
                                      onClick={() => setReviewLightbox({ url: u, name: att.filename })}
                                      className="rounded-xl border border-slate-200 bg-white overflow-hidden hover:border-indigo-400 transition cursor-pointer"
                                      title="Bấm để xem ảnh lớn"
                                    >
                                      <img src={u} alt={att.filename} className="max-h-36 object-contain" />
                                    </button>
                                  ) : (
                                    <span key={att.mediaId} className="text-xs text-slate-500">
                                      {att.filename}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {reviewLightbox && (
        <div
          className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setReviewLightbox(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] bg-white rounded-2xl p-3 shadow-2xl flex flex-col gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-1">
              <span className="text-xs font-bold text-slate-700 truncate">{reviewLightbox.name}</span>
              <button
                type="button"
                onClick={() => setReviewLightbox(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={reviewLightbox.url}
              alt={reviewLightbox.name}
              className="max-h-[80vh] max-w-full object-contain rounded-xl"
            />
          </div>
        </div>
      )}
    </div>
      )}

      {/* Self-service Change Password Modal */}
      <ChangePasswordModal
        open={showChangePassword}
        onClose={() => setShowChangePassword(false)}
        onSuccessRelogin={handleLogoutSafe}
      />

      {/* Persistent Camera Proctor Overlay (SINGLE <video> element across prep -> review -> exam -> interrupted!) */}
      <CameraProctorOverlay
        phase={camera.phase}
        liveState={camera.liveState}
        errorMsg={camera.errorMsg}
        countdown={camera.countdown}
        snapshotDataUrl={camera.snapshotDataUrl}
        consentChecked={camera.consentChecked}
        onConsentChange={camera.setConsentChecked}
        isResumeFlow={camera.isResumeFlow}
        hasExistingSnapshot={camera.hasExistingSnapshot}
        minimized={camera.minimized}
        onToggleMinimized={() => camera.setMinimized((v) => !v)}
        showSupport={camera.showSupport}
        onToggleSupport={() => camera.setShowSupport((v) => !v)}
        retentionDays={
          cameraTargetAsg?.cameraRetentionDays ||
          activeSession?.assignment.cameraRetentionDays ||
          30
        }
        supportContact={
          cameraTargetAsg?.cameraSupportContact ||
          activeSession?.assignment.cameraSupportContact ||
          ''
        }
        assignmentTitle={
          cameraTargetAsg?.title ||
          activeSession?.assignment.title ||
          'Bài kiểm tra có giám sát'
        }
        bindVideoRef={camera.bindVideoRef}
        onOpenCamera={() => camera.openCamera({ isReconnect: false })}
        onStartCountdown={camera.startCountdownAndCapture}
        onRetake={camera.retakeSnapshot}
        onConfirmStart={() => {
          const target = cameraTargetAsg;
          if (target) startOrResumeExam(target, true);
        }}
        onCancel={() => {
          camera.stopCamera();
          setCameraTargetAsg(null);
        }}
        onReconnect={() => camera.openCamera({ isReconnect: true })}
        onSubmitDuringInterruption={() => {
          camera.stopCamera();
          setCameraExamLocked(false);
          submitExam('manual');
        }}
        startingBusy={cameraStartingBusy}
      />
    </>
  );
};

interface QuestionAnswerControlProps {
  question: Question;
  mediaMap?: Record<string, ExamMediaItem>;
  value?: SubmissionAnswerValue;
  compact?: boolean;
  onChange: (val: SubmissionAnswerValue) => void;
  onBeforeFilePicker?: () => void;
  onAfterFilePicker?: () => void;
}

const QuestionAnswerControl: React.FC<QuestionAnswerControlProps> = ({
  question,
  mediaMap,
  value,
  compact = false,
  onChange,
  onBeforeFilePicker,
  onAfterFilePicker,
}) => {
  const [showMathBar, setShowMathBar] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoErr, setPhotoErr] = useState('');
  const [photoDragOver, setPhotoDragOver] = useState(false);
  const [previewLightbox, setPreviewLightbox] = useState<{ url: string; name: string } | null>(null);
  const [, setCacheTick] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const unsub = subscribeMediaCache(() => setCacheTick((n) => n + 1));
    const attIds = (value?.attachments || []).map((a) => a.mediaId).filter(Boolean);
    if (attIds.length > 0) preloadMediaIds(attIds);
    return unsub;
  }, [(value?.attachments || []).map((a) => a.mediaId).join(',')]);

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
              {!compact && (
                <div className="min-w-0 flex-1">
                  <RichMathContent text={opt.text} mediaMap={mediaMap} enableLightbox />
                </div>
              )}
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
                {!compact && <RichMathContent text={sub.text} mediaMap={mediaMap} enableLightbox />}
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
          value={value?.shortText ?? ''}
          onChange={(e) => onChange({ ...value, shortText: e.target.value })}
          placeholder="Nhập đáp số (ví dụ: 0, 2,5 hoặc -1,5)..."
          className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-sm font-bold text-slate-900 focus:outline-none focus:border-indigo-500"
        />
      </div>
    );
  }

  // Phần IV: Essay question (with essay sub-items a/b/c display, math keyboard, and safe photo attachment!)
  const attachments: StudentAttachmentRef[] = value?.attachments || [];

  const insertMath = (tex: string) => {
    const el = textareaRef.current;
    const cur = value?.essayText || '';
    if (!el) {
      onChange({ ...value, essayText: `${cur} ${tex}`.trim() });
      return;
    }
    const start = el.selectionStart ?? cur.length;
    const end = el.selectionEnd ?? cur.length;
    const updated = `${cur.slice(0, start)}${tex}${cur.slice(end)}`;
    onChange({ ...value, essayText: updated });
    setTimeout(() => {
      el.focus();
      const pos = start + tex.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  const uploadEssayFiles = async (fileList: File[]) => {
    const imgFiles = fileList.filter((f) => !f.type || f.type.startsWith('image/'));
    if (imgFiles.length === 0) {
      setPhotoErr('Vui lòng chọn tệp hình ảnh (PNG, JPG/JPEG hoặc WebP).');
      return;
    }
    setPhotoErr('');
    setUploadingPhoto(true);
    try {
      const added: StudentAttachmentRef[] = [];
      for (const file of imgFiles) {
        const res = await uploadStudentImageFile(file);
        added.push({ mediaId: res.mediaId, filename: res.filename, mimeType: res.mimeType });
      }
      onChange({
        ...value,
        attachments: [...attachments, ...added],
      });
    } catch (err) {
      setPhotoErr(err instanceof Error ? err.message : 'Tải ảnh bài làm thất bại.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    onAfterFilePicker?.();
    if (!files || files.length === 0) return;
    await uploadEssayFiles(Array.from(files));
    e.target.value = '';
  };

  const handleEssayPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const pastedImgs = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (pastedImgs.length > 0) {
      e.preventDefault();
      await uploadEssayFiles(pastedImgs);
    }
  };

  return (
    <div className="space-y-2.5">
      {!compact && question.essaySubItems && question.essaySubItems.length > 0 && (
        <div className="space-y-1.5 pl-3 border-l-2 border-indigo-200">
          {question.essaySubItems.map((es) => (
            <div key={es.key} className="text-sm text-slate-800">
              <strong className="text-indigo-700 mr-1.5">{es.key})</strong>
              <RichMathContent text={es.text} mediaMap={mediaMap} enableLightbox />
            </div>
          ))}
        </div>
      )}

      {/* Always show student essay image upload controls (including PDF exams & right-hand Answer Sheet!) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {!compact && (
          <button
            type="button"
            onClick={() => setShowMathBar((v) => !v)}
            className="inline-flex items-center gap-1 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 px-3 py-1.5 text-xs font-bold text-indigo-800 cursor-pointer"
          >
            <Keyboard className="w-3.5 h-3.5" />
            {showMathBar ? 'Ẩn bàn phím Toán' : 'Bàn phím Toán'}
          </button>
        )}

        <label
          onClick={() => onBeforeFilePicker?.()}
          className={`inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow-xs cursor-pointer transition ${
            uploadingPhoto ? 'opacity-60 pointer-events-none' : ''
          }`}
        >
          {uploadingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImagePlus className="w-3.5 h-3.5" />}
          <span>{uploadingPhoto ? 'Đang tải ảnh...' : 'Tải ảnh bài làm'}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/*"
            multiple
            className="hidden"
            onChange={handlePhotoSelect}
          />
        </label>

        <label
          onClick={() => onBeforeFilePicker?.()}
          className={`inline-flex items-center gap-1 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 px-2.5 py-1.5 text-xs font-bold text-cyan-800 cursor-pointer transition ${
            uploadingPhoto ? 'opacity-60 pointer-events-none' : ''
          }`}
        >
          <Camera className="w-3.5 h-3.5" />
          <span>Chụp ảnh</span>
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handlePhotoSelect}
          />
        </label>

        {attachments.length > 0 && (
          <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-extrabold text-emerald-700">
            {attachments.length} ảnh
          </span>
        )}
      </div>

      {showMathBar && !compact && (
        <div className="flex flex-wrap gap-1.5 rounded-xl bg-slate-50 border border-slate-200 p-2">
          {STUDENT_MATH_SNIPPETS.map((s) => (
            <button
              key={s.label}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertMath(s.tex)}
              className="rounded-lg bg-white hover:bg-indigo-50 border border-slate-200 px-2 py-1 text-xs font-bold text-slate-800 cursor-pointer"
            >
              {s.label}
            </button>
          ))}
        </div>
      )}

      <textarea
        ref={textareaRef}
        rows={compact ? 3 : 5}
        value={value?.essayText || ''}
        onChange={(e) => onChange({ ...value, essayText: e.target.value })}
        onPaste={handleEssayPaste}
        placeholder="Trình bày lời giải tự luận hoặc tải / dán ảnh (Ctrl+V) chụp bài làm..."
        className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm focus:outline-none focus:border-indigo-500"
      />

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setPhotoDragOver(true);
        }}
        onDragLeave={() => setPhotoDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setPhotoDragOver(false);
          const dropped = Array.from(e.dataTransfer.files || []);
          if (dropped.length > 0) uploadEssayFiles(dropped);
        }}
        className={`rounded-xl border border-dashed px-3 py-2 text-[11px] transition flex items-center gap-1.5 ${
          photoDragOver
            ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
            : 'border-emerald-200 bg-emerald-50/35 text-slate-600'
        }`}
      >
        <ImagePlus className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span>Kéo thả ảnh vào đây, dán Ctrl+V hoặc bấm “Tải ảnh bài làm” (PNG, JPG, WebP · hỗ trợ nhiều ảnh).</span>
      </div>

      {photoErr && (
        <div className="text-xs font-semibold text-rose-700">{photoErr}</div>
      )}

      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {attachments.map((att) => {
            const url = getCachedMediaUrl(att.mediaId);
            return (
              <div
                key={att.mediaId}
                className="relative rounded-xl border border-emerald-200 bg-white p-1.5 flex items-center gap-2"
              >
                {url ? (
                  <button
                    type="button"
                    onClick={() => setPreviewLightbox({ url, name: att.filename })}
                    className="relative group rounded-lg overflow-hidden cursor-pointer shrink-0"
                    title="Bấm để phóng to ảnh"
                  >
                    <img src={url} alt={att.filename} className="w-14 h-14 object-cover" />
                    <span className="absolute inset-0 bg-slate-900/35 opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-white">
                      <ZoomIn className="w-3.5 h-3.5" />
                    </span>
                  </button>
                ) : (
                  <div className="w-14 h-14 rounded-lg bg-slate-100 flex items-center justify-center text-[10px] text-slate-500">
                    Đang tải...
                  </div>
                )}
                <div className="text-[11px] max-w-[110px] truncate font-semibold text-slate-700">
                  {att.filename}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...value,
                      attachments: attachments.filter((x) => x.mediaId !== att.mediaId),
                    })
                  }
                  className="p-1 rounded-lg text-rose-600 hover:bg-rose-100 cursor-pointer"
                  title="Gỡ ảnh bài làm"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {previewLightbox && (
        <div
          className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewLightbox(null)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] bg-white rounded-2xl p-3 shadow-2xl flex flex-col gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-1">
              <span className="text-xs font-bold text-slate-700 truncate">{previewLightbox.name}</span>
              <button
                type="button"
                onClick={() => setPreviewLightbox(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewLightbox.url}
              alt={previewLightbox.name}
              className="max-h-[80vh] max-w-full object-contain rounded-xl"
            />
          </div>
        </div>
      )}
    </div>
  );
};
