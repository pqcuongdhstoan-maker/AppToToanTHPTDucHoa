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
  SectionScoreBreakdown,
  StudentRecord,
  Submission,
  SubmissionAnswerValue,
  WorkspaceMode,
} from '../src/types.ts';
import { safeResolvePdfPath, type TokenPayload } from './cryptoUtils.ts';
import {
  buildDemoWorkspace,
  buildEmptyRealWorkspace,
  createEmptyTenantSpace,
  createStoredCredentials,
  ensureDemoSamplePdfs,
  getStaffOwnerKey,
  OWNER_ADMIN_KEY,
  updateStoredCredentialPin,
  type StoredCredentials,
  type TeacherTenantSpace,
  type TenantDataSlice,
  type WorkspaceData,
} from './demoSeed.ts';

export {
  OWNER_ADMIN_KEY,
  getStaffOwnerKey,
  createEmptyTenantSpace,
  createStoredCredentials,
  updateStoredCredentialPin,
  type TeacherTenantSpace,
  type TenantDataSlice,
};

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
export const MEDIA_ROOT_DEMO = path.join(DATA_ROOT, 'media', 'demo');
export const MEDIA_ROOT_REAL = path.join(DATA_ROOT, 'media', 'real');

const FILE_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

export interface StoredMediaRecord {
  mediaId: string;
  mimeType: string;
  filename: string;
  buffer: Buffer;
  ownerKey?: string;
}

export interface StoredPdfRecord {
  fileId: string;
  buffer: Buffer;
  ownerKey: string;
}

const demoMediaMemory = new Map<string, StoredMediaRecord>();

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
  'drawings',
  'aiDrafts',
  'staffTeachers',
  'staffCredentials',
] as const;

type KvKey = (typeof KV_KEYS)[number];

const TENANT_KV_KEYS = [
  'meta',
  'sheetConfig',
  'schoolYears',
  'classrooms',
  'students',
  'credentials',
  'exams',
  'assignments',
  'parentReports',
  'drawings',
  'aiDrafts',
] as const;

type TenantKvKey = (typeof TENANT_KV_KEYS)[number];

const OWNER_KEY_RE = /^(owner_admin|staff_[a-zA-Z0-9_-]{2,80})$/;

export function normalizeOwnerKey(raw: string | undefined | null): string {
  const s = String(raw || '').trim();
  return OWNER_KEY_RE.test(s) ? s : OWNER_ADMIN_KEY;
}

export function resolveSessionOwnerKey(session: TokenPayload | undefined | null): string {
  if (!session) return OWNER_ADMIN_KEY;
  if (session.role === 'teacher') {
    return session.teacherId ? normalizeOwnerKey(getStaffOwnerKey(session.teacherId)) : OWNER_ADMIN_KEY;
  }
  return normalizeOwnerKey(session.ownerKey);
}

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

function readTenantSliceValue(space: TeacherTenantSpace, key: TenantKvKey): unknown {
  if (key === 'meta') {
    return { ownerKey: space.ownerKey, initializedAt: space.initializedAt };
  }
  return space[key];
}

function applyTenantKvRow(space: TeacherTenantSpace, key: TenantKvKey, val: unknown): void {
  if (key === 'meta' && val && typeof val === 'object') {
    const m = val as { initializedAt?: string };
    if (typeof m.initializedAt === 'string' && m.initializedAt) {
      space.initializedAt = m.initializedAt;
    }
  } else if (key === 'sheetConfig') {
    space.sheetConfig = val && typeof val === 'object' ? (val as TeacherTenantSpace['sheetConfig']) : undefined;
  } else if (key === 'schoolYears' && Array.isArray(val)) {
    space.schoolYears = val;
  } else if (key === 'classrooms' && Array.isArray(val)) {
    space.classrooms = val;
  } else if (key === 'students' && Array.isArray(val)) {
    space.students = val;
  } else if (key === 'credentials' && val && typeof val === 'object') {
    space.credentials = val as Record<string, StoredCredentials>;
  } else if (key === 'exams' && Array.isArray(val)) {
    space.exams = val;
  } else if (key === 'assignments' && Array.isArray(val)) {
    space.assignments = val;
  } else if (key === 'parentReports' && Array.isArray(val)) {
    space.parentReports = val;
  } else if (key === 'drawings' && Array.isArray(val)) {
    space.drawings = val;
  } else if (key === 'aiDrafts' && Array.isArray(val)) {
    space.aiDrafts = val;
  }
}

export interface RealWorkspaceContext {
  ws: WorkspaceData;
  scopeOwnerKey: string | null;
  kvSnapshots: Partial<Record<KvKey, string>>;
  tenantKvSnapshots: Map<string, Partial<Record<TenantKvKey, string>>>;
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
          sql`CREATE TABLE IF NOT EXISTS app_tenant_kv (
            owner_key TEXT NOT NULL,
            key TEXT NOT NULL,
            value JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            PRIMARY KEY (owner_key, key)
          )`,
          sql`CREATE TABLE IF NOT EXISTS app_student_directory (
            username TEXT PRIMARY KEY,
            owner_key TEXT NOT NULL,
            student_id TEXT NOT NULL,
            role TEXT NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )`,
          sql`CREATE TABLE IF NOT EXISTS app_submissions (
            id TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            owner_key TEXT NOT NULL DEFAULT 'owner_admin',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )`,
          sql`ALTER TABLE app_submissions ADD COLUMN IF NOT EXISTS owner_key TEXT NOT NULL DEFAULT 'owner_admin'`,
          sql`CREATE INDEX IF NOT EXISTS idx_app_submissions_owner ON app_submissions (owner_key)`,
          sql`CREATE TABLE IF NOT EXISTS app_pdfs (
            file_id TEXT PRIMARY KEY,
            data BYTEA NOT NULL,
            owner_key TEXT NOT NULL DEFAULT 'owner_admin',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )`,
          sql`ALTER TABLE app_pdfs ADD COLUMN IF NOT EXISTS owner_key TEXT NOT NULL DEFAULT 'owner_admin'`,
          sql`CREATE TABLE IF NOT EXISTS app_media (
            media_id TEXT PRIMARY KEY,
            mime_type TEXT NOT NULL,
            filename TEXT NOT NULL DEFAULT '',
            data BYTEA NOT NULL,
            owner_key TEXT NOT NULL DEFAULT 'owner_admin',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )`,
          sql`ALTER TABLE app_media ADD COLUMN IF NOT EXISTS owner_key TEXT NOT NULL DEFAULT 'owner_admin'`,
        ]);
      } else if (IS_EPHEMERAL_STORAGE) {
        console.warn(
          `[WARN] Đang lưu dữ liệu trong thư mục tạm (${DATA_ROOT}) trên Vercel. Dữ liệu thật sẽ mất khi container khởi động lại; hãy kết nối Neon Postgres (DATABASE_URL) hoặc backend có ổ đĩa bền (DATA_DIR) để vận hành chính thức.`,
        );
      }
      fs.mkdirSync(DATA_ROOT, { recursive: true });
      fs.mkdirSync(PDF_ROOT_DEMO, { recursive: true });
      fs.mkdirSync(MEDIA_ROOT_DEMO, { recursive: true });
      if (!HAS_DATABASE) {
        fs.mkdirSync(PDF_ROOT_REAL, { recursive: true });
        fs.mkdirSync(MEDIA_ROOT_REAL, { recursive: true });
      }
      await ensureDemoSamplePdfs(PDF_ROOT_DEMO);
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export function ensureTeacherTenantSpace(
  ws: WorkspaceData,
  rawOwnerKey: string,
  carryOverLegacyDrawings = false,
): TeacherTenantSpace {
  const ownerKey = normalizeOwnerKey(rawOwnerKey);
  if (!ws.teacherWorkspaces) ws.teacherWorkspaces = {};
  const existing = ws.teacherWorkspaces[ownerKey];
  if (existing && existing.initializedAt) {
    if (!Array.isArray(existing.drawings)) existing.drawings = [];
    return existing;
  }
  const space = createEmptyTenantSpace(ownerKey);
  // Preserve any pre-multitenant drawings already tagged specifically with this staff teacher's ownerKey.
  if (carryOverLegacyDrawings && Array.isArray(ws.drawings) && ws.drawings.length > 0) {
    const ownedLegacy = ws.drawings.filter((d: any) => d?.ownerKey === ownerKey);
    if (ownedLegacy.length > 0) {
      space.drawings = ownedLegacy;
    }
  }
  ws.teacherWorkspaces[ownerKey] = space;
  return space;
}

