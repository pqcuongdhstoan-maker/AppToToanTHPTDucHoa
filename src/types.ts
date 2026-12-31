export type Role = 'teacher' | 'student' | 'parent';
export type WorkspaceMode = 'demo' | 'real';
export type GradeLevel = 10 | 11 | 12;

export const TEACHER_PERMISSIONS = [
  'overview',
  'years_classes',
  'students',
  'exams',
  'ai_tool',
  'assignments',
  'reports',
] as const;

export type TeacherPermission = (typeof TEACHER_PERMISSIONS)[number];

export interface TeacherPermissionMeta {
  id: TeacherPermission;
  label: string;
  description: string;
}

export const TEACHER_PERMISSION_META: TeacherPermissionMeta[] = [
  { id: 'overview', label: 'Tổng quan', description: 'Xem thống kê và biểu đồ tổng hợp lớp học.' },
  { id: 'years_classes', label: 'Năm học & Lớp', description: 'Quản lý năm học, lớp học và đồng bộ Google Sheet.' },
  { id: 'students', label: 'Học sinh', description: 'Xem, thêm/sửa/xóa, nhập Excel, cấp PIN và khóa HS/PH.' },
  { id: 'exams', label: 'Tạo đề kiểm tra', description: 'Xem, soạn đề thủ công, nạp đề Word/PDF và quản lý kho đề.' },
  { id: 'ai_tool', label: 'Soạn đề bằng AI', description: 'Dùng công cụ Gemini AI soạn đề và nhập API key.' },
  { id: 'assignments', label: 'Giao bài & Chấm bài', description: 'Giao đề, theo dõi tiến độ, đóng đợt và chấm tự luận.' },
  { id: 'reports', label: 'Báo cáo phụ huynh', description: 'Xem, viết nhận xét và công bố phiếu báo cáo.' },
];

export interface StaffTeacherAccount {
  id: string;
  username: string;
  displayName: string;
  email: string;
  permissions: TeacherPermission[];
  locked: boolean;
  createdAt: string;
  updatedAt: string;
}

export function hasTeacherPermission(
  session: { role?: Role; isAdmin?: boolean; permissions?: TeacherPermission[] } | null | undefined,
  perm: TeacherPermission,
): boolean {
  if (!session || session.role !== 'teacher') return false;
  if (session.isAdmin !== false) return true;
  return Boolean(session.permissions?.includes(perm));
}

export type DifficultyLevel = 'Nhận biết' | 'Thông hiểu' | 'Vận dụng' | 'Vận dụng cao';

export const DIFFICULTY_LEVELS: DifficultyLevel[] = [
  'Nhận biết',
  'Thông hiểu',
  'Vận dụng',
  'Vận dụng cao',
];

export const MATH_TOPICS: string[] = [
  'Hàm số & Đạo hàm',
  'Mũ & Logarit',
  'Nguyên hàm & Tích phân',
  'Số phức',
  'Hình học không gian & Oxyz',
  'Tổ hợp & Xác suất',
  'Lượng giác',
  'Phương trình & Bất phương trình',
  'Dãy số & Cấp số',
  'Số học & Đại số cơ bản',
  'Tổng hợp ôn thi',
];

export const EXAM_CATEGORIES = [
  'Bài tập về nhà',
  'Kiểm tra 15 phút',
  'Kiểm tra giữa kì I',
  'Kiểm tra cuối kì I',
  'Kiểm tra giữa kì II',
  'Kiểm tra cuối kì II',
  'Ôn tập TN THPT',
  'Kiểm tra 1 tiết',
  'Đề ôn tập',
  'Đề thi thử',
] as const;

export type ExamCategory = (typeof EXAM_CATEGORIES)[number];

export type QuestionType = 'mcq' | 'true_false' | 'short_answer' | 'essay';
export type SectionKey = 'I' | 'II' | 'III' | 'IV';
export type TfScoringMode = 'linear' | 'bgd_2025';

export interface ExamMediaCrop {
  top?: number;    // 0..100 percent
  right?: number;  // 0..100 percent
  bottom?: number; // 0..100 percent
  left?: number;   // 0..100 percent
}

