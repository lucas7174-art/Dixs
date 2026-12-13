import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../db.js';
import { config } from '../config.js';
import { ah, parse, newId, now, randomToken, sha256, badRequest, conflict, unauthorized, forbidden } from '../lib/util.js';
import { hashPassword, verifyPassword, createSession, setSessionCookie, requireAuth } from '../lib/auth.js';
import { sendMail } from '../lib/mailer.js';
import { selfUser } from '../lib/serialize.js';
import { getSetting } from '../lib/settings.js';
import { userPlan } from '../lib/plans.js';
import { log } from '../lib/logger.js';

const r = Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas tentativas. Tente novamente em alguns minutos.' } });

const username = z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_.]+$/, 'use apenas letras, números, _ e .');
const password = z.string().min(8, 'mínimo de 8 caracteres').max(200);
const email = z.string().trim().toLowerCase().email('e-mail inválido').max(200);

async function issueEmailToken(user, type) {
  const token = randomToken(32);
  const ttl = type === 'verify' ? 48 * 3600e3 : 3600e3;
  db.prepare('UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND type = ? AND used_at IS NULL').run(now(), user.id, type);
  db.prepare('INSERT INTO email_tokens (id, user_id, type, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(newId(), user.id, type, sha256(token), now() + ttl, now());
  if (type === 'verify') {
    await sendMail({
      to: user.email, subject: 'Confirme seu e-mail no Dixs', title: `Bem-vindo(a), ${user.display_name}!`,
      body: 'Confirme seu endereço de e-mail para ativar sua conta e começar a usar o Dixs.',
      cta: { url: `${config.appUrl}/verify-email?token=${token}`, label: 'Confirmar e-mail' },
    });
  } else {
    await sendMail({
      to: user.email, subject: 'Redefinição de senha — Dixs', title: 'Redefinir sua senha',
      body: 'Recebemos uma solicitação para redefinir a senha da sua conta. O link expira em 1 hora. Se não foi você, ignore este e-mail.',
      cta: { url: `${config.appUrl}/reset-password?token=${token}`, label: 'Redefinir senha' },
    });
  }
}

function consumeToken(token, type) {
  const row = db.prepare('SELECT * FROM email_tokens WHERE token_hash = ? AND type = ?').get(sha256(token || ''), type);
  if (!row || row.used_at || row.expires_at < now()) throw badRequest('Link inválido ou expirado.', 'invalid_token');
  db.prepare('UPDATE email_tokens SET used_at = ? WHERE id = ?').run(now(), row.id);
  return row;
}

export const meResponse = (user) => ({ user: selfUser(user), plan: userPlan(user.id) });

r.post('/register', authLimiter, ah(async (req, res) => {
  if (!getSetting('registration_open')) throw forbidden('Novos cadastros estão temporariamente fechados.');
  const body = parse(z.object({ email, username, password, display_name: z.string().trim().min(1).max(40).optional() }), req.body);
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(body.email)) throw conflict('Este e-mail já está em uso.', 'email_taken');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(body.username)) throw conflict('Este nome de usuário já está em uso.', 'username_taken');
  const isAdmin = config.adminEmails.includes(body.email) || db.prepare('SELECT COUNT(*) n FROM users WHERE is_bot = 0').get().n === 0;
  const user = {
    id: newId(), email: body.email, username: body.username, display_name: body.display_name || body.username,
    password_hash: await hashPassword(body.password), is_platform_admin: isAdmin ? 1 : 0, created_at: now(),
  };
  db.prepare(`INSERT INTO users (id, email, username, display_name, password_hash, is_platform_admin, created_at)
    VALUES (@id, @email, @username, @display_name, @password_hash, @is_platform_admin, @created_at)`).run(user);
  const full = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  await issueEmailToken(full, 'verify').catch((err) => log.error('verify mail failed', { err }));
  setSessionCookie(res, createSession(user.id, req));
  log.info('user registered', { userId: user.id });
  res.status(201).json(meResponse(full));
}));

