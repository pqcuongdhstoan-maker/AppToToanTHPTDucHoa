import 'dotenv/config';
import crypto from 'crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { fileURLToPath } from 'url';
import {
  TEACHER_PERMISSIONS,
  type Assignment,
  type Classroom,
  type Exam,
  type GradeLevel,
  type ParentReport,
  type Question,
  type Role,
  type StaffTeacherAccount,
  type StudentRecord,
  type Submission,
  type SubmitReason,
  type TeacherPermission,
} from './src/types.ts';
import {
  buildTeacherPromptText,
  generateExamWithGemini,
  regenerateSingleQuestionWithGemini,
  type AiExamGenerateRequest,
} from './server/aiTool.ts';
import { computeFormulaInventory, exportExamToDocx } from './server/docxExporter.ts';
import { renderMathFigure } from './server/figureRenderer.ts';
import { verifyQuestionIndependently } from './server/mathEngine.ts';
import {
  analyzeSourceStructureBlueprint,
  ingestUploadedSourceFile,
  precheckSourcesAgainstScope,
  recognizeQuestionsFromImagesWithGemini,
} from './server/sourceReader.ts';
import {
  canonicalizeCategoryLabel,
  canonicalizeKnttScope,
  filterValidLessonIdsForGrade,
  formatKnttLessonsDisplay,
} from './src/lib/knttCatalog.ts';
import {
  checkLoginRateLimit,
  clearFailedLogin,
  decryptPinForTeacher,
  generateId,
  generatePin,
  hasConfiguredSessionSecret,
  hashSecret,
  recordFailedLogin,
  removeDiacritics,
  revokeSessionToken,
  signSessionToken,
  verifySecret,
  verifySessionToken,
  type TokenPayload,
} from './server/cryptoUtils.ts';
import { buildSheetCsvUrl, fetchSheetCsv, parseClassSheet } from './server/googleSheet.ts';
import { parseWordDocxBuffer } from './server/wordParser.ts';
import {
  canStudentSeeAnswers,
  canStudentSeeScore,
  canStudentSeeSolutions,
  closeActiveCameraTracking,
  collectStudentAllowedMediaIds,
  computeDashboardStats,
  computeSectionBreakdown,
  createStoredCredentials,
  deleteMediaItem,
  deriveVnSemesterLabel,
  ensureTeacherTenantSpace,
  enterRealWorkspaceContext,
  findStudentOrParentForLogin,
  flushRealWorkspaceContext,
  getAllTakenLoginUsernames,
  getStaffOwnerKey,
  getTenantWorkspace,
  getWorkspace,
  gradeSubmission,
  HAS_DATABASE,
  initStorage,
  IS_EPHEMERAL_STORAGE,
  loadMediaBatch,
  loadMediaItem,
  loadPdfRecord,
  loadRealWorkspaceContext,
  OWNER_ADMIN_KEY,
  persistIfReal,
  purgeExpiredCameraSnapshots,
  resetDemoWorkspace,
  resolveAssignmentExam,
  resolveSessionOwnerKey,
  round2,
  sanitizeExamForStudent,
  sanitizeSubmissionForStudent,
  saveMediaBatch,
  saveMediaBytes,
  savePdfBytes,
  STORAGE_BACKEND,
  updateStoredCredentialPin,
  validateExamPublishable,
  type TenantDataSlice,
} from './server/store.ts';
import {
  deriveOpaqueRoomName,
  deriveStudentParticipantIdentity,
  deriveTeacherParticipantIdentity,
  deleteLiveKitRoom,
  evaluateLiveCameraReadiness,
  getLiveCameraConfig,
  isTeacherAuthorizedForLiveCameraAssignment,
  mintStudentPublishToken,
  mintTeacherViewToken,
  normalizeWebhookEventTimeMs,
  removeLiveKitParticipant,
  verifyLiveKitWebhook,
} from './server/liveCamera.ts';
import {
  appendLiveCameraLog,
  claimWebhookEventId,
  deleteLiveCameraDataForAssignment,
  findLiveCameraRoom,
  getLiveCameraSession,
  getLiveCameraSessionByRoomIdentity,
  initLiveCameraStorage,
  listLiveCameraLogsForAssignment,
  listLiveCameraSessionsForAssignment,
  registerLiveCameraRoom,
  revokeLiveCameraSession,
  updateLiveCameraSessionStatus,
  upsertLiveCameraSession,
} from './server/liveCameraStore.ts';
import { sanitizeUploadedImageMetadata } from './server/imageSanitizer.ts';
import type {
  LiveCameraAuditLogItem,
  LiveCameraErrorKind,
  LiveCameraLogEventType,
  LiveCameraParticipantStatus,
  LiveCameraStudentStateItem,
  StudentGradeItem,
  StudentHistoryItem,
} from './src/types.ts';

interface AuthedRequest extends Request {
  session?: TokenPayload;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB max PDF
});

function extractBearer(req: Request): string {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }
  if (payload.role === 'student' && payload.studentId) {
    const ownerKey = resolveSessionOwnerKey(payload);
    const tws = getTenantWorkspace(payload.mode, ownerKey);
    const stu = tws.students.find((s) => s.id === payload.studentId);
    if (!stu) {
      res.status(401).json({ error: 'Tài khoản học sinh không còn tồn tại. Vui lòng đăng nhập lại.' });
      return;
    }
    if (stu.studentLocked) {
      res.status(403).json({ error: 'Tài khoản học sinh này đang bị giáo viên tạm khóa.' });
      return;
    }
    const currentTv = tws.credentials[stu.id]?.tokenVersion || 0;
    const tokenTv = payload.tv || 0;
    if (tokenTv !== currentTv) {
      res.status(401).json({ error: 'Mật khẩu đã được thay đổi. Vui lòng đăng nhập lại bằng mật khẩu mới.' });
      return;
    }
  }
  req.session = payload;
  next();
}

function requireRole(role: Role) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    requireAuth(req, res, () => {
      if (!req.session || req.session.role !== role) {
        res.status(403).json({ error: 'Bạn không có quyền truy cập chức năng này.' });
        return;
      }
      next();
    });
  };
}

function isAdminSession(session: TokenPayload): boolean {
  // Primary owner tokens never carry a teacherId; HMAC prevents tampering.
  return session.role === 'teacher' && !session.teacherId;
}

function sanitizePermissions(raw: unknown): TeacherPermission[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<string>(TEACHER_PERMISSIONS);
  return Array.from(new Set(raw.filter((v): v is TeacherPermission => typeof v === 'string' && valid.has(v))));
}

function resolveActiveTeacher(
  req: AuthedRequest,
  res: Response,
): { isAdmin: boolean; staff?: StaffTeacherAccount } | null {
  const session = req.session;
  if (!session || session.role !== 'teacher') {
    res.status(403).json({ error: 'Bạn không có quyền truy cập chức năng này.' });
    return null;
  }
  if (isAdminSession(session)) {
    return { isAdmin: true };
  }
  const ws = getWorkspace(session.mode);
  const staff = (ws.staffTeachers || []).find((t) => t.id === session.teacherId);
  if (!staff) {
    res.status(401).json({ error: 'Tài khoản giáo viên không còn tồn tại. Vui lòng đăng nhập lại.' });
    return null;
  }
  if (staff.locked) {
    res.status(403).json({ error: 'Tài khoản giáo viên này đang bị quản trị viên tạm khóa.' });
    return null;
  }
  return { isAdmin: false, staff };
}

function requireTeacherActive(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!resolveActiveTeacher(req, res)) return;
    next();
  });
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    const resolved = resolveActiveTeacher(req, res);
    if (!resolved) return;
    if (!resolved.isAdmin) {
      res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền thực hiện thao tác này.' });
      return;
    }
    next();
  });
}

function requireAnyPerm(perms: TeacherPermission[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    requireAuth(req, res, () => {
      const resolved = resolveActiveTeacher(req, res);
      if (!resolved) return;
      if (resolved.isAdmin) {
        next();
        return;
      }
      if (!perms.some((p) => resolved.staff!.permissions.includes(p))) {
        res.status(403).json({ error: 'Quản trị viên chưa cấp quyền sử dụng tính năng này cho tài khoản của bạn.' });
        return;
      }
      next();
    });
  };
}