export interface ExamMediaItem {
  id: string;                 // unique occurrence id used in [[media:<id>]]
  mediaId: string;            // display binary/SVG id in app_media
  originalMediaId?: string;   // untouched original binary id (teacher-only when converted/cropped)
  oleMediaId?: string;        // untouched MathType/OLE .bin id (teacher-only, never executed)
  oleProgId?: string;         // e.g. 'Equation.DSMT4' (MathType) or 'Equation.3' (Equation Editor 3.0)
  formulaFormat?: 'omml' | 'mathtype_ole' | 'equation3_ole';
  verifiedLatex?: string;     // teacher-approved LaTeX conversion for legacy Equation 3.0 / MathType
  pngMediaId?: string;        // 300+ ppi PNG twin for SVG figures when exporting to Word .docx
  mimeType: string;
  filename?: string;
  kind: 'image' | 'formula';
  positionHint?: 'inline' | 'block' | 'right';
  widthPt?: number;
  heightPt?: number;
  displayWidthPx?: number;    // locked-aspect display width chosen by teacher
  verticalOffsetPt?: number;  // inline baseline alignment from Word w:position
  caption?: string;
  alt?: string;
  crop?: ExamMediaCrop;
  rotateDeg?: number;
  status?: 'ok' | 'missing' | 'unrenderable';
  errorMessage?: string;
  sourceTarget?: string;      // teacher-only OOXML target hint
}

export interface ExamTableCell {
  text: string;               // rich text supporting [[media:...]] and $...$
  colSpan?: number;
  rowSpan?: number;
  align?: 'left' | 'center' | 'right';
  bgFill?: string;            // hex without #
  isHeader?: boolean;
}

export interface ExamTableData {
  id: string;                 // referenced via [[table:<id>]]
  rows: ExamTableCell[][];
  hasBorders?: boolean;
}

export interface WordOriginalBlock {
  index: number;
  kind: 'p' | 'tbl' | 'page_break';
  text?: string;
  tableId?: string;
  align?: 'left' | 'center' | 'right';
  isHeading?: boolean;
  isAnswerRegion?: boolean;
  questionId?: string;
}

export interface AnswerEvidence {
  source: 'underline' | 'tf_table_mark' | 'answer_table' | 'solution_key' | 'inline_label' | 'manual';
  value: string;
  subItemKey?: string;
  detail: string;
}

export interface AnswerConflict {
  id: string;
  subItemKey?: string;
  evidences: AnswerEvidence[];
  message: string;
}

export interface UnmatchedSolutionItem {
  id: string;
  label: string;
  sectionKey?: SectionKey;
  questionNumber?: number;
  questionCode?: string;
  content: string;
}

export interface TfScoringTiers {
  one: number;
  two: number;
  three: number;
  four: number;
}

export interface ExamSection {
  key: SectionKey;
  title: string;
  instructions?: string;
  questionType: QuestionType;
  pointsPerQuestion?: number;
  totalPoints?: number;
  tfScoringMode?: TfScoringMode;
  rubricText?: string; // teacher-only scoring notes from answer region
}

export interface WordImportIssue {
  id: string;
  severity: 'error' | 'warning';
  code: string;
  message: string;
  sectionKey?: SectionKey;
  questionId?: string;
  questionNumber?: number;
  subItemKey?: string;
  positionHint?: string;
  mediaOccurrenceId?: string;
}

export interface WordImportStats {
  mathTypeTotal: number;
  mathTypeInExam: number;
  mathTypeInAnswer: number;
  equation3Count?: number;
  imageCount: number;
  ommlCount: number;
  boundaryStatus: 'exact' | 'answer_heading_only' | 'ambiguous' | 'no_answer_section';
}

export interface McqOption {
  key: string; // 'A' | 'B' | 'C' | 'D' | ...
  text: string;
}

export interface TrueFalseSubItem {
  key: 'a' | 'b' | 'c' | 'd';
  text: string;
  correct?: boolean;
  points?: number;
}

export interface EssaySubItem {
  key: string; // 'a', 'b', 'c', ...
  text: string;
  points?: number;
  rubric?: string; // teacher-only
}

export interface Question {
  id: string;
  number: number;
  originalNumber?: number;
  labelPrefix?: 'Câu' | 'Bài';
  questionCode?: string;      // e.g. 2D1N1-1 from file (never auto-invented)
  sectionKey?: SectionKey;
  section?: string;
  type: QuestionType;
  prompt: string;
  imageDataUrl?: string;
  rightSideMediaIds?: string[]; // occurrence IDs rendered on right side of MCQ/question (Image 02)
  options?: McqOption[];
  subItems?: TrueFalseSubItem[];
  essaySubItems?: EssaySubItem[];
  correctAnswer?: string;
  referenceAnswer?: string;   // e.g. "5" from "ĐS: 5" on essay questions (hidden while taking exam)
  solution?: string;
  gradingRubric?: string;     // teacher-only essay scoring guide
  manualGradingConfirmed?: boolean;
  answerEvidence?: AnswerEvidence[]; // teacher-only
  answerConflicts?: AnswerConflict[]; // teacher-only
  sourceBlockRange?: [number, number]; // teacher-only anchor for "Đối chiếu Word gốc"
  tags?: string[];
  audioMediaId?: string;
  audioFilename?: string;
  points: number;
  difficulty?: DifficultyLevel;
  topic?: string;
  answerApproved: boolean;
  uncertainScan?: boolean;
  needsReview?: boolean;
  reviewReason?: string;
  aiMeta?: import('./lib/aiExamTypes').AiQuestionMetadata;
}

