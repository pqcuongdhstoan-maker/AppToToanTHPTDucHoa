import { AsyncLocalStorage } from 'async_hooks';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { neon } from '@neondatabase/serverless';
import type {
  Assignment,
  DashboardStats,
  Exam,
  GradeLevel,
  Question,
  Submission,
  SubmissionAnswerValue,
  WorkspaceMode,
} from '../src/types.ts';
import { safeResolvePdfPath } from './cryptoUtils.ts';
import { buildDemoWorkspace, buildEmptyRealWorkspace, ensureDemoSamplePdfs, type WorkspaceData } from './demoSeed.ts';

const DATABASE_URL = process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim() || '';
const USE_TMP_DATA_ROOT = Boolean(process.env.VERCEL && !process.env.DATA_DIR?.trim());

export const HAS_DATABASE = Boolean(DATABASE_URL);
export const IS_EPHEMERAL_STORAGE = Boolean(USE_TMP_DATA_ROOT && !HAS_DATABASE);
export const STORAGE_BACKEND: 'postgres' | 'disk' | 'ephemeral' = HAS_DATABASE
  ? 'postgres'
  : IS_EPHEMERAL_STORAGE
    ? 'ephemeral'
    : 'disk';

const DATA_ROOT = process.env.DATA_DIR?.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : USE_TMP_DATA_ROOT
    ? path.join(os.tmpdir(), 'apptotoan-data')
    : path.resolve(process.cwd(), 'data');
const REAL_STORE_PATH = path.join(DATA_ROOT, 'real-store.json');
export const PDF_ROOT_DEMO = path.join(DATA_ROOT, 'pdfs', 'demo');
export const PDF_ROOT_REAL = path.join(DATA_ROOT, 'pdfs', 'real');

const FILE_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

const KV_KEYS = [
  'teacher',
  'sheetConfig',
  'schoolYears',
  'classrooms',
  'students',
  'credentials',
  'exams',
  'assignments',
  'parentReports',
  'staffTeachers',
  'staffCredentials',
] as const;

type KvKey = (typeof KV_KEYS)[number];

let sqlClient: ReturnType<typeof neon> | null = null;
function getSql(): ReturnType<typeof neon> {
  if (!sqlClient) {
    sqlClient = neon(DATABASE_URL);
  }
  return sqlClient;
}

function serializeKv(value: unknown): string {
  return JSON.stringify(value ?? null);
}

export interface RealWorkspaceContext {
  ws: WorkspaceData;
  kvSnapshots: Record<KvKey, string>;
  subSnapshots: Map<string, string>;
  dirty: boolean;
}

const requestWorkspaceStorage = new AsyncLocalStorage<RealWorkspaceContext>();

let demoWorkspace: WorkspaceData = buildDemoWorkspace();
let realWorkspace: WorkspaceData = HAS_DATABASE ? buildEmptyRealWorkspace() : loadRealWorkspace();
let initPromise: Promise<void> | null = null;

