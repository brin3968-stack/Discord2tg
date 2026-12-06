import crypto from 'node:crypto';
import { store } from './store.js';
import { hashPassword, verifyPassword, sign, verify, safeEqual } from './crypto.js';

const COOKIE = 'drh_session';
const MAX_AGE = 7 * 24 * 3600 * 1000;
const failures = new Map();

export const ADMIN_USER = process.env.ADMIN_USER || 'admin';
let passHash = null;
let sessionSecret = null;

export function initAuth() {
  sessionSecret = process.env.DRH_SESSION_SECRET || store.getMeta('sessionSecret');
  if (!sessionSecret) {
    sessionSecret = crypto.randomBytes(32).toString('hex');
    store.setMeta('sessionSecret', sessionSecret);
  }
  if (process.env.ADMIN_PASS) {
    passHash = hashPassword(process.env.ADMIN_PASS);
    store.setMeta('adminPassHash', passHash);
  } else {
    passHash = store.getMeta('adminPassHash');
  }
  if (!passHash) {
    const generated = crypto.randomBytes(9).toString('base64url');
    passHash = hashPassword(generated);
    store.setMeta('adminPassHash', passHash);
    console.warn(`\n  [auth] 未设置 ADMIN_PASS，已生成初始密码：${generated}`);
    console.warn('  [auth] 请登录后立即修改，或在环境中设置 ADMIN_PASS。\n');
  }
  return { user: ADMIN_USER, generated: !process.env.ADMIN_PASS };
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function isRateLimited(req) {
  const ip = clientIp(req);
  const rec = failures.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.at > 60000) { failures.delete(ip); return false; }
  return rec.count >= 5;
}

export function login(req, res) {
  if (isRateLimited(req)) {
    return res.status(429).json({ ok: false, error: '登录失败次数过多，请 60 秒后重试' });
  }
  const { username, password } = req.body || {};
  const userOk = safeEqual(String(username || ''), ADMIN_USER);
  const passOk = verifyPassword(String(password || ''), passHash);
  if (!userOk || !passOk) {
    const ip = clientIp(req);
    const rec = failures.get(ip) || { count: 0, at: Date.now() };
    rec.count += 1;
    rec.at = Date.now();
    failures.set(ip, rec);
    store.log('warn', 'auth', `登录失败：${ip}（第 ${rec.count} 次）`);
    return res.status(401).json({ ok: false, error: '用户名或密码错误' });
  }
  failures.delete(clientIp(req));
  const token = sign({ u: ADMIN_USER, exp: Date.now() + MAX_AGE, iat: Date.now() }, sessionSecret);
  const secure = process.env.COOKIE_SECURE === 'true' || req.secure;
  res.setHeader('Set-Cookie', [
    `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(MAX_AGE / 1000)}${secure ? '; Secure' : ''}`,
  ]);
  store.log('info', 'auth', `管理员 ${ADMIN_USER} 已登录`);
  res.json({ ok: true, data: { user: ADMIN_USER, expiresAt: Date.now() + MAX_AGE } });
}

export function logout(req, res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  res.json({ ok: true });
}

export function changePassword(req, res) {
  const current = String(req.body?.current || '');
  const next = String(req.body?.next || '');
  if (!verifyPassword(current, passHash)) return res.status(401).json({ ok: false, error: '当前密码错误' });
  if (next.length < 8) return res.status(400).json({ ok: false, error: '新密码至少 8 位' });
  passHash = hashPassword(next);
  store.setMeta('adminPassHash', passHash);
  store.log('info', 'auth', '管理员密码已修改');
  res.json({ ok: true });
}

export function requireAuth(req, res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  const payload = verify(token, sessionSecret);
  if (!payload || payload.u !== ADMIN_USER) {
    return res.status(401).json({ ok: false, error: '未登录或会话已过期', code: 'UNAUTHORIZED' });
  }
  req.user = payload.u;
  next();
}

export function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    try {
      const u = new URL(origin);
      if (u.host !== req.headers.host) {
        return res.status(403).json({ ok: false, error: 'CSRF 检查失败：请求来源不匹配' });
      }
    } catch {
      return res.status(403).json({ ok: false, error: 'CSRF 检查失败：请求来源无效' });
    }
  }
  next();
}

export function publicAuthRouter(router) {
  router.post('/auth/login', login);
  router.post('/auth/logout', logout);
  router.get('/auth/me', requireAuth, (req, res) => res.json({ ok: true, data: { user: req.user } }));
  router.post('/auth/password', requireAuth, changePassword);
  return router;
}