export interface PdfRedactionBox {
  id: string;
  page: number; // 1-indexed
  x: number; // 0..1 normalized
  y: number; // 0..1 normalized
  w: number; // 0..1 normalized
  h: number; // 0..1 normalized
}

export interface Exam {
  id: string;
  title: string;
  grade: GradeLevel;
  category: ExamCategory;
  source: 'manual' | 'ai' | 'pdf' | 'word';
  difficulty: DifficultyLevel;
  topic: string;
  lessonIds?: string[];
  knowledgeScope?: {
    series: 'KNTT';
    grade: GradeLevel;
    lessonIds: string[];
    detail?: string;
  };
  durationMinutes: number;
  maxAttempts: number;
  maxScore: number;
  status: 'draft' | 'published';
  schoolName?: string;
  examSubtitle?: string;
  subjectName?: string;
  schoolYearLabel?: string;
  examCode?: string;
  sections?: ExamSection[];
  tfScoringMode?: TfScoringMode;
  tfScoringTiers?: TfScoringTiers;
  scoringConfirmed?: boolean;
  boundaryConfirmed?: boolean;
  tfUnderlineConventionDetected?: boolean;
  tfUnderlineConventionConfirmed?: boolean;
  mediaMap?: Record<string, ExamMediaItem>;
  tableMap?: Record<string, ExamTableData>;
  wordOriginalBlocks?: WordOriginalBlock[]; // teacher-only
  unmatchedSolutions?: UnmatchedSolutionItem[]; // teacher-only
  importIssues?: WordImportIssue[];
  wordStats?: WordImportStats;
  pdfMode?: 'general_essay' | 'answer_sheet';
  pdfOriginalFileId?: string;
  pdfStudentFileId?: string;
  pdfPageCount?: number;
  pdfStudentPreviewConfirmed?: boolean;
  pdfRedactions?: PdfRedactionBox[];
  pdfExcludedPages?: number[];
  questions: Question[];
  createdAt: string;
  updatedAt: string;
}

export interface SchoolYear {
  id: string;
  name: string;
  createdAt: string;
}

export interface Classroom {
  id: string;
  name: string;
  grade: GradeLevel;
  schoolYearId: string;
  createdAt: string;
}

export interface StudentRecord {
  id: string;
  code: string;
  fullName: string;
  classId: string;
  parentName: string;
  parentPhone?: string;
  studentUsername: string;
  parentUsername: string;
  studentLocked: boolean;
  parentLocked: boolean;
  createdAt: string;
}

export type ScoreVisibilityPolicy = 'after_submit' | 'after_close' | 'teacher_publish';
export type AnswerVisibilityPolicy = 'never' | 'after_submit' | 'after_close' | 'teacher_publish';

export interface CameraExemptionLog {
  studentId: string;
  approved: boolean;
  reason?: string;
  actorUsername: string;
  at: string;
}

export interface CameraInterruption {
  id: string;
  startedAt: string;
  endedAt?: string;
  durationSeconds?: number;
  reason: string;
  kind: 'camera_lost' | 'network_offline' | 'tab_hidden' | 'unknown';
}

export interface CameraAccessLog {
  id: string;
  actorRole: 'teacher' | 'admin' | 'system';
  actorUsername: string;
  actorDisplayName: string;
  action: 'view_snapshot' | 'delete_snapshot' | 'grant_exemption' | 'revoke_exemption' | 'retention_purge';
  at: string;
}

export type CameraStatus =
  | 'active'
  | 'reconnecting'
  | 'interrupted'
  | 'network_offline'
  | 'tab_hidden'
  | 'unknown'
  | 'ended'
  | 'exempt'
  | 'legacy';

export type LiveCameraParticipantStatus =
  | 'waiting'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'interrupted'
  | 'service_error'
  | 'ended'
  | 'exempt'
  | 'unknown';

export type LiveCameraErrorKind =
  | 'camera_lost'
  | 'permission_revoked'
  | 'network_weak'
  | 'network_offline'
  | 'service_error'
  | 'token_revoked'
  | 'tab_hidden'
  | 'stale_signal'
  | 'unknown';