export function initStorage(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      if (HAS_DATABASE) {
        const sql = getSql();
        await sql.transaction([
          sql`CREATE TABLE IF NOT EXISTS app_kv (
            key TEXT PRIMARY KEY,
            value JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )`,
          sql`CREATE TABLE IF NOT EXISTS app_submissions (
            id TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )`,
          sql`CREATE TABLE IF NOT EXISTS app_pdfs (
            file_id TEXT PRIMARY KEY,
            data BYTEA NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )`,
        ]);
      } else if (IS_EPHEMERAL_STORAGE) {
        console.warn(
          `[WARN] Đang lưu dữ liệu trong thư mục tạm (${DATA_ROOT}) trên Vercel. Dữ liệu thật sẽ mất khi container khởi động lại; hãy kết nối Neon Postgres (DATABASE_URL) hoặc backend có ổ đĩa bền (DATA_DIR) để vận hành chính thức.`,
        );
      }
      fs.mkdirSync(DATA_ROOT, { recursive: true });
      fs.mkdirSync(PDF_ROOT_DEMO, { recursive: true });
      if (!HAS_DATABASE) {
        fs.mkdirSync(PDF_ROOT_REAL, { recursive: true });
      }
      await ensureDemoSamplePdfs(PDF_ROOT_DEMO);
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export async function loadRealWorkspaceContext(): Promise<RealWorkspaceContext> {
  await initStorage();
  const sql = getSql();
  const [kvRaw, subRaw] = await sql.transaction(
    [
      sql`SELECT key, value FROM app_kv`,
      sql`SELECT id, data FROM app_submissions ORDER BY id ASC`,
    ],
    { readOnly: true },
  );

  const ws = buildEmptyRealWorkspace();
  const kvRows = kvRaw as Record<string, any>[];
  for (const row of kvRows) {
    const key = String(row.key || '') as KvKey;
    const val = row.value;
    if (key === 'teacher' && val && typeof val === 'object') {
      ws.teacher = { ...ws.teacher, ...val };
    } else if (key === 'sheetConfig') {
      ws.sheetConfig = val && typeof val === 'object' ? val : undefined;
    } else if (key === 'schoolYears' && Array.isArray(val)) {
      ws.schoolYears = val;
    } else if (key === 'classrooms' && Array.isArray(val)) {
      ws.classrooms = val;
    } else if (key === 'students' && Array.isArray(val)) {
      ws.students = val;
    } else if (key === 'credentials' && val && typeof val === 'object') {
      ws.credentials = val;
    } else if (key === 'exams' && Array.isArray(val)) {
      ws.exams = val;
    } else if (key === 'assignments' && Array.isArray(val)) {
      ws.assignments = val;
    } else if (key === 'parentReports' && Array.isArray(val)) {
      ws.parentReports = val;
    } else if (key === 'staffTeachers' && Array.isArray(val)) {
      ws.staffTeachers = val;
    } else if (key === 'staffCredentials' && val && typeof val === 'object') {
      ws.staffCredentials = val;
    }
  }

  const subRows = subRaw as Record<string, any>[];
  const subSnapshots = new Map<string, string>();
  ws.submissions = [];
  for (const row of subRows) {
    if (row.data && typeof row.data === 'object') {
      const sub = row.data as Submission;
      ws.submissions.push(sub);
      subSnapshots.set(String(row.id), JSON.stringify(sub));
    }
  }

  const kvSnapshots = {} as Record<KvKey, string>;
  for (const key of KV_KEYS) {
    kvSnapshots[key] = serializeKv(ws[key]);
  }

  return { ws, kvSnapshots, subSnapshots, dirty: false };
}

export function enterRealWorkspaceContext(ctx: RealWorkspaceContext, fn: () => void): void {
  requestWorkspaceStorage.run(ctx, fn);
}

export async function flushRealWorkspaceContext(ctx: RealWorkspaceContext): Promise<void> {
  if (!ctx.dirty || !HAS_DATABASE) return;
  await initStorage();
  const sql = getSql();

  const queries: ReturnType<typeof sql>[] = [];
  const nextKv: Partial<Record<KvKey, string>> = {};
  for (const key of KV_KEYS) {
    const serialized = serializeKv(ctx.ws[key]);
    if (serialized !== ctx.kvSnapshots[key]) {
      nextKv[key] = serialized;
      queries.push(
        sql`INSERT INTO app_kv (key, value, updated_at)
            VALUES (${key}, ${serialized}::jsonb, NOW())
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      );
    }
  }

  const seenSubIds = new Set<string>();
  const nextSub: [string, string][] = [];
  for (const sub of ctx.ws.submissions) {
    seenSubIds.add(sub.id);
    const serialized = JSON.stringify(sub);
    if (serialized !== ctx.subSnapshots.get(sub.id)) {
      nextSub.push([sub.id, serialized]);
      queries.push(
        sql`INSERT INTO app_submissions (id, data, updated_at)
            VALUES (${sub.id}, ${serialized}::jsonb, NOW())
            ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
      );
    }
  }

  const deletedSubIds: string[] = [];
  for (const prevId of ctx.subSnapshots.keys()) {
    if (!seenSubIds.has(prevId)) {
      deletedSubIds.push(prevId);
      queries.push(sql`DELETE FROM app_submissions WHERE id = ${prevId}`);
    }
  }

  if (queries.length > 0) {
    await sql.transaction(queries);
    for (const [k, v] of Object.entries(nextKv)) {
      ctx.kvSnapshots[k as KvKey] = v as string;
    }
    for (const [id, v] of nextSub) {
      ctx.subSnapshots.set(id, v);
    }
    for (const id of deletedSubIds) {
      ctx.subSnapshots.delete(id);
    }
  }
  ctx.dirty = false;
}

function loadRealWorkspace(): WorkspaceData {
  try {
    if (fs.existsSync(REAL_STORE_PATH)) {
      const raw = fs.readFileSync(REAL_STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as WorkspaceData;
      // Ensure env TEACHER_ADMIN_PASSCODE override still takes effect cleanly
      return parsed;
    }
  } catch (err) {
    console.error('Could not read real-store.json, initializing clean store:', err);
  }
  return buildEmptyRealWorkspace();
}

export function saveRealWorkspace(): void {
  fs.mkdirSync(DATA_ROOT, { recursive: true });
  const tmpPath = `${REAL_STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(realWorkspace, null, 2), 'utf8');
  fs.renameSync(tmpPath, REAL_STORE_PATH);
}

export function getWorkspace(mode: WorkspaceMode): WorkspaceData {
  if (mode === 'demo') return demoWorkspace;
  return requestWorkspaceStorage.getStore()?.ws ?? realWorkspace;
}

export function persistIfReal(mode: WorkspaceMode): void {
  if (mode !== 'real') return;
  if (HAS_DATABASE) {
    const ctx = requestWorkspaceStorage.getStore();
    if (ctx) {
      ctx.dirty = true;
    } else {
      console.error('[WARN] persistIfReal called outside request workspace context in database mode.');
    }
    return;
  }
  saveRealWorkspace();
}

export async function savePdfBytes(mode: WorkspaceMode, fileId: string, buffer: Buffer): Promise<boolean> {
  if (!FILE_ID_RE.test(fileId)) return false;
  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    const b64 = buffer.toString('base64');
    await sql`INSERT INTO app_pdfs (file_id, data, updated_at)
              VALUES (${fileId}, decode(${b64}, 'base64'), NOW())
              ON CONFLICT (file_id) DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`;
    return true;
  }
  const pdfDir = getPdfDir(mode);
  fs.mkdirSync(pdfDir, { recursive: true });
  const targetPath = safeResolvePdfPath(pdfDir, fileId);
  if (!targetPath) return false;
  fs.writeFileSync(targetPath, buffer);
  return true;
}

export async function loadPdfBytes(mode: WorkspaceMode, fileId: string): Promise<Buffer | null> {
  if (!FILE_ID_RE.test(fileId)) return null;
  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    const rows = (await sql`SELECT encode(data, 'base64') AS data_b64 FROM app_pdfs WHERE file_id = ${fileId}`) as Record<
      string,
      any
    >[];
    const b64 = rows[0]?.data_b64;
    return typeof b64 === 'string' && b64.length > 0 ? Buffer.from(b64, 'base64') : null;
  }
  const targetPath = safeResolvePdfPath(getPdfDir(mode), fileId);
  if (!targetPath || !fs.existsSync(targetPath)) return null;
  return fs.readFileSync(targetPath);
}

export function resetDemoWorkspace(): void {
  demoWorkspace = buildDemoWorkspace();
}

export function getPdfDir(mode: WorkspaceMode): string {
  return mode === 'demo' ? PDF_ROOT_DEMO : PDF_ROOT_REAL;
}

function normalizeShortAnswer(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/\s+/g, '')
    .replace(/,/g, '.')
    .toLowerCase();
}

/**
 * Automatic grading strictly respects `question.answerApproved === true`.
 * Unapproved answers are NEVER used for grading.
 */
export function gradeSubmission(
  exam: Exam,
  answers: Record<string, SubmissionAnswerValue>,
  existingEssayScore: number | null = null,
): { autoScore: number; totalScore: number; hasEssay: boolean; questionScores: Record<string, number> } {
  let autoScore = 0;
  let hasEssay = false;
  const questionScores: Record<string, number> = {};

  for (const q of exam.questions) {
    const ans = answers[q.id];
    if (q.type === 'essay') {
      hasEssay = true;
      continue;
    }
    if (!q.answerApproved) {
      questionScores[q.id] = 0;
      continue;
    }

    if (q.type === 'mcq') {
      const chosen = (ans?.choice || '').trim().toUpperCase();
      const expected = (q.correctAnswer || '').trim().toUpperCase();
      const earned = chosen && expected && chosen === expected ? q.points : 0;
      questionScores[q.id] = round2(earned);
      autoScore += earned;
    } else if (q.type === 'short_answer') {
      const given = normalizeShortAnswer(ans?.shortText);
      const expected = normalizeShortAnswer(q.correctAnswer);
      const earned = given && expected && given === expected ? q.points : 0;
      questionScores[q.id] = round2(earned);
      autoScore += earned;
    } else if (q.type === 'true_false' && q.subItems && q.subItems.length > 0) {
      let qEarned = 0;
      const defaultPerItem = q.points / q.subItems.length;
      for (const item of q.subItems) {
        const studentVal = ans?.tf?.[item.key];
        if (typeof studentVal === 'boolean' && typeof item.correct === 'boolean' && studentVal === item.correct) {
          qEarned += item.points ?? defaultPerItem;
        }
      }
      questionScores[q.id] = round2(qEarned);
      autoScore += qEarned;
    }
  }

  autoScore = round2(autoScore);
  const totalScore = hasEssay
    ? existingEssayScore !== null
      ? round2(autoScore + existingEssayScore)
      : autoScore
    : autoScore;

  return { autoScore, totalScore, hasEssay, questionScores };
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Strips answers and solutions from an Exam before sending to students.
 * Only reveals approved answers/solutions if `allowAnswers` is true.
 */
export function sanitizeExamForStudent(exam: Exam, allowAnswers: boolean): Exam {
  const sanitizedQuestions: Question[] = exam.questions.map((q) => {
    const canReveal = allowAnswers && q.answerApproved;
    return {
      id: q.id,
      number: q.number,
      section: q.section,
      type: q.type,
      prompt: q.prompt,
      imageDataUrl: q.imageDataUrl,
      options: q.options,
      subItems: q.subItems?.map((sub) => ({
        key: sub.key,
        text: sub.text,
        points: sub.points,
        ...(canReveal ? { correct: sub.correct } : {}),
      })),
      points: q.points,
      difficulty: q.difficulty,
      topic: q.topic,
      answerApproved: q.answerApproved,
      ...(canReveal
        ? {
            correctAnswer: q.correctAnswer,
            solution: q.solution,
          }
        : {}),
    };
  });

  return {
    ...exam,
    pdfOriginalFileId: undefined, // NEVER expose original PDF file ID to students
    questions: sanitizedQuestions,
  };
}

/**
 * Computes all KPIs and statistical charts dynamically from stored data.
 * Pending count = sum over every assignment of (recipients who have NOT submitted).
 */
export function computeDashboardStats(ws: WorkspaceData): DashboardStats {
  const submittedSubs = ws.submissions.filter((s) => s.status === 'submitted');
  const inProgressSubs = ws.submissions.filter((s) => s.status === 'in_progress');

  let pendingCount = 0;
  let totalAssignedSlots = 0;
  let totalSubmittedSlots = 0;
  let totalInProgressSlots = 0;

  for (const asg of ws.assignments) {
    const uniqueRecipients = Array.from(new Set(asg.recipientIds));
    totalAssignedSlots += uniqueRecipients.length;
    const submittedStudents = new Set(
      submittedSubs.filter((s) => s.assignmentId === asg.id).map((s) => s.studentId),
    );
    const inProgressStudents = new Set(
      inProgressSubs
        .filter((s) => s.assignmentId === asg.id && !submittedStudents.has(s.studentId))
        .map((s) => s.studentId),
    );

    const notSubmitted = uniqueRecipients.filter((sid) => !submittedStudents.has(sid)).length;
    pendingCount += notSubmitted;
    totalSubmittedSlots += submittedStudents.size;
    totalInProgressSlots += inProgressStudents.size;
  }

  const gradedScores: number[] = [];
  for (const s of submittedSubs) {
    if (typeof s.totalScore === 'number') {
      const normalized10 = s.maxScore > 0 ? (s.totalScore / s.maxScore) * 10 : s.totalScore;
      gradedScores.push(round2(normalized10));
    }
  }

  const averageScore =
    gradedScores.length > 0
      ? round2(gradedScores.reduce((acc, v) => acc + v, 0) / gradedScores.length)
      : 0;

  const examsByGrade: Record<GradeLevel, number> = { 10: 0, 11: 0, 12: 0 };
  for (const ex of ws.exams) {
    if (ex.grade === 10 || ex.grade === 11 || ex.grade === 12) {
      examsByGrade[ex.grade] += 1;
    }
  }

  // Score distribution bins
  const bins = [
    { range: '0 - 4', min: 0, max: 4, count: 0 },
    { range: '4 - 5', min: 4, max: 5, count: 0 },
    { range: '5 - 6.5', min: 5, max: 6.5, count: 0 },
    { range: '6.5 - 8', min: 6.5, max: 8, count: 0 },
    { range: '8 - 9', min: 8, max: 9, count: 0 },
    { range: '9 - 10', min: 9, max: 10.01, count: 0 },
  ];
  for (const sc of gradedScores) {
    const bin = bins.find((b) => sc >= b.min && sc < b.max) || bins[bins.length - 1];
    bin.count += 1;
  }

  const notStartedSlots = Math.max(0, totalAssignedSlots - totalSubmittedSlots - totalInProgressSlots);
  const completionBreakdown = [
    { name: 'Đã nộp bài', value: totalSubmittedSlots, color: '#06b6d4' },
    { name: 'Đang làm', value: totalInProgressSlots, color: '#f59e0b' },
    { name: 'Chưa làm', value: notStartedSlots, color: '#cbd5e1' },
  ];

  // Score trend by assignment chronologically
  const sortedAsgs = [...ws.assignments].sort(
    (a, b) => new Date(a.openAt).getTime() - new Date(b.openAt).getTime(),
  );
  const scoreTrend = sortedAsgs.map((asg) => {
    const subs = submittedSubs.filter((s) => s.assignmentId === asg.id && typeof s.totalScore === 'number');
    const avg =
      subs.length > 0
        ? round2(
            subs.reduce((acc, s) => acc + ((s.totalScore ?? 0) / (s.maxScore || 10)) * 10, 0) /
              subs.length,
          )
        : 0;
    const d = new Date(asg.openAt);
    const dateStr = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    return {
      label: asg.title.length > 22 ? `${asg.title.slice(0, 22)}…` : asg.title,
      avgScore: avg,
      submitted: subs.length,
      date: dateStr,
    };
  });

  return {
    classCount: ws.classrooms.length,
    studentCount: ws.students.length,
    examCount: ws.exams.length,
    assignmentCount: ws.assignments.length,
    submissionCount: submittedSubs.length,
    averageScore,
    pendingCount,
    examsByGrade,
    scoreDistribution: bins.map(({ range, count }) => ({ range, count })),
    completionBreakdown,
    scoreTrend,
  };
}

export function canStudentSeeScore(assignment: Assignment, submission: Submission): boolean {
  if (submission.status !== 'submitted') return false;
  if (assignment.showScorePolicy === 'after_submit') return true;
  if (assignment.showScorePolicy === 'after_close') {
    return assignment.closedManually || Date.now() >= new Date(assignment.closeAt).getTime();
  }
  return submission.publishedToParent;
}

export function canStudentSeeAnswers(assignment: Assignment, submission: Submission): boolean {
  if (submission.status !== 'submitted') return false;
  if (assignment.showAnswerPolicy === 'never') return false;
  if (assignment.showAnswerPolicy === 'after_submit') return true;
  if (assignment.showAnswerPolicy === 'after_close') {
    return assignment.closedManually || Date.now() >= new Date(assignment.closeAt).getTime();
  }
  return submission.publishedToParent;
}
