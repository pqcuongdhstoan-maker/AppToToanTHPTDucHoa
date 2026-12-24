import crypto from 'crypto';
import path from 'path';

const RAW_SESSION_SECRET = process.env.SESSION_SECRET?.trim() || '';
const IS_PRODUCTION = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

if (IS_PRODUCTION && !RAW_SESSION_SECRET) {
  console.warn(
    '[WARN] SESSION_SECRET chưa được cấu hình. Đang dùng khóa tạm thời — phiên đăng nhập sẽ hết hạn khi máy chủ khởi động lại hoặc chuyển instance.',
  );
}

// Ephemeral fallback session key if SESSION_SECRET is not set in environment.
const SESSION_SECRET = RAW_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function hasConfiguredSessionSecret(): boolean {
  return Boolean(RAW_SESSION_SECRET);
}

export interface PasswordHash {
  salt: string;
  hash: string;
}

export function hashSecret(secret: string): PasswordHash {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(secret, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifySecret(secret: string, stored?: PasswordHash | null): boolean {
  if (!stored || !stored.salt || !stored.hash) return false;
  try {
    const derived = crypto.scryptSync(secret, stored.salt, 64);
    const expected = Buffer.from(stored.hash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function generatePin(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += crypto.randomInt(0, 10).toString();
  }
  return out;
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export interface TokenPayload {
  sid: string;
  role: 'teacher' | 'student' | 'parent';
  mode: 'demo' | 'real';
  username: string;
  ownerKey?: string;
  teacherId?: string;
  isAdmin?: boolean;
  studentId?: string;
  exp: number;
}

const revokedSessionIds = new Set<string>();

export function signSessionToken(payload: Omit<TokenPayload, 'sid' | 'exp'>, ttlMs = 12 * 60 * 60 * 1000): { token: string; sid: string } {
  const sid = crypto.randomBytes(16).toString('hex');
  const full: TokenPayload = {
    ...payload,
    sid,
    exp: Date.now() + ttlMs,
  };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return { token: `${body}.${sig}`, sid };
}

export function verifySessionToken(token: string): TokenPayload | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    if (revokedSessionIds.has(parsed.sid)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  const payload = verifySessionToken(token);
  if (payload?.sid) {
    revokedSessionIds.add(payload.sid);
  }
}

// Brute-force login rate limiter: max 5 failed attempts per 5 minutes per key
interface RateRecord {
  count: number;
  resetAt: number;
}
const loginAttempts = new Map<string, RateRecord>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 5 * 60 * 1000;

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const rec = loginAttempts.get(key);
  if (!rec || now > rec.resetAt) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (rec.count >= MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((rec.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordFailedLogin(key: string): void {
  const now = Date.now();
  const rec = loginAttempts.get(key);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    rec.count += 1;
    loginAttempts.set(key, rec);
  }
}

export function clearFailedLogin(key: string): void {
  loginAttempts.delete(key);
}

export function removeDiacritics(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function safeResolvePdfPath(baseDir: string, fileId: string): string | null {
  if (!/^[a-zA-Z0-9_-]{3,80}$/.test(fileId)) {
    return null;
  }
  const normalizedBase = path.resolve(baseDir);
  const target = path.resolve(normalizedBase, `${fileId}.pdf`);
  if (!target.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return target;
}