r.post('/login', authLimiter, ah(async (req, res) => {
  const body = parse(z.object({ login: z.string().trim().min(1), password: z.string().min(1) }), req.body);
  const user = db.prepare('SELECT * FROM users WHERE (email = ? OR username = ?) AND is_bot = 0').get(body.login.toLowerCase(), body.login);
  if (!user || !(await verifyPassword(body.password, user.password_hash))) throw unauthorized('E-mail/usuário ou senha incorretos.');
  if (user.disabled_at) throw forbidden('Esta conta foi suspensa. Entre em contato com o suporte.');
  setSessionCookie(res, createSession(user.id, req));
  res.json(meResponse(user));
}));

r.post('/logout', ah(async (req, res) => {
  if (req.sessionId) db.prepare('DELETE FROM sessions WHERE id = ?').run(req.sessionId);
  res.clearCookie(config.cookieName, { path: '/' });
  res.json({ ok: true });
}));

r.post('/logout-all', requireAuth, ah(async (req, res) => {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user.id);
  res.clearCookie(config.cookieName, { path: '/' });
  res.json({ ok: true });
}));

r.get('/me', ah(async (req, res) => {
  if (!req.user) return res.json({ user: null });
  res.json(meResponse(req.user));
}));

r.post('/verify-email', ah(async (req, res) => {
  const { token } = parse(z.object({ token: z.string().min(10) }), req.body);
  const row = consumeToken(token, 'verify');
  db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(now(), row.user_id);
  res.json({ ok: true });
}));

r.post('/resend-verification', requireAuth, authLimiter, ah(async (req, res) => {
  if (req.user.email_verified_at) return res.json({ ok: true, already: true });
  await issueEmailToken(req.user, 'verify');
  res.json({ ok: true });
}));

r.post('/forgot-password', authLimiter, ah(async (req, res) => {
  const body = parse(z.object({ email }), req.body);
  const user = db.prepare('SELECT * FROM users WHERE email = ? AND is_bot = 0').get(body.email);
  // Always answer the same way to avoid account enumeration.
  if (user && !user.disabled_at) await issueEmailToken(user, 'reset').catch((err) => log.error('reset mail failed', { err }));
  res.json({ ok: true });
}));

r.post('/reset-password', authLimiter, ah(async (req, res) => {
  const body = parse(z.object({ token: z.string().min(10), password }), req.body);
  const row = consumeToken(body.token, 'reset');
  db.prepare('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?')
    .run(await hashPassword(body.password), now(), row.user_id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
  res.json({ ok: true });
}));

r.post('/change-password', requireAuth, ah(async (req, res) => {
  const body = parse(z.object({ current_password: z.string(), new_password: password }), req.body);
  if (!(await verifyPassword(body.current_password, req.user.password_hash))) throw badRequest('Senha atual incorreta.');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(body.new_password), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.user.id, req.sessionId || '');
  res.json({ ok: true });
}));

r.post('/change-email', requireAuth, ah(async (req, res) => {
  const body = parse(z.object({ email, password: z.string() }), req.body);
  if (!(await verifyPassword(body.password, req.user.password_hash))) throw badRequest('Senha incorreta.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(body.email, req.user.id)) throw conflict('Este e-mail já está em uso.');
  db.prepare('UPDATE users SET email = ?, email_verified_at = NULL WHERE id = ?').run(body.email, req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  await issueEmailToken(user, 'verify');
  res.json(meResponse(user));
}));

r.get('/sessions', requireAuth, ah(async (req, res) => {
  const rows = db.prepare('SELECT id, user_agent, ip, created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json(rows.map((s) => ({ ...s, current: s.id === req.sessionId })));
}));

r.delete('/sessions/:id', requireAuth, ah(async (req, res) => {
  db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
}));

export default r;
