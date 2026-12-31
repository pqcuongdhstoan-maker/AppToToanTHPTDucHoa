import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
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

export interface EncryptedPin {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

let cachedPinVaultKey: Buffer | null = null;

function resolvePinVaultKey(): Buffer {
  if (cachedPinVaultKey) return cachedPinVaultKey;
  const envSeed =
    process.env.PIN_VAULT_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.TEACHER_ADMIN_PASSCODE?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    '';
  if (envSeed) {
    cachedPinVaultKey = crypto.createHash('sha256').update(`apptotoan-pin-vault:v1:${envSeed}`).digest();
    return cachedPinVaultKey;
  }

  // Local disk key fallback (stored outside real-store.json inside gitignored data directory)
  const useTmpRoot = Boolean(process.env.VERCEL && !process.env.DATA_DIR?.trim());
  const dataRoot = process.env.DATA_DIR?.trim()
    ? path.resolve(process.env.DATA_DIR.trim())
    : useTmpRoot
      ? path.join(os.tmpdir(), 'apptotoan-data')
      : path.resolve(process.cwd(), 'data');
  const keyFile = path.join(dataRoot, '.pin-vault.key');
  try {
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        cachedPinVaultKey = Buffer.from(hex, 'hex');
        return cachedPinVaultKey;
      }
    }
    fs.mkdirSync(dataRoot, { recursive: true });
    const freshKey = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, freshKey.toString('hex'), { mode: 0o600 });
    cachedPinVaultKey = freshKey;
    return cachedPinVaultKey;
  } catch {
    cachedPinVaultKey = crypto.createHash('sha256').update(`apptotoan-pin-vault:ephemeral:${SESSION_SECRET}`).digest();
    return cachedPinVaultKey;
  }
}

export function encryptPinForTeacher(pin: string): EncryptedPin {
  const key = resolvePinVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(pin), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: enc.toString('base64'),
  };
}

export function decryptPinForTeacher(stored?: EncryptedPin | null): string | null {
  if (!stored || stored.v !== 1 || !stored.iv || !stored.tag || !stored.data) return null;
  try {
    const key = resolvePinVaultKey();
    const iv = Buffer.from(stored.iv, 'base64');
    const tag = Buffer.from(stored.tag, 'base64');
    const data = Buffer.from(stored.data, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(data), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}

export interface EncryptedSecret {
  v: 1;
  iv: string;
  tag: string;
  data: string;
}

let cachedAiVaultKey: Buffer | null = null;

function resolveAiVaultKey(): Buffer {
  if (cachedAiVaultKey) return cachedAiVaultKey;
  const envSeed =
    process.env.AI_KEY_VAULT_SECRET?.trim() ||
    process.env.PIN_VAULT_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.TEACHER_ADMIN_PASSCODE?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    '';
  if (envSeed) {
    cachedAiVaultKey = crypto.createHash('sha256').update(`apptotoan-ai-key-vault:v1:${envSeed}`).digest();
    return cachedAiVaultKey;
  }

  const useTmpRoot = Boolean(process.env.VERCEL && !process.env.DATA_DIR?.trim());
  const dataRoot = process.env.DATA_DIR?.trim()
    ? path.resolve(process.env.DATA_DIR.trim())
    : useTmpRoot
      ? path.join(os.tmpdir(), 'apptotoan-data')
      : path.resolve(process.cwd(), 'data');
  const keyFile = path.join(dataRoot, '.ai-vault.key');
  try {
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        cachedAiVaultKey = Buffer.from(hex, 'hex');
        return cachedAiVaultKey;
      }
    }
    fs.mkdirSync(dataRoot, { recursive: true });
    const freshKey = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, freshKey.toString('hex'), { mode: 0o600 });
    cachedAiVaultKey = freshKey;
    return cachedAiVaultKey;
  } catch {
    cachedAiVaultKey = crypto.createHash('sha256').update(`apptotoan-ai-key-vault:ephemeral:${SESSION_SECRET}`).digest();
    return cachedAiVaultKey;
  }
}

export function encryptSecretForTeacher(plaintext: string): EncryptedSecret {
  const key = resolveAiVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: enc.toString('base64'),
  };
}

export function decryptSecretForTeacher(stored?: EncryptedSecret | null): string | null {
  if (!stored || stored.v !== 1 || !stored.iv || !stored.tag || !stored.data) return null;
  try {
    const key = resolveAiVaultKey();
    const iv = Buffer.from(stored.iv, 'base64');
    const tag = Buffer.from(stored.tag, 'base64');
    const data = Buffer.from(stored.data, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(data), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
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
  tv?: number; // tokenVersion for invalidating old student tokens after password change/reset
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