export async function loadRealWorkspaceContext(
  scopeOwnerKey: string | null = OWNER_ADMIN_KEY,
): Promise<RealWorkspaceContext> {
  await initStorage();
  const sql = getSql();
  const ws = buildEmptyRealWorkspace();
  const kvSnapshots: Partial<Record<KvKey, string>> = {};
  const tenantKvSnapshots = new Map<string, Partial<Record<TenantKvKey, string>>>();
  const subSnapshots = new Map<string, string>();

  if (scopeOwnerKey === OWNER_ADMIN_KEY) {
    const [kvRaw, subRaw] = await sql.transaction(
      [
        sql`SELECT key, value FROM app_kv`,
        sql`SELECT id, data FROM app_submissions WHERE COALESCE(owner_key, 'owner_admin') = 'owner_admin' ORDER BY id ASC`,
      ],
      { readOnly: true },
    );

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
      } else if (key === 'drawings' && Array.isArray(val)) {
        ws.drawings = val;
      } else if (key === 'aiDrafts' && Array.isArray(val)) {
        ws.aiDrafts = val;
      } else if (key === 'staffTeachers' && Array.isArray(val)) {
        ws.staffTeachers = val;
      } else if (key === 'staffCredentials' && val && typeof val === 'object') {
        ws.staffCredentials = val;
      }
    }

    const subRows = subRaw as Record<string, any>[];
    ws.submissions = [];
    for (const row of subRows) {
      if (row.data && typeof row.data === 'object') {
        const sub = row.data as Submission;
        ws.submissions.push(sub);
        subSnapshots.set(String(row.id), JSON.stringify(sub));
      }
    }

    for (const key of KV_KEYS) {
      kvSnapshots[key] = serializeKv(ws[key]);
    }
    return { ws, scopeOwnerKey: OWNER_ADMIN_KEY, kvSnapshots, tenantKvSnapshots, subSnapshots, dirty: false };
  }

  if (scopeOwnerKey && scopeOwnerKey.startsWith('staff_')) {
    // Strictly load ONLY auth metadata + THIS staff teacher's isolated rows.
    // Admin's classes, students, exams, assignments, submissions, reports, and sheetConfig are NEVER loaded!
    const [metaKvRaw, tenantKvRaw, subRaw] = await sql.transaction(
      [
        sql`SELECT key, value FROM app_kv WHERE key IN ('teacher', 'staffTeachers', 'staffCredentials', 'drawings')`,
        sql`SELECT key, value FROM app_tenant_kv WHERE owner_key = ${scopeOwnerKey}`,
        sql`SELECT id, data FROM app_submissions WHERE owner_key = ${scopeOwnerKey} ORDER BY id ASC`,
      ],
      { readOnly: true },
    );

    let legacyDrawingsForTenant: any[] = [];
    for (const row of metaKvRaw as Record<string, any>[]) {
      const key = String(row.key || '') as KvKey;
      const val = row.value;
      if (key === 'teacher' && val && typeof val === 'object') {
        // Keep only non-personal global flag (demoEnabled) — never leak admin personal info into staff request
        ws.teacher = {
          ...ws.teacher,
          username: '',
          displayName: '',
          email: '',
          passwordHash: null,
          ownerVerified: false,
          demoEnabled: Boolean((val as any).demoEnabled),
        };
      } else if (key === 'staffTeachers' && Array.isArray(val)) {
        ws.staffTeachers = val;
      } else if (key === 'staffCredentials' && val && typeof val === 'object') {
        ws.staffCredentials = val;
      } else if (key === 'drawings' && Array.isArray(val)) {
        legacyDrawingsForTenant = val.filter((d: any) => d?.ownerKey === scopeOwnerKey);
      }
    }

    const tenantRows = tenantKvRaw as Record<string, any>[];
    const space = createEmptyTenantSpace(scopeOwnerKey);
    const hasExistingTenantRows = tenantRows.length > 0;
    if (hasExistingTenantRows) {
      for (const row of tenantRows) {
        applyTenantKvRow(space, String(row.key || '') as TenantKvKey, row.value);
      }
    } else if (legacyDrawingsForTenant.length > 0) {
      space.drawings = legacyDrawingsForTenant;
    }

    const subRows = subRaw as Record<string, any>[];
    space.submissions = [];
    for (const row of subRows) {
      if (row.data && typeof row.data === 'object') {
        const sub = row.data as Submission;
        space.submissions.push(sub);
        subSnapshots.set(String(row.id), JSON.stringify(sub));
      }
    }

    ws.teacherWorkspaces = { [scopeOwnerKey]: space };

    // Only allow staff request to flush staffTeachers / staffCredentials if staff edits own profile/password
    kvSnapshots.staffTeachers = serializeKv(ws.staffTeachers);
    kvSnapshots.staffCredentials = serializeKv(ws.staffCredentials);

    const tSnap: Partial<Record<TenantKvKey, string>> = {};
    for (const key of TENANT_KV_KEYS) {
      tSnap[key] = hasExistingTenantRows ? serializeKv(readTenantSliceValue(space, key)) : '__UNINITIALIZED__';
    }
    tenantKvSnapshots.set(scopeOwnerKey, tSnap);

    // If this is a legacy staff account logging in for the very first time without app_tenant_kv rows,
    // persist its one-time empty initialization cleanly.
    const needsFirstInitPersist = !hasExistingTenantRows;
    return {
      ws,
      scopeOwnerKey,
      kvSnapshots,
      tenantKvSnapshots,
      subSnapshots,
      dirty: needsFirstInitPersist,
    };
  }

  // Unauthenticated / login / status context: load ONLY minimal auth keys (never bulk exams/submissions)
  const kvRaw = await sql`SELECT key, value FROM app_kv WHERE key IN ('teacher', 'staffTeachers', 'staffCredentials', 'students', 'credentials')`;
  for (const row of kvRaw as Record<string, any>[]) {
    const key = String(row.key || '') as KvKey;
    const val = row.value;
    if (key === 'teacher' && val && typeof val === 'object') {
      ws.teacher = { ...ws.teacher, ...val };
    } else if (key === 'staffTeachers' && Array.isArray(val)) {
      ws.staffTeachers = val;
    } else if (key === 'staffCredentials' && val && typeof val === 'object') {
      ws.staffCredentials = val;
    } else if (key === 'students' && Array.isArray(val)) {
      ws.students = val;
    } else if (key === 'credentials' && val && typeof val === 'object') {
      ws.credentials = val;
    }
  }
  kvSnapshots.teacher = serializeKv(ws.teacher);
  kvSnapshots.staffTeachers = serializeKv(ws.staffTeachers);
  kvSnapshots.staffCredentials = serializeKv(ws.staffCredentials);
  return { ws, scopeOwnerKey: null, kvSnapshots, tenantKvSnapshots, subSnapshots, dirty: false };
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

  // 1. Flush only top-level app_kv keys tracked in this context's snapshot
  for (const key of Object.keys(ctx.kvSnapshots) as KvKey[]) {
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

  // Sync Admin student directory if Admin's students changed
  if (ctx.scopeOwnerKey === OWNER_ADMIN_KEY && nextKv.students !== undefined) {
    queries.push(sql`DELETE FROM app_student_directory WHERE owner_key = ${OWNER_ADMIN_KEY}`);
    for (const stu of ctx.ws.students) {
      const su = stu.studentUsername.trim().toLowerCase();
      const pu = stu.parentUsername.trim().toLowerCase();
      if (su) {
        queries.push(
          sql`INSERT INTO app_student_directory (username, owner_key, student_id, role, updated_at)
              VALUES (${su}, ${OWNER_ADMIN_KEY}, ${stu.id}, 'student', NOW())
              ON CONFLICT (username) DO UPDATE SET owner_key = EXCLUDED.owner_key, student_id = EXCLUDED.student_id, role = EXCLUDED.role, updated_at = NOW()`,
        );
      }
      if (pu) {
        queries.push(
          sql`INSERT INTO app_student_directory (username, owner_key, student_id, role, updated_at)
              VALUES (${pu}, ${OWNER_ADMIN_KEY}, ${stu.id}, 'parent', NOW())
              ON CONFLICT (username) DO UPDATE SET owner_key = EXCLUDED.owner_key, student_id = EXCLUDED.student_id, role = EXCLUDED.role, updated_at = NOW()`,
        );
      }
    }
  }

  // 2. Flush isolated per-teacher app_tenant_kv slices
  const nextTenantKv = new Map<string, Partial<Record<TenantKvKey, string>>>();
  for (const [ownerKey, space] of Object.entries(ctx.ws.teacherWorkspaces || {})) {
    if (!ownerKey.startsWith('staff_')) continue;
    const prevSnap = ctx.tenantKvSnapshots.get(ownerKey) || {};
    const changed: Partial<Record<TenantKvKey, string>> = {};
    for (const key of TENANT_KV_KEYS) {
      const serialized = serializeKv(readTenantSliceValue(space, key));
      if (serialized !== prevSnap[key]) {
        changed[key] = serialized;
        queries.push(
          sql`INSERT INTO app_tenant_kv (owner_key, key, value, updated_at)
              VALUES (${ownerKey}, ${key}, ${serialized}::jsonb, NOW())
              ON CONFLICT (owner_key, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        );
      }
    }
    if (Object.keys(changed).length > 0) {
      nextTenantKv.set(ownerKey, changed);
    }
    if (changed.students !== undefined) {
      queries.push(sql`DELETE FROM app_student_directory WHERE owner_key = ${ownerKey}`);
      for (const stu of space.students) {
        const su = stu.studentUsername.trim().toLowerCase();
        const pu = stu.parentUsername.trim().toLowerCase();
        if (su) {
          queries.push(
            sql`INSERT INTO app_student_directory (username, owner_key, student_id, role, updated_at)
                VALUES (${su}, ${ownerKey}, ${stu.id}, 'student', NOW())
                ON CONFLICT (username) DO UPDATE SET owner_key = EXCLUDED.owner_key, student_id = EXCLUDED.student_id, role = EXCLUDED.role, updated_at = NOW()`,
          );
        }
        if (pu) {
          queries.push(
            sql`INSERT INTO app_student_directory (username, owner_key, student_id, role, updated_at)
                VALUES (${pu}, ${ownerKey}, ${stu.id}, 'parent', NOW())
                ON CONFLICT (username) DO UPDATE SET owner_key = EXCLUDED.owner_key, student_id = EXCLUDED.student_id, role = EXCLUDED.role, updated_at = NOW()`,
          );
        }
      }
    }
  }

  // 3. Flush submissions strictly scoped to ctx.scopeOwnerKey
  const activeSubOwner = ctx.scopeOwnerKey;
  const activeSubs: Submission[] =
    activeSubOwner === OWNER_ADMIN_KEY
      ? ctx.ws.submissions
      : activeSubOwner && activeSubOwner.startsWith('staff_')
        ? ctx.ws.teacherWorkspaces?.[activeSubOwner]?.submissions || []
        : [];

  const seenSubIds = new Set<string>();
  const nextSub: [string, string][] = [];
  const deletedSubIds: string[] = [];

  if (activeSubOwner) {
    for (const sub of activeSubs) {
      seenSubIds.add(sub.id);
      const serialized = JSON.stringify(sub);
      if (serialized !== ctx.subSnapshots.get(sub.id)) {
        nextSub.push([sub.id, serialized]);
        queries.push(
          sql`INSERT INTO app_submissions (id, data, owner_key, updated_at)
              VALUES (${sub.id}, ${serialized}::jsonb, ${activeSubOwner}, NOW())
              ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, owner_key = EXCLUDED.owner_key, updated_at = NOW()`,
        );
      }
    }

    for (const prevId of ctx.subSnapshots.keys()) {
      if (!seenSubIds.has(prevId)) {
        deletedSubIds.push(prevId);
        queries.push(sql`DELETE FROM app_submissions WHERE id = ${prevId} AND owner_key = ${activeSubOwner}`);
      }
    }
  }

  if (queries.length > 0) {
    await sql.transaction(queries);
    for (const [k, v] of Object.entries(nextKv)) {
      ctx.kvSnapshots[k as KvKey] = v as string;
    }
    for (const [ok, changed] of nextTenantKv.entries()) {
      const snap = ctx.tenantKvSnapshots.get(ok) || {};
      for (const [k, v] of Object.entries(changed)) {
        snap[k as TenantKvKey] = v as string;
      }
      ctx.tenantKvSnapshots.set(ok, snap);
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
      if (!parsed.teacherWorkspaces || typeof parsed.teacherWorkspaces !== 'object') {
        parsed.teacherWorkspaces = {};
      }
      if (!Array.isArray(parsed.drawings)) {
        parsed.drawings = [];
      }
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

export function getTenantWorkspace(mode: WorkspaceMode, rawOwnerKey: string): TenantDataSlice {
  const ws = getWorkspace(mode);
  const ownerKey = normalizeOwnerKey(rawOwnerKey);
  if (ownerKey === OWNER_ADMIN_KEY) {
    if (!Array.isArray(ws.drawings)) ws.drawings = [];
    return ws;
  }
  return ensureTeacherTenantSpace(ws, ownerKey, true);
}

export async function findStudentOrParentForLogin(
  mode: WorkspaceMode,
  rawUsername: string,
): Promise<{
  ownerKey: string;
  role: 'student' | 'parent';
  student: StudentRecord;
  cred?: StoredCredentials;
} | null> {
  const u = rawUsername.trim().toLowerCase();
  if (!u) return null;
  const ws = getWorkspace(mode);

  // 1. Check Admin's students first (zero extra DB query, preserves all existing admin students!)
  const adminStu = ws.students.find((s) => s.studentUsername.toLowerCase() === u);
  if (adminStu) {
    return { ownerKey: OWNER_ADMIN_KEY, role: 'student', student: adminStu, cred: ws.credentials[adminStu.id] };
  }
  const adminPar = ws.students.find((s) => s.parentUsername.toLowerCase() === u);
  if (adminPar) {
    return { ownerKey: OWNER_ADMIN_KEY, role: 'parent', student: adminPar, cred: ws.credentials[adminPar.id] };
  }

  // 2. Database mode: look up student/parent in isolated per-teacher tenants
  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    const dirRows = (await sql`SELECT owner_key, student_id, role FROM app_student_directory WHERE username = ${u} LIMIT 1`) as Record<
      string,
      any
    >[];
    if (dirRows.length > 0) {
      const ok = normalizeOwnerKey(dirRows[0].owner_key);
      const role = dirRows[0].role === 'parent' ? 'parent' : 'student';
      const sid = String(dirRows[0].student_id || '');
      if (ok.startsWith('staff_')) {
        const kvRows = (await sql`SELECT key, value FROM app_tenant_kv WHERE owner_key = ${ok} AND key IN ('students', 'credentials')`) as Record<
          string,
          any
        >[];
        let students: StudentRecord[] = [];
        let creds: Record<string, StoredCredentials> = {};
        for (const r of kvRows) {
          if (r.key === 'students' && Array.isArray(r.value)) students = r.value;
          if (r.key === 'credentials' && r.value && typeof r.value === 'object') creds = r.value;
        }
        const matched = students.find(
          (s) => s.id === sid || (role === 'student' ? s.studentUsername.toLowerCase() === u : s.parentUsername.toLowerCase() === u),
        );
        if (matched) {
          return { ownerKey: ok, role, student: matched, cred: creds[matched.id] };
        }
      }
    }

    // Safety fallback scan across tenant students (covers any case where directory row was missing)
    const tenantStuRows = (await sql`SELECT owner_key, value FROM app_tenant_kv WHERE key = 'students'`) as Record<
      string,
      any
    >[];
    for (const row of tenantStuRows) {
      const ok = normalizeOwnerKey(row.owner_key);
      const list = Array.isArray(row.value) ? (row.value as StudentRecord[]) : [];
      const stuMatch = list.find((s) => s.studentUsername.toLowerCase() === u);
      const parMatch = !stuMatch ? list.find((s) => s.parentUsername.toLowerCase() === u) : undefined;
      const matched = stuMatch || parMatch;
      if (matched) {
        const credRows = (await sql`SELECT value FROM app_tenant_kv WHERE owner_key = ${ok} AND key = 'credentials' LIMIT 1`) as Record<
          string,
          any
        >[];
        const creds =
          credRows[0]?.value && typeof credRows[0].value === 'object'
            ? (credRows[0].value as Record<string, StoredCredentials>)
            : {};
        return {
          ownerKey: ok,
          role: stuMatch ? 'student' : 'parent',
          student: matched,
          cred: creds[matched.id],
        };
      }
    }
    return null;
  }

  // 3. Disk & Demo mode: scan all isolated teacherWorkspaces
  for (const [ownerKey, space] of Object.entries(ws.teacherWorkspaces || {})) {
    const stu = space.students.find((s) => s.studentUsername.toLowerCase() === u);
    if (stu) {
      return { ownerKey, role: 'student', student: stu, cred: space.credentials[stu.id] };
    }
    const par = space.students.find((s) => s.parentUsername.toLowerCase() === u);
    if (par) {
      return { ownerKey, role: 'parent', student: par, cred: space.credentials[par.id] };
    }
  }
  return null;
}

export async function getAllTakenLoginUsernames(mode: WorkspaceMode): Promise<Set<string>> {
  const ws = getWorkspace(mode);
  const taken = new Set<string>();
  if (ws.teacher?.username) taken.add(ws.teacher.username.toLowerCase());
  for (const t of ws.staffTeachers || []) {
    if (t.username) taken.add(t.username.toLowerCase());
  }
  for (const s of ws.students || []) {
    if (s.studentUsername) taken.add(s.studentUsername.toLowerCase());
    if (s.parentUsername) taken.add(s.parentUsername.toLowerCase());
  }
  for (const space of Object.values(ws.teacherWorkspaces || {})) {
    for (const s of space.students || []) {
      if (s.studentUsername) taken.add(s.studentUsername.toLowerCase());
      if (s.parentUsername) taken.add(s.parentUsername.toLowerCase());
    }
  }

  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    const [dirRows, adminStuRows, tenantStuRows, teacherRows] = await sql.transaction(
      [
        sql`SELECT username FROM app_student_directory`,
        sql`SELECT value FROM app_kv WHERE key = 'students'`,
        sql`SELECT value FROM app_tenant_kv WHERE key = 'students'`,
        sql`SELECT key, value FROM app_kv WHERE key IN ('teacher', 'staffTeachers')`,
      ],
      { readOnly: true },
    );
    for (const r of dirRows as Record<string, any>[]) {
      if (typeof r.username === 'string' && r.username) taken.add(r.username.toLowerCase());
    }
    for (const r of [...(adminStuRows as Record<string, any>[]), ...(tenantStuRows as Record<string, any>[])]) {
      const list = Array.isArray(r.value) ? (r.value as StudentRecord[]) : [];
      for (const s of list) {
        if (s.studentUsername) taken.add(s.studentUsername.toLowerCase());
        if (s.parentUsername) taken.add(s.parentUsername.toLowerCase());
      }
    }
    for (const r of teacherRows as Record<string, any>[]) {
      if (r.key === 'teacher' && r.value?.username) {
        taken.add(String(r.value.username).toLowerCase());
      } else if (r.key === 'staffTeachers' && Array.isArray(r.value)) {
        for (const t of r.value) {
          if (t?.username) taken.add(String(t.username).toLowerCase());
        }
      }
    }
  }

  return taken;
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

export async function savePdfBytes(
  mode: WorkspaceMode,
  fileId: string,
  buffer: Buffer,
  rawOwnerKey: string = OWNER_ADMIN_KEY,
): Promise<boolean> {
  if (!FILE_ID_RE.test(fileId)) return false;
  const ownerKey = normalizeOwnerKey(rawOwnerKey);
  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    const b64 = buffer.toString('base64');
    await sql`INSERT INTO app_pdfs (file_id, data, owner_key, updated_at)
              VALUES (${fileId}, decode(${b64}, 'base64'), ${ownerKey}, NOW())
              ON CONFLICT (file_id) DO UPDATE SET data = EXCLUDED.data, owner_key = EXCLUDED.owner_key, updated_at = NOW()`;
    return true;
  }
  const pdfDir = getPdfDir(mode);
  fs.mkdirSync(pdfDir, { recursive: true });
  const targetPath = safeResolvePdfPath(pdfDir, fileId);
  if (!targetPath) return false;
  fs.writeFileSync(targetPath, buffer);
  fs.writeFileSync(path.join(pdfDir, `${fileId}.meta.json`), JSON.stringify({ ownerKey }), 'utf8');
  return true;
}

export async function loadPdfRecord(mode: WorkspaceMode, fileId: string): Promise<StoredPdfRecord | null> {
  if (!FILE_ID_RE.test(fileId)) return null;
  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    const rows = (await sql`SELECT encode(data, 'base64') AS data_b64, COALESCE(owner_key, 'owner_admin') AS owner_key FROM app_pdfs WHERE file_id = ${fileId}`) as Record<
      string,
      any
    >[];
    const b64 = rows[0]?.data_b64;
    if (typeof b64 !== 'string' || b64.length === 0) return null;
    return {
      fileId,
      buffer: Buffer.from(b64, 'base64'),
      ownerKey: normalizeOwnerKey(rows[0]?.owner_key),
    };
  }
  const pdfDir = getPdfDir(mode);
  const targetPath = safeResolvePdfPath(pdfDir, fileId);
  if (!targetPath || !fs.existsSync(targetPath)) return null;
  let ownerKey = OWNER_ADMIN_KEY;
  const metaPath = path.join(pdfDir, `${fileId}.meta.json`);
  if (fs.existsSync(metaPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      ownerKey = normalizeOwnerKey(m?.ownerKey);
    } catch {
      // default OWNER_ADMIN_KEY for legacy files
    }
  }
  return { fileId, buffer: fs.readFileSync(targetPath), ownerKey };
}

export async function loadPdfBytes(mode: WorkspaceMode, fileId: string): Promise<Buffer | null> {
  const rec = await loadPdfRecord(mode, fileId);
  return rec ? rec.buffer : null;
}

import { resetDemoLiveCameraStore } from './liveCameraStore.ts';

export function resetDemoWorkspace(): void {
  demoWorkspace = buildDemoWorkspace();
  resetDemoLiveCameraStore();
}

export function getPdfDir(mode: WorkspaceMode): string {
  return mode === 'demo' ? PDF_ROOT_DEMO : PDF_ROOT_REAL;
}

export function getMediaDir(mode: WorkspaceMode): string {
  return mode === 'demo' ? MEDIA_ROOT_DEMO : MEDIA_ROOT_REAL;
}

export async function saveMediaBytes(
  mode: WorkspaceMode,
  mediaId: string,
  mimeType: string,
  filename: string,
  buffer: Buffer,
  rawOwnerKey: string = OWNER_ADMIN_KEY,
): Promise<boolean> {
  if (!FILE_ID_RE.test(mediaId)) return false;
  const ownerKey = normalizeOwnerKey(rawOwnerKey);
  if (mode === 'demo') {
    demoMediaMemory.set(mediaId, { mediaId, mimeType, filename, buffer: Buffer.from(buffer), ownerKey });
  }
  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    const b64 = buffer.toString('base64');
    await sql`INSERT INTO app_media (media_id, mime_type, filename, data, owner_key, created_at)
              VALUES (${mediaId}, ${mimeType}, ${filename}, decode(${b64}, 'base64'), ${ownerKey}, NOW())
              ON CONFLICT (media_id) DO UPDATE SET mime_type = EXCLUDED.mime_type, filename = EXCLUDED.filename, data = EXCLUDED.data, owner_key = EXCLUDED.owner_key`;
    return true;
  }
  const mediaDir = getMediaDir(mode);
  fs.mkdirSync(mediaDir, { recursive: true });
  const binPath = path.join(mediaDir, `${mediaId}.bin`);
  const metaPath = path.join(mediaDir, `${mediaId}.json`);
  fs.writeFileSync(binPath, buffer);
  fs.writeFileSync(metaPath, JSON.stringify({ mimeType, filename, ownerKey }), 'utf8');
  return true;
}

export async function saveMediaBatch(
  mode: WorkspaceMode,
  items: StoredMediaRecord[],
  rawOwnerKey: string = OWNER_ADMIN_KEY,
): Promise<void> {
  if (items.length === 0) return;
  const defaultOwner = normalizeOwnerKey(rawOwnerKey);
  const valid = items.filter((it) => FILE_ID_RE.test(it.mediaId));
  if (valid.length === 0) return;

  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    // Chunk transactions (max 40 statements per batch to stay well under payload limits)
    const CHUNK = 40;
    for (let i = 0; i < valid.length; i += CHUNK) {
      const slice = valid.slice(i, i + CHUNK);
      const queries = slice.map((it) => {
        const b64 = it.buffer.toString('base64');
        const ownerKey = normalizeOwnerKey(it.ownerKey || defaultOwner);
        return sql`INSERT INTO app_media (media_id, mime_type, filename, data, owner_key, created_at)
                   VALUES (${it.mediaId}, ${it.mimeType}, ${it.filename}, decode(${b64}, 'base64'), ${ownerKey}, NOW())
                   ON CONFLICT (media_id) DO UPDATE SET mime_type = EXCLUDED.mime_type, filename = EXCLUDED.filename, data = EXCLUDED.data, owner_key = EXCLUDED.owner_key`;
      });
      await sql.transaction(queries);
    }
    return;
  }

  for (const it of valid) {
    await saveMediaBytes(mode, it.mediaId, it.mimeType, it.filename, it.buffer, it.ownerKey || defaultOwner);
  }
}

export async function loadMediaItem(
  mode: WorkspaceMode,
  mediaId: string,
): Promise<(StoredMediaRecord & { ownerKey: string }) | null> {
  if (!FILE_ID_RE.test(mediaId)) return null;
  if (mode === 'demo') {
    const mem = demoMediaMemory.get(mediaId);
    if (mem) return { ...mem, ownerKey: normalizeOwnerKey(mem.ownerKey) };
  }
  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    const rows = (await sql`SELECT media_id, mime_type, filename, encode(data, 'base64') AS data_b64, COALESCE(owner_key, 'owner_admin') AS owner_key
                            FROM app_media WHERE media_id = ${mediaId}`) as Record<string, any>[];
    const row = rows[0];
    if (!row || typeof row.data_b64 !== 'string') return null;
    return {
      mediaId: String(row.media_id),
      mimeType: String(row.mime_type || 'application/octet-stream'),
      filename: String(row.filename || ''),
      buffer: Buffer.from(row.data_b64, 'base64'),
      ownerKey: normalizeOwnerKey(row.owner_key),
    };
  }
  const mediaDir = getMediaDir(mode);
  const binPath = path.join(mediaDir, `${mediaId}.bin`);
  const metaPath = path.join(mediaDir, `${mediaId}.json`);
  if (!fs.existsSync(binPath)) return null;
  let mimeType = 'application/octet-stream';
  let filename = '';
  let ownerKey = OWNER_ADMIN_KEY;
  if (fs.existsSync(metaPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (m?.mimeType) mimeType = String(m.mimeType);
      if (m?.filename) filename = String(m.filename);
      if (m?.ownerKey) ownerKey = normalizeOwnerKey(m.ownerKey);
    } catch {
      // ignore
    }
  }
  return { mediaId, mimeType, filename, buffer: fs.readFileSync(binPath), ownerKey };
}

export async function loadMediaBatch(
  mode: WorkspaceMode,
  mediaIds: string[],
  requiredOwnerKey?: string,
): Promise<Record<string, { mimeType: string; filename: string; dataBase64: string }>> {
  const uniqueIds = Array.from(new Set(mediaIds.filter((id) => FILE_ID_RE.test(id))));
  const out: Record<string, { mimeType: string; filename: string; dataBase64: string }> = {};
  if (uniqueIds.length === 0) return out;
  const scopedOwner = requiredOwnerKey ? normalizeOwnerKey(requiredOwnerKey) : null;

  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    const rows = (scopedOwner
      ? await sql`SELECT media_id, mime_type, filename, encode(data, 'base64') AS data_b64
                  FROM app_media
                  WHERE media_id = ANY(${uniqueIds}) AND COALESCE(owner_key, 'owner_admin') = ${scopedOwner}`
      : await sql`SELECT media_id, mime_type, filename, encode(data, 'base64') AS data_b64
                  FROM app_media
                  WHERE media_id = ANY(${uniqueIds})`) as Record<string, any>[];
    for (const row of rows) {
      if (typeof row.data_b64 === 'string') {
        out[String(row.media_id)] = {
          mimeType: String(row.mime_type || 'application/octet-stream'),
          filename: String(row.filename || ''),
          dataBase64: row.data_b64,
        };
      }
    }
    return out;
  }

  for (const id of uniqueIds) {
    const rec = await loadMediaItem(mode, id);
    if (rec && (!scopedOwner || rec.ownerKey === scopedOwner)) {
      out[id] = {
        mimeType: rec.mimeType,
        filename: rec.filename,
        dataBase64: rec.buffer.toString('base64'),
      };
    }
  }
  return out;
}

export async function deleteMediaItem(
  mode: WorkspaceMode,
  mediaId: string,
  requiredOwnerKey?: string,
): Promise<boolean> {
  if (!FILE_ID_RE.test(mediaId)) return false;
  const scopedOwner = requiredOwnerKey ? normalizeOwnerKey(requiredOwnerKey) : null;
  let removed = false;
  if (mode === 'demo') {
    const existing = demoMediaMemory.get(mediaId);
    if (existing && (!scopedOwner || normalizeOwnerKey(existing.ownerKey) === scopedOwner)) {
      demoMediaMemory.delete(mediaId);
      removed = true;
    }
  }
  if (mode === 'real' && HAS_DATABASE) {
    await initStorage();
    const sql = getSql();
    if (scopedOwner) {
      await sql`DELETE FROM app_media WHERE media_id = ${mediaId} AND COALESCE(owner_key, 'owner_admin') = ${scopedOwner}`;
    } else {
      await sql`DELETE FROM app_media WHERE media_id = ${mediaId}`;
    }
    return true;
  }
  const mediaDir = getMediaDir(mode);
  const binPath = path.join(mediaDir, `${mediaId}.bin`);
  const metaPath = path.join(mediaDir, `${mediaId}.json`);
  if (fs.existsSync(metaPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (scopedOwner && normalizeOwnerKey(m?.ownerKey) !== scopedOwner) {
        return false;
      }
    } catch {
      // ignore corrupted meta
    }
  }
  if (fs.existsSync(binPath)) {
    try {
      fs.unlinkSync(binPath);
      removed = true;
    } catch {
      // ignore
    }
  }
  if (fs.existsSync(metaPath)) {
    try {
      fs.unlinkSync(metaPath);
    } catch {
      // ignore
    }
  }
  return removed;
}

export async function purgeExpiredCameraSnapshots(
  mode: WorkspaceMode,
  ownerKey: string,
  tws: TenantDataSlice,
  nowMs: number = Date.now(),
): Promise<number> {
  let purgedCount = 0;
  const nowIso = new Date(nowMs).toISOString();
  for (const sub of tws.submissions) {
    if (!sub.cameraSnapshotMediaId || !sub.cameraSnapshotExpiresAt) continue;
    const expMs = new Date(sub.cameraSnapshotExpiresAt).getTime();
    if (!Number.isFinite(expMs) || nowMs < expMs) continue;
    const mediaId = sub.cameraSnapshotMediaId;
    await deleteMediaItem(mode, mediaId, ownerKey);
    sub.cameraSnapshotMediaId = undefined;
    sub.cameraSnapshotDeletedAt = nowIso;
    sub.cameraSnapshotDeletedReason = 'retention_expired';
    sub.cameraAccessLogs = [
      ...(sub.cameraAccessLogs || []),
      {
        id: `clog_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        actorRole: 'system',
        actorUsername: 'system',
        actorDisplayName: 'Hệ thống tự xóa đúng hạn',
        action: 'retention_purge',
        at: nowIso,
      },
    ];
    purgedCount += 1;
  }
  return purgedCount;
}

export function deriveVnSemesterLabel(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(d);
  const year = Number(parts.find((p) => p.type === 'year')?.value || 0);
  const month = Number(parts.find((p) => p.type === 'month')?.value || 0);
  if (!year || !month) return '';
  if (month >= 8) {
    return `HK1 (${year}-${year + 1})`;
  }
  if (month === 1) {
    return `HK1 (${year - 1}-${year})`;
  }
  return `HK2 (${year - 1}-${year})`;
}

export function closeActiveCameraTracking(sub: Submission, nowIso: string): void {
  if (sub.liveCameraRequired && !sub.liveCameraExempt) {
    sub.liveCameraStatus = 'ended';
    sub.liveCameraLastSignalAt = nowIso;
    sub.liveCameraSessionVersion = (sub.liveCameraSessionVersion || 1) + 1;
  }
  if (!sub.cameraRequired || sub.cameraExempt) return;
  if (Array.isArray(sub.cameraInterruptions)) {
    for (const intr of sub.cameraInterruptions) {
      if (!intr.endedAt) {
        intr.endedAt = nowIso;
        const startMs = new Date(intr.startedAt).getTime();
        const endMs = new Date(nowIso).getTime();
        intr.durationSeconds = Number.isFinite(startMs) && Number.isFinite(endMs)
          ? Math.max(0, Math.round((endMs - startMs) / 1000))
          : 0;
      }
    }
  }
  sub.cameraStatus = 'ended';
  sub.cameraLastHeartbeatAt = nowIso;
}

export function computeSectionBreakdown(
  exam: Exam | undefined,
  sub: Submission,
): SectionScoreBreakdown[] | undefined {
  if (!exam || !Array.isArray(exam.questions) || exam.questions.length === 0) return undefined;
  const qScores = sub.questionScores;
  if (!qScores || typeof qScores !== 'object') return undefined;

  const partOrder: Array<{ part: 'I' | 'II' | 'III' | 'IV'; label: string }> = [
    { part: 'I', label: 'Phần I · Trắc nghiệm' },
    { part: 'II', label: 'Phần II · Đúng / Sai' },
    { part: 'III', label: 'Phần III · Trả lời ngắn' },
    { part: 'IV', label: 'Phần IV · Tự luận' },
  ];

  const buckets: Record<'I' | 'II' | 'III' | 'IV', Question[]> = {
    I: [],
    II: [],
    III: [],
    IV: [],
  };

  for (const q of exam.questions) {
    if (q.type === 'mcq') buckets.I.push(q);
    else if (q.type === 'true_false') buckets.II.push(q);
    else if (q.type === 'short_answer') buckets.III.push(q);
    else if (q.type === 'essay') buckets.IV.push(q);
  }

  const out: SectionScoreBreakdown[] = [];
  for (const meta of partOrder) {
    const qs = buckets[meta.part];
    if (qs.length === 0) continue;
    const maxScore = round2(qs.reduce((acc, q) => acc + (Number(q.points) || 0), 0));

    if (meta.part === 'IV' && sub.pendingEssayGrading) {
      out.push({
        part: meta.part,
        label: meta.label,
        score: null,
        maxScore,
        questionCount: qs.length,
        pending: true,
      });
      continue;
    }

    // Only emit a real section score if we genuinely have stored per-question scores (never divide evenly!)
    const hasAllQuestionScores = qs.every((q) => typeof qScores[q.id] === 'number' && Number.isFinite(qScores[q.id]));
    if (hasAllQuestionScores) {
      const sum = round2(qs.reduce((acc, q) => acc + (qScores[q.id] ?? 0), 0));
      out.push({
        part: meta.part,
        label: meta.label,
        score: sum,
        maxScore,
        questionCount: qs.length,
      });
    } else if (meta.part === 'IV' && typeof sub.essayScore === 'number' && Number.isFinite(sub.essayScore)) {
      out.push({
        part: meta.part,
        label: meta.label,
        score: round2(sub.essayScore),
        maxScore,
        questionCount: qs.length,
      });
    }
  }
  return out.length > 0 ? out : undefined;
}

export function sanitizeSubmissionForStudent(
  sub: Submission,
  showScore: boolean,
): Record<string, any> {
  const safe: Record<string, any> = {
    id: sub.id,
    assignmentId: sub.assignmentId,
    examId: sub.examId,
    studentId: sub.studentId,
    attemptNumber: sub.attemptNumber,
    status: sub.status,
    startedAt: sub.startedAt,
    deadlineAt: sub.deadlineAt,
    submittedAt: sub.submittedAt,
    submitReason: sub.submitReason,
    answers: sub.answers,
    flaggedQuestionIds: sub.flaggedQuestionIds,
    pendingEssayGrading: Boolean(sub.pendingEssayGrading),
    maxScore: sub.maxScore,
    publishedToParent: Boolean(sub.publishedToParent),
    cameraRequired: Boolean(sub.cameraRequired),
    cameraExempt: Boolean(sub.cameraExempt),
    cameraStatus: sub.cameraStatus,
    cameraLastHeartbeatAt: sub.cameraLastHeartbeatAt,
    cameraHasSnapshot: Boolean(sub.cameraSnapshotMediaId),
    liveCameraRequired: Boolean(sub.liveCameraRequired),
    liveCameraExempt: Boolean(sub.liveCameraExempt),
    liveCameraIncludeSnapshot: Boolean(sub.liveCameraIncludeSnapshot),
    liveCameraStatus: sub.liveCameraStatus,
    liveCameraLastSignalAt: sub.liveCameraLastSignalAt,
    liveCameraPolicyVersion: sub.liveCameraPolicyVersion,
    // Strictly NEVER leak liveCameraRoomName or participant identity details in bulk submission payloads!
  };
  if (showScore) {
    safe.autoScore = sub.autoScore;
    safe.essayScore = sub.essayScore;
    safe.totalScore = sub.totalScore;
    safe.questionScores = sub.questionScores;
    safe.teacherFeedback = sub.teacherFeedback;
  } else {
    // Strictly do NOT expose hidden scores, per-question scores, essay scores, or unpublished teacher feedback!
    safe.autoScore = null;
    safe.essayScore = null;
    safe.totalScore = null;
  }
  return safe;
}

const STRICT_DECIMAL_RE = /^[+-]?\d+(?:[.,]\d+)?$/;

function canonicalizeDecimalToken(raw: string): string {
  // Replace comma with dot, remove optional leading '+', preserve minus sign and exact digits (no rounding!)
  let s = raw.replace(/,/g, '.');
  if (s.startsWith('+')) s = s.slice(1);
  return s;
}

function isShortAnswerCorrect(rawGiven: string | undefined, rawExpected: string | undefined): boolean {
  const given = (rawGiven ?? '').trim();
  const expected = (rawExpected ?? '').trim();
  // Blank input NEVER equals "0" or any answer!
  if (given === '' || expected === '') return false;
  if (given === expected) return true;

  const compactGiven = given.replace(/\s+/g, '');
  const compactExpected = expected.replace(/\s+/g, '');
  if (compactGiven === compactExpected) return true;

  // Treat 2,5 and 2.5 (or -2,5 and -2.5) as equivalent ONLY when both are clearly formatted decimal numbers
  if (STRICT_DECIMAL_RE.test(compactGiven) && STRICT_DECIMAL_RE.test(compactExpected)) {
    return canonicalizeDecimalToken(compactGiven) === canonicalizeDecimalToken(compactExpected);
  }
  return false;
}

const BGD_2025_TF_TIERS: Record<number, number> = {
  0: 0,
  1: 0.1,
  2: 0.25,
  3: 0.5,
  4: 1.0,
};

/**
 * Automatic grading strictly respects `question.answerApproved === true`.
 * Unapproved answers are NEVER used for grading.
 * Supports BGD 2025 tiered True/False scoring (0->0, 1->0.1, 2->0.25, 3->0.5, 4->1.0)
 * and keeps totalScore = null when ungraded essays exist ("Chờ chấm tự luận").
 */
export function gradeSubmission(
  exam: Exam,
  answers: Record<string, SubmissionAnswerValue>,
  existingEssayScore: number | null = null,
  existingEssayQuestionScores?: Record<string, number>,
): {
  autoScore: number;
  totalScore: number | null;
  hasEssay: boolean;
  pendingEssayGrading: boolean;
  questionScores: Record<string, number>;
} {
  let autoScore = 0;
  let hasEssay = false;
  const questionScores: Record<string, number> = {};

  for (const q of exam.questions) {
    const ans = answers[q.id];
    if (q.type === 'essay') {
      hasEssay = true;
      if (existingEssayQuestionScores && typeof existingEssayQuestionScores[q.id] === 'number') {
        questionScores[q.id] = round2(existingEssayQuestionScores[q.id]);
      }
      continue;
    }
    if (!q.answerApproved) {
      questionScores[q.id] = 0;
      continue;
    }

    if (q.type === 'mcq') {
      const chosen = (ans?.choice || '').trim().toUpperCase();
      const expected = (q.correctAnswer || '').trim().toUpperCase();
      const earned = chosen !== '' && expected !== '' && chosen === expected ? q.points : 0;
      questionScores[q.id] = round2(earned);
      autoScore += earned;
    } else if (q.type === 'short_answer') {
      const earned = isShortAnswerCorrect(ans?.shortText, q.correctAnswer) ? q.points : 0;
      questionScores[q.id] = round2(earned);
      autoScore += earned;
    } else if (q.type === 'true_false' && q.subItems && q.subItems.length > 0) {
      const sec = exam.sections?.find((s) => s.key === q.sectionKey);
      const mode = sec?.tfScoringMode || exam.tfScoringMode || 'linear';
      let qEarned = 0;
      if (mode === 'bgd_2025' && q.subItems.length === 4) {
        let correctCount = 0;
        for (const item of q.subItems) {
          const studentVal = ans?.tf?.[item.key];
          // Strictly distinguish boolean false ("Sai") from undefined ("chưa trả lời")
          if (typeof studentVal === 'boolean' && typeof item.correct === 'boolean' && studentVal === item.correct) {
            correctCount++;
          }
        }
        const tiers = exam.tfScoringTiers;
        const tierMap: Record<number, number> = {
          0: 0,
          1: tiers?.one ?? BGD_2025_TF_TIERS[1],
          2: tiers?.two ?? BGD_2025_TF_TIERS[2],
          3: tiers?.three ?? BGD_2025_TF_TIERS[3],
          4: tiers?.four ?? BGD_2025_TF_TIERS[4],
        };
        const ratio = tierMap[correctCount] ?? 0;
        qEarned = ratio * q.points;
      } else {
        const defaultPerItem = q.points / q.subItems.length;
        for (const item of q.subItems) {
          const studentVal = ans?.tf?.[item.key];
          if (typeof studentVal === 'boolean' && typeof item.correct === 'boolean' && studentVal === item.correct) {
            qEarned += item.points ?? defaultPerItem;
          }
        }
      }
      questionScores[q.id] = round2(qEarned);
      autoScore += qEarned;
    }
  }

  autoScore = round2(autoScore);
  const pendingEssayGrading = hasEssay && existingEssayScore === null;
  const totalScore: number | null = hasEssay
    ? existingEssayScore !== null
      ? round2(Math.min(exam.maxScore || 10, autoScore + existingEssayScore))
      : null
    : autoScore;

  return { autoScore, totalScore, hasEssay, pendingEssayGrading, questionScores };
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const MEDIA_TOKEN_RE = /\[\[media:([a-zA-Z0-9_-]+)\]\]/g;
const TABLE_TOKEN_RE = /\[\[table:([a-zA-Z0-9_-]+)\]\]/g;

export function extractMediaOccurrenceIds(text: string | undefined): string[] {
  if (!text) return [];
  const ids: string[] = [];
  let m: RegExpExecArray | null;
  const re = new RegExp(MEDIA_TOKEN_RE.source, 'g');
  while ((m = re.exec(text)) !== null) {
    ids.push(m[1]);
  }
  return ids;
}

export function extractTableIds(text: string | undefined): string[] {
  if (!text) return [];
  const ids: string[] = [];
  let m: RegExpExecArray | null;
  const re = new RegExp(TABLE_TOKEN_RE.source, 'g');
  while ((m = re.exec(text)) !== null) {
    ids.push(m[1]);
  }
  return ids;
}

export function collectStudentVisibleAssets(
  exam: Exam,
  allowAnswers: boolean,
  allowSolutions: boolean = allowAnswers,
): { occIds: Set<string>; tableIds: Set<string>; audioMediaIds: Set<string> } {
  const occIds = new Set<string>();
  const tableIds = new Set<string>();
  const audioMediaIds = new Set<string>();

  const scanText = (s?: string) => {
    if (!s) return;
    for (const id of extractMediaOccurrenceIds(s)) occIds.add(id);
    for (const tid of extractTableIds(s)) {
      if (!tableIds.has(tid)) {
        tableIds.add(tid);
        const tbl = exam.tableMap?.[tid];
        if (tbl) {
          for (const row of tbl.rows) {
            for (const cell of row) scanText(cell.text);
          }
        }
      }
    }
  };

  for (const sec of exam.sections || []) {
    scanText(sec.title);
    scanText(sec.instructions);
  }
  for (const q of exam.questions) {
    scanText(q.prompt);
    for (const rmid of q.rightSideMediaIds || []) occIds.add(rmid);
    if (q.audioMediaId) audioMediaIds.add(q.audioMediaId);
    for (const opt of q.options || []) scanText(opt.text);
    for (const sub of q.subItems || []) scanText(sub.text);
    for (const es of q.essaySubItems || []) scanText(es.text);
    if (allowSolutions && (q.answerApproved || q.type === 'essay')) {
      scanText(q.solution);
    }
  }
  return { occIds, tableIds, audioMediaIds };
}

export function collectStudentVisibleOccurrenceIds(
  exam: Exam,
  allowAnswers: boolean,
  allowSolutions: boolean = allowAnswers,
): Set<string> {
  return collectStudentVisibleAssets(exam, allowAnswers, allowSolutions).occIds;
}

export function collectStudentAllowedMediaIds(
  exam: Exam,
  allowAnswers: boolean,
  allowSolutions: boolean = allowAnswers,
): Set<string> {
  const { occIds, audioMediaIds } = collectStudentVisibleAssets(exam, allowAnswers, allowSolutions);
  const mediaIds = new Set<string>(audioMediaIds);
  if (exam.mediaMap) {
    for (const occId of occIds) {
      const item = exam.mediaMap[occId];
      // NEVER expose originalMediaId or oleMediaId to students
      if (item && item.mediaId) {
        mediaIds.add(item.mediaId);
      }
    }
  }
  return mediaIds;
}

/**
 * Validates whether an exam has critical errors that must block publishing/assigning.
 * Missing solutions alone NEVER block publishing!
 */
export function validateExamPublishable(exam: Exam): string[] {
  const blocking: string[] = [];

  if (exam.source === 'pdf' && (!exam.pdfStudentFileId || !exam.pdfStudentPreviewConfirmed)) {
    blocking.push(
      'Đề PDF bắt buộc phải tạo và xem trước Bản học sinh (đã loại bỏ đáp án/lời giải) trước khi giao bài.',
    );
  }

  if (exam.source === 'word') {
    if (exam.wordStats?.boundaryStatus === 'ambiguous' && !exam.boundaryConfirmed) {
      blocking.push(
        'Ranh giới giữa vùng đề thi và vùng đáp án đang mơ hồ. Vui lòng kiểm tra và xác nhận trước khi giao bài.',
      );
    }

    const { occIds: usedOccIds } = collectStudentVisibleAssets(exam, false, false);
    for (const occId of usedOccIds) {
      const item = exam.mediaMap?.[occId];
      if (!item || item.status === 'missing' || item.status === 'unrenderable' || !item.mediaId) {
        blocking.push(
          `Đề còn hình ảnh/công thức bị thiếu hoặc lỗi hiển thị (${item?.errorMessage || occId}). Vui lòng gắn lại ảnh trước khi giao bài.`,
        );
      }
    }

    const seenComposite = new Set<string>();
    for (const q of exam.questions) {
      const qLabel = `${q.sectionKey ? `Phần ${q.sectionKey} – ` : ''}${q.labelPrefix || 'Câu'} ${q.originalNumber ?? q.number}`;
      const cKey = `${q.sectionKey || 'I'}:${q.originalNumber ?? q.number}`;
      if (seenComposite.has(cKey)) {
        blocking.push(`Trùng số câu: ${qLabel} xuất hiện nhiều hơn một lần trong cùng phần.`);
      }
      seenComposite.add(cKey);

      if (q.answerConflicts && q.answerConflicts.length > 0) {
        blocking.push(`${qLabel}: còn xung đột đáp án chưa được giáo viên chọn quyết định.`);
      }

      if (q.type === 'mcq') {
        if (!q.options || q.options.length < 4 || q.options.some((o) => !o.text.trim())) {
          blocking.push(`${qLabel}: chưa đủ 4 phương án A, B, C, D.`);
        }
        if (!q.correctAnswer || !/^[A-Z]$/.test(q.correctAnswer.trim().toUpperCase())) {
          blocking.push(`${qLabel}: thiếu đáp án đúng để tự chấm.`);
        }
      } else if (q.type === 'true_false') {
        if (!q.subItems || q.subItems.length < 4) {
          blocking.push(`${qLabel}: chưa đủ 4 ý a), b), c), d).`);
        } else if (q.subItems.some((s) => typeof s.correct !== 'boolean')) {
          blocking.push(`${qLabel}: còn ý Đúng/Sai chưa có đáp án.`);
        }
      } else if (q.type === 'short_answer') {
        if (q.correctAnswer === undefined || q.correctAnswer.trim() === '') {
          blocking.push(`${qLabel}: thiếu đáp án trả lời ngắn.`);
        }
      }
      // Note: Essay questions without rubric/solution do NOT block publishing; teacher grades manually.
    }
  }

  if (exam.source === 'ai') {
    const { occIds: usedOccIds } = collectStudentVisibleAssets(exam, false, false);
    for (const occId of usedOccIds) {
      const item = exam.mediaMap?.[occId];
      if (!item || item.status === 'missing' || item.status === 'unrenderable' || !item.mediaId) {
        blocking.push(
          `Đề AI còn hình ảnh/công thức bị thiếu hoặc lỗi hiển thị (${item?.errorMessage || occId}). Vui lòng dựng lại hoặc gắn ảnh trước khi giao bài.`,
        );
      }
    }
    for (const q of exam.questions) {
      const qLabel = `${q.sectionKey ? `Phần ${q.sectionKey} – ` : ''}${q.labelPrefix || 'Câu'} ${q.originalNumber ?? q.number}`;
      if (q.aiMeta?.verification?.status === 'error') {
        blocking.push(`${qLabel}: còn lỗi toán học hoặc hình vẽ (${q.aiMeta.verification.summary}). Vui lòng sửa trước khi giao bài.`);
      }
      if (q.aiMeta?.provenance?.sourceAnswerConflict && !q.aiMeta.provenance.sourceAnswerConflict.resolvedByTeacher) {
        blocking.push(`${qLabel}: còn mâu thuẫn đáp án nguồn chưa được giáo viên xác nhận.`);
      }
      if (q.type === 'mcq' && (!q.options || q.options.length < 4 || !q.correctAnswer)) {
        blocking.push(`${qLabel}: chưa đủ 4 phương án hoặc thiếu đáp án đúng.`);
      } else if (q.type === 'true_false' && (!q.subItems || q.subItems.some((s) => typeof s.correct !== 'boolean'))) {
        blocking.push(`${qLabel}: còn ý Đúng/Sai chưa có đáp án.`);
      } else if (q.type === 'short_answer' && (!q.correctAnswer || q.correctAnswer.trim() === '')) {
        blocking.push(`${qLabel}: thiếu đáp án trả lời ngắn.`);
      }
    }
  }

  return blocking;
}

/**
 * Strips answers, solutions, rubrics, original Word blocks, and teacher-only media from an Exam before sending to students.
 * Independently enforces `allowAnswers` and `allowSolutions` on the server!
 */
export function sanitizeExamForStudent(
  exam: Exam,
  allowAnswers: boolean,
  allowSolutions: boolean = allowAnswers,
): Exam {
  const { occIds: visibleOccIds, tableIds: visibleTableIds } = collectStudentVisibleAssets(
    exam,
    allowAnswers,
    allowSolutions,
  );
  const sanitizedMediaMap: Exam['mediaMap'] = exam.mediaMap ? {} : undefined;
  if (exam.mediaMap && sanitizedMediaMap) {
    for (const occId of visibleOccIds) {
      const item = exam.mediaMap[occId];
      if (item) {
        sanitizedMediaMap[occId] = {
          id: item.id,
          mediaId: item.mediaId,
          mimeType: item.mimeType,
          kind: item.kind,
          positionHint: item.positionHint,
          widthPt: item.widthPt,
          heightPt: item.heightPt,
          displayWidthPx: item.displayWidthPx,
          verticalOffsetPt: item.verticalOffsetPt,
          caption: item.caption,
          alt: item.alt,
          crop: item.crop,
          rotateDeg: item.rotateDeg,
          status: item.status,
          // NEVER include originalMediaId, oleMediaId, sourceTarget, or internal error paths
        };
      }
    }
  }

  const sanitizedTableMap: Exam['tableMap'] = exam.tableMap ? {} : undefined;
  if (exam.tableMap && sanitizedTableMap) {
    for (const tid of visibleTableIds) {
      if (exam.tableMap[tid]) sanitizedTableMap[tid] = exam.tableMap[tid];
    }
  }

  const sanitizedSections = exam.sections?.map((sec) => ({
    key: sec.key,
    title: sec.title,
    instructions: sec.instructions,
    questionType: sec.questionType,
    pointsPerQuestion: sec.pointsPerQuestion,
    totalPoints: sec.totalPoints,
    tfScoringMode: sec.tfScoringMode,
    // NEVER include sec.rubricText
  }));

  const sanitizedQuestions: Question[] = exam.questions.map((q) => {
    const canRevealAns = allowAnswers && (q.answerApproved || q.type === 'essay');
    const canRevealSol = allowSolutions && (q.answerApproved || q.type === 'essay');
    return {
      id: q.id,
      number: q.number,
      originalNumber: q.originalNumber,
      labelPrefix: q.labelPrefix,
      questionCode: q.questionCode,
      sectionKey: q.sectionKey,
      section: q.section,
      type: q.type,
      prompt: q.prompt,
      imageDataUrl: q.imageDataUrl,
      rightSideMediaIds: q.rightSideMediaIds,
      audioMediaId: q.audioMediaId,
      audioFilename: q.audioFilename,
      options: q.options,
      subItems: q.subItems?.map((sub) => ({
        key: sub.key,
        text: sub.text,
        points: sub.points,
        ...(canRevealAns ? { correct: sub.correct } : {}),
      })),
      essaySubItems: q.essaySubItems?.map((es) => ({
        key: es.key,
        text: es.text,
        points: es.points,
        // NEVER expose es.rubric to students
      })),
      points: q.points,
      difficulty: q.difficulty,
      topic: q.topic,
      answerApproved: q.answerApproved,
      ...(canRevealAns
        ? {
            correctAnswer: q.correctAnswer,
            referenceAnswer: q.referenceAnswer,
          }
        : {}),
      ...(canRevealSol
        ? {
            solution: q.solution,
          }
        : {}),
      // NEVER expose gradingRubric, answerEvidence, answerConflicts, sourceBlockRange, reviewReason
    };
  });

  return {
    ...exam,
    sections: sanitizedSections,
    mediaMap: sanitizedMediaMap,
    tableMap: sanitizedTableMap && Object.keys(sanitizedTableMap).length > 0 ? sanitizedTableMap : undefined,
    wordOriginalBlocks: undefined,
    unmatchedSolutions: undefined,
    tfUnderlineConventionDetected: undefined,
    tfUnderlineConventionConfirmed: undefined,
    importIssues: undefined,
    wordStats: undefined,
    knowledgeScope: undefined, // NEVER expose internal teacher scope notes to students
    pdfOriginalFileId: undefined, // NEVER expose original PDF file ID to students
    questions: sanitizedQuestions,
  };
}

/**
 * Computes all KPIs and statistical charts dynamically from stored data.
 * Pending count = sum over every assignment of (recipients who have NOT submitted).
 */
export function computeDashboardStats(ws: TenantDataSlice): DashboardStats {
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

export function canStudentSeeSolutions(assignment: Assignment, submission: Submission): boolean {
  if (submission.status !== 'submitted') return false;
  const policy = assignment.showSolutionPolicy ?? assignment.showAnswerPolicy;
  if (policy === 'never') return false;
  if (policy === 'after_submit') return true;
  if (policy === 'after_close') {
    return assignment.closedManually || Date.now() >= new Date(assignment.closeAt).getTime();
  }
  return submission.publishedToParent;
}

export function resolveAssignmentExam(ws: TenantDataSlice, assignment: Assignment | undefined): Exam | undefined {
  if (!assignment) return undefined;
  if (assignment.examSnapshot) return assignment.examSnapshot;
  return ws.exams.find((e) => e.id === assignment.examId);
}
