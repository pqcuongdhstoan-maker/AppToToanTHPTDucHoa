import crypto from 'crypto';
import type { LiveCameraReadiness } from '../src/types.ts';

export interface LiveCameraServerConfig {
  featureEnabled: boolean;
  schoolApproved: boolean;
  policyVersion: string;
  sfuUrl: string;
  apiKey: string;
  apiSecret: string;
  allowHttpLocalhost: boolean;
  turnConfigured: boolean;
  webhookEnabled: boolean;
  allowedTeachersRaw: string;
  logRetentionDays: number;
  tokenTtlSeconds: number;
  staleSignalSeconds: number;
  maxGridTiles: number;
}

function parseBoolEnv(raw: string | undefined): boolean {
  const s = String(raw ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function getLiveCameraConfig(): LiveCameraServerConfig {
  const featureEnabled = parseBoolEnv(process.env.LIVE_CAMERA_ENABLED);
  const schoolApproved = parseBoolEnv(process.env.LIVE_CAMERA_SCHOOL_APPROVED);
  const policyVersion = String(process.env.LIVE_CAMERA_POLICY_VERSION ?? '').trim().slice(0, 80);
  const sfuUrl = String(process.env.LIVE_CAMERA_SFU_URL ?? '').trim().replace(/\/+$/, '');
  const apiKey = String(process.env.LIVE_CAMERA_API_KEY ?? '').trim();
  const apiSecret = String(process.env.LIVE_CAMERA_API_SECRET ?? '').trim();
  const allowHttpLocalhost = parseBoolEnv(process.env.LIVE_CAMERA_ALLOW_HTTP_LOCALHOST);
  const turnConfigured = parseBoolEnv(process.env.LIVE_CAMERA_TURN_CONFIGURED);
  const webhookDisabled = parseBoolEnv(process.env.LIVE_CAMERA_WEBHOOK_DISABLED);
  const allowedTeachersRaw = String(process.env.LIVE_CAMERA_ALLOWED_TEACHERS ?? '').trim();
  const logRetentionDays = clampInt(process.env.LIVE_CAMERA_LOG_RETENTION_DAYS, 30, 1, 365);
  const tokenTtlSeconds = clampInt(process.env.LIVE_CAMERA_TOKEN_TTL_SECONDS, 300, 60, 600);
  const staleSignalSeconds = clampInt(process.env.LIVE_CAMERA_STALE_SIGNAL_SECONDS, 45, 15, 180);

  return {
    featureEnabled,
    schoolApproved,
    policyVersion,
    sfuUrl,
    apiKey,
    apiSecret,
    allowHttpLocalhost,
    turnConfigured,
    webhookEnabled: !webhookDisabled && Boolean(apiKey && apiSecret),
    allowedTeachersRaw,
    logRetentionDays,
    tokenTtlSeconds,
    staleSignalSeconds,
    maxGridTiles: 16,
  };
}

function isLocalhostHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

export function validateSfuUrl(
  rawUrl: string,
  allowHttpLocalhost: boolean,
): { valid: boolean; reason?: string; normalized?: string; isInsecureLocal?: boolean } {
  if (!rawUrl) {
    return { valid: false, reason: 'Chưa cấu hình biến LIVE_CAMERA_SFU_URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'LIVE_CAMERA_SFU_URL không đúng định dạng URL WebSocket (wss://...).' };
  }
  if (parsed.protocol === 'wss:') {
    if (parsed.username || parsed.password) {
      return { valid: false, reason: 'LIVE_CAMERA_SFU_URL không được chứa thông tin đăng nhập.' };
    }
    return { valid: true, normalized: parsed.toString().replace(/\/+$/, ''), isInsecureLocal: false };
  }
  if (parsed.protocol === 'ws:') {
    if (allowHttpLocalhost && isLocalhostHost(parsed.hostname)) {
      return { valid: true, normalized: parsed.toString().replace(/\/+$/, ''), isInsecureLocal: true };
    }
    return {
      valid: false,
      reason: 'Máy chủ SFU phải dùng wss:// (mã hóa TLS). Chỉ cho phép ws://localhost khi bật thử nghiệm cục bộ.',
    };
  }
  return { valid: false, reason: 'Giao thức SFU phải là wss:// (tương thích LiveKit).' };
}

export function isTeacherAllowedForLiveCamera(
  cfg: LiveCameraServerConfig,
  teacherKey: string,
  username: string,
): boolean {
  if (!cfg.allowedTeachersRaw) return true;
  const allow = cfg.allowedTeachersRaw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (allow.length === 0) return true;
  return allow.includes(teacherKey.toLowerCase()) || allow.includes(username.toLowerCase());
}

export function evaluateLiveCameraReadiness(opts: {
  teacherKey: string;
  username: string;
  hasAssignmentsPermission: boolean;
  isLocked: boolean;
}): LiveCameraReadiness {
  const cfg = getLiveCameraConfig();
  const sfuCheck = validateSfuUrl(cfg.sfuUrl, cfg.allowHttpLocalhost);
  const hasCreds = Boolean(cfg.apiKey && cfg.apiSecret && cfg.apiSecret.length >= 16);
  const sfuConfigured = Boolean(cfg.sfuUrl && hasCreds && sfuCheck.valid);
  const policyConfigured = Boolean(cfg.policyVersion);
  const teacherAuthorized =
    opts.hasAssignmentsPermission &&
    !opts.isLocked &&
    isTeacherAllowedForLiveCamera(cfg, opts.teacherKey, opts.username);

  const reasons: string[] = [];
  const guidance: string[] = [];

  if (!cfg.featureEnabled) {
    reasons.push('Tính năng camera trực tiếp đang TẮT ở máy chủ (LIVE_CAMERA_ENABLED ≠ true).');
    guidance.push('Chỉ bật LIVE_CAMERA_ENABLED=true sau khi đã triển khai SFU, kiểm thử cô lập và được nhà trường phê duyệt.');
  }
  if (!cfg.schoolApproved) {
    reasons.push('Chưa xác nhận hoàn tất phê duyệt và thủ tục dữ liệu cá nhân của nhà trường (LIVE_CAMERA_SCHOOL_APPROVED ≠ true).');
    guidance.push('Hoàn tất thông báo, căn cứ xử lý và phê duyệt của Ban giám hiệu trước khi đặt LIVE_CAMERA_SCHOOL_APPROVED=true.');
  }
  if (!policyConfigured) {
    reasons.push('Chưa thiết lập phiên bản chính sách quyền riêng tư cho truyền hình trực tiếp (LIVE_CAMERA_POLICY_VERSION).');
    guidance.push('Thiết lập LIVE_CAMERA_POLICY_VERSION (ví dụ: 2026-duc-hoa-v1) để gắn vào bản xác nhận của từng lượt thi.');
  }
  if (!cfg.sfuUrl) {
    reasons.push('Chưa cấu hình máy chủ chuyển tiếp video WebRTC SFU (LIVE_CAMERA_SFU_URL).');
    guidance.push('Triển khai máy chủ LiveKit (hoặc dịch vụ tương thích đã được duyệt) và điền URL wss://... vào LIVE_CAMERA_SFU_URL.');
  } else if (!sfuCheck.valid && sfuCheck.reason) {
    reasons.push(sfuCheck.reason);
    guidance.push('Cấu hình chứng chỉ TLS hợp lệ (wss://) cho máy chủ SFU hoặc bật LIVE_CAMERA_ALLOW_HTTP_LOCALHOST=true khi thử cục bộ.');
  }
  if (!hasCreds) {
    reasons.push('Thiếu khóa ký vé SFU ở máy chủ (LIVE_CAMERA_API_KEY / LIVE_CAMERA_API_SECRET tối thiểu 16 ký tự).');
    guidance.push('Đặt LIVE_CAMERA_API_KEY và LIVE_CAMERA_API_SECRET ở biến môi trường máy chủ (tuyệt đối không đưa vào mã nguồn hay trình duyệt).');
  }
  if (!teacherAuthorized) {
    if (!opts.hasAssignmentsPermission || opts.isLocked) {
      reasons.push('Tài khoản giáo viên chưa có quyền Giao bài hoặc đang bị tạm khóa.');
      guidance.push('Liên hệ quản trị viên kiểm tra quyền Giao bài & Chấm bài của tài khoản.');
    } else {
      reasons.push('Tài khoản giáo viên chưa nằm trong danh sách được phép giao bài có camera trực tiếp.');
      guidance.push('Quản trị viên cập nhật biến LIVE_CAMERA_ALLOWED_TEACHERS hoặc phân quyền trước khi sử dụng.');
    }
  }
  if (sfuConfigured && !cfg.turnConfigured) {
    guidance.push('Khuyến nghị cấu hình thêm TURN (coturn hoặc TURN tích hợp) để học sinh mạng trường/4G hạn chế vẫn kết nối ổn định.');
  }

  const ready =
    cfg.featureEnabled &&
    cfg.schoolApproved &&
    policyConfigured &&
    sfuConfigured &&
    teacherAuthorized;

  return {
    featureEnabled: cfg.featureEnabled,
    schoolApproved: cfg.schoolApproved,
    policyConfigured,
    policyVersion: cfg.policyVersion,
    sfuConfigured,
    sfuOriginValid: sfuCheck.valid,
    turnConfigured: cfg.turnConfigured,
    webhookConfigured: cfg.webhookEnabled,
    teacherAuthorized,
    requiresHttps: !sfuCheck.isInsecureLocal,
    ready,
    reasons,
    guidance,
    logRetentionDays: cfg.logRetentionDays,
    maxGridTiles: cfg.maxGridTiles,
    transportType: sfuConfigured ? 'livekit_sfu' : 'none',
    tokenTtlSeconds: cfg.tokenTtlSeconds,
  };
}

function getOpaqueDerivationKey(): string {
  return (
    process.env.LIVE_CAMERA_API_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    'fallback-local-opaque-key'
  );
}

/**
 * Generates an opaque, tenant+assignment (+optional class) isolated room name.
 * Never embeds teacher name, class name, student name, or PIN.
 */
export function deriveOpaqueRoomName(
  mode: 'demo' | 'real',
  ownerKey: string,
  assignmentId: string,
  classId?: string,
): string {
  const key = getOpaqueDerivationKey();
  const modeTag = mode === 'demo' ? 'd' : 'r';
  const tenantHash = crypto.createHmac('sha256', key).update(`tenant:${mode}:${ownerKey}`).digest('hex').slice(0, 10);
  const asgHash = crypto.createHmac('sha256', key).update(`asg:${mode}:${ownerKey}:${assignmentId}`).digest('hex').slice(0, 12);
  if (classId) {
    const clsHash = crypto.createHmac('sha256', key).update(`cls:${mode}:${ownerKey}:${assignmentId}:${classId}`).digest('hex').slice(0, 8);
    return `lc_${modeTag}_${tenantHash}_${asgHash}_${clsHash}`;
  }
  return `lc_${modeTag}_${tenantHash}_${asgHash}`;
}

/**
 * Generates an opaque technical participant identity (never contains real name, student code, username, or PIN).
 */
export function deriveStudentParticipantIdentity(
  ownerKey: string,
  assignmentId: string,
  studentId: string,
  submissionId: string,
): string {
  const key = getOpaqueDerivationKey();
  const digest = crypto
    .createHmac('sha256', key)
    .update(`stu:${ownerKey}:${assignmentId}:${studentId}:${submissionId}`)
    .digest('hex')
    .slice(0, 20);
  return `stu_${digest}`;
}

export function deriveTeacherParticipantIdentity(
  ownerKey: string,
  assignmentId: string,
  teacherKey: string,
  sessionSid: string,
): string {
  const key = getOpaqueDerivationKey();
  const digest = crypto
    .createHmac('sha256', key)
    .update(`tch:${ownerKey}:${assignmentId}:${teacherKey}:${sessionSid}`)
    .digest('hex')
    .slice(0, 20);
  return `tch_${digest}`;
}

function base64UrlJson(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function signHs256Jwt(payload: Record<string, unknown>, apiSecret: string): string {
  const headerB64 = base64UrlJson({ alg: 'HS256', typ: 'JWT' });
  const payloadB64 = base64UrlJson(payload);
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = crypto.createHmac('sha256', apiSecret).update(signingInput).digest('base64url');
  return `${signingInput}.${sigB64}`;
}

export interface LiveKitVideoGrant {
  roomJoin?: boolean;
  roomCreate?: boolean;
  roomList?: boolean;
  roomRecord?: boolean;
  roomAdmin?: boolean;
  room?: string;
  canPublish?: boolean;
  canPublishSources?: Array<'camera' | 'microphone' | 'screen_share' | 'screen_share_audio'>;
  canSubscribe?: boolean;
  canPublishData?: boolean;
  canUpdateOwnMetadata?: boolean;
  hidden?: boolean;
  recorder?: boolean;
}

export function mintLiveKitToken(opts: {
  apiKey: string;
  apiSecret: string;
  identity: string;
  ttlSeconds: number;
  metadata?: Record<string, unknown>;
  videoGrant: LiveKitVideoGrant;
}): { token: string; jti: string; expiresAt: string } {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(600, Math.round(opts.ttlSeconds)));
  const expSec = nowSec + ttl;
  const jti = `lk_${crypto.randomBytes(12).toString('hex')}`;

  const payload: Record<string, unknown> = {
    iss: opts.apiKey,
    sub: opts.identity,
    jti,
    nbf: nowSec - 5,
    iat: nowSec,
    exp: expSec,
    // Intentionally leave real `name` empty in SFU token — PII stays strictly inside our authorized app API!
    name: '',
    metadata: opts.metadata ? JSON.stringify(opts.metadata) : undefined,
    video: opts.videoGrant,
  };

  return {
    token: signHs256Jwt(payload, opts.apiSecret),
    jti,
    expiresAt: new Date(expSec * 1000).toISOString(),
  };
}

/**
 * Least-privilege token for a STUDENT publishing ONLY their own camera track.
 * - Cannot subscribe to any other participant
 * - Cannot publish microphone, screen share, or arbitrary data
 * - Cannot administer room or record
 */
export function mintStudentPublishToken(opts: {
  cfg: LiveCameraServerConfig;
  roomName: string;
  participantIdentity: string;
  sessionVersion: number;
}): { token: string; jti: string; expiresAt: string } {
  return mintLiveKitToken({
    apiKey: opts.cfg.apiKey,
    apiSecret: opts.cfg.apiSecret,
    identity: opts.participantIdentity,
    ttlSeconds: opts.cfg.tokenTtlSeconds,
    metadata: { r: 'p', sv: opts.sessionVersion },
    videoGrant: {
      roomJoin: true,
      room: opts.roomName,
      canPublish: true,
      canPublishSources: ['camera'],
      canSubscribe: false,
      canPublishData: false,
      canUpdateOwnMetadata: false,
      roomAdmin: false,
      roomCreate: false,
      roomList: false,
      roomRecord: false,
      hidden: false,
      recorder: false,
    },
  });
}

/**
 * Least-privilege token for the ASSIGNED TEACHER subscribing to student video tracks ONLY.
 * - Cannot publish video, audio, screen share, or data
 * - Cannot administer room or record
 * - Transparent viewer (`hidden: false`, no stealth viewing mode)
 */
export function mintTeacherViewToken(opts: {
  cfg: LiveCameraServerConfig;
  roomName: string;
  participantIdentity: string;
  viewSessionVersion: number;
}): { token: string; jti: string; expiresAt: string } {
  return mintLiveKitToken({
    apiKey: opts.cfg.apiKey,
    apiSecret: opts.cfg.apiSecret,
    identity: opts.participantIdentity,
    ttlSeconds: opts.cfg.tokenTtlSeconds,
    metadata: { r: 'v', sv: opts.viewSessionVersion },
    videoGrant: {
      roomJoin: true,
      room: opts.roomName,
      canPublish: false,
      canPublishSources: [],
      canSubscribe: true,
      canPublishData: false,
      canUpdateOwnMetadata: false,
      roomAdmin: false,
      roomCreate: false,
      roomList: false,
      roomRecord: false,
      hidden: false,
      recorder: false,
    },
  });
}

function deriveHttpRoomServiceBase(wsUrl: string): string | null {
  try {
    const parsed = new URL(wsUrl);
    if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
    else if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
    else return null;
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function callLiveKitRoomService<T = any>(
  cfg: LiveCameraServerConfig,
  method: 'RemoveParticipant' | 'DeleteRoom' | 'ListParticipants',
  body: Record<string, unknown>,
  roomForGrant?: string,
  timeoutMs = 5000,
): Promise<{ ok: boolean; status?: number; data?: T; error?: string }> {
  const sfuCheck = validateSfuUrl(cfg.sfuUrl, cfg.allowHttpLocalhost);
  if (!sfuCheck.valid || !cfg.apiKey || !cfg.apiSecret) {
    return { ok: false, error: 'SFU not configured' };
  }
  const base = deriveHttpRoomServiceBase(sfuCheck.normalized!);
  if (!base) return { ok: false, error: 'Invalid SFU HTTP origin' };

  const adminToken = mintLiveKitToken({
    apiKey: cfg.apiKey,
    apiSecret: cfg.apiSecret,
    identity: 'srv_control',
    ttlSeconds: 60,
    videoGrant: {
      roomAdmin: Boolean(roomForGrant),
      roomCreate: true,
      roomList: true,
      room: roomForGrant,
      roomRecord: false,
      recorder: false,
    },
  }).token;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${base}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      return { ok: false, status: resp.status, error: `SFU responded ${resp.status}` };
    }
    const text = await resp.text();
    const data = text ? (JSON.parse(text) as T) : ({} as T);
    return { ok: true, status: resp.status, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'SFU request failed' };
  } finally {
    clearTimeout(timer);
  }
}

export async function removeLiveKitParticipant(
  roomName: string,
  identity: string,
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const cfg = getLiveCameraConfig();
  if (!cfg.sfuUrl || !cfg.apiKey || !cfg.apiSecret || !roomName || !identity) {
    return { ok: false, error: 'Skipped: SFU not configured or missing identifiers' };
  }
  const res = await callLiveKitRoomService(cfg, 'RemoveParticipant', { room: roomName, identity }, roomName);
  // 404 means participant/room already gone — treat as successfully disconnected
  if (!res.ok && res.status === 404) {
    return { ok: true, status: 404 };
  }
  return res;
}

export async function deleteLiveKitRoom(
  roomName: string,
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const cfg = getLiveCameraConfig();
  if (!cfg.sfuUrl || !cfg.apiKey || !cfg.apiSecret || !roomName) {
    return { ok: false, error: 'Skipped: SFU not configured' };
  }
  const res = await callLiveKitRoomService(cfg, 'DeleteRoom', { room: roomName }, roomName);
  if (!res.ok && res.status === 404) {
    return { ok: true, status: 404 };
  }
  return res;
}

export interface LiveKitWebhookEvent {
  id?: string;
  event?: string;
  createdAt?: number | string;
  room?: {
    name?: string;
    sid?: string;
  };
  participant?: {
    identity?: string;
    metadata?: string;
    state?: string;
  };
  track?: {
    sid?: string;
    type?: string;
    source?: string;
    muted?: boolean;
  };
}

/**
 * Verifies a LiveKit webhook request:
 * 1. HS256 JWT signature matches LIVE_CAMERA_API_SECRET
 * 2. `iss` matches LIVE_CAMERA_API_KEY
 * 3. `exp` / `nbf` valid (with 10s skew tolerance)
 * 4. `sha256` claim (base64) matches SHA-256 hash of exact raw request body
 */
export function verifyLiveKitWebhook(
  rawBody: Buffer,
  authHeader: string | undefined,
): { ok: true; event: LiveKitWebhookEvent } | { ok: false; reason: string } {
  const cfg = getLiveCameraConfig();
  if (!cfg.apiKey || !cfg.apiSecret) {
    return { ok: false, reason: 'Webhook credentials not configured' };
  }
  const header = String(authHeader ?? '').trim();
  const jwt = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : header;
  const parts = jwt.split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'Malformed webhook Authorization JWT' };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let jwtHeader: { alg?: string };
  let claims: Record<string, unknown>;
  try {
    jwtHeader = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'Invalid webhook JWT encoding' };
  }
  if (jwtHeader.alg !== 'HS256') {
    return { ok: false, reason: 'Unsupported webhook JWT alg' };
  }
  const expectedSig = crypto.createHmac('sha256', cfg.apiSecret).update(`${headerB64}.${payloadB64}`).digest('base64url');
  const sigBuf = Buffer.from(sigB64);
  const expSigBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expSigBuf.length || !crypto.timingSafeEqual(sigBuf, expSigBuf)) {
    return { ok: false, reason: 'Invalid webhook JWT signature' };
  }
  if (String(claims.iss ?? '') !== cfg.apiKey) {
    return { ok: false, reason: 'Webhook issuer mismatch' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof claims.nbf === 'number' && nowSec + 10 < claims.nbf) {
    return { ok: false, reason: 'Webhook JWT not yet valid' };
  }
  if (typeof claims.exp === 'number' && nowSec - 10 > claims.exp) {
    return { ok: false, reason: 'Webhook JWT expired' };
  }
  const claimedHash = String(claims.sha256 ?? '');
  if (!claimedHash) {
    return { ok: false, reason: 'Missing sha256 claim in webhook JWT' };
  }
  const actualHash = crypto.createHash('sha256').update(rawBody).digest('base64');
  const cBuf = Buffer.from(claimedHash);
  const aBuf = Buffer.from(actualHash);
  if (cBuf.length !== aBuf.length || !crypto.timingSafeEqual(cBuf, aBuf)) {
    return { ok: false, reason: 'Webhook body digest mismatch' };
  }

  try {
    const event = JSON.parse(rawBody.toString('utf8')) as LiveKitWebhookEvent;
    return { ok: true, event };
  } catch {
    return { ok: false, reason: 'Invalid webhook JSON body' };
  }
}

export function normalizeWebhookEventTimeMs(createdAt: number | string | undefined): number {
  const n = Number(createdAt);
  if (!Number.isFinite(n) || n <= 0) return Date.now();
  // LiveKit sends unix seconds in `createdAt`; handle milliseconds defensively
  return n > 1e12 ? Math.round(n) : Math.round(n * 1000);
}

/**
 * Checks whether an assignment has live camera strictly configured and authorized for the calling teacher.
 */
export function isTeacherAuthorizedForLiveCameraAssignment(opts: {
  assignment: {
    liveCameraEnabled?: boolean;
    liveCameraAssignedTeacherKey?: string;
  };
  callerOwnerKey: string;
  callerTeacherKey: string;
  assignmentOwnerKey: string;
}): boolean {
  if (!opts.assignment.liveCameraEnabled) return false;
  if (opts.callerOwnerKey !== opts.assignmentOwnerKey) return false;
  if (!opts.assignment.liveCameraAssignedTeacherKey) {
    return false;
  }
  return opts.assignment.liveCameraAssignedTeacherKey === opts.callerTeacherKey;
}