const requirePerm = (perm: TeacherPermission) => requireAnyPerm([perm]);

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function buildStudentCodePrefix(ownerKey: string, teacherUsername?: string): string {
  if (ownerKey === OWNER_ADMIN_KEY) return 'TC';
  const cleanUser = removeDiacritics(teacherUsername || ownerKey)
    .replace(/[^a-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);
  return cleanUser || 'GV';
}

function generateUniqueStudentCode(
  takenUsernames: Set<string>,
  className: string,
  prefix = 'TC',
): string {
  const cleanClass = removeDiacritics(className).replace(/[^a-z0-9]/g, '').toUpperCase().slice(0, 6) || 'HS';
  let seq = 1;
  while (seq < 99999) {
    const candidate = `${prefix}${cleanClass}-${String(seq).padStart(4, '0')}`;
    const lower = candidate.toLowerCase();
    if (!takenUsernames.has(lower) && !takenUsernames.has(`ph.${lower}`)) {
      takenUsernames.add(lower);
      takenUsernames.add(`ph.${lower}`);
      return candidate;
    }
    seq += 1;
  }
  const fallback = `${prefix}${cleanClass}-${Date.now().toString().slice(-5)}`;
  takenUsernames.add(fallback.toLowerCase());
  takenUsernames.add(`ph.${fallback.toLowerCase()}`);
  return fallback;
}

function getRequestTenant(req: AuthedRequest): { ownerKey: string; tws: TenantDataSlice } {
  const session = req.session!;
  const ownerKey = resolveSessionOwnerKey(session);
  const tws = getTenantWorkspace(session.mode, ownerKey);
  return { ownerKey, tws };
}

function getTeacherKey(session: TokenPayload): string {
  return isAdminSession(session) ? OWNER_ADMIN_KEY : getStaffOwnerKey(session.teacherId!);
}

function sanitizeAssignmentForTeacher(asg: Assignment): Omit<Assignment, 'liveCameraRoomMap' | 'liveCameraAssignedTeacherKey'> {
  const { liveCameraRoomMap: _rm, liveCameraAssignedTeacherKey: _tk, ...safe } = asg;
  return safe;
}

function sanitizeAssignmentForStudent(asg: Assignment): Omit<Assignment, 'examSnapshot' | 'cameraExemptionLogs' | 'liveCameraRoomMap' | 'liveCameraAssignedTeacherKey'> {
  const {
    examSnapshot: _es,
    cameraExemptionLogs: _cl,
    liveCameraRoomMap: _rm,
    liveCameraAssignedTeacherKey: _tk,
    ...safe
  } = asg;
  return safe;
}

async function terminateLiveCameraAttempt(opts: {
  mode: 'demo' | 'real';
  ownerKey: string;
  sub: Submission;
  reason: string;
  eventType: LiveCameraLogEventType;
  actorRole: 'student' | 'teacher' | 'system' | 'webhook';
  actorKey: string;
  actorLabel: string;
  nextStatus?: 'ended' | 'exempt' | 'interrupted';
  retentionDays?: number;
}): Promise<void> {
  if (!opts.sub.liveCameraRequired) return;
  const nowIso = new Date().toISOString();
  const nextStatus = opts.nextStatus || 'ended';
  const cfg = getLiveCameraConfig();
  const retentionDays = opts.retentionDays || cfg.logRetentionDays;

  opts.sub.liveCameraStatus = nextStatus;
  opts.sub.liveCameraLastSignalAt = nowIso;
  opts.sub.liveCameraLastErrorReason = opts.reason;
  opts.sub.liveCameraSessionVersion = (opts.sub.liveCameraSessionVersion || 1) + 1;

  if (nextStatus === 'ended' || nextStatus === 'exempt') {
    await revokeLiveCameraSession({
      mode: opts.mode,
      ownerKey: opts.ownerKey,
      submissionId: opts.sub.id,
      nextStatus,
      reason: opts.reason,
      nowIso,
    }).catch(() => {});
  } else {
    const existing = await getLiveCameraSession(opts.mode, opts.sub.id).catch(() => null);
    if (existing) {
      await upsertLiveCameraSession({
        ...existing,
        status: 'interrupted',
        sessionVersion: existing.sessionVersion + 1,
        lastSignalAt: nowIso,
        lastErrorReason: opts.reason,
        lastErrorKind: 'camera_lost',
        updatedAt: nowIso,
      }).catch(() => {});
    }
  }

  // Immediately kick participant from SFU (best-effort; never block submit/logout!)
  if (opts.sub.liveCameraRoomName && opts.sub.liveCameraParticipantIdentity) {
    removeLiveKitParticipant(opts.sub.liveCameraRoomName, opts.sub.liveCameraParticipantIdentity).catch(() => {});
  }

  await appendLiveCameraLog({
    mode: opts.mode,
    ownerKey: opts.ownerKey,
    assignmentId: opts.sub.assignmentId,
    submissionId: opts.sub.id,
    studentId: opts.sub.studentId,
    actorRole: opts.actorRole,
    actorKey: opts.actorKey,
    actorLabel: opts.actorLabel,
    eventType: opts.eventType,
    detail: opts.reason,
    retentionDays,
  }).catch(() => {});
}

export async function createApiApp(): Promise<Express> {
  await initStorage();
  await initLiveCameraStorage();

  const app = express();
  app.set('trust proxy', 1);

  // LiveKit signed webhook MUST receive raw bytes for cryptographic SHA-256 body verification
  app.post(
    '/api/live-camera/webhook',
    express.raw({ type: ['application/webhook+json', 'application/json'], limit: '1mb' }),
    async (req, res) => {
      try {
        const rawBody = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}), 'utf8');
        const verified = verifyLiveKitWebhook(rawBody, req.headers.authorization);
        if (!verified.ok) {
          res.status(401).json({ error: 'Chữ ký webhook không hợp lệ.' });
          return;
        }
        const ev = verified.event;
        const roomName = String(ev.room?.name || '').trim();
        const eventType = String(ev.event || '').trim();
        const eventId = String(ev.id || '').trim();
        if (!roomName || !eventType) {
          res.status(200).json({ ok: true, ignored: true });
          return;
        }

        // Ignore duplicate webhook deliveries
        if (eventId) {
          const isNew = await claimWebhookEventId(eventId, roomName, eventType);
          if (!isNew) {
            res.status(200).json({ ok: true, duplicate: true });
            return;
          }
        }

        const roomRec = await findLiveCameraRoom(roomName);
        if (!roomRec) {
          res.status(200).json({ ok: true, ignored: true });
          return;
        }

        const identity = String(ev.participant?.identity || '').trim();
        if (!identity || !identity.startsWith('stu_')) {
          res.status(200).json({ ok: true, ignored: true });
          return;
        }

        const sess = await getLiveCameraSessionByRoomIdentity(roomName, identity);
        if (!sess) {
          // Unknown participant identity in our isolated room — kick immediately!
          removeLiveKitParticipant(roomName, identity).catch(() => {});
          res.status(200).json({ ok: true, evicted: true });
          return;
        }

        const evTs = normalizeWebhookEventTimeMs(ev.createdAt);
        const nowIso = new Date().toISOString();
        const cfg = getLiveCameraConfig();

        // Parse non-PII session version from metadata
        let metaSv = 0;
        if (ev.participant?.metadata) {
          try {
            const parsedMeta = JSON.parse(ev.participant.metadata) as { sv?: number };
            if (Number.isFinite(parsedMeta.sv)) metaSv = Number(parsedMeta.sv);
          } catch {
            // ignore
          }
        }

        // If session is revoked/ended/exempt OR token carries stale session version, evict immediately!
        if (
          eventType === 'participant_joined' ||
          eventType === 'track_published'
        ) {
          const isStaleVersion = metaSv > 0 && metaSv < sess.sessionVersion;
          if (sess.revokedAt || sess.status === 'ended' || sess.status === 'exempt' || isStaleVersion || !cfg.featureEnabled) {
            removeLiveKitParticipant(roomName, identity).catch(() => {});
            await appendLiveCameraLog({
              mode: sess.mode,
              ownerKey: sess.ownerKey,
              assignmentId: sess.assignmentId,
              submissionId: sess.submissionId,
              studentId: sess.studentId,
              actorRole: 'webhook',
              actorKey: 'livekit_webhook',
              actorLabel: 'Máy chủ SFU',
              eventType: 'token_revoked',
              detail: 'Đã chặn và ngắt kết nối vé cũ/đã thu hồi khi cố tham gia lại phòng.',
              retentionDays: cfg.logRetentionDays,
            }).catch(() => {});
            res.status(200).json({ ok: true, evicted: true });
            return;
          }
        }

        // Map LiveKit event strictly to server status (monotonic timestamp enforced inside store!)
        if (eventType === 'track_published' && ev.track?.type === 'VIDEO' && ev.track?.source === 'CAMERA') {
          const { updated } = await updateLiveCameraSessionStatus({
            mode: sess.mode,
            ownerKey: sess.ownerKey,
            submissionId: sess.submissionId,
            status: 'live',
            reason: null,
            errorKind: null,
            nowIso,
            webhookEventTs: evTs,
          });
          if (updated) {
            const evKind: LiveCameraLogEventType = sess.status === 'interrupted' ? 'stream_restored' : 'stream_started';
            await appendLiveCameraLog({
              mode: sess.mode,
              ownerKey: sess.ownerKey,
              assignmentId: sess.assignmentId,
              submissionId: sess.submissionId,
              studentId: sess.studentId,
              actorRole: 'webhook',
              actorKey: 'livekit_webhook',
              actorLabel: 'Máy chủ SFU',
              eventType: evKind,
              detail: evKind === 'stream_restored' ? 'Luồng camera đã phát lại qua SFU.' : 'Bắt đầu phát luồng camera qua SFU.',
              retentionDays: cfg.logRetentionDays,
            }).catch(() => {});
          }
        } else if (eventType === 'track_published' && (ev.track?.source === 'MICROPHONE' || ev.track?.source === 'SCREEN_SHARE' || ev.track?.type === 'AUDIO')) {
          // Defense-in-depth: unexpected non-camera track must be kicked immediately!
          removeLiveKitParticipant(roomName, identity).catch(() => {});
          await appendLiveCameraLog({
            mode: sess.mode,
            ownerKey: sess.ownerKey,
            assignmentId: sess.assignmentId,
            submissionId: sess.submissionId,
            studentId: sess.studentId,
            actorRole: 'webhook',
            actorKey: 'livekit_webhook',
            actorLabel: 'Máy chủ SFU',
            eventType: 'token_revoked',
            detail: 'Đã ngắt kết nối vì phát hiện nguồn không được phép (chỉ cho phép video camera).',
            retentionDays: cfg.logRetentionDays,
          }).catch(() => {});
        } else if (eventType === 'track_unpublished' || eventType === 'participant_left') {
          const { updated } = await updateLiveCameraSessionStatus({
            mode: sess.mode,
            ownerKey: sess.ownerKey,
            submissionId: sess.submissionId,
            status: 'interrupted',
            reason: eventType === 'participant_left' ? 'Học sinh đã rời phòng truyền hình.' : 'Luồng video camera tạm dừng phát.',
            errorKind: 'camera_lost',
            nowIso,
            webhookEventTs: evTs,
          });
          if (updated) {
            await appendLiveCameraLog({
              mode: sess.mode,
              ownerKey: sess.ownerKey,
              assignmentId: sess.assignmentId,
              submissionId: sess.submissionId,
              studentId: sess.studentId,
              actorRole: 'webhook',
              actorKey: 'livekit_webhook',
              actorLabel: 'Máy chủ SFU',
              eventType: 'stream_interrupted',
              detail: eventType === 'participant_left' ? 'Tín hiệu rời phòng truyền hình.' : 'Luồng video tạm ngừng.',
              retentionDays: cfg.logRetentionDays,
            }).catch(() => {});
          }
        } else if (eventType === 'participant_joined') {
          await updateLiveCameraSessionStatus({
            mode: sess.mode,
            ownerKey: sess.ownerKey,
            submissionId: sess.submissionId,
            status: 'connecting',
            reason: null,
            errorKind: null,
            nowIso,
            webhookEventTs: evTs,
          });
        }

        res.status(200).json({ ok: true });
      } catch (err) {
        console.error('Live camera webhook error:', err);
        res.status(500).json({ error: 'Webhook processing error' });
      }
    },
  );

  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      storage: STORAGE_BACKEND,
      ephemeralStorage: IS_EPHEMERAL_STORAGE,
      sessionSecretConfigured: hasConfiguredSessionSecret(),
      serverTime: new Date().toISOString(),
    });
  });

  // Prevent browser/proxy HTTP cache from leaking one teacher's responses to another account on the same machine.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // In database mode, load a fresh request-isolated tenant snapshot from Postgres
  // and atomically flush only modified keys/submissions for that authenticated tenant.
  app.use('/api', (req, res, next) => {
    if (
      !HAS_DATABASE ||
      req.path === '/health' ||
      req.path === '/live-camera/webhook' ||
      req.path === '/auth/logout' ||
      req.path === '/teacher/demo/reset'
    ) {
      next();
      return;
    }

    const authToken = extractBearer(req);
    const tokenPayload = authToken ? verifySessionToken(authToken) : null;
    if (
      tokenPayload &&
      isAdminSession(tokenPayload) &&
      (req.path === '/teacher/pdfs/upload' ||
        req.path === '/teacher/pdfs/save-student-version' ||
        req.path === '/teacher/word/parse' ||
        req.path === '/teacher/media/upload' ||
        (req.path.startsWith('/teacher-ai-tool/') && !req.path.startsWith('/teacher-ai-tool/drafts')))
    ) {
      next();
      return;
    }
    if (
      tokenPayload?.mode === 'demo' &&
      !req.path.startsWith('/teacher/account') &&
      req.path !== '/teacher/dashboard'
    ) {
      next();
      return;
    }

    // Determine minimal Postgres scope strictly from verified HMAC session identity
    const scopeOwnerKey: string | null =
      !tokenPayload || tokenPayload.mode === 'demo'
        ? null
        : resolveSessionOwnerKey(tokenPayload);

    loadRealWorkspaceContext(scopeOwnerKey)
      .then((ctx) => {
        const origJson = res.json.bind(res);
        const origSend = res.send.bind(res);
        const origEnd = res.end.bind(res);
        let flushPromise: Promise<void> | null = null;

        const wrap = <T extends (...args: any[]) => any>(orig: T): T =>
          function (this: Response, ...args: Parameters<T>) {
            if (!ctx.dirty || flushPromise) {
              return orig(...args);
            }
            flushPromise = flushRealWorkspaceContext(ctx);
            flushPromise.then(
              () => {
                orig(...args);
              },
              (err) => {
                console.error('Failed to persist workspace to Postgres:', err);
                if (!res.headersSent) {
                  res.status(500);
                  origJson({ error: 'Không thể lưu dữ liệu vào cơ sở dữ liệu. Vui lòng thử lại.' });
                } else {
                  origEnd();
                }
              },
            );
            return this;
          } as T;

        res.json = wrap(origJson);
        res.send = wrap(origSend);
        res.end = wrap(origEnd);

        enterRealWorkspaceContext(ctx, () => {
          next();
        });
      })
      .catch((err) => {
        console.error('Failed to load workspace from Postgres:', err);
        if (!res.headersSent) {
          res.status(503).json({ error: 'Không thể kết nối cơ sở dữ liệu. Vui lòng thử lại sau giây lát.' });
        }
      });
  });

  // =========================================================================
  // SYSTEM STATUS & FIRST-RUN OWNER CLAIM (No public teacher signup)
  // =========================================================================
  app.get('/api/system/status', (_req, res) => {
    const realWs = getWorkspace('real');
    const envPassSet = Boolean(process.env.TEACHER_ADMIN_PASSCODE?.trim());
    const ownerEmail = process.env.OWNER_EMAIL || realWs.teacher.email || 'pqcuong.dhstoan@gmail.com';
    const maskedEmail = ownerEmail.replace(/^(.{2})(.*)(@.*)$/, (_, a, b, c) => `${a}${'*'.repeat(Math.min(6, b.length))}${c}`);
    res.json({
      ownerClaimed: Boolean(realWs.teacher.passwordHash) || envPassSet,
      demoEnabled: realWs.teacher.demoEnabled,
      ownerEmailHint: maskedEmail,
      aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
      storage: STORAGE_BACKEND,
      ephemeralStorage: IS_EPHEMERAL_STORAGE,
      sessionSecretConfigured: hasConfiguredSessionSecret(),
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/auth/claim-owner', (req, res) => {
    const realWs = getWorkspace('real');
    const envPassSet = Boolean(process.env.TEACHER_ADMIN_PASSCODE?.trim());
    if (realWs.teacher.passwordHash || envPassSet) {
      res.status(403).json({ error: 'Tài khoản giáo viên chủ sở hữu đã được thiết lập. Không thể đăng ký mới công khai.' });
      return;
    }
    const { email, username, password, displayName } = req.body || {};
    const expectedEmail = (process.env.OWNER_EMAIL || realWs.teacher.email || 'pqcuong.dhstoan@gmail.com').toLowerCase().trim();
    if (!email || String(email).toLowerCase().trim() !== expectedEmail) {
      res.status(403).json({ error: 'Email xác minh không khớp với chủ sở hữu ứng dụng.' });
      return;
    }
    if (!password || String(password).length < 6) {
      res.status(400).json({ error: 'Mật khẩu giáo viên phải có ít nhất 6 ký tự.' });
      return;
    }
    const cleanUser = String(username || 'thaycuong').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (cleanUser.length < 3) {
      res.status(400).json({ error: 'Tên đăng nhập không hợp lệ (tối thiểu 3 ký tự).' });
      return;
    }

    realWs.teacher.username = cleanUser;
    realWs.teacher.displayName = String(displayName || 'Thầy Cường').trim() || 'Thầy Cường';
    realWs.teacher.email = expectedEmail;
    realWs.teacher.passwordHash = hashSecret(String(password));
    realWs.teacher.ownerVerified = true;
    persistIfReal('real');

    const { token } = signSessionToken({
      role: 'teacher',
      mode: 'real',
      username: realWs.teacher.username,
      ownerKey: OWNER_ADMIN_KEY,
      isAdmin: true,
    });

    res.json({
      token,
      role: 'teacher',
      mode: 'real',
      username: realWs.teacher.username,
      displayName: realWs.teacher.displayName,
      isAdmin: true,
      permissions: [...TEACHER_PERMISSIONS],
    });
  });

  // =========================================================================
  // AUTHENTICATION (Auto-detect role from account, never user-selectable)
  // =========================================================================
  app.post('/api/auth/login', async (req, res) => {
    const rawUser = String(req.body?.username || '').trim().toLowerCase();
    const rawSecret = String(req.body?.secret || '').trim();
    const requestedMode = req.body?.mode === 'demo' ? 'demo' : 'real';

    if (!rawUser || !rawSecret) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ tài khoản và mật khẩu / PIN.' });
      return;
    }

    const rateKey = `${getClientIp(req)}:${rawUser}`;
    const limit = checkLoginRateLimit(rateKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau ${limit.retryAfterSec} giây.`,
      });
      return;
    }

    // Check real workspace first (or demo if explicitly demo mode and enabled)
    const realWs = getWorkspace('real');
    const modesToCheck: ('real' | 'demo')[] =
      requestedMode === 'demo' && realWs.teacher.demoEnabled
        ? ['demo']
        : realWs.teacher.demoEnabled
          ? ['real', 'demo']
          : ['real'];

    for (const mode of modesToCheck) {
      const ws = getWorkspace(mode);

      // 1. Check Primary Admin Teacher account
      if (rawUser === ws.teacher.username.toLowerCase()) {
        const envPass = mode === 'real' ? process.env.TEACHER_ADMIN_PASSCODE?.trim() : '';
        const matchesEnv = Boolean(envPass && rawSecret === envPass);
        const matchesHash = verifySecret(rawSecret, ws.teacher.passwordHash);
        if (matchesEnv || matchesHash) {
          clearFailedLogin(rateKey);
          const { token } = signSessionToken({
            role: 'teacher',
            mode,
            username: ws.teacher.username,
            ownerKey: OWNER_ADMIN_KEY,
            isAdmin: true,
          });
          res.json({
            token,
            role: 'teacher',
            mode,
            username: ws.teacher.username,
            displayName: ws.teacher.displayName,
            isAdmin: true,
            permissions: [...TEACHER_PERMISSIONS],
          });
          return;
        }
      }

      // 1b. Check Staff Teacher accounts (issued by admin with feature permissions + isolated workspace)
      const staff = (ws.staffTeachers || []).find((t) => t.username.toLowerCase() === rawUser);
      if (staff) {
        if (staff.locked) {
          res.status(403).json({ error: 'Tài khoản giáo viên này đang bị quản trị viên tạm khóa.' });
          return;
        }
        const staffHash = ws.staffCredentials?.[staff.id];
        if (verifySecret(rawSecret, staffHash)) {
          clearFailedLogin(rateKey);
          const ownerKey = getStaffOwnerKey(staff.id);
          const { token } = signSessionToken({
            role: 'teacher',
            mode,
            username: staff.username,
            ownerKey,
            teacherId: staff.id,
            isAdmin: false,
          });
          res.json({
            token,
            role: 'teacher',
            mode,
            username: staff.username,
            displayName: staff.displayName,
            teacherId: staff.id,
            isAdmin: false,
            permissions: sanitizePermissions(staff.permissions),
          });
          return;
        }
      }

      // 2 & 3. Check Student and Parent accounts across Admin & all Staff Teacher isolated workspaces
      const match = await findStudentOrParentForLogin(mode, rawUser);
      if (match) {
        const { ownerKey, role, student, cred } = match;
        if (role === 'student') {
          if (student.studentLocked) {
            res.status(403).json({ error: 'Tài khoản học sinh này đang bị giáo viên tạm khóa.' });
            return;
          }
          if (verifySecret(rawSecret, cred?.studentHash)) {
            clearFailedLogin(rateKey);
            const { token } = signSessionToken({
              role: 'student',
              mode,
              username: student.studentUsername,
              ownerKey,
              studentId: student.id,
              tv: cred?.tokenVersion || 0,
            });
            res.json({
              token,
              role: 'student',
              mode,
              username: student.studentUsername,
              displayName: student.fullName,
              studentId: student.id,
              classId: student.classId,
              studentName: student.fullName,
            });
            return;
          }
        } else {
          if (student.parentLocked) {
            res.status(403).json({ error: 'Tài khoản phụ huynh này đang bị giáo viên tạm khóa.' });
            return;
          }
          if (verifySecret(rawSecret, cred?.parentHash)) {
            clearFailedLogin(rateKey);
            const { token } = signSessionToken({
              role: 'parent',
              mode,
              username: student.parentUsername,
              ownerKey,
              studentId: student.id,
            });
            res.json({
              token,
              role: 'parent',
              mode,
              username: student.parentUsername,
              displayName: student.parentName || `Phụ huynh em ${student.fullName}`,
              studentId: student.id,
              classId: student.classId,
              studentName: student.fullName,
            });
            return;
          }
        }
      }
    }

    recordFailedLogin(rateKey);
    res.status(401).json({ error: 'Tài khoản hoặc mật khẩu / PIN không chính xác.' });
  });

  app.post('/api/auth/demo-login', (req, res) => {
    const realWs = getWorkspace('real');
    if (!realWs.teacher.demoEnabled) {
      res.status(403).json({ error: 'Chế độ Dùng thử đã được giáo viên tắt.' });
      return;
    }
    const role = req.body?.role as Role;
    const demoWs = getWorkspace('demo');
    const primaryStudent = demoWs.students[0];

    if (role === 'teacher') {
      const { token } = signSessionToken({
        role: 'teacher',
        mode: 'demo',
        username: demoWs.teacher.username,
        ownerKey: OWNER_ADMIN_KEY,
        isAdmin: true,
      });
      res.json({
        token,
        role: 'teacher',
        mode: 'demo',
        username: demoWs.teacher.username,
        displayName: demoWs.teacher.displayName,
        isAdmin: true,
        permissions: [...TEACHER_PERMISSIONS],
      });
      return;
    }
    if (role === 'student' && primaryStudent) {
      const { token } = signSessionToken({
        role: 'student',
        mode: 'demo',
        username: primaryStudent.studentUsername,
        ownerKey: OWNER_ADMIN_KEY,
        studentId: primaryStudent.id,
        tv: demoWs.credentials[primaryStudent.id]?.tokenVersion || 0,
      });
      res.json({
        token,
        role: 'student',
        mode: 'demo',
        username: primaryStudent.studentUsername,
        displayName: primaryStudent.fullName,
        studentId: primaryStudent.id,
        classId: primaryStudent.classId,
        studentName: primaryStudent.fullName,
      });
      return;
    }
    if (role === 'parent' && primaryStudent) {
      const { token } = signSessionToken({
        role: 'parent',
        mode: 'demo',
        username: primaryStudent.parentUsername,
        ownerKey: OWNER_ADMIN_KEY,
        studentId: primaryStudent.id,
      });
      res.json({
        token,
        role: 'parent',
        mode: 'demo',
        username: primaryStudent.parentUsername,
        displayName: primaryStudent.parentName,
        studentId: primaryStudent.id,
        classId: primaryStudent.classId,
        studentName: primaryStudent.fullName,
      });
      return;
    }
    res.status(400).json({ error: 'Vai trò dùng thử không hợp lệ.' });
  });

  app.post('/api/auth/logout', async (req, res) => {
    const token = extractBearer(req);
    if (token) {
      const payload = verifySessionToken(token);
      if (payload?.role === 'student' && payload.studentId) {
        try {
          const ownerKey = resolveSessionOwnerKey(payload);
          if (HAS_DATABASE && payload.mode === 'real') {
            const ctx = await loadRealWorkspaceContext(ownerKey);
            const tws = ctx.ws.teacherWorkspaces?.[ownerKey] || ctx.ws;
            for (const sub of tws.submissions) {
              if (sub.studentId === payload.studentId && sub.status === 'in_progress' && sub.liveCameraRequired) {
                await terminateLiveCameraAttempt({
                  mode: payload.mode,
                  ownerKey,
                  sub,
                  reason: 'Học sinh đã đăng xuất khỏi ứng dụng.',
                  eventType: 'stream_interrupted',
                  actorRole: 'student',
                  actorKey: payload.studentId,
                  actorLabel: payload.username,
                  nextStatus: 'interrupted',
                });
              }
            }
          } else {
            const tws = getTenantWorkspace(payload.mode, ownerKey);
            for (const sub of tws.submissions) {
              if (sub.studentId === payload.studentId && sub.status === 'in_progress' && sub.liveCameraRequired) {
                await terminateLiveCameraAttempt({
                  mode: payload.mode,
                  ownerKey,
                  sub,
                  reason: 'Học sinh đã đăng xuất khỏi ứng dụng.',
                  eventType: 'stream_interrupted',
                  actorRole: 'student',
                  actorKey: payload.studentId,
                  actorLabel: payload.username,
                  nextStatus: 'interrupted',
                });
              }
            }
          }
        } catch {
          // Best-effort revocation must never block logout
        }
      }
      revokeSessionToken(token);
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // TEACHER: DASHBOARD & DEMO RESET
  // =========================================================================
  app.get('/api/teacher/dashboard', requirePerm('overview'), (req: AuthedRequest, res) => {
    const resolved = resolveActiveTeacher(req, res)!;
    const { tws } = getRequestTenant(req);
    const stats = computeDashboardStats(tws);
    const ws = getWorkspace(req.session!.mode);
    const teacherProfile = resolved.isAdmin
      ? {
          username: ws.teacher.username,
          displayName: ws.teacher.displayName,
          email: ws.teacher.email,
          ownerVerified: ws.teacher.ownerVerified,
          demoEnabled: getWorkspace('real').teacher.demoEnabled,
          cloudSyncedAt: ws.teacher.cloudSyncedAt,
        }
      : {
          username: resolved.staff!.username,
          displayName: resolved.staff!.displayName,
          email: resolved.staff!.email,
          ownerVerified: false,
          demoEnabled: false,
        };
    res.json({
      stats,
      mode: req.session!.mode,
      teacher: teacherProfile,
    });
  });

  app.post('/api/teacher/demo/reset', requireAdmin, (req: AuthedRequest, res) => {
    if (req.session!.mode !== 'demo') {
      res.status(400).json({ error: 'Chỉ áp dụng trong chế độ Dùng thử.' });
      return;
    }
    resetDemoWorkspace();
    res.json({ ok: true });
  });

  // =========================================================================
  // TEACHER: SCHOOL YEARS & CLASSROOMS (Strictly tenant-isolated)
  // =========================================================================
  app.get('/api/teacher/years-classes', requireAnyPerm(['years_classes', 'students', 'assignments', 'reports']), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const classroomsWithCount = ws.classrooms.map((c) => ({
      ...c,
      studentCount: ws.students.filter((s) => s.classId === c.id).length,
      schoolYearName: ws.schoolYears.find((y) => y.id === c.schoolYearId)?.name || '',
    }));
    res.json({
      schoolYears: ws.schoolYears,
      classrooms: classroomsWithCount,
    });
  });

  app.post('/api/teacher/years', requirePerm('years_classes'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 40) {
      res.status(400).json({ error: 'Tên năm học không hợp lệ.' });
      return;
    }
    if (ws.schoolYears.some((y) => y.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ error: `Năm học "${name}" đã tồn tại.` });
      return;
    }
    const created = { id: generateId('sy'), name, createdAt: new Date().toISOString() };
    ws.schoolYears.push(created);
    persistIfReal(req.session!.mode);
    res.status(201).json(created);
  });

  app.put('/api/teacher/years/:id', requirePerm('years_classes'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const target = ws.schoolYears.find((y) => y.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy năm học.' });
      return;
    }
    const name = String(req.body?.name || '').trim();
    if (!name || name.length > 40) {
      res.status(400).json({ error: 'Tên năm học không hợp lệ.' });
      return;
    }
    if (ws.schoolYears.some((y) => y.id !== target.id && y.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ error: `Năm học "${name}" đã tồn tại.` });
      return;
    }
    target.name = name;
    persistIfReal(req.session!.mode);
    res.json(target);
  });

  app.delete('/api/teacher/years/:id', requirePerm('years_classes'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const hasClasses = ws.classrooms.some((c) => c.schoolYearId === req.params.id);
    if (hasClasses) {
      res.status(409).json({ error: 'Không thể xóa năm học đang còn lớp học. Hãy chuyển hoặc xóa lớp trước.' });
      return;
    }
    ws.schoolYears = ws.schoolYears.filter((y) => y.id !== req.params.id);
    persistIfReal(req.session!.mode);
    res.json({ ok: true });
  });

  app.post('/api/teacher/classes', requirePerm('years_classes'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const name = String(req.body?.name || '').trim();
    const grade = Number(req.body?.grade) as GradeLevel;
    const schoolYearId = String(req.body?.schoolYearId || '').trim();
    if (!name || ![10, 11, 12].includes(grade) || !ws.schoolYears.some((y) => y.id === schoolYearId)) {
      res.status(400).json({ error: 'Vui lòng nhập tên lớp, chọn khối (10/11/12) và năm học hợp lệ.' });
      return;
    }
    const duplicate = ws.classrooms.some(
      (c) => c.schoolYearId === schoolYearId && c.name.toLowerCase() === name.toLowerCase(),
    );
    if (duplicate) {
      res.status(409).json({ error: `Lớp "${name}" đã tồn tại trong năm học này.` });
      return;
    }
    const created: Classroom = {
      id: generateId('cls'),
      name,
      grade,
      schoolYearId,
      createdAt: new Date().toISOString(),
    };
    ws.classrooms.push(created);
    persistIfReal(req.session!.mode);
    res.status(201).json(created);
  });

  app.put('/api/teacher/classes/:id', requirePerm('years_classes'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const target = ws.classrooms.find((c) => c.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy lớp học.' });
      return;
    }
    const name = String(req.body?.name || '').trim();
    const grade = Number(req.body?.grade) as GradeLevel;
    const schoolYearId = String(req.body?.schoolYearId || target.schoolYearId).trim();
    if (!name || ![10, 11, 12].includes(grade) || !ws.schoolYears.some((y) => y.id === schoolYearId)) {
      res.status(400).json({ error: 'Thông tin lớp không hợp lệ.' });
      return;
    }
    const duplicate = ws.classrooms.some(
      (c) => c.id !== target.id && c.schoolYearId === schoolYearId && c.name.toLowerCase() === name.toLowerCase(),
    );
    if (duplicate) {
      res.status(409).json({ error: `Lớp "${name}" đã tồn tại trong năm học này.` });
      return;
    }
    target.name = name;
    target.grade = grade;
    target.schoolYearId = schoolYearId;
    persistIfReal(req.session!.mode);
    res.json(target);
  });

  app.delete('/api/teacher/classes/:id', requirePerm('years_classes'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    // Preserve submission history! Only remove classroom & unassign classId from students
    ws.classrooms = ws.classrooms.filter((c) => c.id !== req.params.id);
    ws.students.forEach((s) => {
      if (s.classId === req.params.id) {
        s.classId = '';
      }
    });
    persistIfReal(req.session!.mode);
    res.json({ ok: true });
  });

  // =========================================================================
  // TEACHER: GOOGLE SHEET CONNECTION (online class list)
  // Sheet is read-only from our side; sync only adds/updates classes and
  // NEVER deletes classes, students or submission history.
  // =========================================================================
  type SheetPlanItem = {
    rowNumber: number;
    className: string;
    grade: GradeLevel;
    schoolYearName: string;
    action: 'create' | 'update' | 'unchanged';
    newYear: boolean;
  };

  function buildSheetPlan(
    ws: TenantDataSlice,
    parsed: ReturnType<typeof parseClassSheet>,
  ): { items: SheetPlanItem[]; skipped: { rowNumber: number; reason: string }[]; error?: string } {
    const defaultYear = ws.schoolYears[ws.schoolYears.length - 1];
    const skipped = [...parsed.skipped];
    const items: SheetPlanItem[] = [];
    const plannedYears = new Set<string>();
    for (const row of parsed.rows) {
      const yearName = row.schoolYearName || defaultYear?.name || '';
      if (!yearName) {
        skipped.push({
          rowNumber: row.rowNumber,
          reason: `Lớp “${row.className}”: chưa có năm học (hãy thêm cột “Năm học” hoặc tạo năm học trước)`,
        });
        continue;
      }
      const existingYear = ws.schoolYears.find((y) => y.name.toLowerCase() === yearName.toLowerCase());
      const newYear = !existingYear && !plannedYears.has(yearName.toLowerCase());
      if (!existingYear) plannedYears.add(yearName.toLowerCase());
      const existingClass = existingYear
        ? ws.classrooms.find(
            (c) => c.schoolYearId === existingYear.id && c.name.toLowerCase() === row.className.toLowerCase(),
          )
        : undefined;
      const action: SheetPlanItem['action'] = !existingClass
        ? 'create'
        : existingClass.grade !== row.grade
          ? 'update'
          : 'unchanged';
      items.push({
        rowNumber: row.rowNumber,
        className: row.className,
        grade: row.grade as GradeLevel,
        schoolYearName: existingYear?.name || yearName,
        action,
        newYear,
      });
    }
    return { items, skipped };
  }

  async function loadSheetPlan(ws: TenantDataSlice, url: string) {
    const csv = await fetchSheetCsv(url);
    const parsed = parseClassSheet(csv);
    return { parsed, plan: buildSheetPlan(ws, parsed) };
  }

  app.get('/api/teacher/sheet-sync/config', requirePerm('years_classes'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    res.json({ config: ws.sheetConfig || null });
  });

  app.put('/api/teacher/sheet-sync/config', requirePerm('years_classes'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const url = String(req.body?.url || '').trim();
    if (!url) {
      ws.sheetConfig = undefined;
      persistIfReal(req.session!.mode);
      res.json({ config: null });
      return;
    }
    try {
      buildSheetCsvUrl(url);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Đường dẫn không hợp lệ.' });
      return;
    }
    ws.sheetConfig = { ...(ws.sheetConfig || {}), url };
    persistIfReal(req.session!.mode);
    res.json({ config: ws.sheetConfig });
  });

  app.post('/api/teacher/sheet-sync/preview', requirePerm('years_classes'), async (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const url = String(req.body?.url || ws.sheetConfig?.url || '').trim();
    if (!url) {
      res.status(400).json({ error: 'Chưa có đường dẫn Google Sheet.' });
      return;
    }
    try {
      const { parsed, plan } = await loadSheetPlan(ws, url);
      res.json({
        totalDataRows: parsed.totalDataRows,
        items: plan.items,
        skipped: plan.skipped,
        summary: {
          create: plan.items.filter((i) => i.action === 'create').length,
          update: plan.items.filter((i) => i.action === 'update').length,
          unchanged: plan.items.filter((i) => i.action === 'unchanged').length,
          newYears: new Set(plan.items.filter((i) => i.newYear).map((i) => i.schoolYearName.toLowerCase())).size,
        },
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể đọc Google Sheet.' });
    }
  });

  app.post('/api/teacher/sheet-sync/sync', requirePerm('years_classes'), async (req: AuthedRequest, res) => {
    const mode = req.session!.mode;
    const { tws: ws } = getRequestTenant(req);
    const url = String(req.body?.url || ws.sheetConfig?.url || '').trim();
    if (!url) {
      res.status(400).json({ error: 'Chưa có đường dẫn Google Sheet.' });
      return;
    }
    try {
      const { plan } = await loadSheetPlan(ws, url);
      let created = 0;
      let updated = 0;
      let createdYears = 0;
      const now = new Date().toISOString();
      for (const item of plan.items) {
        let year = ws.schoolYears.find((y) => y.name.toLowerCase() === item.schoolYearName.toLowerCase());
        if (!year) {
          year = { id: generateId('sy'), name: item.schoolYearName, createdAt: now };
          ws.schoolYears.push(year);
          createdYears += 1;
        }
        const existing = ws.classrooms.find(
          (c) => c.schoolYearId === year!.id && c.name.toLowerCase() === item.className.toLowerCase(),
        );
        if (!existing) {
          ws.classrooms.push({
            id: generateId('cls'),
            name: item.className,
            grade: item.grade,
            schoolYearId: year.id,
            createdAt: now,
          });
          created += 1;
        } else if (existing.grade !== item.grade) {
          existing.grade = item.grade;
          updated += 1;
        }
      }
      const summary = `Thêm ${created} lớp, cập nhật ${updated} lớp, tạo ${createdYears} năm học mới, bỏ qua ${plan.skipped.length} dòng.`;
      ws.sheetConfig = { url, lastSyncedAt: now, lastSyncSummary: summary };
      persistIfReal(mode);
      res.json({ ok: true, created, updated, createdYears, skipped: plan.skipped, summary, config: ws.sheetConfig });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể đồng bộ Google Sheet.' });
    }
  });

  // =========================================================================
  // TEACHER: STUDENTS & BULK IMPORT & ONE-TIME PIN RESET (Strictly tenant-isolated)
  // =========================================================================
  app.get('/api/teacher/students', requireAnyPerm(['students', 'assignments']), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const classId = String(req.query.classId || '');
    const search = removeDiacritics(String(req.query.q || '').trim());

    let list = ws.students.map((s) => {
      const cred = ws.credentials[s.id];
      return {
        ...s,
        className: ws.classrooms.find((c) => c.id === s.classId)?.name || 'Chưa xếp lớp',
        hasStoredStudentPin: Boolean(decryptPinForTeacher(cred?.studentPinEnc)),
        hasStoredParentPin: Boolean(decryptPinForTeacher(cred?.parentPinEnc)),
        pinChangedByStudent: Boolean(cred?.studentPinSelfChangedAt),
      };
    });

    if (classId && classId !== 'all') {
      list = list.filter((s) => s.classId === classId);
    }
    if (search) {
      list = list.filter((s) => {
        const hay = removeDiacritics(
          `${s.code} ${s.fullName} ${s.parentName} ${s.studentUsername} ${s.parentUsername} ${s.className}`,
        );
        return hay.includes(search);
      });
    }
    res.json({ students: list });
  });

  app.post('/api/teacher/students', requirePerm('students'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const fullName = String(req.body?.fullName || '').trim();
    const classId = String(req.body?.classId || '').trim();
    const parentName = String(req.body?.parentName || '').trim();
    const parentPhone = String(req.body?.parentPhone || '').trim();
    const requestedCode = String(req.body?.code || '').trim().toUpperCase();

    if (!fullName) {
      res.status(400).json({ error: 'Vui lòng nhập họ tên học sinh.' });
      return;
    }
    const classroom = ws.classrooms.find((c) => c.id === classId);
    if (!classroom) {
      res.status(400).json({ error: 'Vui lòng chọn lớp học hợp lệ.' });
      return;
    }

    const takenUsernames = await getAllTakenLoginUsernames(req.session!.mode);
    const ownCodes = new Set(ws.students.map((s) => s.code.toUpperCase()));
    const codePrefix = buildStudentCodePrefix(ownerKey, req.session!.username);
    let code = requestedCode;
    if (code) {
      const stuLower = code.toLowerCase();
      if (ownCodes.has(code)) {
        res.status(409).json({ error: `Mã học sinh "${code}" đã tồn tại.` });
        return;
      }
      if (takenUsernames.has(stuLower) || takenUsernames.has(`ph.${stuLower}`)) {
        res.status(409).json({ error: `Mã học sinh "${code}" không khả dụng trên hệ thống. Vui lòng chọn mã khác hoặc để trống để hệ thống tự sinh.` });
        return;
      }
    } else {
      code = generateUniqueStudentCode(takenUsernames, classroom.name, codePrefix);
    }

    const studentUsername = code.toLowerCase();
    const parentUsername = `ph.${studentUsername}`;
    const studentPin = generatePin(6);
    const parentPin = generatePin(6);

    const record: StudentRecord = {
      id: generateId('stu'),
      code,
      fullName,
      classId,
      parentName,
      parentPhone,
      studentUsername,
      parentUsername,
      studentLocked: false,
      parentLocked: false,
      createdAt: new Date().toISOString(),
    };

    ws.students.push(record);
    ws.credentials[record.id] = createStoredCredentials(studentPin, parentPin);
    persistIfReal(req.session!.mode);

    res.status(201).json({
      student: record,
      oneTimePins: {
        studentUsername,
        studentPin,
        parentUsername,
        parentPin,
      },
    });
  });

  app.post('/api/teacher/students/import', requirePerm('students'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const defaultClassId = String(req.body?.defaultClassId || '').trim();

    if (rows.length === 0) {
      res.status(400).json({ error: 'Danh sách nhập trống.' });
      return;
    }

    const takenUsernames = await getAllTakenLoginUsernames(req.session!.mode);
    const ownCodes = new Set(ws.students.map((s) => s.code.toUpperCase()));
    const codePrefix = buildStudentCodePrefix(ownerKey, req.session!.username);
    const created: { student: StudentRecord; studentPin: string; parentPin: string }[] = [];
    const errors: { row: number; reason: string }[] = [];

    rows.forEach((raw: any, index: number) => {
      const fullName = String(raw?.fullName || '').trim();
      const classNameRaw = String(raw?.className || '').trim();
      const parentName = String(raw?.parentName || '').trim();
      const parentPhone = String(raw?.parentPhone || '').trim();
      const rawCode = String(raw?.code || '').trim().toUpperCase();

      if (!fullName) {
        errors.push({ row: index + 1, reason: 'Thiếu họ tên học sinh' });
        return;
      }

      let classroom = classNameRaw
        ? ws.classrooms.find((c) => c.name.toLowerCase() === classNameRaw.toLowerCase())
        : ws.classrooms.find((c) => c.id === defaultClassId);

      if (!classroom && ws.classrooms.length === 1) {
        classroom = ws.classrooms[0];
      }
      if (!classroom) {
        errors.push({ row: index + 1, reason: `Không tìm thấy lớp "${classNameRaw || 'mặc định'}"` });
        return;
      }

      let code = rawCode;
      if (code) {
        const lower = code.toLowerCase();
        if (ownCodes.has(code) || takenUsernames.has(lower) || takenUsernames.has(`ph.${lower}`)) {
          errors.push({ row: index + 1, reason: `Mã học sinh "${code}" bị trùng hoặc không khả dụng` });
          return;
        }
        ownCodes.add(code);
        takenUsernames.add(lower);
        takenUsernames.add(`ph.${lower}`);
      } else {
        code = generateUniqueStudentCode(takenUsernames, classroom.name, codePrefix);
        ownCodes.add(code);
      }

      const studentUsername = code.toLowerCase();
      const parentUsername = `ph.${studentUsername}`;
      const studentPin = generatePin(6);
      const parentPin = generatePin(6);

      const record: StudentRecord = {
        id: generateId('stu'),
        code,
        fullName,
        classId: classroom.id,
        parentName,
        parentPhone,
        studentUsername,
        parentUsername,
        studentLocked: false,
        parentLocked: false,
        createdAt: new Date().toISOString(),
      };

      ws.students.push(record);
      ws.credentials[record.id] = createStoredCredentials(studentPin, parentPin);
      created.push({ student: record, studentPin, parentPin });
    });

    persistIfReal(req.session!.mode);
    res.json({ createdCount: created.length, created, errors });
  });

  app.put('/api/teacher/students/:id', requirePerm('students'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const target = ws.students.find((s) => s.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy học sinh.' });
      return;
    }
    if (req.body?.fullName) target.fullName = String(req.body.fullName).trim();
    if (req.body?.classId !== undefined) {
      const nextClassId = String(req.body.classId).trim();
      if (nextClassId && !ws.classrooms.some((c) => c.id === nextClassId)) {
        res.status(400).json({ error: 'Lớp học không thuộc phạm vi tài khoản của bạn.' });
        return;
      }
      target.classId = nextClassId;
    }
    if (req.body?.parentName !== undefined) target.parentName = String(req.body.parentName).trim();
    if (req.body?.parentPhone !== undefined) target.parentPhone = String(req.body.parentPhone).trim();
    persistIfReal(req.session!.mode);
    res.json(target);
  });

  app.delete('/api/teacher/students/:id', requirePerm('students'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const sid = req.params.id;
    for (const sub of ws.submissions) {
      if (sub.studentId === sid && sub.status === 'in_progress' && sub.liveCameraRequired) {
        await terminateLiveCameraAttempt({
          mode: req.session!.mode,
          ownerKey,
          sub,
          reason: 'Tài khoản học sinh đã bị xóa khỏi danh sách.',
          eventType: 'token_revoked',
          actorRole: 'teacher',
          actorKey: getTeacherKey(req.session!),
          actorLabel: req.session!.username,
          nextStatus: 'ended',
        });
      }
    }
    ws.students = ws.students.filter((s) => s.id !== sid);
    delete ws.credentials[sid];
    persistIfReal(req.session!.mode);
    res.json({ ok: true });
  });

  app.post('/api/teacher/students/:id/reset-pin', requirePerm('students'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const target = ws.students.find((s) => s.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy học sinh.' });
      return;
    }
    const roleTarget = req.body?.target === 'parent' ? 'parent' : 'student';
    const newPin = generatePin(6);
    ws.credentials[target.id] = updateStoredCredentialPin(ws.credentials[target.id], roleTarget, newPin);
    if (roleTarget === 'parent') {
      target.parentLocked = false;
    } else {
      target.studentLocked = false;
    }
    persistIfReal(req.session!.mode);
    res.json({
      target: roleTarget,
      username: roleTarget === 'parent' ? target.parentUsername : target.studentUsername,
      studentName: target.fullName,
      newPin, // Displayed ONCE to teacher!
    });
  });

  app.post('/api/teacher/students/:id/toggle-lock', requirePerm('students'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const target = ws.students.find((s) => s.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy học sinh.' });
      return;
    }
    const roleTarget = req.body?.target === 'parent' ? 'parent' : 'student';
    if (roleTarget === 'parent') {
      target.parentLocked = !target.parentLocked;
    } else {
      target.studentLocked = !target.studentLocked;
      if (target.studentLocked) {
        for (const sub of ws.submissions) {
          if (sub.studentId === target.id && sub.status === 'in_progress' && sub.liveCameraRequired) {
            await terminateLiveCameraAttempt({
              mode: req.session!.mode,
              ownerKey,
              sub,
              reason: 'Tài khoản học sinh đã bị giáo viên tạm khóa.',
              eventType: 'token_revoked',
              actorRole: 'teacher',
              actorKey: getTeacherKey(req.session!),
              actorLabel: req.session!.username,
              nextStatus: 'ended',
            });
          }
        }
      }
    }
    persistIfReal(req.session!.mode);
    res.json(target);
  });

  app.post('/api/teacher/students/export-accounts', requirePerm('students'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const classId = String(req.body?.classId || 'all').trim();
    const rawStudentIds = Array.isArray(req.body?.studentIds) ? req.body.studentIds : [];
    const allowedIds = rawStudentIds.length > 0 ? new Set(rawStudentIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)) : null;
    const includeStudent = req.body?.includeStudent !== false;
    const includeParent = req.body?.includeParent !== false;
    const rawPinMode = String(req.body?.pinMode || 'keep_existing').trim();
    const pinMode: 'keep_existing' | 'reset_missing' | 'reset_all' =
      rawPinMode === 'reset_all' || rawPinMode === 'reset_missing' ? rawPinMode : 'keep_existing';

    if (!includeStudent && !includeParent) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất một loại tài khoản (Học sinh hoặc Phụ huynh) để xuất.' });
      return;
    }

    let scopeLabel = 'Tất cả lớp';
    if (classId && classId !== 'all') {
      const cls = ws.classrooms.find((c) => c.id === classId);
      if (!cls) {
        res.status(404).json({ error: 'Không tìm thấy lớp học trong phạm vi tài khoản của bạn.' });
        return;
      }
      scopeLabel = cls.name;
    }

    const classMap = new Map(ws.classrooms.map((c) => [c.id, c.name]));
    const selectedStudents = ws.students
      .filter((s) => {
        if (classId && classId !== 'all' && s.classId !== classId) return false;
        if (allowedIds && !allowedIds.has(s.id)) return false;
        return true;
      })
      .sort((a, b) => {
        const clsA = classMap.get(a.classId) || '';
        const clsB = classMap.get(b.classId) || '';
        const cmpCls = clsA.localeCompare(clsB, 'vi');
        if (cmpCls !== 0) return cmpCls;
        return a.code.localeCompare(b.code, 'vi');
      });

    if (selectedStudents.length === 0) {
      res.status(400).json({ error: 'Không có học sinh nào trong phạm vi đã chọn để xuất.' });
      return;
    }

    let mutated = false;
    let resetStudentCount = 0;
    let resetParentCount = 0;
    let missingStudentPinCount = 0;
    let missingParentPinCount = 0;

    const rows = selectedStudents.map((s, idx) => {
      let studentPin: string | null = null;
      let parentPin: string | null = null;
      let studentPinReset = false;
      let parentPinReset = false;

      if (includeStudent) {
        const currentPin = decryptPinForTeacher(ws.credentials[s.id]?.studentPinEnc);
        if (pinMode === 'reset_all' || (pinMode === 'reset_missing' && !currentPin)) {
          const freshPin = generatePin(6);
          ws.credentials[s.id] = updateStoredCredentialPin(ws.credentials[s.id], 'student', freshPin);
          studentPin = freshPin;
          studentPinReset = true;
          resetStudentCount += 1;
          mutated = true;
        } else {
          studentPin = currentPin;
          if (!studentPin) missingStudentPinCount += 1;
        }
      }

      if (includeParent) {
        const currentPin = decryptPinForTeacher(ws.credentials[s.id]?.parentPinEnc);
        if (pinMode === 'reset_all' || (pinMode === 'reset_missing' && !currentPin)) {
          const freshPin = generatePin(6);
          ws.credentials[s.id] = updateStoredCredentialPin(ws.credentials[s.id], 'parent', freshPin);
          parentPin = freshPin;
          parentPinReset = true;
          resetParentCount += 1;
          mutated = true;
        } else {
          parentPin = currentPin;
          if (!parentPin) missingParentPinCount += 1;
        }
      }

      return {
        stt: idx + 1,
        id: s.id,
        code: s.code,
        fullName: s.fullName,
        classId: s.classId,
        className: classMap.get(s.classId) || 'Chưa xếp lớp',
        parentName: s.parentName || '',
        parentPhone: s.parentPhone || '',
        studentUsername: s.studentUsername,
        studentPin,
        parentUsername: s.parentUsername,
        parentPin,
        studentLocked: Boolean(s.studentLocked),
        parentLocked: Boolean(s.parentLocked),
        studentPinReset,
        parentPinReset,
        pinChangedByStudent: Boolean(ws.credentials[s.id]?.studentPinSelfChangedAt),
      };
    });

    if (mutated) {
      persistIfReal(req.session!.mode);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      scopeLabel,
      exportedAt: new Date().toISOString(),
      includeStudent,
      includeParent,
      pinMode,
      totalCount: rows.length,
      resetStudentCount,
      resetParentCount,
      missingStudentPinCount,
      missingParentPinCount,
      rows,
    });
  });

  // =========================================================================
  // TEACHER: EXAMS & PRIVATE PDF UPLOAD / STUDENT VERSION GENERATION (Strictly tenant-isolated)
  // =========================================================================
  app.get('/api/teacher/exams', requireAnyPerm(['exams', 'assignments']), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    // Attach completion stats per exam so teacher can filter exams by student completion status!
    const enriched = ws.exams.map((exam) => {
      const relatedAssignments = ws.assignments.filter((a) => a.examId === exam.id);
      const totalAssigned = relatedAssignments.reduce((acc, a) => acc + a.recipientIds.length, 0);
      const totalSubmitted = relatedAssignments.reduce((acc, a) => {
        const subs = new Set(
          ws.submissions
            .filter((s) => s.assignmentId === a.id && s.status === 'submitted')
            .map((s) => s.studentId),
        );
        return acc + subs.size;
      }, 0);
      let completionStatus: 'not_assigned' | 'no_submission' | 'in_progress' | 'completed' = 'not_assigned';
      if (relatedAssignments.length > 0) {
        if (totalSubmitted === 0) completionStatus = 'no_submission';
        else if (totalSubmitted >= totalAssigned && totalAssigned > 0) completionStatus = 'completed';
        else completionStatus = 'in_progress';
      }
      return {
        ...exam,
        completionStatus,
        totalAssigned,
        totalSubmitted,
      };
    });
    res.json({ exams: enriched });
  });

  app.post('/api/teacher/exams', requirePerm('exams'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const body = req.body || {};
    const title = String(body.title || '').trim();
    if (!title) {
      res.status(400).json({ error: 'Vui lòng nhập tên đề bài.' });
      return;
    }
    const now = new Date().toISOString();
    const questions: Question[] = Array.isArray(body.questions)
      ? body.questions.map((q: any, idx: number) => ({
          ...q,
          id: q.id || generateId('q'),
          number: idx + 1,
          points: Number(q.points) || 0,
          answerApproved: Boolean(q.answerApproved),
        }))
      : [];

    const examGrade: GradeLevel = [10, 11, 12].includes(Number(body.grade)) ? (Number(body.grade) as GradeLevel) : 12;
    let validatedLessonIds: string[] | undefined;
    let validatedScope: Exam['knowledgeScope'];
    if (Array.isArray(body.lessonIds) || body.knowledgeScope) {
      try {
        const rawIds = Array.isArray(body.lessonIds)
          ? body.lessonIds
          : Array.isArray(body.knowledgeScope?.lessonIds)
            ? body.knowledgeScope.lessonIds
            : [];
        const rawDetail =
          typeof body.knowledgeScope?.detail === 'string' ? body.knowledgeScope.detail : '';
        const canon = canonicalizeKnttScope({
          series: 'KNTT',
          grade: examGrade,
          lessonIds: rawIds,
          detail: rawDetail,
        });
        if (canon.lessonIds.length > 0) validatedLessonIds = canon.lessonIds;
        if (canon.limited) {
          validatedScope = {
            series: 'KNTT',
            grade: canon.grade,
            lessonIds: canon.lessonIds,
            detail: canon.detail || undefined,
          };
        }
      } catch (scopeErr) {
        res.status(400).json({ error: scopeErr instanceof Error ? scopeErr.message : 'Phạm vi bài học KNTT không hợp lệ.' });
        return;
      }
    }

    const exam: Exam = {
      id: generateId('exam'),
      title,
      grade: examGrade,
      category: canonicalizeCategoryLabel(body.category),
      source:
        body.source === 'ai' || body.source === 'pdf' || body.source === 'word'
          ? body.source
          : 'manual',
      difficulty: body.difficulty || 'Thông hiểu',
      topic:
        validatedLessonIds && validatedLessonIds.length > 0
          ? formatKnttLessonsDisplay(examGrade, validatedLessonIds, body.topic || 'Tổng hợp ôn thi')
          : body.topic || 'Tổng hợp ôn thi',
      lessonIds: validatedLessonIds,
      knowledgeScope: validatedScope,
      durationMinutes: Math.max(1, Number(body.durationMinutes) || 90),
      maxAttempts: Math.max(1, Number(body.maxAttempts) || 1),
      maxScore: Math.max(1, Number(body.maxScore) || 10),
      status: body.status === 'draft' ? 'draft' : 'published',
      schoolName: typeof body.schoolName === 'string' ? body.schoolName : undefined,
      examSubtitle: typeof body.examSubtitle === 'string' ? body.examSubtitle : undefined,
      subjectName: typeof body.subjectName === 'string' ? body.subjectName : undefined,
      schoolYearLabel: typeof body.schoolYearLabel === 'string' ? body.schoolYearLabel : undefined,
      examCode: typeof body.examCode === 'string' ? body.examCode : undefined,
      sections: Array.isArray(body.sections) ? body.sections : undefined,
      tfScoringMode: body.tfScoringMode === 'bgd_2025' ? 'bgd_2025' : body.tfScoringMode === 'linear' ? 'linear' : undefined,
      tfScoringTiers: body.tfScoringTiers && typeof body.tfScoringTiers === 'object' ? body.tfScoringTiers : undefined,
      scoringConfirmed: body.scoringConfirmed !== undefined ? Boolean(body.scoringConfirmed) : undefined,
      boundaryConfirmed: body.boundaryConfirmed !== undefined ? Boolean(body.boundaryConfirmed) : undefined,
      tfUnderlineConventionDetected:
        body.tfUnderlineConventionDetected !== undefined ? Boolean(body.tfUnderlineConventionDetected) : undefined,
      tfUnderlineConventionConfirmed:
        body.tfUnderlineConventionConfirmed !== undefined ? Boolean(body.tfUnderlineConventionConfirmed) : undefined,
      mediaMap: body.mediaMap && typeof body.mediaMap === 'object' ? body.mediaMap : undefined,
      tableMap: body.tableMap && typeof body.tableMap === 'object' ? body.tableMap : undefined,
      wordOriginalBlocks: Array.isArray(body.wordOriginalBlocks) ? body.wordOriginalBlocks : undefined,
      unmatchedSolutions: Array.isArray(body.unmatchedSolutions) ? body.unmatchedSolutions : undefined,
      importIssues: Array.isArray(body.importIssues) ? body.importIssues : undefined,
      wordStats: body.wordStats && typeof body.wordStats === 'object' ? body.wordStats : undefined,
      pdfMode: body.pdfMode,
      pdfOriginalFileId: body.pdfOriginalFileId,
      pdfStudentFileId: body.pdfStudentFileId,
      pdfPageCount: body.pdfPageCount,
      pdfStudentPreviewConfirmed: Boolean(body.pdfStudentPreviewConfirmed),
      pdfRedactions: Array.isArray(body.pdfRedactions) ? body.pdfRedactions : [],
      pdfExcludedPages: Array.isArray(body.pdfExcludedPages) ? body.pdfExcludedPages : [],
      questions,
      createdAt: now,
      updatedAt: now,
    };

    if (exam.status === 'published') {
      const blocking = validateExamPublishable(exam);
      if (blocking.length > 0 && (exam.source === 'word' || exam.source === 'ai')) {
        res.status(400).json({ error: blocking[0], blockingErrors: blocking });
        return;
      }
    }

    ws.exams.unshift(exam);
    persistIfReal(req.session!.mode);
    res.status(201).json(exam);
  });

  app.put('/api/teacher/exams/:id', requirePerm('exams'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const idx = ws.exams.findIndex((e) => e.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Không tìm thấy đề bài.' });
      return;
    }
    const existing = ws.exams[idx];
    const body = req.body || {};
    const questions: Question[] = Array.isArray(body.questions)
      ? body.questions.map((q: any, i: number) => ({
          ...q,
          id: q.id || generateId('q'),
          number: i + 1,
          points: Number(q.points) || 0,
          answerApproved: Boolean(q.answerApproved),
        }))
      : existing.questions;

    const nextGrade: GradeLevel = [10, 11, 12].includes(Number(body.grade))
      ? (Number(body.grade) as GradeLevel)
      : existing.grade;
    let nextLessonIds: string[] | undefined = existing.lessonIds;
    let nextScope: Exam['knowledgeScope'] = existing.knowledgeScope;
    if (body.lessonIds !== undefined || body.knowledgeScope !== undefined) {
      try {
        const rawIds = Array.isArray(body.lessonIds)
          ? body.lessonIds
          : Array.isArray(body.knowledgeScope?.lessonIds)
            ? body.knowledgeScope.lessonIds
            : [];
        const rawDetail =
          typeof body.knowledgeScope?.detail === 'string'
            ? body.knowledgeScope.detail
            : existing.knowledgeScope?.detail || '';
        const canon = canonicalizeKnttScope({
          series: 'KNTT',
          grade: nextGrade,
          lessonIds: rawIds,
          detail: rawDetail,
        });
        nextLessonIds = canon.lessonIds.length > 0 ? canon.lessonIds : undefined;
        nextScope = canon.limited
          ? {
              series: 'KNTT',
              grade: canon.grade,
              lessonIds: canon.lessonIds,
              detail: canon.detail || undefined,
            }
          : undefined;
      } catch (scopeErr) {
        res.status(400).json({ error: scopeErr instanceof Error ? scopeErr.message : 'Phạm vi bài học KNTT không hợp lệ.' });
        return;
      }
    } else if (nextGrade !== existing.grade && nextLessonIds?.length) {
      nextLessonIds = filterValidLessonIdsForGrade(nextGrade, nextLessonIds);
      if (nextLessonIds.length === 0) nextLessonIds = undefined;
    }

    const updated: Exam = {
      ...existing,
      title: body.title !== undefined ? String(body.title).trim() : existing.title,
      grade: nextGrade,
      category: body.category ? canonicalizeCategoryLabel(body.category) : existing.category,
      difficulty: body.difficulty || existing.difficulty,
      topic:
        nextLessonIds && nextLessonIds.length > 0
          ? formatKnttLessonsDisplay(nextGrade, nextLessonIds, body.topic || existing.topic)
          : body.topic || existing.topic,
      lessonIds: nextLessonIds,
      knowledgeScope: nextScope,
      durationMinutes: body.durationMinutes ? Math.max(1, Number(body.durationMinutes)) : existing.durationMinutes,
      maxAttempts: body.maxAttempts ? Math.max(1, Number(body.maxAttempts)) : existing.maxAttempts,
      maxScore: body.maxScore ? Math.max(1, Number(body.maxScore)) : existing.maxScore,
      status: body.status === 'draft' ? 'draft' : 'published',
      schoolName: body.schoolName !== undefined ? body.schoolName : existing.schoolName,
      examSubtitle: body.examSubtitle !== undefined ? body.examSubtitle : existing.examSubtitle,
      subjectName: body.subjectName !== undefined ? body.subjectName : existing.subjectName,
      schoolYearLabel: body.schoolYearLabel !== undefined ? body.schoolYearLabel : existing.schoolYearLabel,
      examCode: body.examCode !== undefined ? body.examCode : existing.examCode,
      sections: Array.isArray(body.sections) ? body.sections : existing.sections,
      tfScoringMode:
        body.tfScoringMode === 'bgd_2025' || body.tfScoringMode === 'linear'
          ? body.tfScoringMode
          : existing.tfScoringMode,
      tfScoringTiers:
        body.tfScoringTiers && typeof body.tfScoringTiers === 'object'
          ? body.tfScoringTiers
          : existing.tfScoringTiers,
      scoringConfirmed:
        body.scoringConfirmed !== undefined ? Boolean(body.scoringConfirmed) : existing.scoringConfirmed,
      boundaryConfirmed:
        body.boundaryConfirmed !== undefined ? Boolean(body.boundaryConfirmed) : existing.boundaryConfirmed,
      tfUnderlineConventionDetected:
        body.tfUnderlineConventionDetected !== undefined
          ? Boolean(body.tfUnderlineConventionDetected)
          : existing.tfUnderlineConventionDetected,
      tfUnderlineConventionConfirmed:
        body.tfUnderlineConventionConfirmed !== undefined
          ? Boolean(body.tfUnderlineConventionConfirmed)
          : existing.tfUnderlineConventionConfirmed,
      mediaMap: body.mediaMap && typeof body.mediaMap === 'object' ? body.mediaMap : existing.mediaMap,
      tableMap: body.tableMap && typeof body.tableMap === 'object' ? body.tableMap : existing.tableMap,
      wordOriginalBlocks: Array.isArray(body.wordOriginalBlocks)
        ? body.wordOriginalBlocks
        : existing.wordOriginalBlocks,
      unmatchedSolutions: Array.isArray(body.unmatchedSolutions)
        ? body.unmatchedSolutions
        : existing.unmatchedSolutions,
      importIssues: Array.isArray(body.importIssues) ? body.importIssues : existing.importIssues,
      wordStats: body.wordStats && typeof body.wordStats === 'object' ? body.wordStats : existing.wordStats,
      pdfMode: body.pdfMode ?? existing.pdfMode,
      pdfOriginalFileId: body.pdfOriginalFileId ?? existing.pdfOriginalFileId,
      pdfStudentFileId: body.pdfStudentFileId ?? existing.pdfStudentFileId,
      pdfPageCount: body.pdfPageCount ?? existing.pdfPageCount,
      pdfStudentPreviewConfirmed:
        body.pdfStudentPreviewConfirmed !== undefined
          ? Boolean(body.pdfStudentPreviewConfirmed)
          : existing.pdfStudentPreviewConfirmed,
      pdfRedactions: Array.isArray(body.pdfRedactions) ? body.pdfRedactions : existing.pdfRedactions,
      pdfExcludedPages: Array.isArray(body.pdfExcludedPages) ? body.pdfExcludedPages : existing.pdfExcludedPages,
      questions,
      updatedAt: new Date().toISOString(),
    };

    if (updated.status === 'published' && (updated.source === 'word' || updated.source === 'ai')) {
      const blocking = validateExamPublishable(updated);
      if (blocking.length > 0) {
        res.status(400).json({ error: blocking[0], blockingErrors: blocking });
        return;
      }
    }

    ws.exams[idx] = updated;
    persistIfReal(req.session!.mode);
    res.json(updated);
  });

  app.delete('/api/teacher/exams/:id', requirePerm('exams'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    ws.exams = ws.exams.filter((e) => e.id !== req.params.id);
    persistIfReal(req.session!.mode);
    res.json({ ok: true });
  });

  // =========================================================================
  // STANDALONE GEOMETRY DRAWING LIBRARY (Teacher-only, strictly tenant-isolated, never exposed to students)
  // =========================================================================
  const validateDrawingScenePayload = (rawScene: unknown): { ok: true; scene: any } | { ok: false; error: string } => {
    if (!rawScene || typeof rawScene !== 'object') {
      return { ok: false, error: 'Dữ liệu bản vẽ không hợp lệ.' };
    }
    const serialized = JSON.stringify(rawScene);
    if (serialized.length > 3 * 1024 * 1024) {
      return { ok: false, error: 'Bản vẽ vượt quá giới hạn dung lượng 3MB.' };
    }
    if (/<script|javascript:|onerror=|onload=/i.test(serialized)) {
      return { ok: false, error: 'Dữ liệu bản vẽ chứa nội dung không an toàn.' };
    }
    const sc = rawScene as any;
    if (sc.schemaVersion !== 1 || !Array.isArray(sc.objects) || !sc.viewport) {
      return { ok: false, error: 'Cấu trúc bản vẽ không đúng phiên bản (schemaVersion: 1).' };
    }
    return { ok: true, scene: sc };
  };

  app.get('/api/teacher/drawings', requirePerm('exams'), (req: AuthedRequest, res) => {
    const { ownerKey, tws } = getRequestTenant(req);
    const list = Array.isArray(tws.drawings) ? tws.drawings : [];
    res.json({
      drawings: list.filter((d: any) =>
        ownerKey === OWNER_ADMIN_KEY ? !d?.ownerKey || d.ownerKey === OWNER_ADMIN_KEY : d?.ownerKey === ownerKey,
      ),
    });
  });

  app.post('/api/teacher/drawings', requirePerm('exams'), (req: AuthedRequest, res) => {
    const ws = getWorkspace(req.session!.mode);
    const { ownerKey, tws } = getRequestTenant(req);
    const title = String(req.body?.title || '').trim().slice(0, 120);
    if (!title) {
      res.status(400).json({ error: 'Vui lòng nhập tên bản vẽ.' });
      return;
    }
    const checked = validateDrawingScenePayload(req.body?.scene);
    if (!checked.ok) {
      res.status(400).json({ error: checked.error });
      return;
    }
    const now = new Date().toISOString();
    const ownerName = req.session!.teacherId
      ? ws.staffTeachers?.find((t) => t.id === req.session!.teacherId)?.displayName || req.session!.username
      : ws.teacher?.displayName || req.session!.username;
    const record = {
      id: generateId('drw'),
      title,
      version: 1,
      ownerKey,
      ownerName,
      createdAt: now,
      updatedAt: now,
      scene: checked.scene,
    };
    if (!Array.isArray(tws.drawings)) tws.drawings = [];
    tws.drawings.unshift(record);
    persistIfReal(req.session!.mode);
    res.status(201).json(record);
  });

  app.put('/api/teacher/drawings/:id', requirePerm('exams'), (req: AuthedRequest, res) => {
    const { ownerKey, tws } = getRequestTenant(req);
    const list = Array.isArray(tws.drawings) ? tws.drawings : [];
    const idx = list.findIndex((d: any) => d?.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Không tìm thấy bản vẽ.' });
      return;
    }
    const existing = list[idx];
    const isOwner = ownerKey === OWNER_ADMIN_KEY ? !existing.ownerKey || existing.ownerKey === OWNER_ADMIN_KEY : existing.ownerKey === ownerKey;
    if (!isOwner) {
      res.status(403).json({ error: 'Bạn không có quyền ghi đè bản vẽ của giáo viên khác.' });
      return;
    }
    const title = String(req.body?.title || existing.title).trim().slice(0, 120);
    const checked = validateDrawingScenePayload(req.body?.scene);
    if (!checked.ok) {
      res.status(400).json({ error: checked.error });
      return;
    }
    const updated = {
      ...existing,
      title: title || existing.title,
      version: (Number(existing.version) || 1) + 1,
      updatedAt: new Date().toISOString(),
      scene: checked.scene,
    };
    list[idx] = updated;
    tws.drawings = list;
    persistIfReal(req.session!.mode);
    res.json(updated);
  });

  app.delete('/api/teacher/drawings/:id', requirePerm('exams'), (req: AuthedRequest, res) => {
    const { ownerKey, tws } = getRequestTenant(req);
    const list = Array.isArray(tws.drawings) ? tws.drawings : [];
    const existing = list.find((d: any) => d?.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy bản vẽ.' });
      return;
    }
    const isOwner = ownerKey === OWNER_ADMIN_KEY ? !existing.ownerKey || existing.ownerKey === OWNER_ADMIN_KEY : existing.ownerKey === ownerKey;
    if (!isOwner) {
      res.status(403).json({ error: 'Bạn không có quyền xóa bản vẽ của giáo viên khác.' });
      return;
    }
    tws.drawings = list.filter((d: any) => d?.id !== req.params.id);
    persistIfReal(req.session!.mode);
    res.json({ ok: true });
  });

  // Upload Original PDF (Private storage, strictly tenant-owned)
  app.post('/api/teacher/pdfs/upload', requirePerm('exams'), upload.single('file'), async (req: AuthedRequest, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        res.status(400).json({ error: 'Vui lòng chọn tệp PDF.' });
        return;
      }
      // Verify PDF magic header
      const header = req.file.buffer.subarray(0, 5).toString('ascii');
      if (!header.startsWith('%PDF-')) {
        res.status(400).json({ error: 'Tệp tải lên không đúng định dạng PDF hợp lệ.' });
        return;
      }

      const ownerKey = resolveSessionOwnerKey(req.session!);
      const pdfDoc = await PDFDocument.load(req.file.buffer, { ignoreEncryption: true });
      const pageCount = pdfDoc.getPageCount();
      const fileId = generateId('pdf_orig');
      const saved = await savePdfBytes(req.session!.mode, fileId, req.file.buffer, ownerKey);
      if (!saved) {
        res.status(400).json({ error: 'Mã tệp không hợp lệ.' });
        return;
      }
      res.status(201).json({ fileId, pageCount });
    } catch (err) {
      console.error('PDF upload error:', err);
      res.status(400).json({ error: 'Không thể đọc tệp PDF này. Vui lòng kiểm tra lại tệp gốc.' });
    }
  });

  // Save Cleaned / Flattened Student PDF (Hidden text permanently stripped, strictly tenant-owned!)
  app.post(
    '/api/teacher/pdfs/save-student-version',
    requirePerm('exams'),
    upload.single('file'),
    async (req: AuthedRequest, res) => {
      try {
        if (!req.file || !req.file.buffer) {
          res.status(400).json({ error: 'Thiếu dữ liệu bản PDF học sinh.' });
          return;
        }
        const header = req.file.buffer.subarray(0, 5).toString('ascii');
        if (!header.startsWith('%PDF-')) {
          res.status(400).json({ error: 'Bản PDF học sinh không hợp lệ.' });
          return;
        }
        const ownerKey = resolveSessionOwnerKey(req.session!);
        const pdfDoc = await PDFDocument.load(req.file.buffer);
        const pageCount = pdfDoc.getPageCount();
        const studentFileId = generateId('pdf_stu');
        const saved = await savePdfBytes(req.session!.mode, studentFileId, req.file.buffer, ownerKey);
        if (!saved) {
          res.status(400).json({ error: 'Mã tệp không hợp lệ.' });
          return;
        }
        res.status(201).json({ studentFileId, pageCount });
      } catch (err) {
        console.error('Save student PDF error:', err);
        res.status(400).json({ error: 'Không thể lưu bản PDF học sinh.' });
      }
    },
  );

  // Authorized Private PDF Delivery (Strict multi-tenant ownership enforcement)
  app.get('/api/pdfs/:fileId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const session = req.session!;
      const ownerKey = resolveSessionOwnerKey(session);
      const tws = getTenantWorkspace(session.mode, ownerKey);
      const fileId = String(req.params.fileId || '');

      if (session.role === 'teacher') {
        const resolved = resolveActiveTeacher(req, res);
        if (!resolved) return;
        if (
          !resolved.isAdmin &&
          !resolved.staff!.permissions.includes('exams') &&
          !resolved.staff!.permissions.includes('assignments')
        ) {
          res.status(403).json({ error: 'Bạn không có quyền xem tệp PDF này.' });
          return;
        }
      }

      if (session.role === 'parent') {
        res.status(403).json({ error: 'Tài khoản phụ huynh không có quyền tải trực tiếp tệp đề gốc.' });
        return;
      }

      if (session.role === 'student') {
        // Student may ONLY access pdfStudentFileId of an exam currently assigned to them in their teacher's workspace
        const assignedExamIds = new Set(
          tws.assignments
            .filter((a) => a.recipientIds.includes(session.studentId!))
            .map((a) => a.examId),
        );
        const allowedExam = tws.exams.find(
          (e) => assignedExamIds.has(e.id) && e.pdfStudentFileId === fileId,
        );
        if (!allowedExam) {
          res.status(403).json({ error: 'Bạn không có quyền xem tệp PDF này.' });
          return;
        }
      }

      const pdfRec = await loadPdfRecord(session.mode, fileId);
      if (!pdfRec) {
        res.status(404).json({ error: 'Không tìm thấy tệp PDF.' });
        return;
      }
      if (pdfRec.ownerKey !== ownerKey) {
        res.status(403).json({ error: 'Bạn không có quyền truy cập tệp PDF của giáo viên khác.' });
        return;
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(pdfRec.buffer);
    } catch (err) {
      console.error('PDF delivery error:', err);
      res.status(500).json({ error: 'Không thể tải tệp PDF lúc này.' });
    }
  });

  // =========================================================================
  // WORD (.DOCX) IMPORT & PERSISTENT IMAGE/MEDIA STORAGE (Zero AI!)
  // =========================================================================
  function detectAllowedImageMime(buf: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
    if (!buf || buf.length < 12) return null;
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      return 'image/webp';
    }
    return null;
  }

  function detectAllowedTeacherMediaMime(
    buf: Buffer,
    originalname = '',
  ): 'image/png' | 'image/jpeg' | 'image/webp' | 'audio/mpeg' | 'audio/wav' | 'audio/ogg' | 'audio/mp4' | 'audio/webm' | null {
    const img = detectAllowedImageMime(buf);
    if (img) return img;
    if (!buf || buf.length < 12) return null;
    const ext = originalname.toLowerCase().split('.').pop() || '';
    if (
      buf.subarray(0, 3).toString('ascii') === 'ID3' ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && ext === 'mp3')
    ) {
      return 'audio/mpeg';
    }
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WAVE') {
      return 'audio/wav';
    }
    if (buf.subarray(0, 4).toString('ascii') === 'OggS') {
      return 'audio/ogg';
    }
    if (buf.subarray(4, 8).toString('ascii') === 'ftyp' && (ext === 'm4a' || ext === 'mp4')) {
      return 'audio/mp4';
    }
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3 && ext === 'webm') {
      return 'audio/webm';
    }
    return null;
  }

  function isMediaAllowedForStudent(ws: TenantDataSlice, studentId: string, mediaId: string): boolean {
    const ownSubHasMedia = ws.submissions.some(
      (s) =>
        s.studentId === studentId &&
        Object.values(s.answers || {}).some((ans) =>
          (ans.attachments || []).some((att) => att.mediaId === mediaId),
        ),
    );
    if (ownSubHasMedia) return true;
    if (mediaId.startsWith(`stu_${studentId.slice(-8)}_`)) return true;

    const myAsgs = ws.assignments.filter((a) => a.recipientIds.includes(studentId));
    for (const asg of myAsgs) {
      const exam = resolveAssignmentExam(ws, asg);
      if (!exam) continue;
      const latestSub = ws.submissions
        .filter((s) => s.assignmentId === asg.id && s.studentId === studentId && s.status === 'submitted')
        .sort((a, b) => b.attemptNumber - a.attemptNumber)[0];
      const allowAns = latestSub ? canStudentSeeAnswers(asg, latestSub) : false;
      const allowSol = latestSub ? canStudentSeeSolutions(asg, latestSub) : false;
      const allowed = collectStudentAllowedMediaIds(exam, allowAns, allowSol);
      if (allowed.has(mediaId)) return true;
    }
    return false;
  }

  // Parse .docx exam completely offline from AI (no Gemini key required, never sends data to AI!)
  app.post('/api/teacher/word/parse', requirePerm('exams'), upload.single('file'), async (req: AuthedRequest, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        res.status(400).json({ error: 'Vui lòng chọn tệp Word (.docx).' });
        return;
      }
      const lowerName = (req.file.originalname || '').toLowerCase();
      if (lowerName.endsWith('.doc') && !lowerName.endsWith('.docx')) {
        res.status(400).json({
          error:
            'Tệp này đang ở định dạng Word cũ (.doc). Vui lòng mở tệp trong Microsoft Word, chọn File → Save As (Lưu thành) và chọn Word Document (.docx), sau đó nạp lại lên hệ thống.',
        });
        return;
      }
      const ownerKey = resolveSessionOwnerKey(req.session!);
      const parsed = await parseWordDocxBuffer(req.file.buffer, req.file.originalname || 'de-thi.docx');
      if (parsed.mediaBlobs.length > 0) {
        await saveMediaBatch(req.session!.mode, parsed.mediaBlobs, ownerKey);
      }
      res.status(200).json({
        draftExam: parsed.draftExam,
        proposedScoring: parsed.proposedScoring,
        stats: parsed.stats,
        issues: parsed.issues,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đọc tệp Word (.docx).';
      console.error('Word parse error:', msg);
      res.status(400).json({ error: msg });
    }
  });

  // Upload untouched original PNG/JPG/WebP image for teacher exam authoring/editing
  app.post('/api/teacher/media/upload', requirePerm('exams'), upload.single('file'), async (req: AuthedRequest, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        res.status(400).json({ error: 'Vui lòng chọn tệp hình ảnh (PNG, JPG/JPEG, WebP).' });
        return;
      }
      if (req.file.buffer.length > 4 * 1024 * 1024) {
        res.status(400).json({ error: 'Kích thước ảnh vượt quá giới hạn 4MB. Vui lòng chọn ảnh nhỏ hơn.' });
        return;
      }
      const mimeType = detectAllowedTeacherMediaMime(req.file.buffer, req.file.originalname || '');
      if (!mimeType) {
        res.status(400).json({ error: 'Chỉ hỗ trợ ảnh (PNG, JPG/JPEG, WebP) hoặc âm thanh (MP3, WAV, OGG, M4A) hợp lệ.' });
        return;
      }
      const ownerKey = resolveSessionOwnerKey(req.session!);
      const mediaId = generateId(mimeType.startsWith('audio/') ? 'taud' : 'timg');
      const filename = String(req.file.originalname || `image.${mimeType.split('/')[1]}`).slice(0, 140);
      const saved = await saveMediaBytes(req.session!.mode, mediaId, mimeType, filename, req.file.buffer, ownerKey);
      if (!saved) {
        res.status(500).json({ error: 'Không thể lưu tệp hình ảnh.' });
        return;
      }
      const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
      res.status(201).json({
        mediaId,
        mimeType,
        filename,
        byteLength: req.file.buffer.length,
        sha256,
      });
    } catch (err) {
      console.error('Teacher image upload error:', err);
      res.status(500).json({ error: 'Tải ảnh thất bại. Nội dung đang soạn vẫn được giữ nguyên — vui lòng thử lại.' });
    }
  });

  // Upload student essay solution photo (PNG/JPG/WebP)
  app.post('/api/student/media/upload', requireRole('student'), upload.single('file'), async (req: AuthedRequest, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        res.status(400).json({ error: 'Vui lòng chọn ảnh bài làm (PNG, JPG/JPEG, WebP).' });
        return;
      }
      if (req.file.buffer.length > 8 * 1024 * 1024) {
        res.status(400).json({ error: 'Ảnh bài làm không được vượt quá 8MB.' });
        return;
      }
      const mimeType = detectAllowedImageMime(req.file.buffer);
      if (!mimeType) {
        res.status(400).json({ error: 'Chỉ hỗ trợ ảnh định dạng PNG, JPG/JPEG hoặc WebP.' });
        return;
      }
      const ownerKey = resolveSessionOwnerKey(req.session!);
      const sidSuffix = (req.session!.studentId || 'stu').replace(/[^a-zA-Z0-9]/g, '').slice(-8);
      const mediaId = generateId(`stu_${sidSuffix}`);
      const filename = String(req.file.originalname || `bai-lam.${mimeType.split('/')[1]}`).slice(0, 140);
      const saved = await saveMediaBytes(req.session!.mode, mediaId, mimeType, filename, req.file.buffer, ownerKey);
      if (!saved) {
        res.status(500).json({ error: 'Không thể lưu ảnh bài làm.' });
        return;
      }
      res.status(201).json({ mediaId, mimeType, filename });
    } catch (err) {
      console.error('Student image upload error:', err);
      res.status(500).json({ error: 'Không thể tải ảnh bài làm lúc này. Vui lòng thử lại.' });
    }
  });

  // Authorized single media binary delivery (Strict multi-tenant ownership enforcement!)
  app.get('/api/media/:mediaId', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const session = req.session!;
      const ownerKey = resolveSessionOwnerKey(session);
      const tws = getTenantWorkspace(session.mode, ownerKey);
      const mediaId = String(req.params.mediaId || '');
      // Camera confirmation snapshots MUST NEVER be served from generic media endpoints (single audited endpoint only!)
      if (mediaId.startsWith('cam_')) {
        res.status(403).json({ error: 'Ảnh xác nhận camera chỉ được xem qua mục Giám sát của giáo viên được phân quyền.' });
        return;
      }

      if (session.role === 'teacher') {
        const resolved = resolveActiveTeacher(req, res);
        if (!resolved) return;
        if (
          !resolved.isAdmin &&
          !resolved.staff!.permissions.includes('exams') &&
          !resolved.staff!.permissions.includes('ai_tool') &&
          !resolved.staff!.permissions.includes('assignments') &&
          !resolved.staff!.permissions.includes('reports')
        ) {
          res.status(403).json({ error: 'Bạn không có quyền xem tệp hình ảnh này.' });
          return;
        }
      } else if (session.role === 'student') {
        if (!isMediaAllowedForStudent(tws, session.studentId!, mediaId)) {
          res.status(403).json({ error: 'Bạn không có quyền truy cập hình ảnh này.' });
          return;
        }
      } else {
        res.status(403).json({ error: 'Bạn không có quyền xem tệp hình ảnh này.' });
        return;
      }

      const rec = await loadMediaItem(session.mode, mediaId);
      if (!rec) {
        res.status(404).json({ error: 'Không tìm thấy tệp hình ảnh.' });
        return;
      }
      if (rec.ownerKey !== ownerKey) {
        res.status(403).json({ error: 'Bạn không có quyền truy cập tệp hình ảnh của giáo viên khác.' });
        return;
      }

      res.setHeader('Content-Type', rec.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      if (rec.mimeType === 'image/svg+xml') {
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      }
      res.send(rec.buffer);
    } catch (err) {
      console.error('Media delivery error:', err);
      res.status(500).json({ error: 'Không thể tải hình ảnh lúc này.' });
    }
  });

  // Authorized batch media fetch (Strictly filtered by owner_key in SQL and disk!)
  app.post('/api/media/batch', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const session = req.session!;
      const ownerKey = resolveSessionOwnerKey(session);
      const tws = getTenantWorkspace(session.mode, ownerKey);
      const rawIds: string[] = Array.isArray(req.body?.ids)
        ? req.body.ids.map(String).filter((id: string) => !id.startsWith('cam_')).slice(0, 220)
        : [];
      if (rawIds.length === 0) {
        res.json({ items: {} });
        return;
      }

      let allowedIds = rawIds;
      if (session.role === 'teacher') {
        const resolved = resolveActiveTeacher(req, res);
        if (!resolved) return;
        if (
          !resolved.isAdmin &&
          !resolved.staff!.permissions.includes('exams') &&
          !resolved.staff!.permissions.includes('ai_tool') &&
          !resolved.staff!.permissions.includes('assignments') &&
          !resolved.staff!.permissions.includes('reports')
        ) {
          res.status(403).json({ error: 'Bạn không có quyền xem tệp hình ảnh này.' });
          return;
        }
      } else if (session.role === 'student') {
        allowedIds = rawIds.filter((id) => isMediaAllowedForStudent(tws, session.studentId!, id));
      } else {
        res.status(403).json({ error: 'Bạn không có quyền xem tệp hình ảnh này.' });
        return;
      }

      const items = await loadMediaBatch(session.mode, allowedIds, ownerKey);
      res.json({ items });
    } catch (err) {
      console.error('Batch media error:', err);
      res.status(500).json({ error: 'Không thể tải danh sách hình ảnh/công thức.' });
    }
  });

  // =========================================================================
  // STANDALONE TEACHER-ONLY AI EXAM TOOL & WORD (.DOCX) EXPORTER (Strictly Tenant-Isolated)
  // =========================================================================
  const makeTenantMediaLoader = (mode: 'demo' | 'real', ownerKey: string) => async (mediaId: string) => {
    const rec = await loadMediaItem(mode, mediaId);
    if (!rec || rec.ownerKey !== ownerKey) return null;
    return { mimeType: rec.mimeType, filename: rec.filename, buffer: rec.buffer };
  };

  app.post('/api/teacher-ai-tool/prompt-preview', requirePerm('ai_tool'), (req: AuthedRequest, res) => {
    const body = req.body as AiExamGenerateRequest;
    const grade: GradeLevel = [10, 11, 12].includes(Number(body.grade)) ? (Number(body.grade) as GradeLevel) : 12;
    let knowledgeScope = body.knowledgeScope;
    if (knowledgeScope) {
      try {
        const canon = canonicalizeKnttScope({
          series: 'KNTT',
          grade,
          lessonIds: Array.isArray(knowledgeScope.lessonIds) ? knowledgeScope.lessonIds : [],
          detail: typeof knowledgeScope.detail === 'string' ? knowledgeScope.detail : String(body.scopeDetails || ''),
        });
        knowledgeScope = { series: 'KNTT', grade: canon.grade, lessonIds: canon.lessonIds, detail: canon.detail };
      } catch {
        knowledgeScope = undefined;
      }
    }
    const prompt = buildTeacherPromptText({
      grade,
      subject: String(body.subject || 'Toán'),
      topic: String(body.topic || `Toán ${grade} · Kết nối tri thức`),
      knowledgeScope,
      scopeDetails: String(body.scopeDetails || ''),
      difficulty: body.difficulty || 'Thông hiểu',
      durationMinutes: Number(body.durationMinutes) || 45,
      maxScore: Number(body.maxScore) || 10,
      mcqCount: Math.max(0, Math.min(40, Number(body.mcqCount) || 0)),
      trueFalseCount: Math.max(0, Math.min(10, Number(body.trueFalseCount) || 0)),
      shortAnswerCount: Math.max(0, Math.min(15, Number(body.shortAnswerCount) || 0)),
      essayCount: Math.max(0, Math.min(10, Number(body.essayCount) || 0)),
      partPoints: body.partPoints,
      tfScoringMode: body.tfScoringMode === 'linear' ? 'linear' : 'bgd_2025',
      autoFigures: body.autoFigures !== false,
      figureInstructions: String(body.figureInstructions || ''),
      customInstructions: String(body.customInstructions || ''),
    });
    res.json({ prompt });
  });

  // Multi-format source ingestion (.docx, .pdf, .jpg, .jpeg, .png, .webp) strictly owned by logged-in teacher
  app.post('/api/teacher-ai-tool/source/ingest', requirePerm('ai_tool'), upload.single('file'), async (req: AuthedRequest, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        res.status(400).json({ error: 'Vui lòng chọn tệp nguồn (.docx, .pdf, .jpg, .jpeg, .png, .webp).' });
        return;
      }
      const ownerKey = resolveSessionOwnerKey(req.session!);
      const headerKey = String(req.headers['x-gemini-api-key'] || '').trim();
      const headerModel = String(req.headers['x-gemini-model'] || '').trim();
      let pageTexts: any[] | undefined;
      let renderedPageImages: any[] | undefined;
      try {
        if (req.body?.pageTexts) pageTexts = JSON.parse(String(req.body.pageTexts));
        if (req.body?.renderedPageImages) renderedPageImages = JSON.parse(String(req.body.renderedPageImages));
      } catch {
        // ignore malformed optional client hints
      }
      const runOcr = String(req.body?.runOcr || '').toLowerCase() === 'true';

      const { sourceFile, mediaBlobs } = await ingestUploadedSourceFile({
        buffer: req.file.buffer,
        filename: req.file.originalname || 'tai-lieu-nguon',
        pageTexts,
        renderedPageImages,
        runOcr,
        geminiOptions: {
          apiKey: headerKey,
          model: headerModel,
          allowEnvFallback: isAdminSession(req.session!),
        },
      });
      if (mediaBlobs.length > 0) {
        await saveMediaBatch(req.session!.mode, mediaBlobs, ownerKey);
      }
      res.status(200).json({ sourceFile });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đọc tệp nguồn.';
      console.error('Source ingest error:', msg);
      res.status(400).json({ error: msg });
    }
  });

  // OCR recognition on selected/cropped/rotated images or scanned PDF pages
  app.post('/api/teacher-ai-tool/source/recognize', requirePerm('ai_tool'), async (req: AuthedRequest, res) => {
    try {
      const ownerKey = resolveSessionOwnerKey(req.session!);
      const headerKey = String(req.headers['x-gemini-api-key'] || '').trim();
      const headerModel = String(req.headers['x-gemini-model'] || '').trim();
      const body = req.body || {};
      const images: Array<{ base64: string; mimeType: string; pageNumber: number; previewMediaId?: string }> =
        Array.isArray(body.images) ? body.images.slice(0, 12) : [];
      if (images.length === 0) {
        res.status(400).json({ error: 'Vui lòng cung cấp ít nhất một trang ảnh hoặc vùng chọn để nhận diện.' });
        return;
      }

      // Persist crop preview images strictly under teacher ownerKey for "Đối chiếu nguồn"
      const mediaBlobs: Array<{ mediaId: string; mimeType: string; filename: string; buffer: Buffer }> = [];
      for (const img of images) {
        if (!img.previewMediaId && img.base64) {
          const mid = generateId('scrop');
          mediaBlobs.push({
            mediaId: mid,
            mimeType: img.mimeType || 'image/jpeg',
            filename: `crop_p${img.pageNumber || 1}.jpg`,
            buffer: Buffer.from(img.base64, 'base64'),
          });
          img.previewMediaId = mid;
        }
      }
      if (mediaBlobs.length > 0) {
        await saveMediaBatch(req.session!.mode, mediaBlobs, ownerKey);
      }

      const result = await recognizeQuestionsFromImagesWithGemini(
        images,
        String(body.sourceFileId || generateId('src')),
        String(body.sourceFileName || 'anh-nguon'),
        body.sourceKind === 'pdf' ? 'pdf' : 'image',
        { apiKey: headerKey, model: headerModel, allowEnvFallback: isAdminSession(req.session!) },
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi nhận diện nội dung nguồn.';
      res.status(502).json({ error: msg });
    }
  });

  // Analyze uploaded sources -> editable structure blueprint
  app.post('/api/teacher-ai-tool/source/analyze', requirePerm('ai_tool'), (req: AuthedRequest, res) => {
    const sources = Array.isArray(req.body?.sources) ? req.body.sources : [];
    const grade = [10, 11, 12].includes(Number(req.body?.grade)) ? (Number(req.body.grade) as GradeLevel) : undefined;
    const lessonIds = grade && Array.isArray(req.body?.lessonIds)
      ? filterValidLessonIdsForGrade(grade, req.body.lessonIds)
      : undefined;
    const blueprint = analyzeSourceStructureBlueprint(sources, {
      grade,
      lessonIds,
      scopeDetails: typeof req.body?.scopeDetails === 'string' ? req.body.scopeDetails : undefined,
    });
    res.json({ blueprint });
  });

  // Pre-generation KNTT scope & conflict check for Mode B
  app.post('/api/teacher-ai-tool/source/precheck', requirePerm('ai_tool'), (req: AuthedRequest, res) => {
    try {
      const body = req.body || {};
      const sources = Array.isArray(body.sources) ? body.sources : [];
      const usageMode = ['keep_original', 'similar', 'structure_new'].includes(body.usageMode)
        ? body.usageMode
        : 'keep_original';
      let knowledgeScope = body.knowledgeScope;
      if (knowledgeScope && [10, 11, 12].includes(Number(knowledgeScope.grade))) {
        const canon = canonicalizeKnttScope({
          series: 'KNTT',
          grade: Number(knowledgeScope.grade) as GradeLevel,
          lessonIds: Array.isArray(knowledgeScope.lessonIds) ? knowledgeScope.lessonIds : [],
          detail: typeof knowledgeScope.detail === 'string' ? knowledgeScope.detail : '',
        });
        knowledgeScope = { series: 'KNTT', grade: canon.grade, lessonIds: canon.lessonIds, detail: canon.detail };
      } else {
        knowledgeScope = undefined;
      }
      const precheck = precheckSourcesAgainstScope({
        sources,
        usageMode,
        knowledgeScope,
        sourceDescription: typeof body.sourceDescription === 'string' ? body.sourceDescription : '',
        blueprint: body.blueprint,
      });
      res.json({ precheck });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Không thể kiểm tra phạm vi tệp nguồn.' });
    }
  });

  // Generate exam (Prompt / Keep Original / Similar / Structure New + Deterministic Figures + Independent Math Verification)
  app.post('/api/teacher-ai-tool/generate', requirePerm('ai_tool'), async (req: AuthedRequest, res) => {
    try {
      const body = req.body as AiExamGenerateRequest;
      const ownerKey = resolveSessionOwnerKey(req.session!);
      const headerKey = String(req.headers['x-gemini-api-key'] || '').trim();
      const headerModel = String(req.headers['x-gemini-model'] || '').trim();
      const grade: GradeLevel = [10, 11, 12].includes(Number(body.grade)) ? (Number(body.grade) as GradeLevel) : 12;

      // Server-side canonical validation of KNTT knowledgeScope (never trust browser labels!)
      let validatedScope: AiExamGenerateRequest['knowledgeScope'];
      if (body.knowledgeScope) {
        try {
          const canon = canonicalizeKnttScope({
            series: 'KNTT',
            grade: [10, 11, 12].includes(Number(body.knowledgeScope.grade))
              ? (Number(body.knowledgeScope.grade) as GradeLevel)
              : grade,
            lessonIds: Array.isArray(body.knowledgeScope.lessonIds) ? body.knowledgeScope.lessonIds : [],
            detail:
              typeof body.knowledgeScope.detail === 'string'
                ? body.knowledgeScope.detail
                : String(body.scopeDetails || ''),
          });
          validatedScope = {
            series: 'KNTT',
            grade: canon.grade,
            lessonIds: canon.lessonIds,
            detail: canon.detail,
          };
        } catch (scopeErr) {
          res.status(400).json({
            error: scopeErr instanceof Error ? scopeErr.message : 'Phạm vi bài học KNTT không hợp lệ.',
          });
          return;
        }
      }

      const mode = body.mode || 'prompt';
      if (mode !== 'prompt') {
        const hasSourceDocs = Array.isArray(body.sourceDocuments) && body.sourceDocuments.length > 0;
        const hasSourceQs = Array.isArray(body.sourceQuestions) && body.sourceQuestions.length > 0;
        if (!hasSourceDocs && !hasSourceQs) {
          res.status(400).json({
            error: 'Vui lòng đính kèm ít nhất 1 tệp nguồn hợp lệ (.docx, .pdf hoặc ảnh) ở mục B trước khi tạo đề.',
          });
          return;
        }
      }

      const result = await generateExamWithGemini(
        {
          grade,
          subject: String(body.subject || 'Toán'),
          topic: String(body.topic || `Toán ${grade} · Kết nối tri thức`),
          knowledgeScope: validatedScope,
          scopeDetails: String(body.scopeDetails || validatedScope?.detail || ''),
          difficulty: body.difficulty || 'Thông hiểu',
          durationMinutes: Math.max(5, Math.min(240, Number(body.durationMinutes) || 45)),
          maxScore: Math.max(1, Math.min(100, Number(body.maxScore) || 10)),
          mcqCount: Math.max(0, Math.min(40, Number(body.mcqCount) || 0)),
          trueFalseCount: Math.max(0, Math.min(10, Number(body.trueFalseCount) || 0)),
          shortAnswerCount: Math.max(0, Math.min(15, Number(body.shortAnswerCount) || 0)),
          essayCount: Math.max(0, Math.min(10, Number(body.essayCount) || 0)),
          partPoints: body.partPoints,
          tfScoringMode: body.tfScoringMode === 'linear' ? 'linear' : 'bgd_2025',
          autoFigures: body.autoFigures !== false,
          figureInstructions: String(body.figureInstructions || ''),
          customInstructions: String(body.customInstructions || ''),
          mode,
          sourceDescription: typeof body.sourceDescription === 'string' ? body.sourceDescription.slice(0, 3000) : '',
          sourceDocuments: Array.isArray(body.sourceDocuments) ? body.sourceDocuments.slice(0, 20) : undefined,
          sourceQuestions: Array.isArray(body.sourceQuestions) ? body.sourceQuestions : undefined,
          sourceMediaMap: body.sourceMediaMap,
          sourceTableMap: body.sourceTableMap,
          blueprint: body.blueprint,
          restrictToSourceKnowledge: Boolean(body.restrictToSourceKnowledge),
          sourceTitle: body.sourceTitle,
        },
        { apiKey: headerKey, model: headerModel, allowEnvFallback: isAdminSession(req.session!) },
      );

      if (result.mediaBlobs.length > 0) {
        await saveMediaBatch(req.session!.mode, result.mediaBlobs, ownerKey);
      }
      // Never send raw binary buffers over JSON response
      const { mediaBlobs: _omit, ...publicPayload } = result;
      res.json(publicPayload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi gọi công cụ AI soạn đề.';
      console.error('AI exam generate error:', msg);
      res.status(502).json({ error: msg });
    }
  });

  // Replace ONE unlocked question without losing approved/locked questions
  app.post('/api/teacher-ai-tool/regenerate-question', requirePerm('ai_tool'), async (req: AuthedRequest, res) => {
    try {
      const body = req.body || {};
      const ownerKey = resolveSessionOwnerKey(req.session!);
      const headerKey = String(req.headers['x-gemini-api-key'] || '').trim();
      const headerModel = String(req.headers['x-gemini-model'] || '').trim();
      const grade: GradeLevel = [10, 11, 12].includes(Number(body.grade)) ? (Number(body.grade) as GradeLevel) : 12;
      let knowledgeScope = body.knowledgeScope;
      if (knowledgeScope) {
        const canon = canonicalizeKnttScope({
          series: 'KNTT',
          grade,
          lessonIds: Array.isArray(knowledgeScope.lessonIds) ? knowledgeScope.lessonIds : [],
          detail: typeof knowledgeScope.detail === 'string' ? knowledgeScope.detail : '',
        });
        knowledgeScope = { series: 'KNTT', grade: canon.grade, lessonIds: canon.lessonIds, detail: canon.detail };
      }
      const out = await regenerateSingleQuestionWithGemini({
        question: body.question,
        grade,
        topic: String(body.topic || `Toán ${grade} · Kết nối tri thức`),
        knowledgeScope,
        difficulty: body.difficulty || 'Thông hiểu',
        autoFigures: body.autoFigures !== false,
        extraInstruction: String(body.extraInstruction || ''),
        options: { apiKey: headerKey, model: headerModel, allowEnvFallback: isAdminSession(req.session!) },
      });
      if (out.mediaBlobs.length > 0) {
        await saveMediaBatch(req.session!.mode, out.mediaBlobs, ownerKey);
      }
      res.json({ question: out.question, mediaMap: out.mediaMap, warnings: out.warnings });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể thay câu hỏi.';
      res.status(400).json({ error: msg });
    }
  });

  // Independent mathematical re-verification of 1 or all questions
  app.post('/api/teacher-ai-tool/verify', requirePerm('ai_tool'), (req: AuthedRequest, res) => {
    const questions: Question[] = Array.isArray(req.body?.questions) ? req.body.questions : [];
    const mediaMap = req.body?.mediaMap && typeof req.body.mediaMap === 'object' ? req.body.mediaMap : {};
    const results: Record<string, ReturnType<typeof verifyQuestionIndependently>> = {};
    for (const q of questions) {
      if (q && q.id) {
        results[q.id] = verifyQuestionIndependently(q, mediaMap);
      }
    }
    res.json({ results });
  });

  // Re-render a single mathematical figure from edited MathFigureSpec / label offsets / viewport override
  app.post('/api/teacher-ai-tool/render-figure', requirePerm('ai_tool'), async (req: AuthedRequest, res) => {
    try {
      const ownerKey = resolveSessionOwnerKey(req.session!);
      const body = req.body || {};
      if (!body.spec || typeof body.spec !== 'object') {
        res.status(400).json({ error: 'Thiếu dữ liệu hình toán học (spec).' });
        return;
      }
      const rendered = await renderMathFigure(body.spec, {
        forSolution: Boolean(body.forSolution),
        targetWidthPt: typeof body.targetWidthPt === 'number' ? body.targetWidthPt : undefined,
        customLabelOffsets: body.customLabelOffsets,
        viewOverride: body.viewOverride,
        renderPng: true,
      });

      const svgId = generateId('afig_svg');
      const blobs: Array<{ mediaId: string; mimeType: string; filename: string; buffer: Buffer }> = [
        {
          mediaId: svgId,
          mimeType: 'image/svg+xml',
          filename: `fig_${body.spec.kind}.svg`,
          buffer: Buffer.from(rendered.svg, 'utf8'),
        },
      ];
      let pngId: string | undefined;
      if (rendered.pngBuffer) {
        pngId = generateId('afig_png');
        blobs.push({
          mediaId: pngId,
          mimeType: 'image/png',
          filename: `fig_${body.spec.kind}.png`,
          buffer: rendered.pngBuffer,
        });
      }
      await saveMediaBatch(req.session!.mode, blobs, ownerKey);
      res.json({
        svgMediaId: svgId,
        pngMediaId: pngId,
        widthPt: rendered.widthPt,
        heightPt: rendered.heightPt,
        ppi: rendered.ppi,
        warnings: rendered.warnings,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể dựng lại hình toán học.';
      res.status(400).json({ error: msg });
    }
  });

  // Strictly tenant-isolated AI Drafts (Teacher B can NEVER read/edit/delete Teacher A's drafts!)
  app.get('/api/teacher-ai-tool/drafts', requirePerm('ai_tool'), (req: AuthedRequest, res) => {
    const { ownerKey, tws } = getRequestTenant(req);
    const list = Array.isArray(tws.aiDrafts) ? tws.aiDrafts : [];
    res.json({
      drafts: list.filter((d: any) =>
        ownerKey === OWNER_ADMIN_KEY ? !d?.ownerKey || d.ownerKey === OWNER_ADMIN_KEY : d?.ownerKey === ownerKey,
      ),
    });
  });

  app.post('/api/teacher-ai-tool/drafts', requirePerm('ai_tool'), (req: AuthedRequest, res) => {
    const { ownerKey, tws } = getRequestTenant(req);
    const body = req.body || {};
    const now = new Date().toISOString();
    const draftGrade: GradeLevel = [10, 11, 12].includes(Number(body.grade)) ? (Number(body.grade) as GradeLevel) : 12;
    const draftLessonIds = filterValidLessonIdsForGrade(draftGrade, body.lessonIds);
    const draft = {
      id: body.id && typeof body.id === 'string' && /^aidraft_[a-zA-Z0-9_-]+$/.test(body.id) ? body.id : generateId('aidraft'),
      ownerKey,
      title: String(body.title || 'Bản nháp đề AI').trim().slice(0, 180),
      mode: body.mode === 'source' ? 'source' : 'prompt',
      sourceUsageMode: body.sourceUsageMode,
      grade: draftGrade,
      topic: String(body.topic || 'Tổng hợp ôn thi'),
      lessonIds: draftLessonIds,
      scopeDetails: typeof body.scopeDetails === 'string' ? body.scopeDetails.slice(0, 1200) : '',
      sourceDescription: typeof body.sourceDescription === 'string' ? body.sourceDescription.slice(0, 3000) : '',
      sourceFileRefs: Array.isArray(body.sourceFileRefs) ? body.sourceFileRefs.slice(0, 20) : undefined,
      difficulty: body.difficulty || 'Thông hiểu',
      durationMinutes: Number(body.durationMinutes) || 45,
      maxScore: Number(body.maxScore) || 10,
      tfScoringMode: body.tfScoringMode === 'linear' ? 'linear' : 'bgd_2025',
      autoFigures: body.autoFigures !== false,
      exam: body.exam || {},
      createdAt: body.createdAt || now,
      updatedAt: now,
    };
    if (!Array.isArray(tws.aiDrafts)) tws.aiDrafts = [];
    const existingIdx = tws.aiDrafts.findIndex((d: any) => d?.id === draft.id);
    if (existingIdx >= 0) {
      const ex = tws.aiDrafts[existingIdx];
      const isOwner = ownerKey === OWNER_ADMIN_KEY ? !ex.ownerKey || ex.ownerKey === OWNER_ADMIN_KEY : ex.ownerKey === ownerKey;
      if (!isOwner) {
        res.status(403).json({ error: 'Bạn không có quyền ghi đè bản nháp của giáo viên khác.' });
        return;
      }
      tws.aiDrafts[existingIdx] = { ...ex, ...draft, createdAt: ex.createdAt || now, updatedAt: now };
    } else {
      tws.aiDrafts.unshift(draft);
      if (tws.aiDrafts.length > 30) tws.aiDrafts = tws.aiDrafts.slice(0, 30);
    }
    persistIfReal(req.session!.mode);
    res.status(201).json(draft);
  });

  app.delete('/api/teacher-ai-tool/drafts/:id', requirePerm('ai_tool'), (req: AuthedRequest, res) => {
    const { ownerKey, tws } = getRequestTenant(req);
    const list = Array.isArray(tws.aiDrafts) ? tws.aiDrafts : [];
    const existing = list.find((d: any) => d?.id === req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy bản nháp.' });
      return;
    }
    const isOwner = ownerKey === OWNER_ADMIN_KEY ? !existing.ownerKey || existing.ownerKey === OWNER_ADMIN_KEY : existing.ownerKey === ownerKey;
    if (!isOwner) {
      res.status(403).json({ error: 'Bạn không có quyền xóa bản nháp của giáo viên khác.' });
      return;
    }
    tws.aiDrafts = list.filter((d: any) => d?.id !== req.params.id);
    persistIfReal(req.session!.mode);
    res.json({ ok: true });
  });

  // Pre-export formula inventory (OMML / MathType OLE / Equation 3.0 / Converted / Unprocessed)
  app.post('/api/teacher/exams/formula-inventory', requireAnyPerm(['exams', 'ai_tool']), (req: AuthedRequest, res) => {
    const exam = req.body?.exam || {};
    const convertLegacy = Boolean(req.body?.convertVerifiedLegacyToOmml);
    const inventory = computeFormulaInventory(exam, convertLegacy);
    res.json({ inventory });
  });

  // Direct Word (.docx) export from current reviewed AI/Manual exam payload (NEVER calls AI!)
  app.post('/api/teacher/exams/export-docx', requireAnyPerm(['exams', 'ai_tool']), async (req: AuthedRequest, res) => {
    try {
      const ownerKey = resolveSessionOwnerKey(req.session!);
      const exam = req.body?.exam;
      const options = req.body?.options || {};
      if (!exam || !Array.isArray(exam.questions) || exam.questions.length === 0) {
        res.status(400).json({ error: 'Đề kiểm tra chưa có câu hỏi nào để xuất tệp Word.' });
        return;
      }

      // Block official student export if deterministic errors exist (unless explicitly exporting draft)
      if (options.variant === 'student' && !options.allowDraftWithWarnings) {
        const errQ = exam.questions.find((q: any) => q?.aiMeta?.verification?.status === 'error');
        if (errQ) {
          res.status(400).json({
            error: `Không thể xuất đề học sinh chính thức khi còn lỗi: ${errQ.aiMeta.verification.summary}`,
          });
          return;
        }
      }

      const exported = await exportExamToDocx(
        exam,
        {
          variant: ['student', 'teacher', 'answer_key'].includes(options.variant) ? options.variant : 'student',
          formulaMode: options.formulaMode === 'preserve_mathtype_ole' ? 'preserve_mathtype_ole' : 'omml',
          convertVerifiedLegacyToOmml: Boolean(options.convertVerifiedLegacyToOmml),
          schoolName: options.schoolName,
          examTitle: options.examTitle,
          subjectName: options.subjectName,
          gradeLabel: options.gradeLabel,
          durationMinutes: Number(options.durationMinutes) || exam.durationMinutes || 45,
          examCode: options.examCode,
          allowDraftWithWarnings: Boolean(options.allowDraftWithWarnings),
        },
        makeTenantMediaLoader(req.session!.mode, ownerKey),
      );

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.setHeader('X-Export-Filename', exported.filename);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(exported.buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể xuất tệp Word (.docx).';
      console.error('Export DOCX error:', msg);
      res.status(400).json({ error: msg });
    }
  });

  // Export saved exam from teacher's OWN tenant workspace (strict cross-teacher isolation!)
  app.post('/api/teacher/exams/:id/export-docx', requireAnyPerm(['exams', 'ai_tool']), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws } = getRequestTenant(req);
      const exam = tws.exams.find((e) => e.id === req.params.id);
      if (!exam) {
        res.status(404).json({ error: 'Không tìm thấy đề bài trong kho đề của bạn.' });
        return;
      }
      const options = req.body?.options || {};
      const exported = await exportExamToDocx(
        exam,
        {
          variant: ['student', 'teacher', 'answer_key'].includes(options.variant) ? options.variant : 'student',
          formulaMode: options.formulaMode === 'preserve_mathtype_ole' ? 'preserve_mathtype_ole' : 'omml',
          convertVerifiedLegacyToOmml: Boolean(options.convertVerifiedLegacyToOmml),
          schoolName: options.schoolName || exam.schoolName,
          examTitle: options.examTitle || exam.title,
          subjectName: options.subjectName || exam.subjectName,
          gradeLabel: options.gradeLabel || `Khối ${exam.grade}`,
          durationMinutes: Number(options.durationMinutes) || exam.durationMinutes,
          examCode: options.examCode || exam.examCode,
          allowDraftWithWarnings: Boolean(options.allowDraftWithWarnings),
        },
        makeTenantMediaLoader(req.session!.mode, ownerKey),
      );

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.setHeader('X-Export-Filename', exported.filename);
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(exported.buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể xuất tệp Word (.docx).';
      res.status(400).json({ error: msg });
    }
  });

  // =========================================================================
  // TEACHER: ASSIGNMENTS & PROGRESS & MANUAL GRADING (Strictly tenant-isolated)
  // =========================================================================
  app.get('/api/teacher/live-camera/readiness', requirePerm('assignments'), (req: AuthedRequest, res) => {
    const resolved = resolveActiveTeacher(req, res);
    if (!resolved) return;
    const teacherKey = getTeacherKey(req.session!);
    const readiness = evaluateLiveCameraReadiness({
      teacherKey,
      username: req.session!.username,
      hasAssignmentsPermission: true,
      isLocked: false,
    });
    res.json(readiness);
  });

  app.get('/api/teacher/assignments', requirePerm('assignments'), (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const teacherKey = getTeacherKey(req.session!);
    const items = ws.assignments.map((asg) => {
      const exam = resolveAssignmentExam(ws, asg);
      const classNames = asg.classIds
        .map((cid) => ws.classrooms.find((c) => c.id === cid)?.name)
        .filter(Boolean) as string[];
      const submittedStudents = new Set(
        ws.submissions
          .filter((s) => s.assignmentId === asg.id && s.status === 'submitted')
          .map((s) => s.studentId),
      );
      const inProgressStudents = new Set(
        ws.submissions
          .filter((s) => s.assignmentId === asg.id && s.status === 'in_progress' && !submittedStudents.has(s.studentId))
          .map((s) => s.studentId),
      );

      const totalRecipients = asg.recipientIds.length;
      const submittedCount = submittedStudents.size;
      const inProgressCount = inProgressStudents.size;

      let completionStatus: 'closed' | 'no_submission' | 'in_progress' | 'completed' = 'no_submission';
      if (asg.closedManually || Date.now() > new Date(asg.closeAt).getTime()) {
        completionStatus = 'closed';
      } else if (submittedCount >= totalRecipients && totalRecipients > 0) {
        completionStatus = 'completed';
      } else if (submittedCount > 0 || inProgressCount > 0) {
        completionStatus = 'in_progress';
      }

      const resolvedGrade: GradeLevel = (asg.examGrade ?? exam?.grade ?? 12) as GradeLevel;
      const resolvedLessonIds = asg.examLessonIds ?? exam?.lessonIds ?? [];
      const resolvedCategory = canonicalizeCategoryLabel(asg.examCategory ?? exam?.category);
      const resolvedTopic =
        resolvedLessonIds.length > 0
          ? formatKnttLessonsDisplay(resolvedGrade, resolvedLessonIds, asg.examTopic ?? exam?.topic)
          : asg.examTopic ?? exam?.topic ?? 'Tổng hợp ôn thi';

      return {
        ...sanitizeAssignmentForTeacher(asg),
        examSnapshot: undefined,
        examTitle: exam?.title || 'Đề đã xóa',
        examGrade: resolvedGrade,
        examCategory: resolvedCategory,
        examLessonIds: resolvedLessonIds,
        examDifficulty: asg.examDifficulty ?? exam?.difficulty ?? 'Thông hiểu',
        examTopic: resolvedTopic,
        classNames,
        individualCount: asg.studentIds.length,
        totalRecipients,
        submittedCount,
        inProgressCount,
        completionStatus,
        canViewLiveCamera: isTeacherAuthorizedForLiveCameraAssignment({
          assignment: asg,
          callerOwnerKey: ownerKey,
          callerTeacherKey: teacherKey,
          assignmentOwnerKey: ownerKey,
        }),
      };
    });
    res.json({ assignments: items });
  });

  app.post('/api/teacher/assignments', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const resolved = resolveActiveTeacher(req, res);
    if (!resolved) return;
    const teacherKey = getTeacherKey(req.session!);
    const teacherDisplayName = resolved.isAdmin
      ? (getWorkspace(req.session!.mode).teacher?.displayName || req.session!.username)
      : (resolved.staff?.displayName || req.session!.username);
    const body = req.body || {};
    const exam = ws.exams.find((e) => e.id === body.examId);
    if (!exam) {
      res.status(400).json({ error: 'Vui lòng chọn đề bài hợp lệ.' });
      return;
    }
    const blockingErrors = validateExamPublishable(exam);
    if (blockingErrors.length > 0) {
      res.status(400).json({
        error: blockingErrors[0],
        blockingErrors,
      });
      return;
    }

    const classIds: string[] = Array.isArray(body.classIds) ? body.classIds.map(String) : [];
    const studentIds: string[] = Array.isArray(body.studentIds) ? body.studentIds.map(String) : [];

    // Deduplicate recipients across classes + individual students
    const recipientSet = new Set<string>();
    for (const cid of classIds) {
      ws.students.filter((s) => s.classId === cid).forEach((s) => recipientSet.add(s.id));
    }
    for (const sid of studentIds) {
      if (ws.students.some((s) => s.id === sid)) {
        recipientSet.add(sid);
      }
    }

    if (recipientSet.size === 0) {
      res.status(400).json({ error: 'Vui lòng chọn ít nhất một lớp hoặc một học sinh nhận bài.' });
      return;
    }

    const openAt = body.openAt ? new Date(body.openAt).toISOString() : new Date().toISOString();
    const closeAt = body.closeAt
      ? new Date(body.closeAt).toISOString()
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    if (new Date(closeAt).getTime() <= new Date(openAt).getTime()) {
      res.status(400).json({ error: 'Giờ đóng bài phải sau giờ mở bài.' });
      return;
    }

    const snapshotExam: Exam = JSON.parse(
      JSON.stringify({
        ...exam,
        wordOriginalBlocks: undefined,
      }),
    );

    const asgGrade: GradeLevel = [10, 11, 12].includes(Number(body.examGrade))
      ? (Number(body.examGrade) as GradeLevel)
      : exam.grade;
    let asgLessonIds: string[] | undefined = exam.lessonIds;
    if (body.examLessonIds !== undefined) {
      try {
        const canon = canonicalizeKnttScope({
          series: 'KNTT',
          grade: asgGrade,
          lessonIds: Array.isArray(body.examLessonIds) ? body.examLessonIds : [],
          detail: '',
        });
        asgLessonIds = canon.lessonIds.length > 0 ? canon.lessonIds : undefined;
      } catch (scopeErr) {
        res.status(400).json({ error: scopeErr instanceof Error ? scopeErr.message : 'Danh sách bài học không thuộc khối đã chọn.' });
        return;
      }
    }
    const asgCategory = canonicalizeCategoryLabel(body.examCategory || exam.category);
    const asgTopic =
      asgLessonIds && asgLessonIds.length > 0
        ? formatKnttLessonsDisplay(asgGrade, asgLessonIds, exam.topic)
        : exam.topic;

    const rawRetention = Number(body.cameraRetentionDays);
    const cameraRetentionDays = Number.isFinite(rawRetention)
      ? Math.max(1, Math.min(365, Math.round(rawRetention)))
      : 30;
    const cameraSupportContact =
      typeof body.cameraSupportContact === 'string' && body.cameraSupportContact.trim()
        ? body.cameraSupportContact.trim().slice(0, 200)
        : undefined;

    const wantsLiveCamera = Boolean(body.liveCameraEnabled);
    let liveCameraIncludeSnapshot = false;
    let liveCameraPolicyVersion: string | undefined;
    let liveCameraLogRetentionDays: number | undefined;
    let liveCameraAssignedTeacherKey: string | undefined;
    let liveCameraAssignedTeacherName: string | undefined;
    let liveCameraRoomScope: 'assignment' | 'per_class' | undefined;
    let liveCameraRoomMap: Record<string, string> | undefined;

    const assignmentId = generateId('asg');

    if (wantsLiveCamera) {
      const readiness = evaluateLiveCameraReadiness({
        teacherKey,
        username: req.session!.username,
        hasAssignmentsPermission: true,
        isLocked: false,
      });
      if (!readiness.ready) {
        res.status(readiness.teacherAuthorized ? 503 : 403).json({
          error: readiness.reasons[0] || 'Hệ thống camera trực tiếp chưa sẵn sàng để giao đợt mới.',
          reasons: readiness.reasons,
          guidance: readiness.guidance,
          liveCameraNotReady: true,
        });
        return;
      }
      liveCameraIncludeSnapshot = Boolean(body.liveCameraIncludeSnapshot);
      liveCameraPolicyVersion = readiness.policyVersion;
      liveCameraLogRetentionDays = readiness.logRetentionDays;
      liveCameraAssignedTeacherKey = teacherKey;
      liveCameraAssignedTeacherName = teacherDisplayName;
      liveCameraRoomScope = body.liveCameraRoomScope === 'per_class' ? 'per_class' : 'assignment';
      liveCameraRoomMap = {};
      const nowIso = new Date().toISOString();

      if (liveCameraRoomScope === 'per_class') {
        const stuClassIds = new Set<string>();
        for (const sid of recipientSet) {
          const stu = ws.students.find((s) => s.id === sid);
          if (stu?.classId) stuClassIds.add(stu.classId);
        }
        if (stuClassIds.size === 0) {
          const defaultRoom = deriveOpaqueRoomName(req.session!.mode, ownerKey, assignmentId);
          liveCameraRoomMap.default = defaultRoom;
          await registerLiveCameraRoom({
            roomName: defaultRoom,
            mode: req.session!.mode,
            ownerKey,
            assignmentId,
            classId: null,
            createdAt: nowIso,
          });
        } else {
          for (const cid of stuClassIds) {
            const roomName = deriveOpaqueRoomName(req.session!.mode, ownerKey, assignmentId, cid);
            liveCameraRoomMap[cid] = roomName;
            await registerLiveCameraRoom({
              roomName,
              mode: req.session!.mode,
              ownerKey,
              assignmentId,
              classId: cid,
              createdAt: nowIso,
            });
          }
        }
      } else {
        const defaultRoom = deriveOpaqueRoomName(req.session!.mode, ownerKey, assignmentId);
        liveCameraRoomMap.default = defaultRoom;
        await registerLiveCameraRoom({
          roomName: defaultRoom,
          mode: req.session!.mode,
          ownerKey,
          assignmentId,
          classId: null,
          createdAt: nowIso,
        });
      }
    }

    const assignment: Assignment = {
      id: assignmentId,
      title: String(body.title || exam.title).trim(),
      examId: exam.id,
      classIds,
      studentIds,
      recipientIds: Array.from(recipientSet),
      openAt,
      closeAt,
      durationMinutes: Math.max(1, Number(body.durationMinutes) || exam.durationMinutes || 90),
      maxAttempts: Math.max(1, Number(body.maxAttempts) || exam.maxAttempts || 1),
      showScorePolicy: body.showScorePolicy || 'after_submit',
      showAnswerPolicy: body.showAnswerPolicy || 'after_close',
      showSolutionPolicy: body.showSolutionPolicy || body.showAnswerPolicy || 'after_close',
      examGrade: asgGrade,
      examCategory: asgCategory,
      examLessonIds: asgLessonIds,
      examTopic: asgTopic,
      examDifficulty: body.examDifficulty || exam.difficulty,
      examSnapshot: snapshotExam,
      closedManually: false,
      createdAt: new Date().toISOString(),
      // NEVER auto-convert legacy `requireCamera` into live streaming; keep snapshot-only flag explicit!
      requireCamera: wantsLiveCamera ? liveCameraIncludeSnapshot : Boolean(body.requireCamera),
      cameraRetentionDays,
      cameraSupportContact,
      cameraExemptStudentIds: [],
      cameraExemptionLogs: [],
      liveCameraEnabled: wantsLiveCamera ? true : undefined,
      liveCameraIncludeSnapshot: wantsLiveCamera ? liveCameraIncludeSnapshot : undefined,
      liveCameraPolicyVersion,
      liveCameraLogRetentionDays,
      liveCameraAssignedTeacherKey,
      liveCameraAssignedTeacherName,
      liveCameraRoomScope,
      liveCameraRoomMap,
    };

    ws.assignments.unshift(assignment);
    persistIfReal(req.session!.mode);
    res.status(201).json(sanitizeAssignmentForTeacher(assignment));
  });

  // Update assignment metadata (title, grade/lessons, category, difficulty) without mutating source exam or reopening closed assignments
  app.put('/api/teacher/assignments/:id', requirePerm('assignments'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const idx = ws.assignments.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Không tìm thấy đợt giao bài.' });
      return;
    }
    const existing = ws.assignments[idx];
    const body = req.body || {};
    const nextGrade: GradeLevel = [10, 11, 12].includes(Number(body.examGrade))
      ? (Number(body.examGrade) as GradeLevel)
      : (existing.examGrade ?? existing.examSnapshot?.grade ?? 12);
    let nextLessonIds = existing.examLessonIds;
    if (body.examLessonIds !== undefined) {
      try {
        const canon = canonicalizeKnttScope({
          series: 'KNTT',
          grade: nextGrade,
          lessonIds: Array.isArray(body.examLessonIds) ? body.examLessonIds : [],
          detail: '',
        });
        nextLessonIds = canon.lessonIds.length > 0 ? canon.lessonIds : undefined;
      } catch (scopeErr) {
        res.status(400).json({ error: scopeErr instanceof Error ? scopeErr.message : 'Danh sách bài học không thuộc khối đã chọn.' });
        return;
      }
    }
    const nextCategory = body.examCategory
      ? canonicalizeCategoryLabel(body.examCategory)
      : existing.examCategory;
    const nextTopic =
      nextLessonIds && nextLessonIds.length > 0
        ? formatKnttLessonsDisplay(nextGrade, nextLessonIds, existing.examTopic)
        : existing.examTopic;

    const rawRetention = body.cameraRetentionDays !== undefined ? Number(body.cameraRetentionDays) : NaN;
    // Strictly forbid retroactively enabling live camera streaming on an existing assignment that already has attempts!
    if (body.liveCameraEnabled === true && !existing.liveCameraEnabled) {
      const hasAnyAttempt = ws.submissions.some((s) => s.assignmentId === existing.id);
      if (hasAnyAttempt) {
        res.status(409).json({
          error: 'Không thể bật camera trực tiếp cho đợt giao đã có lượt làm bài. Hãy tạo một đợt giao mới.',
        });
        return;
      }
      res.status(400).json({
        error: 'Để bật truyền camera trực tiếp, vui lòng tạo đợt giao bài mới để học sinh được thông báo đầy đủ từ đầu.',
      });
      return;
    }

    const updated: Assignment = {
      ...existing,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : existing.title,
      examGrade: nextGrade,
      examCategory: nextCategory,
      examLessonIds: nextLessonIds,
      examTopic: nextTopic,
      examDifficulty: body.examDifficulty || existing.examDifficulty,
      // Camera toggle only applies to NEW attempts; pre-existing in-progress attempts preserve their cameraRequired snapshot!
      // NEVER auto-convert `requireCamera` into liveCameraEnabled!
      requireCamera: existing.liveCameraEnabled
        ? Boolean(existing.liveCameraIncludeSnapshot)
        : (body.requireCamera !== undefined ? Boolean(body.requireCamera) : existing.requireCamera),
      cameraRetentionDays: Number.isFinite(rawRetention)
        ? Math.max(1, Math.min(365, Math.round(rawRetention)))
        : existing.cameraRetentionDays,
      cameraSupportContact:
        body.cameraSupportContact !== undefined
          ? (String(body.cameraSupportContact || '').trim().slice(0, 200) || undefined)
          : existing.cameraSupportContact,
      // Strictly never reopen a closed assignment or alter recipients/submissions/original exam!
      closedManually: existing.closedManually,
    };
    ws.assignments[idx] = updated;
    persistIfReal(req.session!.mode);
    res.json({ ...sanitizeAssignmentForTeacher(updated), examSnapshot: undefined });
  });

  app.get('/api/teacher/assignments/:id/progress', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const asg = ws.assignments.find((a) => a.id === req.params.id);
    if (!asg) {
      res.status(404).json({ error: 'Không tìm thấy đợt giao bài.' });
      return;
    }
    const purged = await purgeExpiredCameraSnapshots(req.session!.mode, ownerKey, ws);
    if (purged > 0) {
      persistIfReal(req.session!.mode);
    }

    const toTeacherSubView = (sub: Submission) => ({
      ...sub,
      // Never leak raw mediaId or room secrets directly in bulk progress payload
      cameraSnapshotMediaId: undefined,
      cameraStartRequestId: undefined,
      liveCameraRoomName: undefined,
      hasCameraSnapshot: Boolean(sub.cameraSnapshotMediaId),
      cameraSnapshotExpired: sub.cameraSnapshotDeletedReason === 'retention_expired',
      cameraSnapshotDeletedByTeacher: sub.cameraSnapshotDeletedReason === 'teacher_deleted',
    });

    const exemptSet = new Set(asg.cameraExemptStudentIds || []);
    const exam = resolveAssignmentExam(ws, asg);
    const rows = asg.recipientIds.map((sid) => {
      const stu = ws.students.find((s) => s.id === sid);
      const cls = ws.classrooms.find((c) => c.id === stu?.classId);
      const subs = ws.submissions
        .filter((sub) => sub.assignmentId === asg.id && sub.studentId === sid)
        .sort((a, b) => b.attemptNumber - a.attemptNumber);
      const latest = subs[0];

      return {
        studentId: sid,
        studentCode: stu?.code || sid,
        studentName: stu?.fullName || 'Học sinh đã xóa',
        className: cls?.name || '—',
        status: latest ? latest.status : 'not_started',
        attemptCount: subs.length,
        cameraExemptForAssignment: exemptSet.has(sid),
        submission: latest ? toTeacherSubView(latest) : null,
        attempts: subs.map(toTeacherSubView),
      };
    });

    const teacherKey = getTeacherKey(req.session!);
    const canViewLiveCamera = isTeacherAuthorizedForLiveCameraAssignment({
      assignment: asg,
      callerOwnerKey: ownerKey,
      callerTeacherKey: teacherKey,
      assignmentOwnerKey: ownerKey,
    });
    res.json({
      assignment: sanitizeAssignmentForTeacher(asg),
      exam: exam || null,
      rows,
      canViewLiveCamera,
    });
  });

  // =========================================================================
  // TEACHER: LIVE CAMERA PROCTORING ROOM (Strictly isolated, subscribe-only!)
  // =========================================================================
  app.get('/api/teacher/assignments/:id/live-camera/state', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const resolved = resolveActiveTeacher(req, res);
      if (!resolved) return;
      const teacherKey = getTeacherKey(req.session!);
      const asg = ws.assignments.find((a) => a.id === req.params.id);
      if (!asg) {
        res.status(404).json({ error: 'Không tìm thấy đợt giao bài.' });
        return;
      }
      if (!asg.liveCameraEnabled) {
        res.status(403).json({ error: 'Đợt giao bài này không bật chế độ camera trực tiếp.' });
        return;
      }
      if (
        !isTeacherAuthorizedForLiveCameraAssignment({
          assignment: asg,
          callerOwnerKey: ownerKey,
          callerTeacherKey: teacherKey,
          assignmentOwnerKey: ownerKey,
        })
      ) {
        res.status(403).json({ error: 'Bạn không phải giáo viên được phân công giám sát đợt kiểm tra này.' });
        return;
      }

      const cfg = getLiveCameraConfig();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const exam = resolveAssignmentExam(ws, asg);
      let mutatedSubs = false;

      // Auto-close expired in-progress attempts independently of student browser
      for (const sub of ws.submissions) {
        if (sub.assignmentId === asg.id && sub.status === 'in_progress') {
          if (nowMs >= new Date(sub.deadlineAt).getTime() || asg.closedManually) {
            sub.status = 'submitted';
            sub.submittedAt = nowIso;
            sub.submitReason = asg.closedManually ? 'teacher_closed' : 'timeout';
            closeActiveCameraTracking(sub, nowIso);
            if (exam) {
              const graded = gradeSubmission(exam, sub.answers, sub.essayScore, sub.essayQuestionScores);
              sub.autoScore = graded.autoScore;
              sub.totalScore = graded.totalScore;
              sub.pendingEssayGrading = graded.pendingEssayGrading;
              sub.questionScores = graded.questionScores;
            }
            mutatedSubs = true;
            await terminateLiveCameraAttempt({
              mode: req.session!.mode,
              ownerKey,
              sub,
              reason: asg.closedManually ? 'Đợt giao đã đóng.' : 'Hết giờ làm bài.',
              eventType: 'stream_ended',
              actorRole: 'system',
              actorKey: 'system',
              actorLabel: 'Hệ thống',
              nextStatus: 'ended',
              retentionDays: asg.liveCameraLogRetentionDays || cfg.logRetentionDays,
            });
          }
        }
      }
      if (mutatedSubs) {
        persistIfReal(req.session!.mode);
      }

      const sessions = await listLiveCameraSessionsForAssignment(req.session!.mode, ownerKey, asg.id);
      const sessBySubId = new Map(sessions.map((s) => [s.submissionId, s]));
      const exemptSet = new Set(asg.cameraExemptStudentIds || []);
      const roomKeys = Object.keys(asg.liveCameraRoomMap || { default: '' });
      const classesMap = new Map<string, { id: string; name: string }>();

      const students: LiveCameraStudentStateItem[] = asg.recipientIds.map((sid) => {
        const stu = ws.students.find((s) => s.id === sid);
        const cls = ws.classrooms.find((c) => c.id === stu?.classId);
        if (cls) classesMap.set(cls.id, { id: cls.id, name: cls.name });

        const subs = ws.submissions
          .filter((s) => s.assignmentId === asg.id && s.studentId === sid)
          .sort((a, b) => b.attemptNumber - a.attemptNumber);
        const latest = subs[0] || null;
        const isExempt = exemptSet.has(sid) || Boolean(latest?.liveCameraExempt);
        const roomNameKey =
          asg.liveCameraRoomScope === 'per_class' && cls?.id && asg.liveCameraRoomMap?.[cls.id]
            ? cls.id
            : 'default';

        if (!latest) {
          return {
            studentId: sid,
            studentCode: stu?.code || sid,
            studentName: stu?.fullName || 'Học sinh đã xóa',
            classId: stu?.classId || '',
            className: cls?.name || '—',
            submissionId: null,
            attemptNumber: null,
            attemptStatus: 'not_started',
            cameraExempt: isExempt,
            participantIdentity: null,
            roomNameKey,
            liveStatus: isExempt ? 'exempt' : 'waiting',
            lastSignalAt: null,
            lastErrorReason: null,
            lastErrorKind: null,
            submittedAt: null,
            hasLegacySnapshot: false,
          };
        }

        if (latest.status === 'submitted') {
          return {
            studentId: sid,
            studentCode: stu?.code || sid,
            studentName: stu?.fullName || 'Học sinh đã xóa',
            classId: stu?.classId || '',
            className: cls?.name || '—',
            submissionId: latest.id,
            attemptNumber: latest.attemptNumber,
            attemptStatus: 'submitted',
            cameraExempt: isExempt,
            participantIdentity: null,
            roomNameKey,
            liveStatus: 'ended',
            lastSignalAt: latest.submittedAt || null,
            lastErrorReason: null,
            lastErrorKind: null,
            submittedAt: latest.submittedAt || null,
            hasLegacySnapshot: Boolean(latest.cameraSnapshotMediaId),
          };
        }

        // In-progress attempt
        if (isExempt) {
          return {
            studentId: sid,
            studentCode: stu?.code || sid,
            studentName: stu?.fullName || 'Học sinh đã xóa',
            classId: stu?.classId || '',
            className: cls?.name || '—',
            submissionId: latest.id,
            attemptNumber: latest.attemptNumber,
            attemptStatus: 'in_progress',
            cameraExempt: true,
            participantIdentity: null,
            roomNameKey,
            liveStatus: 'exempt',
            lastSignalAt: latest.liveCameraLastSignalAt || null,
            lastErrorReason: null,
            lastErrorKind: null,
            submittedAt: null,
            hasLegacySnapshot: Boolean(latest.cameraSnapshotMediaId),
          };
        }

        if (!latest.liveCameraRequired) {
          // Pre-existing legacy attempt started without live camera
          return {
            studentId: sid,
            studentCode: stu?.code || sid,
            studentName: stu?.fullName || 'Học sinh đã xóa',
            classId: stu?.classId || '',
            className: cls?.name || '—',
            submissionId: latest.id,
            attemptNumber: latest.attemptNumber,
            attemptStatus: 'in_progress',
            cameraExempt: false,
            participantIdentity: null,
            roomNameKey,
            liveStatus: 'unknown',
            lastSignalAt: latest.cameraLastHeartbeatAt || null,
            lastErrorReason: 'Lượt làm cũ không áp dụng truyền hình trực tiếp.',
            lastErrorKind: 'unknown',
            submittedAt: null,
            hasLegacySnapshot: Boolean(latest.cameraSnapshotMediaId),
          };
        }

        const sess = sessBySubId.get(latest.id);
        let liveStatus: LiveCameraParticipantStatus = sess?.status || latest.liveCameraStatus || 'unknown';
        let lastSignalAt = sess?.lastSignalAt || latest.liveCameraLastSignalAt || null;
        let lastErrorReason = sess?.lastErrorReason || latest.liveCameraLastErrorReason || null;
        let lastErrorKind: LiveCameraErrorKind | null = sess?.lastErrorKind || null;

        // Server-side stale signal detection (handles abrupt browser close independently!)
        if (
          (liveStatus === 'live' || liveStatus === 'connecting' || liveStatus === 'reconnecting') &&
          lastSignalAt
        ) {
          const ageSec = (nowMs - new Date(lastSignalAt).getTime()) / 1000;
          if (Number.isFinite(ageSec) && ageSec > cfg.staleSignalSeconds) {
            liveStatus = 'interrupted';
            lastErrorKind = 'stale_signal';
            lastErrorReason = `Không nhận tín hiệu trong ${Math.round(ageSec)} giây (có thể đóng trình duyệt hoặc mất mạng).`;
          }
        }

        return {
          studentId: sid,
          studentCode: stu?.code || sid,
          studentName: stu?.fullName || 'Học sinh đã xóa',
          classId: stu?.classId || '',
          className: cls?.name || '—',
          submissionId: latest.id,
          attemptNumber: latest.attemptNumber,
          attemptStatus: 'in_progress',
          cameraExempt: false,
          participantIdentity: sess?.participantIdentity || latest.liveCameraParticipantIdentity || null,
          roomNameKey,
          liveStatus,
          lastSignalAt,
          lastErrorReason,
          lastErrorKind,
          submittedAt: null,
          hasLegacySnapshot: Boolean(latest.cameraSnapshotMediaId),
        };
      });

      const counts = {
        all: students.length,
        live: students.filter((s) => s.liveStatus === 'live').length,
        connecting: students.filter((s) => s.liveStatus === 'connecting' || s.liveStatus === 'reconnecting').length,
        interrupted: students.filter((s) => s.liveStatus === 'interrupted' || s.liveStatus === 'service_error').length,
        waiting: students.filter((s) => s.liveStatus === 'waiting').length,
        unknown: students.filter((s) => s.liveStatus === 'unknown').length,
        done: students.filter((s) => s.attemptStatus === 'submitted' || s.liveStatus === 'ended').length,
        exempt: students.filter((s) => s.liveStatus === 'exempt').length,
      };

      res.json({
        assignment: {
          id: asg.id,
          title: asg.title,
          classNames: Array.from(classesMap.values()).map((c) => c.name),
          teacherName: asg.liveCameraAssignedTeacherName || req.session!.displayName || req.session!.username,
          totalRecipients: students.length,
          liveCameraIncludeSnapshot: Boolean(asg.liveCameraIncludeSnapshot),
          liveCameraLogRetentionDays: asg.liveCameraLogRetentionDays || cfg.logRetentionDays,
          liveCameraRoomScope: asg.liveCameraRoomScope || 'assignment',
          roomKeys,
          closedManually: asg.closedManually,
        },
        classes: Array.from(classesMap.values()),
        students,
        counts,
        readiness: evaluateLiveCameraReadiness({
          teacherKey,
          username: req.session!.username,
          hasAssignmentsPermission: true,
          isLocked: false,
        }),
        staleSignalSeconds: cfg.staleSignalSeconds,
        serverTime: nowIso,
      });
    } catch (err) {
      console.error('Teacher live camera state error:', err);
      res.status(500).json({ error: 'Không thể tải trạng thái phòng camera trực tiếp.' });
    }
  });

  app.post('/api/teacher/assignments/:id/live-camera/token', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const resolved = resolveActiveTeacher(req, res);
      if (!resolved) return;
      const teacherKey = getTeacherKey(req.session!);
      const asg = ws.assignments.find((a) => a.id === req.params.id);
      if (!asg) {
        res.status(404).json({ error: 'Không tìm thấy đợt giao bài.' });
        return;
      }
      if (!asg.liveCameraEnabled) {
        res.status(403).json({ error: 'Đợt giao bài này không bật camera trực tiếp.' });
        return;
      }
      if (
        !isTeacherAuthorizedForLiveCameraAssignment({
          assignment: asg,
          callerOwnerKey: ownerKey,
          callerTeacherKey: teacherKey,
          assignmentOwnerKey: ownerKey,
        })
      ) {
        res.status(403).json({ error: 'Bạn không có quyền xem camera trực tiếp của đợt giao này.' });
        return;
      }
      const readiness = evaluateLiveCameraReadiness({
        teacherKey,
        username: req.session!.username,
        hasAssignmentsPermission: true,
        isLocked: false,
      });
      if (!readiness.ready) {
        res.status(503).json({
          error: readiness.reasons[0] || 'Hệ thống truyền hình trực tiếp chưa sẵn sàng.',
          reasons: readiness.reasons,
          guidance: readiness.guidance,
          liveCameraNotReady: true,
        });
        return;
      }

      // Strictly look up server-derived opaque room name — NEVER trust client-supplied roomName!
      const requestedRoomKey = String(req.body?.roomKey || 'default').trim();
      const roomMap = asg.liveCameraRoomMap || {};
      const roomName = roomMap[requestedRoomKey] || roomMap.default || Object.values(roomMap)[0];
      if (!roomName) {
        res.status(404).json({ error: 'Chưa khởi tạo phòng truyền hình hợp lệ cho đợt giao này.' });
        return;
      }

      const cfg = getLiveCameraConfig();
      const identity = deriveTeacherParticipantIdentity(ownerKey, asg.id, teacherKey, req.session!.sid);
      const minted = mintTeacherViewToken({
        cfg,
        roomName,
        participantIdentity: identity,
        viewSessionVersion: 1,
      });

      const actorLabel = resolved.isAdmin
        ? 'Quản trị viên (GV phụ trách)'
        : (resolved.staff?.displayName || req.session!.username);
      await appendLiveCameraLog({
        mode: req.session!.mode,
        ownerKey,
        assignmentId: asg.id,
        actorRole: 'teacher',
        actorKey: teacherKey,
        actorLabel,
        eventType: 'teacher_view_opened',
        detail: requestedRoomKey === 'default'
          ? 'Giáo viên mở phòng xem trực tiếp.'
          : 'Giáo viên mở phòng xem trực tiếp theo lớp.',
        retentionDays: asg.liveCameraLogRetentionDays || cfg.logRetentionDays,
      }).catch(() => {});

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        sfuUrl: cfg.sfuUrl,
        token: minted.token,
        expiresAt: minted.expiresAt,
        roomKey: requestedRoomKey,
        participantIdentity: identity,
        staleSignalSeconds: cfg.staleSignalSeconds,
      });
    } catch (err) {
      console.error('Teacher live camera token error:', err);
      res.status(500).json({ error: 'Không thể cấp vé xem camera trực tiếp.' });
    }
  });

  app.post('/api/teacher/assignments/:id/live-camera/close-view', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const resolved = resolveActiveTeacher(req, res);
      if (!resolved) return;
      const teacherKey = getTeacherKey(req.session!);
      const asg = ws.assignments.find((a) => a.id === req.params.id);
      if (!asg || !isTeacherAuthorizedForLiveCameraAssignment({
        assignment: asg,
        callerOwnerKey: ownerKey,
        callerTeacherKey: teacherKey,
        assignmentOwnerKey: ownerKey,
      })) {
        res.status(403).json({ error: 'Không có quyền thao tác phòng xem này.' });
        return;
      }
      const identity = deriveTeacherParticipantIdentity(ownerKey, asg.id, teacherKey, req.session!.sid);
      const roomMap = asg.liveCameraRoomMap || {};
      const requestedRoomKey = String(req.body?.roomKey || 'default').trim();
      const roomName = roomMap[requestedRoomKey] || roomMap.default || Object.values(roomMap)[0];
      if (roomName) {
        removeLiveKitParticipant(roomName, identity).catch(() => {});
      }
      const cfg = getLiveCameraConfig();
      const actorLabel = resolved.isAdmin
        ? 'Quản trị viên (GV phụ trách)'
        : (resolved.staff?.displayName || req.session!.username);
      await appendLiveCameraLog({
        mode: req.session!.mode,
        ownerKey,
        assignmentId: asg.id,
        actorRole: 'teacher',
        actorKey: teacherKey,
        actorLabel,
        eventType: 'teacher_view_closed',
        detail: 'Giáo viên dừng xem trực tiếp (không đóng đợt, không nộp bài thay học sinh).',
        retentionDays: asg.liveCameraLogRetentionDays || cfg.logRetentionDays,
      }).catch(() => {});
      res.json({ ok: true });
    } catch {
      res.json({ ok: true });
    }
  });

  app.get('/api/teacher/assignments/:id/live-camera/logs', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const resolved = resolveActiveTeacher(req, res);
      if (!resolved) return;
      const teacherKey = getTeacherKey(req.session!);
      const asg = ws.assignments.find((a) => a.id === req.params.id);
      if (!asg) {
        res.status(404).json({ error: 'Không tìm thấy đợt giao bài.' });
        return;
      }
      if (!isTeacherAuthorizedForLiveCameraAssignment({
        assignment: asg,
        callerOwnerKey: ownerKey,
        callerTeacherKey: teacherKey,
        assignmentOwnerKey: ownerKey,
      })) {
        res.status(403).json({ error: 'Bạn không có quyền xem nhật ký camera của đợt giao này.' });
        return;
      }
      const rawLogs = await listLiveCameraLogsForAssignment(req.session!.mode, ownerKey, asg.id, 200);
      const stuMap = new Map(ws.students.map((s) => [s.id, s]));
      const logs: LiveCameraAuditLogItem[] = rawLogs.map((l) => {
        const stu = l.studentId ? stuMap.get(l.studentId) : undefined;
        return {
          id: l.id,
          submissionId: l.submissionId,
          studentId: l.studentId,
          studentName: stu?.fullName || null,
          studentCode: stu?.code || null,
          actorRole: l.actorRole,
          actorLabel: l.actorLabel,
          eventType: l.eventType,
          detail: l.detail,
          createdAt: l.createdAt,
        };
      });
      res.json({ logs, retentionDays: asg.liveCameraLogRetentionDays || getLiveCameraConfig().logRetentionDays });
    } catch (err) {
      console.error('Teacher live camera logs error:', err);
      res.status(500).json({ error: 'Không thể tải nhật ký camera trực tiếp.' });
    }
  });

  app.post('/api/teacher/assignments/:id/camera-exemption', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const asg = ws.assignments.find((a) => a.id === req.params.id);
    if (!asg) {
      res.status(404).json({ error: 'Không tìm thấy đợt giao bài.' });
      return;
    }
    const studentId = String(req.body?.studentId || '').trim();
    const approved = Boolean(req.body?.approved);
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    if (!studentId || !asg.recipientIds.includes(studentId)) {
      res.status(404).json({ error: 'Học sinh không thuộc đợt giao bài này.' });
      return;
    }
    const resolved = resolveActiveTeacher(req, res);
    if (!resolved) return;
    const nowIso = new Date().toISOString();
    const current = new Set(asg.cameraExemptStudentIds || []);
    if (approved) {
      current.add(studentId);
    } else {
      current.delete(studentId);
    }
    asg.cameraExemptStudentIds = Array.from(current);
    asg.cameraExemptionLogs = [
      ...(asg.cameraExemptionLogs || []),
      {
        studentId,
        approved,
        reason: reason || undefined,
        actorUsername: req.session!.username,
        at: nowIso,
      },
    ];

    const actorDisplayName = resolved.isAdmin ? 'Quản trị viên' : (resolved.staff?.displayName || req.session!.username);
    // Update active in-progress submission if one exists for this student
    for (const sub of ws.submissions) {
      if (sub.assignmentId === asg.id && sub.studentId === studentId && sub.status === 'in_progress') {
        if (approved) {
          closeActiveCameraTracking(sub, nowIso);
          sub.cameraExempt = true;
          sub.cameraStatus = 'exempt';
          if (sub.liveCameraRequired) {
            sub.liveCameraExempt = true;
            await terminateLiveCameraAttempt({
              mode: req.session!.mode,
              ownerKey,
              sub,
              reason: reason ? `Giáo viên duyệt miễn trừ: ${reason}` : 'Giáo viên duyệt miễn trừ camera.',
              eventType: 'exemption_changed',
              actorRole: 'teacher',
              actorKey: getTeacherKey(req.session!),
              actorLabel: actorDisplayName,
              nextStatus: 'exempt',
              retentionDays: asg.liveCameraLogRetentionDays,
            });
          }
        } else if (sub.cameraRequired || sub.liveCameraRequired) {
          sub.cameraExempt = false;
          if (sub.cameraStatus === 'exempt') sub.cameraStatus = 'interrupted';
          if (sub.liveCameraRequired) {
            sub.liveCameraExempt = false;
            sub.liveCameraStatus = 'interrupted';
            sub.liveCameraLastSignalAt = nowIso;
            sub.liveCameraLastErrorReason = 'Giáo viên đã hủy miễn trừ camera — em vui lòng kết nối lại.';
            const existingSess = await getLiveCameraSession(req.session!.mode, sub.id).catch(() => null);
            if (existingSess) {
              await upsertLiveCameraSession({
                ...existingSess,
                status: 'interrupted',
                revokedAt: null,
                sessionVersion: existingSess.sessionVersion + 1,
                lastSignalAt: nowIso,
                lastErrorReason: sub.liveCameraLastErrorReason,
                lastErrorKind: 'camera_lost',
                updatedAt: nowIso,
              }).catch(() => {});
            }
            await appendLiveCameraLog({
              mode: req.session!.mode,
              ownerKey,
              assignmentId: asg.id,
              submissionId: sub.id,
              studentId: sub.studentId,
              actorRole: 'teacher',
              actorKey: getTeacherKey(req.session!),
              actorLabel: actorDisplayName,
              eventType: 'exemption_changed',
              detail: 'Giáo viên hủy miễn trừ camera cho học sinh.',
              retentionDays: asg.liveCameraLogRetentionDays || getLiveCameraConfig().logRetentionDays,
            }).catch(() => {});
          }
        }
        sub.cameraAccessLogs = [
          ...(sub.cameraAccessLogs || []),
          {
            id: generateId('clog'),
            actorRole: resolved.isAdmin ? 'admin' : 'teacher',
            actorUsername: req.session!.username,
            actorDisplayName,
            action: approved ? 'grant_exemption' : 'revoke_exemption',
            at: nowIso,
          },
        ];
      }
    }

    persistIfReal(req.session!.mode);
    res.json({
      ok: true,
      studentId,
      approved,
      cameraExemptStudentIds: asg.cameraExemptStudentIds,
    });
  });

  app.get('/api/teacher/submissions/:id/camera-snapshot', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const sub = ws.submissions.find((s) => s.id === req.params.id);
      if (!sub) {
        res.status(404).json({ error: 'Không tìm thấy lượt làm bài trong phạm vi tài khoản của bạn.' });
        return;
      }
      const purged = await purgeExpiredCameraSnapshots(req.session!.mode, ownerKey, ws);
      if (purged > 0) {
        persistIfReal(req.session!.mode);
      }
      if (!sub.cameraSnapshotMediaId) {
        const msg =
          sub.cameraSnapshotDeletedReason === 'retention_expired'
            ? 'Ảnh xác nhận đã tự động xóa theo thời hạn lưu trữ.'
            : sub.cameraSnapshotDeletedReason === 'teacher_deleted'
              ? 'Ảnh xác nhận đã được giáo viên xóa trước đó.'
              : 'Lượt làm bài này không có ảnh xác nhận camera.';
        res.status(404).json({ error: msg });
        return;
      }
      const rec = await loadMediaItem(req.session!.mode, sub.cameraSnapshotMediaId);
      if (!rec || rec.ownerKey !== ownerKey) {
        res.status(404).json({ error: 'Không tìm thấy tệp ảnh xác nhận.' });
        return;
      }

      const resolved = resolveActiveTeacher(req, res);
      if (!resolved) return;
      const nowIso = new Date().toISOString();
      sub.cameraAccessLogs = [
        ...(sub.cameraAccessLogs || []),
        {
          id: generateId('clog'),
          actorRole: resolved.isAdmin ? 'admin' : 'teacher',
          actorUsername: req.session!.username,
          actorDisplayName: resolved.isAdmin ? 'Quản trị viên' : (resolved.staff?.displayName || req.session!.username),
          action: 'view_snapshot',
          at: nowIso,
        },
      ];
      persistIfReal(req.session!.mode);

      res.setHeader('Content-Type', rec.mimeType);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.send(rec.buffer);
    } catch (err) {
      console.error('Camera snapshot delivery error:', err);
      res.status(500).json({ error: 'Không thể tải ảnh xác nhận lúc này.' });
    }
  });

  app.delete('/api/teacher/submissions/:id/camera-snapshot', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const sub = ws.submissions.find((s) => s.id === req.params.id);
      if (!sub) {
        res.status(404).json({ error: 'Không tìm thấy lượt làm bài trong phạm vi tài khoản của bạn.' });
        return;
      }
      const resolved = resolveActiveTeacher(req, res);
      if (!resolved) return;
      const mediaId = sub.cameraSnapshotMediaId;
      if (mediaId) {
        await deleteMediaItem(req.session!.mode, mediaId, ownerKey);
      }
      const nowIso = new Date().toISOString();
      sub.cameraSnapshotMediaId = undefined;
      sub.cameraSnapshotDeletedAt = nowIso;
      sub.cameraSnapshotDeletedReason = 'teacher_deleted';
      sub.cameraAccessLogs = [
        ...(sub.cameraAccessLogs || []),
        {
          id: generateId('clog'),
          actorRole: resolved.isAdmin ? 'admin' : 'teacher',
          actorUsername: req.session!.username,
          actorDisplayName: resolved.isAdmin ? 'Quản trị viên' : (resolved.staff?.displayName || req.session!.username),
          action: 'delete_snapshot',
          at: nowIso,
        },
      ];
      persistIfReal(req.session!.mode);
      res.json({ ok: true, deletedAt: nowIso });
    } catch (err) {
      console.error('Camera snapshot delete error:', err);
      res.status(500).json({ error: 'Không thể xóa ảnh xác nhận lúc này.' });
    }
  });

  app.post('/api/teacher/assignments/:id/close', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const asg = ws.assignments.find((a) => a.id === req.params.id);
    if (!asg) {
      res.status(404).json({ error: 'Không tìm thấy đợt giao bài.' });
      return;
    }
    asg.closedManually = true;
    const exam = resolveAssignmentExam(ws, asg);
    const now = new Date().toISOString();

    // Auto-submit any currently in-progress attempts & immediately revoke live camera streams!
    for (const sub of ws.submissions) {
      if (sub.assignmentId === asg.id && sub.status === 'in_progress') {
        sub.status = 'submitted';
        sub.submittedAt = now;
        sub.submitReason = 'teacher_closed';
        closeActiveCameraTracking(sub, now);
        if (exam) {
          const graded = gradeSubmission(exam, sub.answers, sub.essayScore, sub.essayQuestionScores);
          sub.autoScore = graded.autoScore;
          sub.totalScore = graded.totalScore;
          sub.pendingEssayGrading = graded.pendingEssayGrading;
          sub.questionScores = graded.questionScores;
        }
        if (sub.liveCameraRequired) {
          await terminateLiveCameraAttempt({
            mode: req.session!.mode,
            ownerKey,
            sub,
            reason: 'Giáo viên đã đóng đợt giao bài.',
            eventType: 'stream_ended',
            actorRole: 'teacher',
            actorKey: getTeacherKey(req.session!),
            actorLabel: req.session!.username,
            nextStatus: 'ended',
            retentionDays: asg.liveCameraLogRetentionDays,
          });
        }
      }
    }

    if (asg.liveCameraRoomMap) {
      for (const roomName of Object.values(asg.liveCameraRoomMap)) {
        deleteLiveKitRoom(roomName).catch(() => {});
      }
    }

    persistIfReal(req.session!.mode);
    res.json({ ok: true, assignment: sanitizeAssignmentForTeacher(asg) });
  });

  app.delete('/api/teacher/assignments/:id', requirePerm('assignments'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const asg = ws.assignments.find((a) => a.id === req.params.id);
      if (!asg) {
        res.status(404).json({ error: 'Không tìm thấy đợt giao bài.' });
        return;
      }

      const relatedSubs = ws.submissions.filter((s) => s.assignmentId === asg.id);
      const remainingSubs = ws.submissions.filter((s) => s.assignmentId !== asg.id);

      const candidateMediaIds = new Set<string>();
      for (const sub of relatedSubs) {
        if (sub.cameraSnapshotMediaId) candidateMediaIds.add(sub.cameraSnapshotMediaId);
        if (sub.answers) {
          for (const ans of Object.values(sub.answers)) {
            if (Array.isArray(ans?.attachments)) {
              for (const att of ans.attachments) {
                if (att?.mediaId) candidateMediaIds.add(att.mediaId);
              }
            }
          }
        }
      }

      const retainedMediaIds = new Set<string>();
      for (const sub of remainingSubs) {
        if (sub.cameraSnapshotMediaId) retainedMediaIds.add(sub.cameraSnapshotMediaId);
        if (sub.answers) {
          for (const ans of Object.values(sub.answers)) {
            if (Array.isArray(ans?.attachments)) {
              for (const att of ans.attachments) {
                if (att?.mediaId) retainedMediaIds.add(att.mediaId);
              }
            }
          }
        }
      }
      for (const ex of ws.exams) {
        if (ex.mediaMap) {
          for (const m of Object.values(ex.mediaMap)) {
            if (m?.mediaId) retainedMediaIds.add(m.mediaId);
          }
        }
      }

      const roomNamesFromMap = Object.values(asg.liveCameraRoomMap || {});
      ws.assignments = ws.assignments.filter((a) => a.id !== asg.id);
      ws.submissions = remainingSubs;
      persistIfReal(req.session!.mode);

      // Tear down LiveKit rooms & purge live camera metadata/logs
      const storedRoomNames = await deleteLiveCameraDataForAssignment(req.session!.mode, ownerKey, asg.id).catch(() => []);
      for (const rn of new Set([...roomNamesFromMap, ...storedRoomNames])) {
        if (rn) deleteLiveKitRoom(rn).catch(() => {});
      }

      for (const mediaId of candidateMediaIds) {
        if (retainedMediaIds.has(mediaId)) continue;
        try {
          await deleteMediaItem(req.session!.mode, mediaId, ownerKey);
        } catch (mediaErr) {
          console.error('Assignment delete media cleanup error:', mediaErr);
        }
      }

      res.json({
        ok: true,
        deletedAssignmentId: asg.id,
        deletedSubmissionsCount: relatedSubs.length,
      });
    } catch (err) {
      console.error('Assignment delete error:', err);
      res.status(500).json({ error: 'Không thể xóa đợt giao bài lúc này.' });
    }
  });

  app.post('/api/teacher/submissions/:id/grade-essay', requirePerm('assignments'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const sub = ws.submissions.find((s) => s.id === req.params.id);
    if (!sub) {
      res.status(404).json({ error: 'Không tìm thấy bài nộp.' });
      return;
    }
    const asgForGrade = ws.assignments.find((a) => a.id === sub.assignmentId);
    const exam = resolveAssignmentExam(ws, asgForGrade) || ws.exams.find((e) => e.id === sub.examId);
    const qScoresRaw = req.body?.essayQuestionScores;
    if (qScoresRaw && typeof qScoresRaw === 'object' && !Array.isArray(qScoresRaw)) {
      const cleaned: Record<string, number> = {};
      let sum = 0;
      let count = 0;
      for (const [qId, val] of Object.entries(qScoresRaw)) {
        if (val !== '' && val !== null && val !== undefined) {
          const num = Math.max(0, Number(val));
          if (Number.isFinite(num)) {
            cleaned[qId] = round2(num);
            sum += num;
            count++;
          }
        }
      }
      if (count > 0) {
        sub.essayQuestionScores = cleaned;
        sub.essayScore = round2(sum);
        sub.questionScores = { ...(sub.questionScores || {}), ...cleaned };
        const rawTotal = round2(sub.autoScore + sub.essayScore);
        sub.totalScore = exam && rawTotal > exam.maxScore ? exam.maxScore : rawTotal;
        sub.pendingEssayGrading = false;
      }
    } else if (req.body?.essayScore !== undefined && req.body?.essayScore !== null && req.body?.essayScore !== '') {
      sub.essayScore = round2(Math.max(0, Number(req.body.essayScore)));
      const rawTotal = round2(sub.autoScore + sub.essayScore);
      sub.totalScore = exam && rawTotal > exam.maxScore ? exam.maxScore : rawTotal;
      sub.pendingEssayGrading = false;
    }
    if (req.body?.teacherFeedback !== undefined) {
      sub.teacherFeedback = String(req.body.teacherFeedback);
    }
    if (req.body?.publishedToParent !== undefined) {
      sub.publishedToParent = Boolean(req.body.publishedToParent);
    }
    persistIfReal(req.session!.mode);
    res.json({ submission: sub });
  });

  // =========================================================================
  // TEACHER: PARENT REPORTS (Strictly tenant-isolated)
  // =========================================================================
  app.get('/api/teacher/reports', requirePerm('reports'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const classId = String(req.query.classId || '');
    const studentId = String(req.query.studentId || '');
    const fromDate = String(req.query.fromDate || '');
    const toDate = String(req.query.toDate || '');

    const fromMs = fromDate ? new Date(`${fromDate}T00:00:00+07:00`).getTime() : 0;
    const toMs = toDate ? new Date(`${toDate}T23:59:59+07:00`).getTime() : Number.MAX_SAFE_INTEGER;

    let students = ws.students;
    if (classId && classId !== 'all') {
      students = students.filter((s) => s.classId === classId);
    }
    if (studentId && studentId !== 'all') {
      students = students.filter((s) => s.id === studentId);
    }

    const reportCards = students.map((stu) => {
      const cls = ws.classrooms.find((c) => c.id === stu.classId);
      const assigned = ws.assignments.filter((a) => {
        if (!a.recipientIds.includes(stu.id)) return false;
        const openMs = new Date(a.openAt).getTime();
        return openMs >= fromMs && openMs <= toMs;
      });

      const items = assigned.map((asg) => {
        const sub = ws.submissions
          .filter((s) => s.assignmentId === asg.id && s.studentId === stu.id && s.status === 'submitted')
          .sort((a, b) => b.attemptNumber - a.attemptNumber)[0];
        return {
          assignmentId: asg.id,
          assignmentTitle: asg.title,
          openAt: asg.openAt,
          submittedAt: sub?.submittedAt || null,
          score: sub ? sub.totalScore : null,
          maxScore: sub?.maxScore || 10,
          status: sub ? 'Đã nộp' : 'Chưa nộp',
          publishedToParent: sub?.publishedToParent || false,
          submissionId: sub?.id || null,
        };
      });

      const submittedItems = items.filter((i) => i.status === 'Đã nộp');
      const scoredItems = submittedItems.filter((i) => typeof i.score === 'number');
      const avgScore =
        scoredItems.length > 0
          ? round2(
              scoredItems.reduce((acc, i) => acc + ((i.score ?? 0) / (i.maxScore || 10)) * 10, 0) /
                scoredItems.length,
            )
          : null;

      const savedReport = ws.parentReports.find((r) => r.studentId === stu.id) || null;

      return {
        studentId: stu.id,
        studentCode: stu.code,
        studentName: stu.fullName,
        className: cls?.name || '—',
        parentName: stu.parentName || '—',
        parentUsername: stu.parentUsername,
        assignedCount: assigned.length,
        submittedCount: submittedItems.length,
        missingCount: assigned.length - submittedItems.length,
        averageScore: avgScore,
        items,
        teacherComment: savedReport?.teacherComment || '',
        published: savedReport?.published || false,
        publishedAt: savedReport?.publishedAt || null,
      };
    });

    res.json({ reports: reportCards });
  });

  app.post('/api/teacher/reports/save', requirePerm('reports'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const studentId = String(req.body?.studentId || '').trim();
    const stu = ws.students.find((s) => s.id === studentId);
    if (!stu) {
      res.status(404).json({ error: 'Không tìm thấy học sinh.' });
      return;
    }
    const teacherComment = String(req.body?.teacherComment || '');
    const published = Boolean(req.body?.published);
    const fromDate = String(req.body?.fromDate || '');
    const toDate = String(req.body?.toDate || '');
    const now = new Date().toISOString();

    let report = ws.parentReports.find((r) => r.studentId === studentId);
    if (!report) {
      report = {
        id: generateId('rep'),
        studentId,
        fromDate,
        toDate,
        teacherComment,
        published,
        publishedAt: published ? now : undefined,
        createdAt: now,
      };
      ws.parentReports.push(report);
    } else {
      report.fromDate = fromDate || report.fromDate;
      report.toDate = toDate || report.toDate;
      report.teacherComment = teacherComment;
      report.published = published;
      if (published) report.publishedAt = now;
    }

    // When publishing the report for this student, also mark their submitted scores visible to their parent
    if (published) {
      ws.submissions.forEach((s) => {
        if (s.studentId === studentId && s.status === 'submitted') {
          s.publishedToParent = true;
        }
      });
    }

    persistIfReal(req.session!.mode);
    res.json({ report });
  });

  // =========================================================================
  // TEACHER: ACCOUNT & SETTINGS & CLOUD SYNC SNAPSHOT
  // =========================================================================
  app.get('/api/teacher/account', requireTeacherActive, (req: AuthedRequest, res) => {
    const resolved = resolveActiveTeacher(req, res)!;
    const ws = getWorkspace(req.session!.mode);
    const realWs = getWorkspace('real');
    if (resolved.isAdmin) {
      res.json({
        profile: {
          username: ws.teacher.username,
          displayName: ws.teacher.displayName,
          email: ws.teacher.email,
          ownerVerified: ws.teacher.ownerVerified,
          demoEnabled: realWs.teacher.demoEnabled,
          isAdmin: true,
          permissions: [...TEACHER_PERMISSIONS],
          cloudSyncedAt: ws.teacher.cloudSyncedAt,
        },
        mode: req.session!.mode,
      });
      return;
    }
    const staff = resolved.staff!;
    res.json({
      profile: {
        username: staff.username,
        displayName: staff.displayName,
        email: staff.email,
        ownerVerified: false,
        demoEnabled: false,
        isAdmin: false,
        permissions: sanitizePermissions(staff.permissions),
      },
      mode: req.session!.mode,
    });
  });

  app.put('/api/teacher/account', requireTeacherActive, (req: AuthedRequest, res) => {
    const resolved = resolveActiveTeacher(req, res)!;
    const ws = getWorkspace(req.session!.mode);
    const realWs = getWorkspace('real');
    if (!resolved.isAdmin) {
      if (req.body?.demoEnabled !== undefined || req.body?.cloudSyncedAt !== undefined) {
        res.status(403).json({ error: 'Chỉ quản trị viên mới có quyền đổi cài đặt hệ thống.' });
        return;
      }
      const staff = resolved.staff!;
      if (req.body?.displayName) staff.displayName = String(req.body.displayName).trim().slice(0, 100);
      if (typeof req.body?.email === 'string') staff.email = req.body.email.trim().slice(0, 200);
      staff.updatedAt = new Date().toISOString();
      persistIfReal(req.session!.mode);
      res.json({
        profile: {
          username: staff.username,
          displayName: staff.displayName,
          email: staff.email,
          ownerVerified: false,
          demoEnabled: false,
          isAdmin: false,
          permissions: sanitizePermissions(staff.permissions),
        },
      });
      return;
    }
    if (req.body?.displayName) ws.teacher.displayName = String(req.body.displayName).trim().slice(0, 100);
    if (req.body?.email) ws.teacher.email = String(req.body.email).trim().slice(0, 200);
    if (typeof req.body?.demoEnabled === 'boolean') {
      realWs.teacher.demoEnabled = req.body.demoEnabled;
      persistIfReal('real');
    }
    if (req.body?.cloudSyncedAt) {
      ws.teacher.cloudSyncedAt = String(req.body.cloudSyncedAt);
    }
    persistIfReal(req.session!.mode);
    res.json({
      profile: {
        username: ws.teacher.username,
        displayName: ws.teacher.displayName,
        email: ws.teacher.email,
        ownerVerified: ws.teacher.ownerVerified,
        demoEnabled: realWs.teacher.demoEnabled,
        isAdmin: true,
        permissions: [...TEACHER_PERMISSIONS],
        cloudSyncedAt: ws.teacher.cloudSyncedAt,
      },
    });
  });

  app.post('/api/teacher/account/change-password', requireTeacherActive, (req: AuthedRequest, res) => {
    const resolved = resolveActiveTeacher(req, res)!;
    const ws = getWorkspace(req.session!.mode);
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'Mật khẩu mới cần từ 6 đến 128 ký tự.' });
      return;
    }
    if (!resolved.isAdmin) {
      const staff = resolved.staff!;
      if (!ws.staffCredentials) ws.staffCredentials = {};
      if (!verifySecret(currentPassword, ws.staffCredentials[staff.id])) {
        res.status(401).json({ error: 'Mật khẩu hiện tại không đúng.' });
        return;
      }
      ws.staffCredentials[staff.id] = hashSecret(newPassword);
      staff.updatedAt = new Date().toISOString();
      persistIfReal(req.session!.mode);
      res.json({ ok: true });
      return;
    }
    const envPass = req.session!.mode === 'real' ? process.env.TEACHER_ADMIN_PASSCODE?.trim() : '';
    const valid =
      (envPass && currentPassword === envPass) || verifySecret(currentPassword, ws.teacher.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Mật khẩu hiện tại không đúng.' });
      return;
    }
    ws.teacher.passwordHash = hashSecret(newPassword);
    persistIfReal(req.session!.mode);
    res.json({ ok: true });
  });

  // Safe snapshot for admin backup download (never includes password/PIN hashes!)
  app.get('/api/teacher/cloud-sync/export', requireAdmin, (req: AuthedRequest, res) => {
    const ws = getWorkspace(req.session!.mode);
    res.json({
      mode: req.session!.mode,
      exportedAt: new Date().toISOString(),
      schoolYears: ws.schoolYears,
      classrooms: ws.classrooms,
      students: ws.students,
      exams: ws.exams,
      assignments: ws.assignments,
      submissions: ws.submissions,
      parentReports: ws.parentReports,
    });
  });

  // =========================================================================
  // ADMIN: STAFF TEACHER ACCOUNTS & FEATURE PERMISSIONS (Admin Only)
  // =========================================================================
  app.get('/api/admin/teachers', requireAdmin, (req: AuthedRequest, res) => {
    const ws = getWorkspace(req.session!.mode);
    const teachers = (ws.staffTeachers || []).map((t) => ({
      ...t,
      permissions: sanitizePermissions(t.permissions),
    }));
    res.json({ teachers });
  });

  app.post('/api/admin/teachers', requireAdmin, async (req: AuthedRequest, res) => {
    const ws = getWorkspace(req.session!.mode);
    if (!ws.staffTeachers) ws.staffTeachers = [];
    if (!ws.staffCredentials) ws.staffCredentials = {};

    const rawUsername = String(req.body?.username || '').trim().toLowerCase();
    const username = rawUsername.replace(/[^a-z0-9._-]/g, '');
    const displayName = String(req.body?.displayName || '').trim().slice(0, 100);
    const email = String(req.body?.email || '').trim().slice(0, 200);
    const password = String(req.body?.password || '');
    const permissions = sanitizePermissions(req.body?.permissions);

    if (!username || username.length < 3 || username.length > 40 || username !== rawUsername) {
      res.status(400).json({ error: 'Tên đăng nhập chỉ gồm chữ thường, số, dấu . _ - (3–40 ký tự).' });
      return;
    }
    if (!displayName) {
      res.status(400).json({ error: 'Vui lòng nhập họ tên giáo viên.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Mật khẩu phải từ 6 đến 128 ký tự.' });
      return;
    }

    const takenUsernames = await getAllTakenLoginUsernames(req.session!.mode);
    if (takenUsernames.has(username)) {
      res.status(409).json({ error: `Tên đăng nhập "${username}" đã được sử dụng.` });
      return;
    }

    const now = new Date().toISOString();
    const created: StaffTeacherAccount = {
      id: generateId('tch'),
      username,
      displayName,
      email,
      permissions,
      locked: false,
      createdAt: now,
      updatedAt: now,
    };
    ws.staffTeachers.push(created);
    ws.staffCredentials[created.id] = hashSecret(password);
    // Provision a brand-new, completely empty isolated workspace ONCE for this teacher (NEVER copy admin data!).
    ensureTeacherTenantSpace(ws, getStaffOwnerKey(created.id), false);
    persistIfReal(req.session!.mode);
    res.status(201).json({ teacher: created });
  });

  app.put('/api/admin/teachers/:id', requireAdmin, (req: AuthedRequest, res) => {
    const ws = getWorkspace(req.session!.mode);
    const target = (ws.staffTeachers || []).find((t) => t.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản giáo viên.' });
      return;
    }
    if (req.body?.displayName !== undefined) {
      const name = String(req.body.displayName).trim().slice(0, 100);
      if (!name) {
        res.status(400).json({ error: 'Họ tên giáo viên không được để trống.' });
        return;
      }
      target.displayName = name;
    }
    if (typeof req.body?.email === 'string') {
      target.email = req.body.email.trim().slice(0, 200);
    }
    if (req.body?.permissions !== undefined) {
      target.permissions = sanitizePermissions(req.body.permissions);
    }
    if (typeof req.body?.locked === 'boolean') {
      target.locked = req.body.locked;
    }
    target.updatedAt = new Date().toISOString();
    persistIfReal(req.session!.mode);
    res.json({ teacher: target });
  });

  app.post('/api/admin/teachers/:id/reset-password', requireAdmin, (req: AuthedRequest, res) => {
    const ws = getWorkspace(req.session!.mode);
    const target = (ws.staffTeachers || []).find((t) => t.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản giáo viên.' });
      return;
    }
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'Mật khẩu mới cần từ 6 đến 128 ký tự.' });
      return;
    }
    if (!ws.staffCredentials) ws.staffCredentials = {};
    ws.staffCredentials[target.id] = hashSecret(newPassword);
    target.updatedAt = new Date().toISOString();
    persistIfReal(req.session!.mode);
    res.json({ ok: true });
  });

  app.delete('/api/admin/teachers/:id', requireAdmin, (req: AuthedRequest, res) => {
    const ws = getWorkspace(req.session!.mode);
    const before = (ws.staffTeachers || []).length;
    ws.staffTeachers = (ws.staffTeachers || []).filter((t) => t.id !== req.params.id);
    if (ws.staffTeachers.length === before) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản giáo viên.' });
      return;
    }
    if (ws.staffCredentials) {
      delete ws.staffCredentials[String(req.params.id)];
    }
    persistIfReal(req.session!.mode);
    res.json({ ok: true });
  });

  // =========================================================================
  // STUDENT ROUTES (Strictly isolated to req.session.ownerKey + req.session.studentId)
  // =========================================================================
  app.post('/api/student/change-password', requireRole('student'), (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const sid = req.session!.studentId!;
    const stu = ws.students.find((s) => s.id === sid);
    if (!stu) {
      res.status(404).json({ error: 'Không tìm thấy hồ sơ học sinh.' });
      return;
    }
    if (stu.studentLocked) {
      res.status(403).json({ error: 'Tài khoản đang bị tạm khóa, không thể đổi mật khẩu.' });
      return;
    }

    // Block changing password mid-exam so active attempts are never disrupted
    const nowMs = Date.now();
    const hasActiveAttempt = ws.submissions.some((sub) => {
      if (sub.studentId !== sid || sub.status !== 'in_progress') return false;
      const asg = ws.assignments.find((a) => a.id === sub.assignmentId);
      if (asg?.closedManually) return false;
      return nowMs < new Date(sub.deadlineAt).getTime();
    });
    if (hasActiveAttempt) {
      res.status(409).json({
        error: 'Em đang có bài làm chưa nộp. Vui lòng hoàn thành và nộp bài trước khi đổi mật khẩu.',
      });
      return;
    }

    const rateKey = `pwchange:${req.session!.mode}:${ownerKey}:${sid}`;
    const rate = checkLoginRateLimit(rateKey);
    if (!rate.allowed) {
      res.status(429).json({
        error: `Em đã thử sai quá nhiều lần. Vui lòng đợi ${rate.retryAfterSec} giây rồi thử lại.`,
      });
      return;
    }

    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';

    if (!currentPassword || !newPassword || !confirmPassword) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ cả 3 ô mật khẩu.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'Mật khẩu mới và ô nhập lại không khớp.' });
      return;
    }
    if (newPassword.trim().length < 6 || newPassword.length > 32) {
      res.status(400).json({ error: 'Mật khẩu mới phải dài từ 6 đến 32 ký tự và không chỉ chứa khoảng trắng.' });
      return;
    }
    if (newPassword !== newPassword.trim()) {
      res.status(400).json({ error: 'Mật khẩu mới không được bắt đầu hoặc kết thúc bằng khoảng trắng.' });
      return;
    }
    if (newPassword === currentPassword) {
      res.status(400).json({ error: 'Mật khẩu mới phải khác mật khẩu hiện tại.' });
      return;
    }

    const cred = ws.credentials[sid];
    if (!cred || !verifySecret(currentPassword, cred.studentHash)) {
      recordFailedLogin(rateKey);
      res.status(400).json({ error: 'Mật khẩu hiện tại không chính xác.' });
      return;
    }

    clearFailedLogin(rateKey);
    // Store ONLY salted scrypt hash; DELETE encrypted teacher-visible PIN so teacher can NEVER read student's new password!
    ws.credentials[sid] = {
      ...cred,
      studentHash: hashSecret(newPassword),
      studentPinEnc: undefined,
      studentPinSelfChangedAt: new Date().toISOString(),
      tokenVersion: (cred.tokenVersion || 0) + 1,
    };

    const rawToken = extractBearer(req);
    if (rawToken) {
      revokeSessionToken(rawToken);
    }

    persistIfReal(req.session!.mode);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      requireRelogin: true,
      message: 'Đổi mật khẩu thành công. Em vui lòng đăng nhập lại bằng mật khẩu mới.',
    });
  });

  app.get('/api/student/live-camera/preflight', requireRole('student'), (req: AuthedRequest, res) => {
    const cfg = getLiveCameraConfig();
    const readiness = evaluateLiveCameraReadiness({
      teacherKey: resolveSessionOwnerKey(req.session!),
      username: req.session!.username,
      hasAssignmentsPermission: true, // system-gate check only
      isLocked: false,
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ready: cfg.featureEnabled && cfg.schoolApproved && readiness.policyConfigured && readiness.sfuConfigured,
      featureEnabled: cfg.featureEnabled,
      policyVersion: readiness.policyVersion,
      requiresHttps: readiness.requiresHttps,
      reasons: readiness.reasons.filter((r) => !r.includes('giáo viên')),
      staleSignalSeconds: cfg.staleSignalSeconds,
      serverTime: new Date().toISOString(),
    });
  });

  app.get('/api/student/assignments', requireRole('student'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const sid = req.session!.studentId!;
    const nowMs = Date.now();
    const cfg = getLiveCameraConfig();
    const systemLiveReady = Boolean(
      cfg.featureEnabled &&
        cfg.schoolApproved &&
        cfg.policyVersion &&
        evaluateLiveCameraReadiness({
          teacherKey: ownerKey,
          username: req.session!.username,
          hasAssignmentsPermission: true,
          isLocked: false,
        }).sfuConfigured,
    );

    const myAssignments = [];
    for (const asg of ws.assignments.filter((a) => a.recipientIds.includes(sid))) {
      const exam = resolveAssignmentExam(ws, asg);
      const mySubs = ws.submissions
        .filter((s) => s.assignmentId === asg.id && s.studentId === sid)
        .sort((a, b) => b.attemptNumber - a.attemptNumber);

      // Auto-close any expired in_progress submission & revoke live camera immediately
      for (const sub of mySubs) {
        if (sub.status === 'in_progress' && (nowMs >= new Date(sub.deadlineAt).getTime() || asg.closedManually)) {
          const nowIso = new Date().toISOString();
          sub.status = 'submitted';
          sub.submittedAt = nowIso;
          sub.submitReason = asg.closedManually ? 'teacher_closed' : 'timeout';
          closeActiveCameraTracking(sub, nowIso);
          if (exam) {
            const graded = gradeSubmission(exam, sub.answers, sub.essayScore, sub.essayQuestionScores);
            sub.autoScore = graded.autoScore;
            sub.totalScore = graded.totalScore;
            sub.pendingEssayGrading = graded.pendingEssayGrading;
            sub.questionScores = graded.questionScores;
          }
          if (sub.liveCameraRequired) {
            await terminateLiveCameraAttempt({
              mode: req.session!.mode,
              ownerKey,
              sub,
              reason: asg.closedManually ? 'Đợt giao đã đóng.' : 'Hết giờ làm bài.',
              eventType: 'stream_ended',
              actorRole: 'system',
              actorKey: 'system',
              actorLabel: 'Hệ thống',
              nextStatus: 'ended',
              retentionDays: asg.liveCameraLogRetentionDays,
            });
          }
          persistIfReal(req.session!.mode);
        }
      }

      const activeAttempt = mySubs.find((s) => s.status === 'in_progress') || null;
      const submittedAttempts = mySubs.filter((s) => s.status === 'submitted');
      const latestSubmitted = submittedAttempts[0] || null;
      const attemptsRemaining = Math.max(0, asg.maxAttempts - submittedAttempts.length);
      const isOpen =
        !asg.closedManually &&
        nowMs >= new Date(asg.openAt).getTime() &&
        nowMs <= new Date(asg.closeAt).getTime();
      const isExemptForAsg = Boolean((asg.cameraExemptStudentIds || []).includes(sid));
      const activeNeedsCamera = activeAttempt
        ? Boolean(activeAttempt.cameraRequired && !activeAttempt.cameraExempt && !isExemptForAsg)
        : false;
      const activeNeedsLiveCamera = activeAttempt
        ? Boolean(activeAttempt.liveCameraRequired && !activeAttempt.liveCameraExempt && !isExemptForAsg)
        : false;

      myAssignments.push({
        id: asg.id,
        title: asg.title,
        examTitle: exam?.title || asg.title,
        grade: exam?.grade || 12,
        category: exam?.category || 'Bài tập về nhà',
        source: exam?.source || 'manual',
        questionCount: exam?.questions.length || 0,
        openAt: asg.openAt,
        closeAt: asg.closeAt,
        durationMinutes: asg.durationMinutes,
        maxAttempts: asg.maxAttempts,
        attemptsUsed: submittedAttempts.length,
        attemptsRemaining,
        isOpen,
        closedManually: asg.closedManually,
        requireCamera: Boolean(asg.requireCamera),
        cameraExempt: isExemptForAsg,
        cameraRetentionDays: asg.cameraRetentionDays || 30,
        cameraSupportContact: asg.cameraSupportContact || '',
        liveCameraEnabled: Boolean(asg.liveCameraEnabled),
        liveCameraIncludeSnapshot: Boolean(asg.liveCameraIncludeSnapshot),
        liveCameraTeacherName: asg.liveCameraEnabled ? (asg.liveCameraAssignedTeacherName || 'Giáo viên phụ trách') : '',
        liveCameraPolicyVersion: asg.liveCameraPolicyVersion || '',
        liveCameraLogRetentionDays: asg.liveCameraLogRetentionDays || cfg.logRetentionDays,
        liveCameraReady: Boolean(asg.liveCameraEnabled && systemLiveReady),
        activeSubmissionId: activeAttempt?.id || null,
        activeStartedAt: activeAttempt?.startedAt || null,
        activeDeadlineAt: activeAttempt?.deadlineAt || null,
        activeCameraRequired: activeNeedsCamera,
        activeLiveCameraRequired: activeNeedsLiveCamera,
        activeHasSnapshot: Boolean(activeAttempt?.cameraSnapshotMediaId),
        latestSubmission: latestSubmitted
          ? {
              id: latestSubmitted.id,
              startedAt: latestSubmitted.startedAt,
              submittedAt: latestSubmitted.submittedAt,
              timeSpentSeconds:
                latestSubmitted.startedAt && latestSubmitted.submittedAt
                  ? Math.max(
                      0,
                      Math.round(
                        (new Date(latestSubmitted.submittedAt).getTime() -
                          new Date(latestSubmitted.startedAt).getTime()) /
                          1000,
                      ),
                    )
                  : null,
              submitReason: latestSubmitted.submitReason,
              canSeeScore: canStudentSeeScore(asg, latestSubmitted),
              canSeeAnswers: canStudentSeeAnswers(asg, latestSubmitted),
              canSeeSolutions: canStudentSeeSolutions(asg, latestSubmitted),
              score: canStudentSeeScore(asg, latestSubmitted) ? latestSubmitted.totalScore : null,
              autoScore: canStudentSeeScore(asg, latestSubmitted) ? latestSubmitted.autoScore : null,
              pendingEssayGrading: Boolean(latestSubmitted.pendingEssayGrading),
              maxScore: latestSubmitted.maxScore,
            }
          : null,
      });
    }

    res.json({ assignments: myAssignments, serverTime: new Date().toISOString() });
  });

  app.get('/api/student/history', requireRole('student'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const sid = req.session!.studentId!;
    const stu = ws.students.find((s) => s.id === sid);
    const cls = stu ? ws.classrooms.find((c) => c.id === stu.classId) : undefined;
    const nowMs = Date.now();
    let mutated = false;

    const mySubs = ws.submissions
      .filter((s) => s.studentId === sid)
      .sort((a, b) => {
        const ta = new Date(a.submittedAt || a.startedAt || 0).getTime();
        const tb = new Date(b.submittedAt || b.startedAt || 0).getTime();
        return tb - ta || b.attemptNumber - a.attemptNumber;
      });

    const items: StudentHistoryItem[] = [];
    for (const sub of mySubs) {
      const asg = ws.assignments.find((a) => a.id === sub.assignmentId);
      const exam = resolveAssignmentExam(ws, asg) || ws.exams.find((e) => e.id === sub.examId);

      // Auto-close expired in_progress submission safely
      if (sub.status === 'in_progress' && asg && (nowMs >= new Date(sub.deadlineAt).getTime() || asg.closedManually)) {
        const nowIso = new Date().toISOString();
        sub.status = 'submitted';
        sub.submittedAt = nowIso;
        sub.submitReason = asg.closedManually ? 'teacher_closed' : 'timeout';
        closeActiveCameraTracking(sub, nowIso);
        if (exam) {
          const graded = gradeSubmission(exam, sub.answers, sub.essayScore, sub.essayQuestionScores);
          sub.autoScore = graded.autoScore;
          sub.totalScore = graded.totalScore;
          sub.pendingEssayGrading = graded.pendingEssayGrading;
          sub.questionScores = graded.questionScores;
        }
        mutated = true;
      }

      const assignmentClosed = Boolean(
        !asg || asg.closedManually || nowMs > new Date(asg.closeAt).getTime(),
      );
      const canContinue = Boolean(
        sub.status === 'in_progress' &&
        asg &&
        !asg.closedManually &&
        nowMs < new Date(sub.deadlineAt).getTime() &&
        asg.recipientIds.includes(sid),
      );
      const showScore = asg ? canStudentSeeScore(asg, sub) : false;
      const showAns = asg ? canStudentSeeAnswers(asg, sub) : false;
      const showSol = asg ? canStudentSeeSolutions(asg, sub) : false;
      const pendingEssay = Boolean(sub.pendingEssayGrading);
      const isAuto =
        sub.status === 'submitted' &&
        (sub.submitReason === 'timeout' || sub.submitReason === 'tab_switch' || sub.submitReason === 'teacher_closed');

      let statusCode: StudentHistoryItem['statusCode'] = 'submitted';
      let statusLabel = 'Đã nộp';
      if (sub.status === 'in_progress') {
        statusCode = 'in_progress';
        statusLabel = 'Đang làm';
      } else if (pendingEssay) {
        statusCode = 'pending_essay';
        statusLabel = 'Chờ chấm';
      } else if (!showScore) {
        statusCode = 'unpublished';
        statusLabel = 'Chưa công bố';
      } else if (isAuto) {
        statusCode = 'auto_submitted';
        statusLabel = 'Tự động nộp';
      } else if (typeof sub.totalScore === 'number') {
        statusCode = 'graded';
        statusLabel = 'Đã chấm';
      }

      const startedAt = sub.startedAt || null;
      const submittedAt = sub.submittedAt || null;
      const timeSpentSeconds =
        startedAt && submittedAt && Number.isFinite(new Date(startedAt).getTime()) && Number.isFinite(new Date(submittedAt).getTime())
          ? Math.max(0, Math.round((new Date(submittedAt).getTime() - new Date(startedAt).getTime()) / 1000))
          : null;

      items.push({
        submissionId: sub.id,
        assignmentId: sub.assignmentId,
        assignmentTitle: asg?.title || exam?.title || 'Đợt giao bài đã xóa',
        examTitle: exam?.title || asg?.title || 'Chưa có dữ liệu',
        category: asg?.examCategory || exam?.category || '',
        className: cls?.name || '',
        semester: deriveVnSemesterLabel(submittedAt || startedAt || asg?.openAt),
        attemptNumber: sub.attemptNumber || 1,
        status: sub.status,
        statusCode,
        statusLabel,
        startedAt,
        submittedAt,
        timeSpentSeconds,
        durationMinutes: asg?.durationMinutes ?? exam?.durationMinutes ?? null,
        submitReason: sub.submitReason || null,
        assignmentClosed,
        canContinue,
        canSeeScore: showScore,
        canSeeAnswers: showAns,
        canSeeSolutions: showSol,
        pendingEssayGrading: pendingEssay,
        cameraRequired: Boolean(sub.cameraRequired),
        cameraExempt: Boolean(sub.cameraExempt),
        liveCameraRequired: Boolean(sub.liveCameraRequired),
      });
    }

    if (mutated) {
      persistIfReal(req.session!.mode);
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ items, serverTime: new Date().toISOString() });
  });

  app.get('/api/student/grades', requireRole('student'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const sid = req.session!.studentId!;
    const stu = ws.students.find((s) => s.id === sid);
    const cls = stu ? ws.classrooms.find((c) => c.id === stu.classId) : undefined;

    const mySubmitted = ws.submissions
      .filter((s) => s.studentId === sid && s.status === 'submitted')
      .sort((a, b) => {
        const ta = new Date(a.submittedAt || a.startedAt || 0).getTime();
        const tb = new Date(b.submittedAt || b.startedAt || 0).getTime();
        return tb - ta || b.attemptNumber - a.attemptNumber;
      });

    const items: StudentGradeItem[] = mySubmitted.map((sub) => {
      const asg = ws.assignments.find((a) => a.id === sub.assignmentId);
      const exam = resolveAssignmentExam(ws, asg) || ws.exams.find((e) => e.id === sub.examId);
      const showScore = asg ? canStudentSeeScore(asg, sub) : false;
      const showAns = asg ? canStudentSeeAnswers(asg, sub) : false;
      const showSol = asg ? canStudentSeeSolutions(asg, sub) : false;
      const pendingEssay = Boolean(sub.pendingEssayGrading);

      let statusCode: StudentGradeItem['statusCode'] = 'unpublished';
      let statusLabel = 'Chưa công bố';
      if (pendingEssay) {
        statusCode = 'pending_essay';
        statusLabel = 'Chờ chấm';
      } else if (showScore) {
        statusCode = 'graded';
        statusLabel = 'Đã chấm';
      }

      const item: StudentGradeItem = {
        submissionId: sub.id,
        assignmentId: sub.assignmentId,
        assignmentTitle: asg?.title || exam?.title || 'Đợt giao bài đã xóa',
        examTitle: exam?.title || asg?.title || 'Chưa có dữ liệu',
        category: asg?.examCategory || exam?.category || '',
        className: cls?.name || '',
        semester: deriveVnSemesterLabel(sub.submittedAt || sub.startedAt || asg?.openAt),
        attemptNumber: sub.attemptNumber || 1,
        submittedAt: sub.submittedAt || null,
        maxScore: sub.maxScore || 10,
        canSeeScore: showScore,
        canSeeAnswers: showAns,
        canSeeSolutions: showSol,
        pendingEssayGrading: pendingEssay,
        statusCode,
        statusLabel,
      };

      // Strictly OMIT all hidden score/feedback/breakdown fields from JSON payload when !showScore!
      if (showScore) {
        item.score = pendingEssay ? null : (typeof sub.totalScore === 'number' ? sub.totalScore : null);
        item.autoScore = typeof sub.autoScore === 'number' ? sub.autoScore : null;
        item.essayScore = typeof sub.essayScore === 'number' ? sub.essayScore : null;
        item.teacherFeedback = sub.teacherFeedback || '';
        const sections = computeSectionBreakdown(exam, sub);
        if (sections) {
          item.sectionScores = sections;
        }
      }

      return item;
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({ items, serverTime: new Date().toISOString() });
  });

  // Serialize concurrent /start requests per student+assignment to prevent duplicate camera snapshots/attempts
  const activeStartLocks = new Set<string>();

  app.post('/api/student/assignments/:id/start', requireRole('student'), async (req: AuthedRequest, res) => {
    const startLockKey = `${req.session!.mode}:${resolveSessionOwnerKey(req.session!)}:${req.params.id}:${req.session!.studentId!}`;
    if (activeStartLocks.has(startLockKey)) {
      res.status(409).json({
        error: 'Hệ thống đang xử lý yêu cầu bắt đầu trước đó. Em vui lòng chờ giây lát, không bấm lặp lại.',
        busy: true,
      });
      return;
    }
    activeStartLocks.add(startLockKey);
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const sid = req.session!.studentId!;
      const asg = ws.assignments.find((a) => a.id === req.params.id && a.recipientIds.includes(sid));
      if (!asg) {
        res.status(403).json({ error: 'Bạn không được giao bài tập này.' });
        return;
      }
      const exam = resolveAssignmentExam(ws, asg);
      if (!exam) {
        res.status(404).json({ error: 'Đề bài không còn tồn tại.' });
        return;
      }

      const body = req.body || {};
      const requestId = typeof body.requestId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(body.requestId)
        ? body.requestId
        : '';
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const mySubs = ws.submissions.filter((s) => s.assignmentId === asg.id && s.studentId === sid);
      const isExemptForAsg = Boolean((asg.cameraExemptStudentIds || []).includes(sid));

      // Idempotency check: duplicate click or network retry with same requestId returns exact same attempt (NO duplicate image/attempt!)
      if (requestId) {
        const matchedReqSub = mySubs.find((s) => s.cameraStartRequestId === requestId);
        if (matchedReqSub && matchedReqSub.status === 'in_progress') {
          res.json({
            submission: sanitizeSubmissionForStudent(matchedReqSub, false),
            exam: sanitizeExamForStudent(exam, false, false),
            assignment: sanitizeAssignmentForStudent(asg),
            serverTime: nowIso,
            idempotentHit: true,
          });
          return;
        }
      }

      // Resume existing in-progress attempt if valid (NEVER retroactively require camera for legacy pre-camera attempts!)
      const existingActive = mySubs.find((s) => s.status === 'in_progress');
      if (existingActive) {
        if (nowMs >= new Date(existingActive.deadlineAt).getTime() || asg.closedManually) {
          existingActive.status = 'submitted';
          existingActive.submittedAt = nowIso;
          existingActive.submitReason = asg.closedManually ? 'teacher_closed' : 'timeout';
          closeActiveCameraTracking(existingActive, nowIso);
          if (existingActive.liveCameraRequired) {
            await terminateLiveCameraAttempt({
              mode: req.session!.mode,
              ownerKey,
              sub: existingActive,
              reason: asg.closedManually ? 'Đợt giao đã đóng.' : 'Hết giờ làm bài.',
              eventType: 'stream_ended',
              actorRole: 'system',
              actorKey: 'system',
              actorLabel: 'Hệ thống',
              nextStatus: 'ended',
              retentionDays: asg.liveCameraLogRetentionDays,
            });
          }
          const graded = gradeSubmission(exam, existingActive.answers, existingActive.essayScore, existingActive.essayQuestionScores);
          existingActive.autoScore = graded.autoScore;
          existingActive.totalScore = graded.totalScore;
          existingActive.pendingEssayGrading = graded.pendingEssayGrading;
          existingActive.questionScores = graded.questionScores;
          persistIfReal(req.session!.mode);
          res.status(409).json({ error: 'Lượt làm bài trước đã hết giờ và được hệ thống tự động nộp.', expired: true });
          return;
        }
        // If this active attempt genuinely required camera (legacy or live) and isn't exempted, verify client has live camera ready
        const resumeNeedsLive = Boolean(existingActive.liveCameraRequired && !existingActive.liveCameraExempt && !isExemptForAsg);
        const resumeNeedsLegacyCam = Boolean(existingActive.cameraRequired && !existingActive.cameraExempt && !isExemptForAsg);
        if (resumeNeedsLive || resumeNeedsLegacyCam) {
          const camOk = body.cameraLiveConfirmed === true || body.liveCameraLiveConfirmed === true;
          if (!camOk) {
            res.status(428).json({
              error: resumeNeedsLive
                ? 'Lượt làm bài này yêu cầu mở lại camera để truyền hình trực tiếp cho giáo viên trước khi tiếp tục.'
                : 'Lượt làm bài này yêu cầu bật lại camera trước khi tiếp tục. Không cần chụp lại ảnh xác nhận.',
              requireCameraResume: true,
              requireLiveCameraResume: resumeNeedsLive,
              includeSnapshot: Boolean(existingActive.liveCameraIncludeSnapshot),
              hasSnapshot: Boolean(existingActive.cameraSnapshotMediaId),
            });
            return;
          }
          if (resumeNeedsLegacyCam) {
            existingActive.cameraStatus = 'active';
            existingActive.cameraLastHeartbeatAt = nowIso;
            if (Array.isArray(existingActive.cameraInterruptions)) {
              for (const intr of existingActive.cameraInterruptions) {
                if (!intr.endedAt) {
                  intr.endedAt = nowIso;
                  intr.durationSeconds = Math.max(0, Math.round((nowMs - new Date(intr.startedAt).getTime()) / 1000));
                }
              }
            }
          }
          if (resumeNeedsLive) {
            existingActive.cameraStatus = 'active';
            existingActive.cameraLastHeartbeatAt = nowIso;
            if (Array.isArray(existingActive.cameraInterruptions)) {
              for (const intr of existingActive.cameraInterruptions) {
                if (!intr.endedAt) {
                  intr.endedAt = nowIso;
                  intr.durationSeconds = Math.max(0, Math.round((nowMs - new Date(intr.startedAt).getTime()) / 1000));
                }
              }
            }
            const prevSess = await getLiveCameraSession(req.session!.mode, existingActive.id).catch(() => null);
            existingActive.liveCameraStatus = 'connecting';
            existingActive.liveCameraLastSignalAt = nowIso;
            existingActive.liveCameraSessionVersion = Math.max(
              existingActive.liveCameraSessionVersion || 1,
              prevSess?.sessionVersion || 1,
            ) + 1;
            if (prevSess && !prevSess.revokedAt) {
              await upsertLiveCameraSession({
                ...prevSess,
                status: 'connecting',
                sessionVersion: existingActive.liveCameraSessionVersion,
                lastSignalAt: nowIso,
                lastErrorReason: null,
                lastErrorKind: null,
                updatedAt: nowIso,
              }).catch(() => {});
            }
            await appendLiveCameraLog({
              mode: req.session!.mode,
              ownerKey,
              assignmentId: asg.id,
              submissionId: existingActive.id,
              studentId: sid,
              actorRole: 'student',
              actorKey: sid,
              actorLabel: req.session!.username,
              eventType: 'attempt_entered',
              detail: 'Học sinh quay lại xác thực lượt làm đang mở.',
              retentionDays: asg.liveCameraLogRetentionDays || getLiveCameraConfig().logRetentionDays,
            }).catch(() => {});
          }
          persistIfReal(req.session!.mode);
        }
        res.json({
          submission: sanitizeSubmissionForStudent(existingActive, false),
          exam: sanitizeExamForStudent(exam, false, false),
          assignment: sanitizeAssignmentForStudent(asg),
          serverTime: nowIso,
        });
        return;
      }

      if (asg.closedManually || nowMs > new Date(asg.closeAt).getTime()) {
        res.status(400).json({ error: 'Đợt giao bài này đã đóng.' });
        return;
      }
      if (nowMs < new Date(asg.openAt).getTime()) {
        res.status(400).json({ error: 'Chưa đến giờ mở bài.' });
        return;
      }
      const submittedCount = mySubs.filter((s) => s.status === 'submitted').length;
      if (submittedCount >= asg.maxAttempts) {
        res.status(400).json({ error: 'Bạn đã hết lượt làm bài cho đợt giao này.' });
        return;
      }

      const requiresLiveCamera = Boolean(asg.liveCameraEnabled && !isExemptForAsg);
      const requiresSnapshot = Boolean(
        !isExemptForAsg &&
          (asg.liveCameraEnabled ? Boolean(asg.liveCameraIncludeSnapshot) : Boolean(asg.requireCamera)),
      );
      const cfg = getLiveCameraConfig();
      let liveCameraPolicyAcceptedAt: string | undefined;
      let liveCameraPolicyVersion: string | undefined;

      if (requiresLiveCamera) {
        if (body.liveCameraConsentAccepted !== true) {
          res.status(400).json({
            error: 'Em cần đọc thông báo truyền hình camera trực tiếp và xác nhận trước khi bắt đầu làm bài.',
            requireLiveCameraConsent: true,
          });
          return;
        }
        liveCameraPolicyAcceptedAt = nowIso;
        liveCameraPolicyVersion = asg.liveCameraPolicyVersion || cfg.policyVersion || 'unversioned';
      }

      const requiresCamera = requiresSnapshot;
      let cameraSnapshotMediaId: string | undefined;
      let cameraSnapshotCapturedAt: string | undefined;
      let cameraSnapshotExpiresAt: string | undefined;
      let cameraConsentAcceptedAt: string | undefined;

      if (requiresCamera) {
        if (body.cameraConsentAccepted !== true) {
          res.status(400).json({
            error: 'Em cần đọc thông báo quyền riêng tư và xác nhận đồng ý trước khi bắt đầu bài kiểm tra có giám sát camera.',
            requireCameraConsent: true,
          });
          return;
        }
        const rawDataUrl = typeof body.cameraSnapshotBase64 === 'string' ? body.cameraSnapshotBase64.trim() : '';
        if (!rawDataUrl) {
          res.status(400).json({
            error: 'Chưa nhận được ảnh xác nhận camera đầu bài. Em vui lòng kiểm tra camera và thử lại.',
            requireCameraSnapshot: true,
          });
          return;
        }
        const b64Part = rawDataUrl.includes(',') ? rawDataUrl.split(',')[1] : rawDataUrl;
        const rawBuf = Buffer.from(b64Part, 'base64');
        const cleaned = sanitizeUploadedImageMetadata(rawBuf, 2 * 1024 * 1024);
        if (!cleaned) {
          res.status(400).json({
            error: 'Ảnh xác nhận không hợp lệ hoặc vượt quá dung lượng 2MB (chỉ hỗ trợ JPEG, PNG, WEBP).',
          });
          return;
        }
        const mediaId = generateId('cam');
        const saved = await saveMediaBytes(
          req.session!.mode,
          mediaId,
          cleaned.mimeType,
          `xac-nhan.${cleaned.ext}`,
          cleaned.buffer,
          ownerKey,
        );
        if (!saved) {
          res.status(500).json({ error: 'Không thể lưu ảnh xác nhận lúc này. Vui lòng thử lại.' });
          return;
        }
        const retentionDays = Math.max(1, Math.min(365, asg.cameraRetentionDays || 30));
        cameraSnapshotMediaId = mediaId;
        cameraSnapshotCapturedAt = nowIso;
        cameraSnapshotExpiresAt = new Date(nowMs + retentionDays * 24 * 60 * 60 * 1000).toISOString();
        cameraConsentAcceptedAt = nowIso;
      }

      // Server-authoritative deadline = min(now + durationMinutes, assignment.closeAt)
      const durationDeadline = nowMs + asg.durationMinutes * 60 * 1000;
      const closeDeadline = new Date(asg.closeAt).getTime();
      const finalDeadlineMs = Math.min(durationDeadline, closeDeadline);

      const newSubId = generateId('sub');
      const stuRecord = ws.students.find((s) => s.id === sid);
      const stuClassId = stuRecord?.classId || '';
      let liveCameraRoomName: string | undefined;
      let liveCameraParticipantIdentity: string | undefined;
      if (asg.liveCameraEnabled) {
        const roomMap = asg.liveCameraRoomMap || {};
        liveCameraRoomName =
          asg.liveCameraRoomScope === 'per_class' && stuClassId && roomMap[stuClassId]
            ? roomMap[stuClassId]
            : (roomMap.default || Object.values(roomMap)[0] || deriveOpaqueRoomName(req.session!.mode, ownerKey, asg.id));
        liveCameraParticipantIdentity = deriveStudentParticipantIdentity(ownerKey, asg.id, sid, newSubId);
      }

      const sub: Submission = {
        id: newSubId,
        assignmentId: asg.id,
        examId: exam.id,
        studentId: sid,
        attemptNumber: submittedCount + 1,
        status: 'in_progress',
        startedAt: nowIso,
        deadlineAt: new Date(finalDeadlineMs).toISOString(),
        answers: {},
        flaggedQuestionIds: [],
        autoScore: 0,
        essayScore: null,
        totalScore: null,
        maxScore: exam.maxScore || 10,
        publishedToParent: false,
        cameraRequired: Boolean(requiresSnapshot || (asg.requireCamera && !asg.liveCameraEnabled)),
        cameraExempt: Boolean((asg.requireCamera || asg.liveCameraEnabled) && isExemptForAsg),
        cameraSnapshotMediaId,
        cameraSnapshotCapturedAt,
        cameraSnapshotExpiresAt,
        cameraStartRequestId: requestId || undefined,
        cameraConsentAcceptedAt,
        cameraStatus: (requiresSnapshot || (asg.requireCamera && !asg.liveCameraEnabled))
          ? (isExemptForAsg ? 'exempt' : 'active')
          : (requiresLiveCamera ? 'active' : 'legacy'),
        cameraLastHeartbeatAt: (asg.requireCamera || requiresLiveCamera) ? nowIso : undefined,
        cameraInterruptions: (asg.requireCamera || requiresLiveCamera) ? [] : undefined,
        cameraAccessLogs: asg.requireCamera ? [] : undefined,
        liveCameraRequired: Boolean(asg.liveCameraEnabled),
        liveCameraExempt: Boolean(asg.liveCameraEnabled && isExemptForAsg),
        liveCameraIncludeSnapshot: Boolean(asg.liveCameraEnabled && asg.liveCameraIncludeSnapshot),
        liveCameraPolicyVersion,
        liveCameraPolicyAcceptedAt,
        liveCameraSessionVersion: asg.liveCameraEnabled ? 1 : undefined,
        liveCameraParticipantIdentity,
        liveCameraRoomName,
        liveCameraStatus: asg.liveCameraEnabled ? (isExemptForAsg ? 'exempt' : 'connecting') : undefined,
        liveCameraLastSignalAt: asg.liveCameraEnabled ? nowIso : undefined,
      };

      ws.submissions.push(sub);
      persistIfReal(req.session!.mode);

      if (asg.liveCameraEnabled && liveCameraRoomName && liveCameraParticipantIdentity) {
        await registerLiveCameraRoom({
          roomName: liveCameraRoomName,
          mode: req.session!.mode,
          ownerKey,
          assignmentId: asg.id,
          classId: asg.liveCameraRoomScope === 'per_class' ? (stuClassId || null) : null,
          createdAt: nowIso,
        });
        await upsertLiveCameraSession({
          submissionId: sub.id,
          mode: req.session!.mode,
          ownerKey,
          assignmentId: asg.id,
          studentId: sid,
          classId: stuClassId,
          roomName: liveCameraRoomName,
          participantIdentity: liveCameraParticipantIdentity,
          status: isExemptForAsg ? 'exempt' : 'connecting',
          lastSignalAt: nowIso,
          lastErrorReason: null,
          lastErrorKind: null,
          sessionVersion: 1,
          revokedAt: isExemptForAsg ? nowIso : null,
          webhookEventTs: 0,
          policyVersion: liveCameraPolicyVersion || '',
          policyAcceptedAt: liveCameraPolicyAcceptedAt || null,
          startedAt: nowIso,
          endedAt: null,
          updatedAt: nowIso,
        });
        await appendLiveCameraLog({
          mode: req.session!.mode,
          ownerKey,
          assignmentId: asg.id,
          submissionId: sub.id,
          studentId: sid,
          actorRole: 'student',
          actorKey: sid,
          actorLabel: stuRecord?.fullName || req.session!.username,
          eventType: 'attempt_entered',
          detail: isExemptForAsg ? 'Học sinh vào bài (đã miễn trừ camera).' : 'Học sinh xác nhận thông báo và bắt đầu lượt làm.',
          retentionDays: asg.liveCameraLogRetentionDays || cfg.logRetentionDays,
        }).catch(() => {});
      }

      res.status(201).json({
        submission: sanitizeSubmissionForStudent(sub, false),
        exam: sanitizeExamForStudent(exam, false, false),
        assignment: sanitizeAssignmentForStudent(asg),
        serverTime: nowIso,
      });
    } catch (err) {
      console.error('Start assignment error:', err);
      res.status(500).json({ error: 'Không thể bắt đầu làm bài lúc này. Vui lòng thử lại.' });
    } finally {
      activeStartLocks.delete(startLockKey);
    }
  });

  // =========================================================================
  // STUDENT: LIVE CAMERA TOKEN, SIGNAL & IMMEDIATE STOP
  // =========================================================================
  app.post('/api/student/submissions/:id/live-camera/token', requireRole('student'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const sid = req.session!.studentId!;
      const sub = ws.submissions.find((s) => s.id === req.params.id && s.studentId === sid);
      if (!sub) {
        res.status(403).json({ error: 'Không tìm thấy lượt làm bài hợp lệ.' });
        return;
      }
      if (sub.status !== 'in_progress') {
        res.status(409).json({ error: 'Lượt làm bài đã kết thúc.', ended: true });
        return;
      }
      const asg = ws.assignments.find((a) => a.id === sub.assignmentId);
      if (!asg || asg.closedManually || Date.now() >= new Date(sub.deadlineAt).getTime()) {
        res.status(409).json({ error: 'Lượt làm bài đã hết giờ hoặc đợt đã đóng.', ended: true });
        return;
      }
      const isExemptForAsg = Boolean((asg.cameraExemptStudentIds || []).includes(sid));
      if (!sub.liveCameraRequired || sub.liveCameraExempt || isExemptForAsg) {
        res.status(403).json({ error: 'Lượt làm bài này không yêu cầu truyền camera trực tiếp.', exempt: true });
        return;
      }
      const cfg = getLiveCameraConfig();
      const sysCheck = evaluateLiveCameraReadiness({
        teacherKey: ownerKey,
        username: req.session!.username,
        hasAssignmentsPermission: true,
        isLocked: false,
      });
      if (!cfg.featureEnabled || !cfg.schoolApproved || !sysCheck.sfuConfigured) {
        res.status(503).json({
          error: 'Dịch vụ camera trực tiếp đang tạm tắt hoặc chưa sẵn sàng. Bài làm của em vẫn mở bình thường.',
          featureDisabled: !cfg.featureEnabled,
          serviceUnavailable: true,
        });
        return;
      }

      const sess = await getLiveCameraSession(req.session!.mode, sub.id);
      if (sess?.revokedAt || sess?.status === 'ended' || sess?.status === 'exempt') {
        res.status(403).json({ error: 'Phiên truyền camera của lượt làm này đã bị thu hồi.', revoked: true });
        return;
      }

      const roomName = sess?.roomName || sub.liveCameraRoomName;
      const identity = sess?.participantIdentity || sub.liveCameraParticipantIdentity;
      if (!roomName || !identity) {
        res.status(500).json({ error: 'Thiếu thông tin phòng truyền hình cho lượt làm này.' });
        return;
      }
      const sessionVersion = sess?.sessionVersion || sub.liveCameraSessionVersion || 1;
      const minted = mintStudentPublishToken({
        cfg,
        roomName,
        participantIdentity: identity,
        sessionVersion,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        sfuUrl: cfg.sfuUrl,
        token: minted.token,
        expiresAt: minted.expiresAt,
        participantIdentity: identity,
        sessionVersion,
        staleSignalSeconds: cfg.staleSignalSeconds,
      });
    } catch (err) {
      console.error('Student live camera token error:', err);
      res.status(500).json({ error: 'Không thể cấp vé truyền camera lúc này. Em vẫn tiếp tục làm bài bình thường.' });
    }
  });

  app.post('/api/student/submissions/:id/live-camera/signal', requireRole('student'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const sid = req.session!.studentId!;
      const sub = ws.submissions.find((s) => s.id === req.params.id && s.studentId === sid);
      if (!sub) {
        res.status(403).json({ error: 'Không tìm thấy lượt làm bài hợp lệ.' });
        return;
      }
      if (sub.status === 'submitted') {
        res.json({ ok: true, ended: true });
        return;
      }
      if (!sub.liveCameraRequired || sub.liveCameraExempt) {
        res.json({ ok: true, exempt: true });
        return;
      }

      const allowed = new Set(['connecting', 'live', 'reconnecting', 'interrupted', 'service_error', 'unknown']);
      const rawStatus = String(req.body?.status || 'unknown');
      const nextStatus: LiveCameraParticipantStatus = allowed.has(rawStatus)
        ? (rawStatus as LiveCameraParticipantStatus)
        : 'unknown';
      const allowedKinds = new Set([
        'camera_lost',
        'permission_revoked',
        'network_weak',
        'network_offline',
        'service_error',
        'tab_hidden',
        'unknown',
      ]);
      const rawKind = String(req.body?.errorKind || 'unknown');
      const errorKind: LiveCameraErrorKind = allowedKinds.has(rawKind)
        ? (rawKind as LiveCameraErrorKind)
        : 'unknown';
      const reason = String(req.body?.reason || '').trim().slice(0, 180) || null;
      const nowIso = new Date().toISOString();
      const nowMs = Date.now();
      const asg = ws.assignments.find((a) => a.id === sub.assignmentId);
      const retentionDays = asg?.liveCameraLogRetentionDays || getLiveCameraConfig().logRetentionDays;

      const prevSess = await getLiveCameraSession(req.session!.mode, sub.id);
      const prevStatus = prevSess?.status || sub.liveCameraStatus;

      const { updated } = await updateLiveCameraSessionStatus({
        mode: req.session!.mode,
        ownerKey,
        submissionId: sub.id,
        status: nextStatus,
        reason: nextStatus === 'live' ? null : reason,
        errorKind: nextStatus === 'live' ? null : errorKind,
        nowIso,
      });

      if (!updated) {
        res.json({ ok: true, ignored: true, revoked: Boolean(prevSess?.revokedAt) });
        return;
      }

      sub.liveCameraStatus = nextStatus;
      sub.liveCameraLastSignalAt = nowIso;
      if (nextStatus === 'live') sub.liveCameraLastErrorReason = undefined;
      else if (reason) sub.liveCameraLastErrorReason = reason;

      // IMPORTANT: Only genuine device camera loss locks answer saving; SFU service_error or weak network NEVER locks exam!
      sub.cameraInterruptions = Array.isArray(sub.cameraInterruptions) ? sub.cameraInterruptions : [];
      if (nextStatus === 'live') {
        sub.cameraStatus = 'active';
        sub.cameraLastHeartbeatAt = nowIso;
        for (const intr of sub.cameraInterruptions) {
          if (!intr.endedAt) {
            intr.endedAt = nowIso;
            const sMs = new Date(intr.startedAt).getTime();
            intr.durationSeconds = Number.isFinite(sMs) ? Math.max(0, Math.round((nowMs - sMs) / 1000)) : 0;
          }
        }
      } else if (nextStatus === 'interrupted' && (errorKind === 'camera_lost' || errorKind === 'permission_revoked')) {
        sub.cameraStatus = 'interrupted';
        sub.cameraLastHeartbeatAt = nowIso;
        const openIntr = sub.cameraInterruptions.find((i) => !i.endedAt);
        if (!openIntr) {
          sub.cameraInterruptions.push({
            id: generateId('cint'),
            startedAt: nowIso,
            reason: reason || 'Camera mất tín hiệu hình ảnh.',
            kind: 'camera_lost',
          });
        }
      } else if (nextStatus === 'service_error' || errorKind === 'network_weak' || errorKind === 'network_offline') {
        if (sub.cameraStatus === 'interrupted' && errorKind !== 'network_offline') {
          // Keep existing camera loss lock only if hardware camera is actually down
        } else {
          sub.cameraStatus = errorKind === 'network_offline' ? 'network_offline' : 'active';
        }
      }
      persistIfReal(req.session!.mode);

      // Audit only on meaningful transitions (no heartbeat spam!)
      if (prevStatus !== nextStatus) {
        let logType: LiveCameraLogEventType | null = null;
        let logDetail = reason || '';
        if (nextStatus === 'live') {
          logType = prevStatus === 'interrupted' || prevStatus === 'service_error' || prevStatus === 'reconnecting'
            ? 'stream_restored'
            : 'stream_started';
          logDetail = logType === 'stream_restored'
            ? 'Khôi phục truyền luồng camera trực tiếp.'
            : 'Bắt đầu truyền luồng camera trực tiếp.';
        } else if (nextStatus === 'interrupted') {
          logType = 'stream_interrupted';
          logDetail = reason || 'Tín hiệu camera bị gián đoạn.';
        } else if (nextStatus === 'service_error') {
          logType = 'service_error';
          logDetail = reason || 'Lỗi dịch vụ truyền hình — bài làm vẫn mở.';
        }
        if (logType) {
          await appendLiveCameraLog({
            mode: req.session!.mode,
            ownerKey,
            assignmentId: sub.assignmentId,
            submissionId: sub.id,
            studentId: sid,
            actorRole: 'student',
            actorKey: sid,
            actorLabel: req.session!.username,
            eventType: logType,
            detail: logDetail,
            retentionDays,
          }).catch(() => {});
        }
      }

      res.json({ ok: true, liveStatus: nextStatus, serverTime: nowIso });
    } catch (err) {
      console.error('Student live camera signal error:', err);
      res.status(500).json({ error: 'Không thể cập nhật trạng thái truyền hình.' });
    }
  });

  app.post('/api/student/submissions/:id/live-camera/stop', requireRole('student'), async (req: AuthedRequest, res) => {
    try {
      const { ownerKey, tws: ws } = getRequestTenant(req);
      const sid = req.session!.studentId!;
      const sub = ws.submissions.find((s) => s.id === req.params.id && s.studentId === sid);
      if (!sub || !sub.liveCameraRequired) {
        res.json({ ok: true });
        return;
      }
      const asg = ws.assignments.find((a) => a.id === sub.assignmentId);
      const rawReason = String(req.body?.reason || 'page_exit');
      const isPermanent = sub.status === 'submitted' || rawReason === 'submitted' || rawReason === 'timeout' || rawReason === 'teacher_closed';
      await terminateLiveCameraAttempt({
        mode: req.session!.mode,
        ownerKey,
        sub,
        reason: isPermanent ? 'Đã kết thúc lượt làm và dừng truyền camera.' : 'Học sinh tạm rời trang làm bài.',
        eventType: isPermanent ? 'stream_ended' : 'stream_interrupted',
        actorRole: 'student',
        actorKey: sid,
        actorLabel: req.session!.username,
        nextStatus: isPermanent ? 'ended' : 'interrupted',
        retentionDays: asg?.liveCameraLogRetentionDays,
      });
      persistIfReal(req.session!.mode);
      res.json({ ok: true });
    } catch {
      res.json({ ok: true });
    }
  });

  app.post('/api/student/submissions/:id/camera-heartbeat', requireRole('student'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const sid = req.session!.studentId!;
    const sub = ws.submissions.find((s) => s.id === req.params.id && s.studentId === sid);
    if (!sub) {
      res.status(403).json({ error: 'Không tìm thấy lượt làm bài hợp lệ.' });
      return;
    }
    if (sub.status === 'submitted') {
      res.json({ ok: true, ended: true });
      return;
    }
    if (!sub.cameraRequired || sub.cameraExempt) {
      res.json({ ok: true, exempt: true });
      return;
    }

    const allowedStatuses = new Set(['active', 'reconnecting', 'interrupted', 'network_offline', 'tab_hidden', 'unknown']);
    const rawStatus = String(req.body?.status || 'active');
    const nextStatus = allowedStatuses.has(rawStatus)
      ? (rawStatus as 'active' | 'reconnecting' | 'interrupted' | 'network_offline' | 'tab_hidden' | 'unknown')
      : 'unknown';
    const rawKind = String(req.body?.kind || 'camera_lost');
    const kind = ['camera_lost', 'network_offline', 'tab_hidden', 'unknown'].includes(rawKind)
      ? (rawKind as 'camera_lost' | 'network_offline' | 'tab_hidden' | 'unknown')
      : 'camera_lost';
    const reason = String(req.body?.reason || '').trim().slice(0, 180) ||
      (nextStatus === 'interrupted' ? 'Camera mất tín hiệu hình ảnh' :
        nextStatus === 'network_offline' ? 'Mất kết nối mạng' :
          nextStatus === 'tab_hidden' ? 'Trình duyệt tạm ngưng nền' : 'Đang kiểm tra tín hiệu');

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    sub.cameraInterruptions = Array.isArray(sub.cameraInterruptions) ? sub.cameraInterruptions : [];

    if (nextStatus === 'active') {
      for (const intr of sub.cameraInterruptions) {
        if (!intr.endedAt) {
          intr.endedAt = nowIso;
          const sMs = new Date(intr.startedAt).getTime();
          intr.durationSeconds = Number.isFinite(sMs) ? Math.max(0, Math.round((nowMs - sMs) / 1000)) : 0;
        }
      }
    } else if (nextStatus === 'interrupted' || nextStatus === 'network_offline' || nextStatus === 'tab_hidden') {
      const openIntr = sub.cameraInterruptions.find((intr) => !intr.endedAt);
      if (!openIntr) {
        sub.cameraInterruptions.push({
          id: generateId('cint'),
          startedAt: nowIso,
          reason,
          kind,
        });
      }
    }

    sub.cameraStatus = nextStatus;
    sub.cameraLastHeartbeatAt = nowIso;
    persistIfReal(req.session!.mode);

    res.json({
      ok: true,
      cameraStatus: sub.cameraStatus,
      interruptionCount: sub.cameraInterruptions.length,
      serverTime: nowIso,
    });
  });

  app.post('/api/student/submissions/:id/save-answer', requireRole('student'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const sid = req.session!.studentId!;
    const sub = ws.submissions.find((s) => s.id === req.params.id && s.studentId === sid);
    if (!sub) {
      res.status(403).json({ error: 'Không tìm thấy lượt làm bài hợp lệ.' });
      return;
    }
    if (sub.status === 'submitted') {
      res.status(409).json({ error: 'Bài làm đã được nộp và khóa.', alreadySubmitted: true });
      return;
    }
    const asg = ws.assignments.find((a) => a.id === sub.assignmentId);
    const exam = resolveAssignmentExam(ws, asg) || ws.exams.find((e) => e.id === sub.examId);
    const nowMs = Date.now();

    if (nowMs > new Date(sub.deadlineAt).getTime() + 3000 || asg?.closedManually) {
      const nowIso = new Date().toISOString();
      sub.status = 'submitted';
      sub.submittedAt = nowIso;
      sub.submitReason = asg?.closedManually ? 'teacher_closed' : 'timeout';
      closeActiveCameraTracking(sub, nowIso);
      if (sub.liveCameraRequired) {
        await terminateLiveCameraAttempt({
          mode: req.session!.mode,
          ownerKey,
          sub,
          reason: asg?.closedManually ? 'Đợt giao đã đóng.' : 'Hết thời gian làm bài.',
          eventType: 'stream_ended',
          actorRole: 'system',
          actorKey: 'system',
          actorLabel: 'Hệ thống',
          nextStatus: 'ended',
          retentionDays: asg?.liveCameraLogRetentionDays,
        });
      }
      if (exam) {
        const graded = gradeSubmission(exam, sub.answers, sub.essayScore, sub.essayQuestionScores);
        sub.autoScore = graded.autoScore;
        sub.totalScore = graded.totalScore;
        sub.pendingEssayGrading = graded.pendingEssayGrading;
        sub.questionScores = graded.questionScores;
      }
      persistIfReal(req.session!.mode);
      res.status(409).json({ error: 'Đã hết thời gian làm bài. Hệ thống đã tự động nộp bài.', autoSubmitted: true });
      return;
    }

    // Server-side enforcement: block saving new edits ONLY while camera hardware is genuinely interrupted
    // (NEVER lock on SFU service_error or weak network!)
    const isGenuineHardwareCameraLock =
      (sub.cameraRequired && !sub.cameraExempt && sub.cameraStatus === 'interrupted') ||
      (sub.liveCameraRequired && !sub.liveCameraExempt && sub.cameraStatus === 'interrupted' && sub.liveCameraStatus !== 'service_error');
    if (isGenuineHardwareCameraLock) {
      const allowPreLockFlush =
        req.body?.cameraPreLockFlush === true &&
        (() => {
          const openIntr = (sub.cameraInterruptions || []).find((i) => !i.endedAt);
          if (!openIntr) return false;
          return nowMs - new Date(openIntr.startedAt).getTime() <= 5000;
        })();
      if (!allowPreLockFlush) {
        res.status(423).json({
          error: 'Camera đang bị gián đoạn. Em vui lòng kết nối lại camera để tiếp tục làm bài (đáp án đã lưu vẫn được giữ nguyên).',
          cameraLocked: true,
        });
        return;
      }
    }

    if (req.body?.answers && typeof req.body.answers === 'object') {
      sub.answers = { ...sub.answers, ...req.body.answers };
    }
    if (Array.isArray(req.body?.flaggedQuestionIds)) {
      sub.flaggedQuestionIds = req.body.flaggedQuestionIds.map(String);
    }

    persistIfReal(req.session!.mode);
    res.json({ ok: true, savedAt: new Date().toISOString(), serverTime: new Date().toISOString() });
  });

  app.post('/api/student/submissions/:id/submit', requireRole('student'), async (req: AuthedRequest, res) => {
    const { ownerKey, tws: ws } = getRequestTenant(req);
    const sid = req.session!.studentId!;
    const sub = ws.submissions.find((s) => s.id === req.params.id && s.studentId === sid);
    if (!sub) {
      res.status(403).json({ error: 'Không tìm thấy lượt làm bài hợp lệ.' });
      return;
    }
    const asg = ws.assignments.find((a) => a.id === sub.assignmentId)!;
    const exam = resolveAssignmentExam(ws, asg)!;

    // Idempotent: never create duplicate submission for same attempt
    if (sub.status === 'submitted') {
      const showScore = canStudentSeeScore(asg, sub);
      const showAns = canStudentSeeAnswers(asg, sub);
      const showSol = canStudentSeeSolutions(asg, sub);
      res.json({
        alreadySubmitted: true,
        submission: sanitizeSubmissionForStudent(sub, showScore),
        canSeeScore: showScore,
        canSeeAnswers: showAns,
        canSeeSolutions: showSol,
        durationMinutes: asg.durationMinutes,
        sectionScores: showScore ? computeSectionBreakdown(exam, sub) : undefined,
        exam: showAns || showSol ? sanitizeExamForStudent(exam, showAns, showSol) : undefined,
      });
      return;
    }

    if (req.body?.answers && typeof req.body.answers === 'object') {
      sub.answers = { ...sub.answers, ...req.body.answers };
    }

    const validReasons: SubmitReason[] = ['manual', 'timeout', 'tab_switch', 'teacher_closed'];
    const reqReason = validReasons.includes(req.body?.reason) ? (req.body.reason as SubmitReason) : 'manual';
    const isPastDeadline = Date.now() > new Date(sub.deadlineAt).getTime() + 2000;
    const nowIso = new Date().toISOString();

    sub.status = 'submitted';
    sub.submittedAt = nowIso;
    sub.submitReason = isPastDeadline && reqReason === 'manual' ? 'timeout' : reqReason;
    closeActiveCameraTracking(sub, nowIso);
    if (sub.liveCameraRequired) {
      await terminateLiveCameraAttempt({
        mode: req.session!.mode,
        ownerKey,
        sub,
        reason: sub.submitReason === 'timeout'
          ? 'Hết giờ, tự động nộp bài và dừng truyền camera.'
          : sub.submitReason === 'tab_switch'
            ? 'Tự nộp do rời màn hình thi và dừng truyền camera.'
            : sub.submitReason === 'teacher_closed'
              ? 'Giáo viên đóng bài, dừng truyền camera.'
              : 'Học sinh nộp bài và dừng truyền camera.',
        eventType: 'stream_ended',
        actorRole: 'student',
        actorKey: sid,
        actorLabel: req.session!.username,
        nextStatus: 'ended',
        retentionDays: asg.liveCameraLogRetentionDays,
      });
    }

    const graded = gradeSubmission(exam, sub.answers, sub.essayScore, sub.essayQuestionScores);
    sub.autoScore = graded.autoScore;
    sub.totalScore = graded.totalScore;
    sub.pendingEssayGrading = graded.pendingEssayGrading;
    sub.questionScores = graded.questionScores;

    persistIfReal(req.session!.mode);

    const showScore = canStudentSeeScore(asg, sub);
    const showAns = canStudentSeeAnswers(asg, sub);
    const showSol = canStudentSeeSolutions(asg, sub);
    res.json({
      ok: true,
      submission: sanitizeSubmissionForStudent(sub, showScore),
      canSeeScore: showScore,
      canSeeAnswers: showAns,
      canSeeSolutions: showSol,
      durationMinutes: asg.durationMinutes,
      sectionScores: showScore ? computeSectionBreakdown(exam, sub) : undefined,
      exam: showAns || showSol ? sanitizeExamForStudent(exam, showAns, showSol) : undefined,
    });
  });

  app.get('/api/student/submissions/:id/review', requireRole('student'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const sid = req.session!.studentId!;
    const sub = ws.submissions.find((s) => s.id === req.params.id);
    if (!sub || sub.studentId !== sid) {
      res.status(403).json({ error: 'Bạn không có quyền xem bài làm này.' });
      return;
    }
    const asg = ws.assignments.find((a) => a.id === sub.assignmentId);
    const exam = resolveAssignmentExam(ws, asg);
    if (!asg || !exam) {
      res.status(404).json({ error: 'Không tìm thấy thông tin bài kiểm tra.' });
      return;
    }
    const showScore = canStudentSeeScore(asg, sub);
    const showAns = canStudentSeeAnswers(asg, sub);
    const showSol = canStudentSeeSolutions(asg, sub);
    const cls = ws.classrooms.find((c) => c.id === ws.students.find((s) => s.id === sid)?.classId);

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      submission: sanitizeSubmissionForStudent(sub, showScore),
      canSeeScore: showScore,
      canSeeAnswers: showAns,
      canSeeSolutions: showSol,
      // Strictly do NOT send exam questions/answers/solutions if teacher hasn't unlocked review!
      exam: showAns || showSol ? sanitizeExamForStudent(exam, showAns, showSol) : undefined,
      assignmentTitle: asg.title,
      examTitle: exam.title,
      category: asg.examCategory || exam.category,
      className: cls?.name || '',
      semester: deriveVnSemesterLabel(sub.submittedAt || sub.startedAt || asg.openAt),
      attemptNumber: sub.attemptNumber,
      durationMinutes: asg.durationMinutes,
      sectionScores: showScore ? computeSectionBreakdown(exam, sub) : undefined,
    });
  });

  // =========================================================================
  // PARENT ROUTES (Strictly locked to own tenant + own child's published data ONLY)
  // =========================================================================
  app.get('/api/parent/overview', requireRole('parent'), (req: AuthedRequest, res) => {
    const { tws: ws } = getRequestTenant(req);
    const ownStudentId = req.session!.studentId!;

    // Block any URL query tampering attempting to inspect another student
    if (req.query.studentId && String(req.query.studentId) !== ownStudentId) {
      res.status(403).json({ error: 'Phụ huynh chỉ được phép xem dữ liệu của chính con mình.' });
      return;
    }

    const stu = ws.students.find((s) => s.id === ownStudentId);
    if (!stu) {
      res.status(404).json({ error: 'Không tìm thấy hồ sơ học sinh liên kết.' });
      return;
    }
    const cls = ws.classrooms.find((c) => c.id === stu.classId);
    const report = ws.parentReports.find((r) => r.studentId === ownStudentId && r.published) || null;

    const assigned = ws.assignments.filter((a) => a.recipientIds.includes(ownStudentId));
    const results = assigned.map((asg) => {
      const sub = ws.submissions
        .filter((s) => s.assignmentId === asg.id && s.studentId === ownStudentId && s.status === 'submitted')
        .sort((a, b) => b.attemptNumber - a.attemptNumber)[0];

      // Parent only sees score if publishedToParent OR published report exists!
      const canSee = Boolean(sub && (sub.publishedToParent || report?.published));
      return {
        assignmentId: asg.id,
        assignmentTitle: asg.title,
        openAt: asg.openAt,
        closeAt: asg.closeAt,
        status: sub ? 'Đã nộp' : 'Chưa nộp',
        submittedAt: sub?.submittedAt || null,
        score: canSee && sub ? sub.totalScore : null,
        maxScore: sub?.maxScore || 10,
        published: canSee,
        teacherFeedback: canSee ? sub?.teacherFeedback || '' : '',
      };
    });

    const publishedScores = results.filter((r) => r.published && typeof r.score === 'number');
    const avgScore =
      publishedScores.length > 0
        ? round2(
            publishedScores.reduce((acc, r) => acc + ((r.score ?? 0) / (r.maxScore || 10)) * 10, 0) /
              publishedScores.length,
          )
        : null;

    res.json({
      student: {
        id: stu.id,
        code: stu.code,
        fullName: stu.fullName,
        className: cls?.name || '—',
        parentName: stu.parentName,
      },
      summary: {
        assignedCount: assigned.length,
        submittedCount: results.filter((r) => r.status === 'Đã nộp').length,
        missingCount: results.filter((r) => r.status === 'Chưa nộp').length,
        averageScore: avgScore,
      },
      publishedReport: report,
      results,
    });
  });

  // Explicit guard against direct ID URL tampering by parent
  app.get('/api/parent/student/:studentId', requireRole('parent'), (req: AuthedRequest, res) => {
    if (req.params.studentId !== req.session!.studentId) {
      res.status(403).json({ error: 'Truy cập bị từ chối: Phụ huynh không được phép xem hồ sơ học sinh khác.' });
      return;
    }
    res.redirect('/api/parent/overview');
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Không tìm thấy đường dẫn API.' });
  });

  return app;
}

export async function startServer(): Promise<void> {
  const app = await createApiApp();
  const isProd = process.env.NODE_ENV === 'production' || process.argv.includes('--prod');

  // =========================================================================
  // VITE MIDDLEWARE (DEV) OR STATIC DIST (PROD)
  // =========================================================================
  if (!isProd) {
    // Dynamic specifier prevents serverless file tracers from bundling vite
    const vitePkg = 'vite';
    const { createServer: createViteServer } = (await import(vitePkg)) as typeof import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HỆ THỐNG QUẢN LÝ LỚP HỌC & ÔN LUYỆN TOÁN THPT server listening on http://0.0.0.0:${PORT}`);
  });
}

function isDirectExecution(): boolean {
  if (process.env.VERCEL || !process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectExecution()) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