export type LiveCameraLogEventType =
  | 'attempt_entered'
  | 'stream_started'
  | 'stream_interrupted'
  | 'stream_restored'
  | 'stream_ended'
  | 'teacher_view_opened'
  | 'teacher_view_closed'
  | 'token_revoked'
  | 'service_error'
  | 'exemption_changed'
  | 'retention_purge';

export interface LiveCameraReadiness {
  featureEnabled: boolean;
  schoolApproved: boolean;
  policyConfigured: boolean;
  policyVersion: string;
  sfuConfigured: boolean;
  sfuOriginValid: boolean;
  turnConfigured: boolean;
  webhookConfigured: boolean;
  teacherAuthorized: boolean;
  requiresHttps: boolean;
  ready: boolean;
  reasons: string[];
  guidance: string[];
  logRetentionDays: number;
  maxGridTiles: number;
  transportType: 'livekit_sfu' | 'none';
  tokenTtlSeconds: number;
}

export interface LiveCameraStudentStateItem {
  studentId: string;
  studentCode: string;
  studentName: string;
  classId: string;
  className: string;
  submissionId: string | null;
  attemptNumber: number | null;
  attemptStatus: 'not_started' | 'in_progress' | 'submitted';
  cameraExempt: boolean;
  participantIdentity: string | null;
  roomNameKey: string | null; // opaque server bucket key ('default' or classId), NEVER raw SFU room secret
  liveStatus: LiveCameraParticipantStatus;
  lastSignalAt: string | null;
  lastErrorReason: string | null;
  lastErrorKind: LiveCameraErrorKind | null;
  submittedAt: string | null;
  hasLegacySnapshot: boolean;
}

export interface LiveCameraAuditLogItem {
  id: string;
  submissionId: string | null;
  studentId: string | null;
  studentName: string | null;
  studentCode: string | null;
  actorRole: 'student' | 'teacher' | 'system' | 'webhook';
  actorLabel: string;
  eventType: LiveCameraLogEventType;
  detail: string;
  createdAt: string;
}

export interface SectionScoreBreakdown {
  part: 'I' | 'II' | 'III' | 'IV';
  label: string;
  score: number | null;
  maxScore: number;
  questionCount: number;
  pending?: boolean;
}

export interface Assignment {
  id: string;
  title: string;
  examId: string;
  classIds: string[];
  studentIds: string[];
  recipientIds: string[];
  openAt: string; // ISO
  closeAt: string; // ISO
  durationMinutes: number;
  maxAttempts: number;
  showScorePolicy: ScoreVisibilityPolicy;
  showAnswerPolicy: AnswerVisibilityPolicy;
  showSolutionPolicy?: AnswerVisibilityPolicy;
  examGrade?: GradeLevel;
  examCategory?: ExamCategory;
  examLessonIds?: string[];
  examTopic?: string;
  examDifficulty?: DifficultyLevel;
  examSnapshot?: Exam;
  closedManually: boolean;
  createdAt: string;
  requireCamera?: boolean;
  cameraRetentionDays?: number;
  cameraSupportContact?: string;
  cameraExemptStudentIds?: string[];
  cameraExemptionLogs?: CameraExemptionLog[];
  // Live streaming camera (strictly separate from legacy snapshot-only `requireCamera`)
  liveCameraEnabled?: boolean;
  liveCameraIncludeSnapshot?: boolean;
  liveCameraPolicyVersion?: string;
  liveCameraLogRetentionDays?: number;
  liveCameraAssignedTeacherKey?: string;
  liveCameraAssignedTeacherName?: string;
  liveCameraRoomScope?: 'assignment' | 'per_class';
  liveCameraRoomMap?: Record<string, string>;
}

export interface StudentAttachmentRef {
  mediaId: string;
  filename: string;
  mimeType: string;
}

export interface SubmissionAnswerValue {
  choice?: string; // 'A'|'B'|'C'|'D'
  tf?: Partial<Record<'a' | 'b' | 'c' | 'd', boolean>>;
  shortText?: string;
  essayText?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  attachments?: StudentAttachmentRef[];
}

export type SubmitReason = 'manual' | 'timeout' | 'tab_switch' | 'teacher_closed';

