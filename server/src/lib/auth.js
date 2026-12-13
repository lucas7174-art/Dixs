import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { config } from '../config.js';
import { newId, now, randomToken, sha256, unauthorized, forbidden } from './util.js';

export const hashPassword = (pw) => bcrypt.hash(pw, 12);
export const verifyPassword = (pw, hash) => (hash ? bcrypt.compare(pw, hash) : false);

export function createSession(userId, req) {
  const token = randomToken(32);
  db.prepare(`INSERT INTO sessions (id, user_id, token_hash, user_agent, ip, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(newId(), userId, sha256(token), (req.headers['user-agent'] || '').slice(0, 200), req.ip, now() + config.sessionDays * 864e5, now());
  return token;
}

export function setSessionCookie(res, token) {
  res.cookie(config.cookieName, token, {
    httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: config.sessionDays * 864e5, path: '/',
  });
}

const qSession = db.prepare(`SELECT s.id sid, s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`);
const qBot = db.prepare('SELECT * FROM users WHERE is_bot = 1 AND bot_token_hash = ?');
const qApiToken = db.prepare('SELECT t.id tid, u.* FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?');

/** Resolve the caller from a session cookie, a personal API token (Bearer) or a bot token (Bot). */
export function resolveAuth(cookieToken, authHeader) {
  if (authHeader) {
    const [scheme, value] = authHeader.split(' ');
    if (scheme === 'Bot' && value) {
      const bot = qBot.get(sha256(value));
      return bot ? { user: bot, via: 'bot' } : null;
    }
    if (scheme === 'Bearer' && value) {
      const row = qApiToken.get(sha256(value));
      if (!row) return null;
      db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').run(now(), row.tid);
      return { user: row, via: 'api_token' };
    }
  }
  if (cookieToken) {
    const row = qSession.get(sha256(cookieToken));
    if (!row) return null;
    if (row.expires_at < now()) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(row.sid);
      return null;
    }
    return { user: row, via: 'session', sessionId: row.sid };
  }
  return null;
}

/** Express middleware: attaches req.user when authenticated (does not reject). */
export function authOptional(req, _res, next) {
  const r = resolveAuth(req.cookies?.[config.cookieName], req.headers.authorization);
  if (r && !r.user.disabled_at) {
    req.user = r.user;
    req.authVia = r.via;
    req.sessionId = r.sessionId;
  }
  next();
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(unauthorized());
  next();
}

export function requireVerified(req, _res, next) {
  if (!req.user) return next(unauthorized());
  // Imported lazily to avoid a cycle with settings → db.
  import('./settings.js').then(({ getSetting }) => {
    if (!req.user.is_bot && !req.user.email_verified_at && getSetting('require_email_verification')) {
      return next(forbidden('Confirme seu e-mail para continuar.'));
    }
    next();
  });
}

export function requirePlatformAdmin(req, _res, next) {
  if (!req.user) return next(unauthorized());
  if (!req.user.is_platform_admin || req.authVia !== 'session') return next(forbidden());
  next();
}
