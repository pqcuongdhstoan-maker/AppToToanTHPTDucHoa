import type {
  AnswerPublishAuditAction,
  AnswerPublishAuditEntry,
  AnswerPublishConfig,
  AnswerPublishContentMode,
  AnswerPublishEffectiveState,
  AnswerPublishSummary,
  AnswerPublishTimingMode,
  Assignment,
  Classroom,
  Exam,
  Question,
  Submission,
} from '../src/types.ts';

export const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';

export interface AssignmentEligibilityResult {
  eligible: boolean;
  assignmentClosed: boolean;
  closeAtKnown: boolean;
  activeAttemptCount: number;
  studentsWithRemainingAttempts: number;
  submittedStudentCount: number;
  totalRecipients: number;
  reasons: string[];
}

export interface StudentAnswerAccessResult {
  canSeeScore: boolean;
  canSeeAnswers: boolean;
  canSeeSolutions: boolean;
  effectiveState: AnswerPublishEffectiveState;
  configured: boolean;
  publishMessage: string;
}

export interface QuestionIssueLocation {
  questionId: string;
  label: string;
  sectionKey?: string;
  type: Question['type'];
  detail: string;
}

export interface ExamAnswerReadinessReport {
  hasSnapshot: boolean;
  source: Exam['source'] | null;
  totalQuestions: number;
  approvedAnswerCount: number;
  solutionCount: number;
  missingAnswerItems: QuestionIssueLocation[];
  unapprovedItems: QuestionIssueLocation[];
  missingSolutionItems: QuestionIssueLocation[];
  blockingReasons: string[];
  canPublishAnswersOnly: boolean;
  canPublishFull: boolean;
}

export interface ConcurrentAssignmentWarning {
  id: string;
  title: string;
  classNames: string[];
  individualCount: number;
  closeAt: string;
  recipientCount: number;
}

/**
 * Formats a Date/ISO timestamp as `YYYY-MM-DDTHH:mm` in Vietnam time (`Asia/Ho_Chi_Minh`).
 */
