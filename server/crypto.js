import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const KEY_FILE = path.join(process.env.DRH_DATA_DIR || path.join(ROOT, 'data'), 'master.key');
const PREFIX = 'enc:v1:';

let cachedKey = null;

function deriveKey(secret) {
  return crypto.scryptSync(String(secret), 'discord-relay-hub/v1', 32, { N: 16384, r: 8, p: 1 });
}

export function loadMasterKey() {
  if (cachedKey) return cachedKey;
  const envKey = process.env.DRH_MASTER_KEY;
  const envPass = process.env.DRH_MASTER_PASSPHRASE;
  if (envKey) {
    const raw = /^[0-9a-fA-F]{64}$/.test(envKey)
      ? Buffer.from(envKey, 'hex')
      : Buffer.from(envKey, 'base64');
    if (raw.length !== 32) throw new Error('DRH_MASTER_KEY 必须是 32 字节（hex 64 位或 base64）');
    cachedKey = raw;
  } else if (envPass) {
    cachedKey = deriveKey(envPass);
  } else {
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true, mode: 0o700 });
    if (fs.existsSync(KEY_FILE)) {
      cachedKey = Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'base64');
    } else {
      cachedKey = crypto.randomBytes(32);
      fs.writeFileSync(KEY_FILE, cachedKey.toString('base64'), { mode: 0o600 });
      console.warn('[crypto] 已生成随机主密钥 data/master.key —— 生产环境请改用 DRH_MASTER_KEY 环境变量并妥善备份。');
    }
  }
  return cachedKey;
}

export function seal(value) {
  if (value === undefined || value === null || value === '') return value;
  const text = String(value);
  if (typeof value === 'string' && value.startsWith(PREFIX)) return value;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadMasterKey(), iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function open(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  try {
    const rest = value.slice(PREFIX.length);
    const [ivB64, tagB64, ctB64] = rest.split('.');
    if (!ivB64 || !tagB64 || !ctB64) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', loadMasterKey(), Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64url')), decipher.final()]).toString('utf8');
  } catch (err) {
    console.error('[crypto] 凭证解密失败，请确认主密钥未变更:', err.message);
    return '';
  }
}

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 });
  return `${salt}:${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  if (typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, hex] = stored.split(':');
  try {
    const actual = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(hex, 'hex');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch { return false; }
}

export function sign(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function verify(token, secret) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}

export function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
