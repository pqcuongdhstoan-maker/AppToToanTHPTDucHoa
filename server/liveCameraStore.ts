import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { neon } from '@neondatabase/serverless';
import type {
  LiveCameraErrorKind,
  LiveCameraLogEventType,
  LiveCameraParticipantStatus,
  WorkspaceMode,
} from '../src/types.ts';

const DATABASE_URL = process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim() || '';
const HAS_DATABASE = Boolean(DATABASE_URL);
const USE_TMP_DATA_ROOT = Boolean(process.env.VERCEL && !process.env.DATA_DIR?.trim());
const DATA_ROOT = process.env.DATA_DIR?.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : USE_TMP_DATA_ROOT
    ? path.join(os.tmpdir(), 'apptotoan-data')
    : path.resolve(process.cwd(), 'data');
const LIVE_CAM_DISK_PATH = path.join(DATA_ROOT, 'live-camera-real.json');

export interface LiveCameraRoomRecord {
  roomName: string;
  mode: WorkspaceMode;
  ownerKey: string;
  assignmentId: string;
  classId: string | null; // null = whole assignment room
  createdAt: string;
}

export interface LiveCameraSessionRecord {
  submissionId: string;
  mode: WorkspaceMode;
  ownerKey: string;
  assignmentId: string;
  studentId: string;
  classId: string;
  roomName: string;
  participantIdentity: string;
  status: LiveCameraParticipantStatus;
  lastSignalAt: string | null;
  lastErrorReason: string | null;
  lastErrorKind: LiveCameraErrorKind | null;
  sessionVersion: number;
  revokedAt: string | null;
  webhookEventTs: number;
  policyVersion: string;
  policyAcceptedAt: string | null;
  startedAt: string;
  endedAt: string | null;
  updatedAt: string;
}

export interface LiveCameraLogRecord {
  id: string;
  mode: WorkspaceMode;
  ownerKey: string;
  assignmentId: string;
  submissionId: string | null;
  studentId: string | null;
  actorRole: 'student' | 'teacher' | 'system' | 'webhook';
  actorKey: string;
  actorLabel: string;
  eventType: LiveCameraLogEventType;
  detail: string;
  createdAt: string;
  expiresAt: string;
}

interface DiskStoreShape {
  rooms: Record<string, LiveCameraRoomRecord>;
  sessions: Record<string, LiveCameraSessionRecord>;
  logs: LiveCameraLogRecord[];
  webhookEvents: Record<string, { receivedAt: string; expiresAt: string }>;
}

const demoMemory: DiskStoreShape = {
  rooms: {},
  sessions: {},
  logs: [],
  webhookEvents: {},
};

let realDiskCache: DiskStoreShape | null = null;
let dbInitPromise: Promise<void> | null = null;
let sqlClient: ReturnType<typeof neon> | null = null;

function getSql(): ReturnType<typeof neon> {
  if (!sqlClient) sqlClient = neon(DATABASE_URL);
  return sqlClient;
}

function emptyShape(): DiskStoreShape {
  return { rooms: {}, sessions: {}, logs: [], webhookEvents: {} };
}

function loadRealDisk(): DiskStoreShape {
  if (realDiskCache) return realDiskCache;
  try {
    if (fs.existsSync(LIVE_CAM_DISK_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LIVE_CAM_DISK_PATH, 'utf8')) as Partial<DiskStoreShape>;
      realDiskCache = {
        rooms: parsed.rooms && typeof parsed.rooms === 'object' ? parsed.rooms : {},
        sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
        logs: Array.isArray(parsed.logs) ? parsed.logs : [],
        webhookEvents: parsed.webhookEvents && typeof parsed.webhookEvents === 'object' ? parsed.webhookEvents : {},
      };
      return realDiskCache;
    }
  } catch {
    // start clean if corrupted
  }
  realDiskCache = emptyShape();
  return realDiskCache;
}