export function formatVietnamDateTimeInput(isoOrDate: string | Date | undefined): string {
  if (!isoOrDate) return '';
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: VN_TIME_ZONE,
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

/**
 * Parses a datetime string strictly in `Asia/Ho_Chi_Minh` (+07:00) if no explicit timezone offset is provided.
 * Never depends on the host OS or browser timezone.
 */
export function parseVietnamDateTimeToIso(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const naiveMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (naiveMatch) {
    const [, y, m, d, hh, mm, ss] = naiveMatch;
    const withOffset = `${y}-${m}-${d}T${hh}:${mm}:${ss || '00'}+07:00`;
    const parsed = new Date(withOffset);
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString();
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function isAssignmentClosed(assignment: Assignment, nowMs: number = Date.now()): boolean {
  if (assignment.closedManually) return true;
  if (!assignment.closeAt) return false;
  const closeMs = new Date(assignment.closeAt).getTime();
  if (!Number.isFinite(closeMs)) return false;
  return nowMs >= closeMs;
}

export function isSubmissionEffectivelyActive(
  sub: Submission,
  assignment: Assignment,
  nowMs: number = Date.now(),
): boolean {
  if (sub.status !== 'in_progress') return false;
  if (assignment.closedManually) return false;
  const deadlineMs = new Date(sub.deadlineAt).getTime();
  if (Number.isFinite(deadlineMs) && nowMs >= deadlineMs) return false;
  return true;
}

/**
 * Evaluates whether an entire assignment is safely closed & eligible for answer/solution publishing.
 * Keeps answers hidden for the ENTIRE assignment whenever ANY student can still start or finish an attempt.
 */
export function evaluateAssignmentEligibility(
  assignment: Assignment,
  allAsgSubmissions: Submission[],
  nowMs: number = Date.now(),
): AssignmentEligibilityResult {
  const recipients = Array.from(new Set(assignment.recipientIds || []));
  const closeMs = assignment.closeAt ? new Date(assignment.closeAt).getTime() : NaN;
  const closeAtKnown = Number.isFinite(closeMs);
  const closed = Boolean(assignment.closedManually) || (closeAtKnown && nowMs >= closeMs);

  const submittedByStudent = new Map<string, number>();
  const activeStudents = new Set<string>();

  for (const sub of allAsgSubmissions) {
    if (sub.assignmentId !== assignment.id) continue;
    if (sub.status === 'submitted') {
      submittedByStudent.set(sub.studentId, (submittedByStudent.get(sub.studentId) || 0) + 1);
    } else if (isSubmissionEffectivelyActive(sub, assignment, nowMs)) {
      activeStudents.add(sub.studentId);
    }
  }

  const submittedStudentCount = recipients.filter((sid) => (submittedByStudent.get(sid) || 0) > 0).length;
  const activeAttemptCount = activeStudents.size;
  const maxAttempts = Math.max(1, Number(assignment.maxAttempts) || 1);
  const studentsWithRemainingAttempts = closed
    ? 0
    : recipients.filter((sid) => (submittedByStudent.get(sid) || 0) < maxAttempts).length;

  const reasons: string[] = [];
  if (!closed) {
    if (closeAtKnown) {
      reasons.push('Đợt giao bài chưa đóng (chưa đến hạn đóng hoặc giáo viên chưa đóng bài).');
    } else {
      reasons.push('Đợt giao bài chưa có hạn đóng và chưa được giáo viên đóng thủ công.');
    }
  }
  if (activeAttemptCount > 0) {
    reasons.push(`Vẫn còn ${activeAttemptCount} học sinh đang làm bài chưa kết thúc.`);
  }
  if (!closed && studentsWithRemainingAttempts > 0) {
    reasons.push(`Vẫn còn ${studentsWithRemainingAttempts} học sinh được phép làm tiếp hoặc chưa nộp.`);
  }

  return {
    eligible: closed && activeAttemptCount === 0,
    assignmentClosed: closed,
    closeAtKnown,
    activeAttemptCount,
    studentsWithRemainingAttempts,
    submittedStudentCount,
    totalRecipients: recipients.length,
    reasons,
  };
}

/**
 * Computes real-time effective publish state from persisted `assignment.answerPublish` using server clock only.
 * Never trusts client clock and never bulk-publishes legacy assignments lacking `answerPublish`.
 */
export function buildAnswerPublishSummary(
  assignment: Assignment,
  allAsgSubmissions: Submission[],
  nowMs: number = Date.now(),
): AnswerPublishSummary {
  const elig = evaluateAssignmentEligibility(assignment, allAsgSubmissions, nowMs);
  const cfg = assignment.answerPublish;

  if (!cfg) {
    return {
      configured: false,
      effectiveState: 'unpublished',
      status: 'unpublished',
      contentMode: 'answers_and_solutions',
      timingMode: 'after_close',
      waitingReasons: elig.eligible ? [] : elig.reasons,
      eligible: elig.eligible,
      assignmentClosed: elig.assignmentClosed,
      activeAttemptCount: elig.activeAttemptCount,
      studentsWithRemainingAttempts: elig.studentsWithRemainingAttempts,
      submittedStudentCount: elig.submittedStudentCount,
      totalRecipients: elig.totalRecipients,
      version: 0,
      legacyAnswerPolicy: assignment.showAnswerPolicy,
      legacySolutionPolicy: assignment.showSolutionPolicy ?? assignment.showAnswerPolicy,
    };
  }

  let effectiveState: AnswerPublishEffectiveState = 'unpublished';
  const waitingReasons: string[] = [];

  if (cfg.status === 'unpublished') {
    effectiveState = 'unpublished';
  } else if (cfg.status === 'revoked') {
    effectiveState = 'revoked';
  } else if (cfg.status === 'suspended') {
    effectiveState = 'suspended';
    if (cfg.suspendedReason) waitingReasons.push(cfg.suspendedReason);
  } else if (cfg.status === 'published') {
    if (elig.eligible) {
      effectiveState = 'published';
    } else {
      effectiveState = 'waiting_eligibility';
      waitingReasons.push(...elig.reasons);
    }
  } else if (cfg.status === 'scheduled') {
    if (cfg.timingMode === 'after_close') {
      if (elig.eligible) {
        effectiveState = 'published';
      } else {
        effectiveState = 'waiting_eligibility';
        waitingReasons.push(...elig.reasons);
      }
    } else if (cfg.timingMode === 'scheduled') {
      const schedMs = cfg.scheduledAt ? new Date(cfg.scheduledAt).getTime() : NaN;
      if (!Number.isFinite(schedMs)) {
        effectiveState = 'waiting_eligibility';
        waitingReasons.push('Mốc hẹn công bố không hợp lệ.');
      } else if (nowMs < schedMs) {
        effectiveState = 'scheduled';
      } else if (elig.eligible) {
        effectiveState = 'published';
      } else {
        effectiveState = 'waiting_eligibility';
        waitingReasons.push('Đã đến giờ hẹn nhưng đợt giao bài chưa đủ điều kiện mở đáp án.');
        waitingReasons.push(...elig.reasons);
      }
    } else {
      // Fallback for malformed config: never leak early
      effectiveState = elig.eligible ? 'published' : 'waiting_eligibility';
      if (!elig.eligible) waitingReasons.push(...elig.reasons);
    }
  }

  return {
    configured: true,
    effectiveState,
    status: cfg.status,
    contentMode: cfg.contentMode,
    timingMode: cfg.timingMode,
    scheduledAt: cfg.scheduledAt,
    publishedAt: cfg.publishedAt,
    revokedAt: cfg.revokedAt,
    suspendedReason: cfg.suspendedReason,
    waitingReasons,
    eligible: elig.eligible,
    assignmentClosed: elig.assignmentClosed,
    activeAttemptCount: elig.activeAttemptCount,
    studentsWithRemainingAttempts: elig.studentsWithRemainingAttempts,
    submittedStudentCount: elig.submittedStudentCount,
    totalRecipients: elig.totalRecipients,
    version: cfg.version,
    legacyAnswerPolicy: assignment.showAnswerPolicy,
    legacySolutionPolicy: assignment.showSolutionPolicy ?? assignment.showAnswerPolicy,
  };
}

/**
 * Single source of truth for student score/answer/solution access.
 * - Score visibility strictly follows `showScorePolicy` (never auto-unlocked by answer publishing!).
 * - When `assignment.answerPublish` is configured, it strictly governs answer & solution access.
 * - For legacy assignments without `answerPublish`, existing policies remain intact to preserve valid prior grants.
 */
export function resolveStudentAnswerAccess(
  assignment: Assignment,
  submission: Submission,
  allAsgSubmissions?: Submission[],
  nowMs: number = Date.now(),
): StudentAnswerAccessResult {
  const isSubmitted = submission.status === 'submitted';
  const isRecipient = (assignment.recipientIds || []).includes(submission.studentId);

  let canSeeScore = false;
  if (isSubmitted) {
    if (assignment.showScorePolicy === 'after_submit') {
      canSeeScore = true;
    } else if (assignment.showScorePolicy === 'after_close') {
      canSeeScore = isAssignmentClosed(assignment, nowMs);
    } else {
      canSeeScore = Boolean(submission.publishedToParent);
    }
  }

  const cfg = assignment.answerPublish;
  if (cfg) {
    const subs = allAsgSubmissions || [];
    const summary = buildAnswerPublishSummary(assignment, subs, nowMs);
    const studentHasActive = subs.some(
      (s) =>
        s.assignmentId === assignment.id &&
        s.studentId === submission.studentId &&
        isSubmissionEffectivelyActive(s, assignment, nowMs),
    );

    if (!isSubmitted || !isRecipient || studentHasActive) {
      return {
        canSeeScore,
        canSeeAnswers: false,
        canSeeSolutions: false,
        effectiveState: summary.effectiveState,
        configured: true,
        publishMessage: studentHasActive
          ? 'Em đang có lượt làm bài chưa kết thúc nên chưa thể xem đáp án.'
          : 'Giáo viên chưa công bố đáp án cho bài làm này.',
      };
    }

    if (summary.effectiveState === 'published') {
      const canSeeSolutions = cfg.contentMode === 'answers_and_solutions';
      return {
        canSeeScore,
        canSeeAnswers: true,
        canSeeSolutions,
        effectiveState: 'published',
        configured: true,
        publishMessage: canSeeSolutions
          ? 'Giáo viên đã công bố đáp án và lời giải chi tiết.'
          : 'Giáo viên đã công bố đáp án (chưa công bố lời giải).',
      };
    }

    const msgMap: Record<AnswerPublishEffectiveState, string> = {
      unpublished: 'Giáo viên chưa công bố đáp án.',
      scheduled: 'Giáo viên đã hẹn giờ công bố đáp án.',
      waiting_eligibility: 'Đang chờ đợt giao bài kết thúc hoàn toàn để mở đáp án.',
      revoked: 'Giáo viên đã thu hồi công bố đáp án.',
      suspended: 'Công bố đáp án đang tạm ngừng do đợt giao bài được mở lại hoặc gia hạn.',
      published: 'Giáo viên đã công bố đáp án.',
    };
    return {
      canSeeScore,
      canSeeAnswers: false,
      canSeeSolutions: false,
      effectiveState: summary.effectiveState,
      configured: true,
      publishMessage: msgMap[summary.effectiveState],
    };
  }

  // Legacy fallback for assignments created before `answerPublish` existed
  let canSeeAnswers = false;
  let canSeeSolutions = false;
  if (isSubmitted && isRecipient) {
    const ansPol = assignment.showAnswerPolicy;
    if (ansPol === 'after_submit') canSeeAnswers = true;
    else if (ansPol === 'after_close') canSeeAnswers = isAssignmentClosed(assignment, nowMs);
    else if (ansPol === 'teacher_publish') canSeeAnswers = Boolean(submission.publishedToParent);

    const solPol = assignment.showSolutionPolicy ?? assignment.showAnswerPolicy;
    if (solPol === 'after_submit') canSeeSolutions = true;
    else if (solPol === 'after_close') canSeeSolutions = isAssignmentClosed(assignment, nowMs);
    else if (solPol === 'teacher_publish') canSeeSolutions = Boolean(submission.publishedToParent);
  }

  return {
    canSeeScore,
    canSeeAnswers,
    canSeeSolutions,
    effectiveState: 'unpublished',
    configured: false,
    publishMessage:
      canSeeAnswers || canSeeSolutions
        ? canSeeSolutions
          ? 'Đáp án và lời giải hiển thị theo cấu hình đợt giao.'
          : 'Đáp án hiển thị theo cấu hình đợt giao.'
        : 'Giáo viên chưa công bố đáp án.',
  };
}

function questionDisplayLabel(q: Question): string {
  const sec = q.sectionKey ? `Phần ${q.sectionKey} – ` : '';
  const num = q.originalNumber ?? q.number;
  return `${sec}${q.labelPrefix || 'Câu'} ${num}`;
}

/**
 * Inspects the exact assigned `examSnapshot` (never re-indexing edited bank exams)
 * to report missing answers, unapproved answers, and missing solutions BEFORE publishing.
 */
export function analyzeExamAnswerReadiness(
  assignment: Assignment,
  exam: Exam | undefined,
): ExamAnswerReadinessReport {
  const hasSnapshot = Boolean(assignment.examSnapshot);
  if (!exam) {
    return {
      hasSnapshot,
      source: null,
      totalQuestions: 0,
      approvedAnswerCount: 0,
      solutionCount: 0,
      missingAnswerItems: [],
      unapprovedItems: [],
      missingSolutionItems: [],
      blockingReasons: ['Không tìm thấy dữ liệu đề bài gắn với đợt giao này.'],
      canPublishAnswersOnly: false,
      canPublishFull: false,
    };
  }

  const questions = Array.isArray(exam.questions) ? exam.questions : [];
  if (questions.length === 0) {
    return {
      hasSnapshot,
      source: exam.source,
      totalQuestions: 0,
      approvedAnswerCount: 0,
      solutionCount: 0,
      missingAnswerItems: [],
      unapprovedItems: [],
      missingSolutionItems: [],
      blockingReasons: [
        exam.source === 'pdf'
          ? 'Đề PDF chưa có danh sách câu hỏi và đáp án có cấu trúc để công bố.'
          : 'Phiên bản đề của đợt giao này chưa có câu hỏi nào.',
      ],
      canPublishAnswersOnly: false,
      canPublishFull: false,
    };
  }

  const missingAnswerItems: QuestionIssueLocation[] = [];
  const unapprovedItems: QuestionIssueLocation[] = [];
  const missingSolutionItems: QuestionIssueLocation[] = [];
  let approvedAnswerCount = 0;
  let solutionCount = 0;

  for (const q of questions) {
    const label = questionDisplayLabel(q);
    if (q.type === 'mcq') {
      const key = (q.correctAnswer || '').trim().toUpperCase();
      const hasOption = Boolean(q.options?.some((o) => o.key.toUpperCase() === key));
      if (!key || !hasOption) {
        missingAnswerItems.push({
          questionId: q.id,
          label,
          sectionKey: q.sectionKey,
          type: q.type,
          detail: !key ? 'Chưa có đáp án đúng A–D' : `Đáp án "${key}" không khớp phương án trong bản đề đã giao`,
        });
      } else if (!q.answerApproved) {
        unapprovedItems.push({
          questionId: q.id,
          label,
          sectionKey: q.sectionKey,
          type: q.type,
          detail: 'Đáp án chưa được giáo viên duyệt nên sẽ không tự động hiển thị',
        });
      } else {
        approvedAnswerCount++;
      }
    } else if (q.type === 'true_false') {
      const subs = q.subItems || [];
      const missingKeys = subs.filter((s) => typeof s.correct !== 'boolean').map((s) => s.key);
      if (subs.length === 0 || missingKeys.length > 0) {
        missingAnswerItems.push({
          questionId: q.id,
          label,
          sectionKey: q.sectionKey,
          type: q.type,
          detail:
            subs.length === 0
              ? 'Chưa có các ý Đúng/Sai'
              : `Thiếu đáp án ở ý: ${missingKeys.map((k) => `${k})`).join(', ')}`,
        });
      } else if (!q.answerApproved) {
        unapprovedItems.push({
          questionId: q.id,
          label,
          sectionKey: q.sectionKey,
          type: q.type,
          detail: 'Đáp án chưa được giáo viên duyệt nên sẽ không tự động hiển thị',
        });
      } else {
        approvedAnswerCount++;
      }
    } else if (q.type === 'short_answer') {
      if (!q.correctAnswer || !q.correctAnswer.trim()) {
        missingAnswerItems.push({
          questionId: q.id,
          label,
          sectionKey: q.sectionKey,
          type: q.type,
          detail: 'Chưa có đáp án trả lời ngắn',
        });
      } else if (!q.answerApproved) {
        unapprovedItems.push({
          questionId: q.id,
          label,
          sectionKey: q.sectionKey,
          type: q.type,
          detail: 'Đáp án chưa được giáo viên duyệt nên sẽ không tự động hiển thị',
        });
      } else {
        approvedAnswerCount++;
      }
    } else if (q.type === 'essay') {
      const hasRef = Boolean(q.referenceAnswer?.trim());
      const hasSol = Boolean(q.solution?.trim());
      if (hasRef || hasSol) {
        approvedAnswerCount++;
      } else {
        missingAnswerItems.push({
          questionId: q.id,
          label,
          sectionKey: q.sectionKey,
          type: q.type,
          detail: 'Câu tự luận chưa có đáp án mẫu hoặc lời giải đã duyệt',
        });
      }
    }

    if (q.solution && q.solution.trim() !== '') {
      solutionCount++;
    } else {
      missingSolutionItems.push({
        questionId: q.id,
        label,
        sectionKey: q.sectionKey,
        type: q.type,
        detail: 'Chưa có lời giải chi tiết',
      });
    }
  }

  const blockingReasons: string[] = [];
  if (!hasSnapshot) {
    blockingReasons.push(
      'Đợt giao này không lưu bản chụp đề gốc (examSnapshot). Vui lòng kiểm tra kỹ vì có thể đang đối chiếu từ kho đề hiện tại.',
    );
  }
  const hasAnyPublishableAnswer = approvedAnswerCount > 0;
  if (!hasAnyPublishableAnswer) {
    blockingReasons.push('Chưa có câu hỏi nào có đáp án đã duyệt để công bố.');
  }

  return {
    hasSnapshot,
    source: exam.source,
    totalQuestions: questions.length,
    approvedAnswerCount,
    solutionCount,
    missingAnswerItems,
    unapprovedItems,
    missingSolutionItems,
    blockingReasons,
    canPublishAnswersOnly: hasAnyPublishableAnswer,
    canPublishFull: hasAnyPublishableAnswer,
  };
}

/**
 * Finds other open assignments in the SAME teacher's workspace using the exact same `examId`.
 * NEVER reads or exposes data from any other teacher's workspace.
 */
export function findConcurrentSameExamAssignments(
  teacherAssignments: Assignment[],
  classrooms: Classroom[],
  targetAssignment: Assignment,
  nowMs: number = Date.now(),
): ConcurrentAssignmentWarning[] {
  const warnings: ConcurrentAssignmentWarning[] = [];
  for (const a of teacherAssignments) {
    if (a.id === targetAssignment.id) continue;
    if (a.examId !== targetAssignment.examId) continue;
    if (isAssignmentClosed(a, nowMs)) continue;
    const classNames = (a.classIds || [])
      .map((cid) => classrooms.find((c) => c.id === cid)?.name)
      .filter(Boolean) as string[];
    warnings.push({
      id: a.id,
      title: a.title,
      classNames,
      individualCount: (a.studentIds || []).length,
      closeAt: a.closeAt,
      recipientCount: (a.recipientIds || []).length,
    });
  }
  return warnings;
}

export function createAuditEntry(
  id: string,
  action: AnswerPublishAuditAction,
  contentMode: AnswerPublishContentMode,
  timingMode: AnswerPublishTimingMode,
  actor: { username: string; displayName: string },
  at: string,
  scheduledAt?: string,
  note?: string,
): AnswerPublishAuditEntry {
  return {
    id,
    action,
    contentMode,
    timingMode,
    ...(scheduledAt ? { scheduledAt } : {}),
    actorUsername: actor.username,
    actorDisplayName: actor.displayName,
    at,
    ...(note ? { note } : {}),
  };
}

/**
 * Suspends answer publishing and invalidates any previous schedule before reopening, extending,
 * or granting additional attempts on an assignment that was already scheduled or published.
 */
export function suspendAnswerPublishIfNeeded(
  assignment: Assignment,
  actor: { username: string; displayName: string },
  reason: string,
  auditId: string,
  nowIso: string = new Date().toISOString(),
): boolean {
  const cfg = assignment.answerPublish;
  if (!cfg) return false;
  if (cfg.status !== 'published' && cfg.status !== 'scheduled') return false;

  const prevLogs = Array.isArray(cfg.auditLogs) ? cfg.auditLogs : [];
  assignment.answerPublish = {
    ...cfg,
    status: 'suspended',
    scheduledAt: undefined,
    suspendedAt: nowIso,
    suspendedReason: reason,
    version: (cfg.version || 0) + 1,
    updatedAt: nowIso,
    updatedByUsername: actor.username,
    updatedByDisplayName: actor.displayName,
    auditLogs: [
      ...prevLogs,
      createAuditEntry(
        auditId,
        'suspend_on_reopen',
        cfg.contentMode,
        cfg.timingMode,
        actor,
        nowIso,
        undefined,
        reason,
      ),
    ],
  };
  assignment.showAnswerPolicy = 'teacher_publish';
  assignment.showSolutionPolicy = 'teacher_publish';
  return true;
}