export interface Submission {
  id: string;
  assignmentId: string;
  examId: string;
  studentId: string;
  attemptNumber: number;
  status: 'in_progress' | 'submitted';
  startedAt: string;
  deadlineAt: string;
  submittedAt?: string;
  submitReason?: SubmitReason;
  answers: Record<string, SubmissionAnswerValue>;
  flaggedQuestionIds?: string[];
  autoScore: number;
  essayScore: number | null;
  essayQuestionScores?: Record<string, number>;
  pendingEssayGrading?: boolean;
  totalScore: number | null;
  maxScore: number;
  questionScores?: Record<string, number>;
  teacherFeedback?: string;
  publishedToParent: boolean;
  cameraRequired?: boolean;
  cameraExempt?: boolean;
  cameraSnapshotMediaId?: string;
  cameraSnapshotCapturedAt?: string;
  cameraSnapshotExpiresAt?: string;
  cameraSnapshotDeletedAt?: string;
  cameraSnapshotDeletedReason?: 'retention_expired' | 'teacher_deleted';
  cameraStartRequestId?: string;
  cameraConsentAcceptedAt?: string;
  cameraStatus?: CameraStatus;
  cameraLastHeartbeatAt?: string;
  cameraInterruptions?: CameraInterruption[];
  cameraAccessLogs?: CameraAccessLog[];
  // Live streaming camera snapshot per attempt (never retroactively enabled on legacy attempts!)
  liveCameraRequired?: boolean;
  liveCameraExempt?: boolean;
  liveCameraIncludeSnapshot?: boolean;
  liveCameraPolicyVersion?: string;
  liveCameraPolicyAcceptedAt?: string;
  liveCameraSessionVersion?: number;
  liveCameraParticipantIdentity?: string;
  liveCameraRoomName?: string;
  liveCameraStatus?: LiveCameraParticipantStatus;
  liveCameraLastSignalAt?: string;
  liveCameraLastErrorReason?: string;
  liveCameraAlternativeNote?: string;
}

export interface StudentHistoryItem {
  submissionId: string;
  assignmentId: string;
  assignmentTitle: string;
  examTitle: string;
  category: string;
  className: string;
  semester: string;
  attemptNumber: number;
  status: 'in_progress' | 'submitted';
  statusCode: 'in_progress' | 'submitted' | 'auto_submitted' | 'pending_essay' | 'graded' | 'unpublished';
  statusLabel: string;
  startedAt: string | null;
  submittedAt: string | null;
  timeSpentSeconds: number | null;
  durationMinutes: number | null;
  submitReason: SubmitReason | null;
  assignmentClosed: boolean;
  canContinue: boolean;
  canSeeScore: boolean;
  canSeeAnswers: boolean;
  canSeeSolutions: boolean;
  pendingEssayGrading: boolean;
  cameraRequired: boolean;
  cameraExempt: boolean;
  liveCameraRequired?: boolean;
}

export interface StudentGradeItem {
  submissionId: string;
  assignmentId: string;
  assignmentTitle: string;
  examTitle: string;
  category: string;
  className: string;
  semester: string;
  attemptNumber: number;
  submittedAt: string | null;
  maxScore: number;
  canSeeScore: boolean;
  canSeeAnswers: boolean;
  canSeeSolutions: boolean;
  pendingEssayGrading: boolean;
  statusCode: 'pending_essay' | 'graded' | 'unpublished';
  statusLabel: string;
  score?: number | null;
  autoScore?: number | null;
  essayScore?: number | null;
  teacherFeedback?: string;
  sectionScores?: SectionScoreBreakdown[];
}

export interface ParentReport {
  id: string;
  studentId: string;
  fromDate: string;
  toDate: string;
  teacherComment: string;
  published: boolean;
  publishedAt?: string;
  createdAt: string;
}

export interface TeacherProfile {
  username: string;
  displayName: string;
  email: string;
  ownerVerified: boolean;
  demoEnabled: boolean;
  isAdmin?: boolean;
  permissions?: TeacherPermission[];
  cloudSyncedAt?: string;
}

export interface AuthSession {
  token: string;
  role: Role;
  mode: WorkspaceMode;
  username: string;
  displayName: string;
  teacherId?: string;
  isAdmin?: boolean;
  permissions?: TeacherPermission[];
  studentId?: string;
  classId?: string;
  studentName?: string;
}

export interface DemoAccountInfo {
  role: Role;
  label: string;
  username: string;
  pin: string;
  description: string;
}

export interface DashboardStats {
  classCount: number;
  studentCount: number;
  examCount: number;
  assignmentCount: number;
  submissionCount: number;
  averageScore: number;
  pendingCount: number;
  examsByGrade: Record<GradeLevel, number>;
  scoreDistribution: { range: string; count: number }[];
  completionBreakdown: { name: string; value: number; color: string }[];
  scoreTrend: { label: string; avgScore: number; submitted: number; date: string }[];
}