function saveRealDisk(): void {
  if (!realDiskCache) return;
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    const tmpPath = `${LIVE_CAM_DISK_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(realDiskCache), 'utf8');
    fs.renameSync(tmpPath, LIVE_CAM_DISK_PATH);
  } catch (err) {
    console.error('[WARN] Could not persist live-camera-real.json:', err);
  }
}

function getMemBucket(mode: WorkspaceMode): DiskStoreShape {
  return mode === 'demo' ? demoMemory : loadRealDisk();
}

function flushIfRealDisk(mode: WorkspaceMode): void {
  if (mode === 'real' && !HAS_DATABASE) {
    saveRealDisk();
  }
}

export function resetDemoLiveCameraStore(): void {
  demoMemory.rooms = {};
  demoMemory.sessions = {};
  demoMemory.logs = [];
  demoMemory.webhookEvents = {};
}

export function initLiveCameraStorage(): Promise<void> {
  if (!HAS_DATABASE) {
    return Promise.resolve();
  }
  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      const sql = getSql();
      await sql.transaction([
        sql`CREATE TABLE IF NOT EXISTS app_live_camera_rooms (
          room_name TEXT PRIMARY KEY,
          mode TEXT NOT NULL,
          owner_key TEXT NOT NULL,
          assignment_id TEXT NOT NULL,
          class_id TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        sql`CREATE INDEX IF NOT EXISTS idx_lc_rooms_asg ON app_live_camera_rooms (mode, owner_key, assignment_id)`,
        sql`CREATE TABLE IF NOT EXISTS app_live_camera_sessions (
          submission_id TEXT PRIMARY KEY,
          mode TEXT NOT NULL,
          owner_key TEXT NOT NULL,
          assignment_id TEXT NOT NULL,
          student_id TEXT NOT NULL,
          class_id TEXT NOT NULL DEFAULT '',
          room_name TEXT NOT NULL,
          participant_identity TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'waiting',
          last_signal_at TIMESTAMPTZ,
          last_error_reason TEXT,
          last_error_kind TEXT,
          session_version INT NOT NULL DEFAULT 1,
          revoked_at TIMESTAMPTZ,
          webhook_event_ts BIGINT NOT NULL DEFAULT 0,
          policy_version TEXT NOT NULL DEFAULT '',
          policy_accepted_at TIMESTAMPTZ,
          started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          ended_at TIMESTAMPTZ,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        sql`CREATE INDEX IF NOT EXISTS idx_lc_sessions_asg ON app_live_camera_sessions (mode, owner_key, assignment_id)`,
        sql`CREATE INDEX IF NOT EXISTS idx_lc_sessions_identity ON app_live_camera_sessions (room_name, participant_identity)`,
        sql`CREATE TABLE IF NOT EXISTS app_live_camera_logs (
          id TEXT PRIMARY KEY,
          mode TEXT NOT NULL,
          owner_key TEXT NOT NULL,
          assignment_id TEXT NOT NULL,
          submission_id TEXT,
          student_id TEXT,
          actor_role TEXT NOT NULL,
          actor_key TEXT NOT NULL,
          actor_label TEXT NOT NULL,
          event_type TEXT NOT NULL,
          detail TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ NOT NULL
        )`,
        sql`CREATE INDEX IF NOT EXISTS idx_lc_logs_asg_time ON app_live_camera_logs (mode, owner_key, assignment_id, created_at DESC)`,
        sql`CREATE INDEX IF NOT EXISTS idx_lc_logs_expires ON app_live_camera_logs (expires_at)`,
        sql`CREATE TABLE IF NOT EXISTS app_live_camera_webhook_events (
          event_id TEXT PRIMARY KEY,
          room_name TEXT NOT NULL,
          event_type TEXT NOT NULL,
          received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ NOT NULL
        )`,
        sql`CREATE INDEX IF NOT EXISTS idx_lc_wh_expires ON app_live_camera_webhook_events (expires_at)`,
      ]);
    })().catch((err) => {
      dbInitPromise = null;
      throw err;
    });
  }
  return dbInitPromise;
}

function mapSessionRow(r: Record<string, any>): LiveCameraSessionRecord {
  return {
    submissionId: String(r.submission_id),
    mode: r.mode === 'demo' ? 'demo' : 'real',
    ownerKey: String(r.owner_key),
    assignmentId: String(r.assignment_id),
    studentId: String(r.student_id),
    classId: String(r.class_id || ''),
    roomName: String(r.room_name),
    participantIdentity: String(r.participant_identity),
    status: String(r.status || 'unknown') as LiveCameraParticipantStatus,
    lastSignalAt: r.last_signal_at ? new Date(r.last_signal_at).toISOString() : null,
    lastErrorReason: r.last_error_reason ? String(r.last_error_reason) : null,
    lastErrorKind: r.last_error_kind ? (String(r.last_error_kind) as LiveCameraErrorKind) : null,
    sessionVersion: Number(r.session_version) || 1,
    revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
    webhookEventTs: Number(r.webhook_event_ts) || 0,
    policyVersion: String(r.policy_version || ''),
    policyAcceptedAt: r.policy_accepted_at ? new Date(r.policy_accepted_at).toISOString() : null,
    startedAt: r.started_at ? new Date(r.started_at).toISOString() : new Date().toISOString(),
    endedAt: r.ended_at ? new Date(r.ended_at).toISOString() : null,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
  };
}

function mapLogRow(r: Record<string, any>): LiveCameraLogRecord {
  return {
    id: String(r.id),
    mode: r.mode === 'demo' ? 'demo' : 'real',
    ownerKey: String(r.owner_key),
    assignmentId: String(r.assignment_id),
    submissionId: r.submission_id ? String(r.submission_id) : null,
    studentId: r.student_id ? String(r.student_id) : null,
    actorRole: (String(r.actor_role || 'system') as LiveCameraLogRecord['actorRole']),
    actorKey: String(r.actor_key || ''),
    actorLabel: String(r.actor_label || ''),
    eventType: String(r.event_type) as LiveCameraLogEventType,
    detail: String(r.detail || ''),
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : new Date().toISOString(),
    expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : new Date().toISOString(),
  };
}

export async function registerLiveCameraRoom(rec: LiveCameraRoomRecord): Promise<void> {
  if (rec.mode === 'real' && HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    await sql`INSERT INTO app_live_camera_rooms (room_name, mode, owner_key, assignment_id, class_id, created_at)
              VALUES (${rec.roomName}, ${rec.mode}, ${rec.ownerKey}, ${rec.assignmentId}, ${rec.classId}, ${rec.createdAt})
              ON CONFLICT (room_name) DO NOTHING`;
    return;
  }
  const bucket = getMemBucket(rec.mode);
  if (!bucket.rooms[rec.roomName]) {
    bucket.rooms[rec.roomName] = rec;
    flushIfRealDisk(rec.mode);
  }
}

export async function findLiveCameraRoom(roomName: string): Promise<LiveCameraRoomRecord | null> {
  if (HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    const rows = (await sql`SELECT room_name, mode, owner_key, assignment_id, class_id, created_at
                            FROM app_live_camera_rooms WHERE room_name = ${roomName}`) as Record<string, any>[];
    if (rows[0]) {
      return {
        roomName: String(rows[0].room_name),
        mode: rows[0].mode === 'demo' ? 'demo' : 'real',
        ownerKey: String(rows[0].owner_key),
        assignmentId: String(rows[0].assignment_id),
        classId: rows[0].class_id ? String(rows[0].class_id) : null,
        createdAt: rows[0].created_at ? new Date(rows[0].created_at).toISOString() : new Date().toISOString(),
      };
    }
  }
  return demoMemory.rooms[roomName] || loadRealDisk().rooms[roomName] || null;
}

export async function upsertLiveCameraSession(rec: LiveCameraSessionRecord): Promise<void> {
  if (rec.mode === 'real' && HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    await sql`INSERT INTO app_live_camera_sessions (
                submission_id, mode, owner_key, assignment_id, student_id, class_id,
                room_name, participant_identity, status, last_signal_at, last_error_reason,
                last_error_kind, session_version, revoked_at, webhook_event_ts,
                policy_version, policy_accepted_at, started_at, ended_at, updated_at
              ) VALUES (
                ${rec.submissionId}, ${rec.mode}, ${rec.ownerKey}, ${rec.assignmentId}, ${rec.studentId}, ${rec.classId},
                ${rec.roomName}, ${rec.participantIdentity}, ${rec.status}, ${rec.lastSignalAt}, ${rec.lastErrorReason},
                ${rec.lastErrorKind}, ${rec.sessionVersion}, ${rec.revokedAt}, ${rec.webhookEventTs},
                ${rec.policyVersion}, ${rec.policyAcceptedAt}, ${rec.startedAt}, ${rec.endedAt}, ${rec.updatedAt}
              )
              ON CONFLICT (submission_id) DO UPDATE SET
                status = EXCLUDED.status,
                last_signal_at = EXCLUDED.last_signal_at,
                last_error_reason = EXCLUDED.last_error_reason,
                last_error_kind = EXCLUDED.last_error_kind,
                session_version = GREATEST(app_live_camera_sessions.session_version, EXCLUDED.session_version),
                revoked_at = COALESCE(EXCLUDED.revoked_at, app_live_camera_sessions.revoked_at),
                webhook_event_ts = GREATEST(app_live_camera_sessions.webhook_event_ts, EXCLUDED.webhook_event_ts),
                ended_at = COALESCE(EXCLUDED.ended_at, app_live_camera_sessions.ended_at),
                updated_at = EXCLUDED.updated_at`;
    return;
  }
  const bucket = getMemBucket(rec.mode);
  bucket.sessions[rec.submissionId] = { ...rec };
  flushIfRealDisk(rec.mode);
}

export async function getLiveCameraSession(
  mode: WorkspaceMode,
  submissionId: string,
): Promise<LiveCameraSessionRecord | null> {
  if (mode === 'real' && HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    const rows = (await sql`SELECT * FROM app_live_camera_sessions WHERE submission_id = ${submissionId} AND mode = ${mode}`) as Record<string, any>[];
    return rows[0] ? mapSessionRow(rows[0]) : null;
  }
  return getMemBucket(mode).sessions[submissionId] || null;
}

export async function getLiveCameraSessionByRoomIdentity(
  roomName: string,
  participantIdentity: string,
): Promise<LiveCameraSessionRecord | null> {
  if (HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    const rows = (await sql`SELECT * FROM app_live_camera_sessions
                            WHERE room_name = ${roomName} AND participant_identity = ${participantIdentity}
                            LIMIT 1`) as Record<string, any>[];
    if (rows[0]) return mapSessionRow(rows[0]);
  }
  for (const bucket of [demoMemory, loadRealDisk()]) {
    const match = Object.values(bucket.sessions).find(
      (s) => s.roomName === roomName && s.participantIdentity === participantIdentity,
    );
    if (match) return match;
  }
  return null;
}

export async function listLiveCameraSessionsForAssignment(
  mode: WorkspaceMode,
  ownerKey: string,
  assignmentId: string,
): Promise<LiveCameraSessionRecord[]> {
  if (mode === 'real' && HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    const rows = (await sql`SELECT * FROM app_live_camera_sessions
                            WHERE mode = ${mode} AND owner_key = ${ownerKey} AND assignment_id = ${assignmentId}`) as Record<string, any>[];
    return rows.map(mapSessionRow);
  }
  return Object.values(getMemBucket(mode).sessions).filter(
    (s) => s.mode === mode && s.ownerKey === ownerKey && s.assignmentId === assignmentId,
  );
}

/**
 * Atomic state update for a live camera session.
 * Never flips an `ended` / `revoked` / `exempt` session back to `live`!
 */
export async function updateLiveCameraSessionStatus(opts: {
  mode: WorkspaceMode;
  ownerKey: string;
  submissionId: string;
  status: LiveCameraParticipantStatus;
  reason?: string | null;
  errorKind?: LiveCameraErrorKind | null;
  nowIso?: string;
  webhookEventTs?: number;
  allowFromEnded?: boolean;
}): Promise<{ updated: boolean; session: LiveCameraSessionRecord | null }> {
  const existing = await getLiveCameraSession(opts.mode, opts.submissionId);
  if (!existing || existing.ownerKey !== opts.ownerKey) {
    return { updated: false, session: null };
  }
  // Reject stale out-of-order webhook events
  if (opts.webhookEventTs && opts.webhookEventTs > 0 && opts.webhookEventTs < existing.webhookEventTs) {
    return { updated: false, session: existing };
  }
  // Terminal safety: never resurrect ended/revoked/exempt streams from late heartbeat/webhook
  if (!opts.allowFromEnded && (existing.status === 'ended' || existing.status === 'exempt' || existing.revokedAt)) {
    return { updated: false, session: existing };
  }

  const nowIso = opts.nowIso || new Date().toISOString();
  const next: LiveCameraSessionRecord = {
    ...existing,
    status: opts.status,
    lastSignalAt: nowIso,
    lastErrorReason: opts.reason !== undefined ? opts.reason : (opts.status === 'live' ? null : existing.lastErrorReason),
    lastErrorKind: opts.errorKind !== undefined ? opts.errorKind : (opts.status === 'live' ? null : existing.lastErrorKind),
    webhookEventTs: opts.webhookEventTs ? Math.max(existing.webhookEventTs, opts.webhookEventTs) : existing.webhookEventTs,
    endedAt: opts.status === 'ended' ? (existing.endedAt || nowIso) : existing.endedAt,
    updatedAt: nowIso,
  };
  await upsertLiveCameraSession(next);
  return { updated: true, session: next };
}

/**
 * Revokes a student's live camera session immediately (bumps session_version, sets revoked_at, status=ended or exempt).
 */
export async function revokeLiveCameraSession(opts: {
  mode: WorkspaceMode;
  ownerKey: string;
  submissionId: string;
  nextStatus: 'ended' | 'exempt';
  reason: string;
  nowIso?: string;
}): Promise<LiveCameraSessionRecord | null> {
  const existing = await getLiveCameraSession(opts.mode, opts.submissionId);
  if (!existing || existing.ownerKey !== opts.ownerKey) return null;
  const nowIso = opts.nowIso || new Date().toISOString();
  const next: LiveCameraSessionRecord = {
    ...existing,
    status: opts.nextStatus,
    sessionVersion: existing.sessionVersion + 1,
    revokedAt: nowIso,
    endedAt: opts.nextStatus === 'ended' ? (existing.endedAt || nowIso) : existing.endedAt,
    lastErrorReason: opts.reason,
    lastErrorKind: 'token_revoked',
    lastSignalAt: nowIso,
    updatedAt: nowIso,
  };
  if (opts.mode === 'real' && HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    await sql`UPDATE app_live_camera_sessions
              SET status = ${next.status},
                  session_version = ${next.sessionVersion},
                  revoked_at = ${next.revokedAt},
                  ended_at = ${next.endedAt},
                  last_error_reason = ${next.lastErrorReason},
                  last_error_kind = ${next.lastErrorKind},
                  last_signal_at = ${next.lastSignalAt},
                  updated_at = ${next.updatedAt}
              WHERE submission_id = ${next.submissionId} AND owner_key = ${next.ownerKey}`;
    return next;
  }
  const bucket = getMemBucket(opts.mode);
  bucket.sessions[next.submissionId] = next;
  flushIfRealDisk(opts.mode);
  return next;
}

/**
 * Records a minimal audit log event — NEVER stores images, tokens, video frames, or raw credentials.
 */
export async function appendLiveCameraLog(opts: {
  mode: WorkspaceMode;
  ownerKey: string;
  assignmentId: string;
  submissionId?: string | null;
  studentId?: string | null;
  actorRole: 'student' | 'teacher' | 'system' | 'webhook';
  actorKey: string;
  actorLabel: string;
  eventType: LiveCameraLogEventType;
  detail: string;
  retentionDays: number;
}): Promise<void> {
  const nowMs = Date.now();
  const days = Math.max(1, Math.min(365, Math.round(opts.retentionDays || 30)));
  const rec: LiveCameraLogRecord = {
    id: `lcl_${nowMs.toString(36)}_${crypto.randomBytes(5).toString('hex')}`,
    mode: opts.mode,
    ownerKey: opts.ownerKey,
    assignmentId: opts.assignmentId,
    submissionId: opts.submissionId || null,
    studentId: opts.studentId || null,
    actorRole: opts.actorRole,
    actorKey: String(opts.actorKey || '').slice(0, 80),
    actorLabel: String(opts.actorLabel || '').slice(0, 100),
    eventType: opts.eventType,
    detail: String(opts.detail || '').slice(0, 220),
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + days * 24 * 60 * 60 * 1000).toISOString(),
  };

  if (opts.mode === 'real' && HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    await sql`INSERT INTO app_live_camera_logs (
                id, mode, owner_key, assignment_id, submission_id, student_id,
                actor_role, actor_key, actor_label, event_type, detail, created_at, expires_at
              ) VALUES (
                ${rec.id}, ${rec.mode}, ${rec.ownerKey}, ${rec.assignmentId}, ${rec.submissionId}, ${rec.studentId},
                ${rec.actorRole}, ${rec.actorKey}, ${rec.actorLabel}, ${rec.eventType}, ${rec.detail}, ${rec.createdAt}, ${rec.expiresAt}
              )`;
    return;
  }
  const bucket = getMemBucket(opts.mode);
  bucket.logs.unshift(rec);
  // Bound disk/memory log size safely
  if (bucket.logs.length > 5000) {
    bucket.logs.length = 5000;
  }
  flushIfRealDisk(opts.mode);
}

export async function listLiveCameraLogsForAssignment(
  mode: WorkspaceMode,
  ownerKey: string,
  assignmentId: string,
  limit = 150,
): Promise<LiveCameraLogRecord[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
  const nowIso = new Date().toISOString();

  if (mode === 'real' && HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    // Best-effort purge expired log records first
    await sql`DELETE FROM app_live_camera_logs WHERE expires_at <= ${nowIso}`;
    const rows = (await sql`SELECT * FROM app_live_camera_logs
                            WHERE mode = ${mode} AND owner_key = ${ownerKey} AND assignment_id = ${assignmentId}
                            ORDER BY created_at DESC
                            LIMIT ${safeLimit}`) as Record<string, any>[];
    return rows.map(mapLogRow);
  }
  const bucket = getMemBucket(mode);
  const nowMs = Date.now();
  const prevLen = bucket.logs.length;
  bucket.logs = bucket.logs.filter((l) => new Date(l.expiresAt).getTime() > nowMs);
  if (bucket.logs.length !== prevLen) flushIfRealDisk(mode);

  return bucket.logs
    .filter((l) => l.mode === mode && l.ownerKey === ownerKey && l.assignmentId === assignmentId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, safeLimit);
}

/**
 * Deduplicates webhook event IDs (returns true if new event claimed, false if duplicate).
 */
export async function claimWebhookEventId(
  eventId: string,
  roomName: string,
  eventType: string,
): Promise<boolean> {
  if (!eventId) return true;
  const nowMs = Date.now();
  const expiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
  const receivedAt = new Date(nowMs).toISOString();

  if (HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    await sql`DELETE FROM app_live_camera_webhook_events WHERE expires_at <= ${receivedAt}`;
    const rows = (await sql`INSERT INTO app_live_camera_webhook_events (event_id, room_name, event_type, received_at, expires_at)
                            VALUES (${eventId}, ${roomName}, ${eventType}, ${receivedAt}, ${expiresAt})
                            ON CONFLICT (event_id) DO NOTHING
                            RETURNING event_id`) as Record<string, any>[];
    return rows.length > 0;
  }

  const bucket = loadRealDisk();
  for (const [k, v] of Object.entries(bucket.webhookEvents)) {
    if (new Date(v.expiresAt).getTime() <= nowMs) {
      delete bucket.webhookEvents[k];
    }
  }
  if (bucket.webhookEvents[eventId]) return false;
  bucket.webhookEvents[eventId] = { receivedAt, expiresAt };
  saveRealDisk();
  return true;
}

export async function deleteLiveCameraDataForAssignment(
  mode: WorkspaceMode,
  ownerKey: string,
  assignmentId: string,
): Promise<string[]> {
  let roomNames: string[] = [];
  if (mode === 'real' && HAS_DATABASE) {
    await initLiveCameraStorage();
    const sql = getSql();
    const roomRows = (await sql`SELECT room_name FROM app_live_camera_rooms
                                WHERE mode = ${mode} AND owner_key = ${ownerKey} AND assignment_id = ${assignmentId}`) as Record<string, any>[];
    roomNames = roomRows.map((r) => String(r.room_name));
    await sql.transaction([
      sql`DELETE FROM app_live_camera_logs WHERE mode = ${mode} AND owner_key = ${ownerKey} AND assignment_id = ${assignmentId}`,
      sql`DELETE FROM app_live_camera_sessions WHERE mode = ${mode} AND owner_key = ${ownerKey} AND assignment_id = ${assignmentId}`,
      sql`DELETE FROM app_live_camera_rooms WHERE mode = ${mode} AND owner_key = ${ownerKey} AND assignment_id = ${assignmentId}`,
    ]);
    return roomNames;
  }
  const bucket = getMemBucket(mode);
  for (const [k, r] of Object.entries(bucket.rooms)) {
    if (r.mode === mode && r.ownerKey === ownerKey && r.assignmentId === assignmentId) {
      roomNames.push(k);
      delete bucket.rooms[k];
    }
  }
  for (const [k, s] of Object.entries(bucket.sessions)) {
    if (s.mode === mode && s.ownerKey === ownerKey && s.assignmentId === assignmentId) {
      delete bucket.sessions[k];
    }
  }
  bucket.logs = bucket.logs.filter(
    (l) => !(l.mode === mode && l.ownerKey === ownerKey && l.assignmentId === assignmentId),
  );
  flushIfRealDisk(mode);
  return roomNames;
}
