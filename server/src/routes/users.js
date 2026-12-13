import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import path from 'node:path';
import { db } from '../db.js';
import { ah, parse, newId, now, badRequest, conflict, forbidden, notFound, randomToken, sha256 } from '../lib/util.js';
import { requireAuth } from '../lib/auth.js';
import { publicUser, selfUser } from '../lib/serialize.js';
import { storage } from '../lib/storage.js';
import { notify, NOTIFY_DEFAULTS } from '../lib/notify.js';
import { emitTo, rooms } from '../realtime/hub.js';
import { broadcastPresence } from '../realtime/socket.js';
import { verifyPassword } from '../lib/auth.js';
import { meResponse } from './auth.js';

const r = Router();
r.use(requireAuth);

const imageUpload = multer({
  dest: storage.tmpDir,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, /^image\/(png|jpe?g|gif|webp)$/.test(file.mimetype)),
});

export async function savePublicImage(file) {
  if (!file) throw badRequest('Envie uma imagem PNG, JPG, GIF ou WEBP de até 8 MB.');
  const key = await storage.putFile(file.path, { visibility: 'public', ext: path.extname(file.originalname).toLowerCase().slice(0, 6) });
  return storage.publicUrl(key);
}
export { imageUpload };

export const isBlockedEither = (a, b) =>
  !!db.prepare('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)').get(a, b, b, a);
export const areFriends = (a, b) =>
  !!db.prepare(`SELECT 1 FROM friendships WHERE status = 'accepted' AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?))`).get(a, b, b, a);

// ---- Profile ---------------------------------------------------------------

r.patch('/me', ah(async (req, res) => {
  const body = parse(z.object({
    display_name: z.string().trim().min(1).max(40).optional(),
    username: z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_.]+$/).optional(),
    bio: z.string().max(500).optional(),
    custom_status: z.string().max(80).optional(),
    banner_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    status: z.enum(['online', 'idle', 'dnd', 'invisible']).optional(),
    theme: z.enum(['dark', 'light']).optional(),
    privacy: z.object({
      dms: z.enum(['everyone', 'friends', 'none']).optional(),
      friend_requests: z.enum(['everyone', 'none']).optional(),
      show_online: z.boolean().optional(),
    }).optional(),
    notify_prefs: z.object(Object.fromEntries(Object.keys(NOTIFY_DEFAULTS).map((k) => [k, z.boolean().optional()]))).optional(),
  }), req.body);
  if (body.username && db.prepare('SELECT 1 FROM users WHERE username = ? AND id != ?').get(body.username, req.user.id)) {
    throw conflict('Este nome de usuário já está em uso.', 'username_taken');
  }
  const u = req.user;
  const next = {
    display_name: body.display_name ?? u.display_name,
    username: body.username ?? u.username,
    bio: body.bio ?? u.bio,
    custom_status: body.custom_status ?? u.custom_status,
    banner_color: body.banner_color !== undefined ? body.banner_color : u.banner_color,
    status: body.status ?? u.status,
    theme: body.theme ?? u.theme,
    privacy_dms: body.privacy?.dms ?? u.privacy_dms,
    privacy_friend_requests: body.privacy?.friend_requests ?? u.privacy_friend_requests,
    privacy_show_online: body.privacy?.show_online !== undefined ? (body.privacy.show_online ? 1 : 0) : u.privacy_show_online,
    notify_prefs: body.notify_prefs ? JSON.stringify({ ...JSON.parse(u.notify_prefs || '{}'), ...body.notify_prefs }) : u.notify_prefs,
    id: u.id,
  };
  db.prepare(`UPDATE users SET display_name=@display_name, username=@username, bio=@bio, custom_status=@custom_status, banner_color=@banner_color,
    status=@status, theme=@theme, privacy_dms=@privacy_dms, privacy_friend_requests=@privacy_friend_requests, privacy_show_online=@privacy_show_online,
    notify_prefs=@notify_prefs WHERE id=@id`).run(next);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id);
  broadcastPresence(fresh);
  res.json(meResponse(fresh));
}));

r.post('/me/avatar', imageUpload.single('file'), ah(async (req, res) => {
  const url = await savePublicImage(req.file);
  db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(url, req.user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  broadcastPresence(fresh);
  res.json(meResponse(fresh));
}));

r.delete('/me/avatar', ah(async (req, res) => {
  db.prepare('UPDATE users SET avatar_url = NULL WHERE id = ?').run(req.user.id);
  res.json(meResponse(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)));
}));

r.delete('/me', ah(async (req, res) => {
  const { password } = parse(z.object({ password: z.string() }), req.body);
  if (!(await verifyPassword(password, req.user.password_hash))) throw badRequest('Senha incorreta.');
  if (db.prepare('SELECT 1 FROM communities WHERE owner_id = ?').get(req.user.id)) {
    throw badRequest('Transfira ou exclua suas comunidades antes de excluir a conta.');
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id);
  res.clearCookie('dixs_session', { path: '/' });
  res.json({ ok: true });
}));

r.get('/search', ah(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const rows = db.prepare(`SELECT * FROM users WHERE is_bot = 0 AND disabled_at IS NULL AND (username LIKE ? OR display_name LIKE ?) LIMIT 20`)
    .all(`${q}%`, `${q}%`);
  res.json(rows.filter((u) => !isBlockedEither(req.user.id, u.id)).map((u) => publicUser(u)));
}));

r.get('/by-username/:username', ah(async (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE username = ? AND disabled_at IS NULL').get(req.params.username);
  if (!u) throw notFound('Usuário não encontrado.');
  res.json(profileFor(req.user.id, u));
}));

r.get('/:id', ah(async (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL').get(req.params.id);
  if (!u) throw notFound('Usuário não encontrado.');
  res.json(profileFor(req.user.id, u));
}));

function profileFor(viewerId, u) {
  const mutual = db.prepare(`SELECT c.id, c.name, c.icon_url FROM members a JOIN members b ON a.community_id = b.community_id
    JOIN communities c ON c.id = a.community_id WHERE a.user_id = ? AND b.user_id = ? LIMIT 20`).all(viewerId, u.id);
  const f = db.prepare(`SELECT * FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`).get(viewerId, u.id, u.id, viewerId);
  let relationship = 'none';
  if (f?.status === 'accepted') relationship = 'friend';
  else if (f) relationship = f.requester_id === viewerId ? 'outgoing' : 'incoming';
  if (db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(viewerId, u.id)) relationship = 'blocked';
  return { ...publicUser(u, { viewerId }), mutual_communities: mutual, relationship };
}

// ---- Friends & blocks ------------------------------------------------------

r.get('/me/relationships', ah(async (req, res) => {
  const me = req.user.id;
  const rows = db.prepare('SELECT * FROM friendships WHERE requester_id = ? OR addressee_id = ?').all(me, me);
  const userById = db.prepare('SELECT * FROM users WHERE id = ?');
  const friends = [], incoming = [], outgoing = [];
  for (const f of rows) {
    const other = userById.get(f.requester_id === me ? f.addressee_id : f.requester_id);
    if (!other) continue;
    const item = { id: f.id, user: publicUser(other), since: f.created_at };
    if (f.status === 'accepted') friends.push(item);
    else if (f.requester_id === me) outgoing.push(item);
    else incoming.push(item);
  }
  const blocked = db.prepare('SELECT u.* FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ?').all(me).map((u) => publicUser(u));
  res.json({ friends, incoming, outgoing, blocked });
}));

r.post('/me/friends', ah(async (req, res) => {
  const { username } = parse(z.object({ username: z.string().trim().min(1) }), req.body);
  const target = db.prepare('SELECT * FROM users WHERE username = ? AND is_bot = 0 AND disabled_at IS NULL').get(username.replace(/^@/, ''));
  if (!target) throw notFound('Usuário não encontrado.');
  const me = req.user.id;
  if (target.id === me) throw badRequest('Você não pode adicionar a si mesmo.');
  if (isBlockedEither(me, target.id)) throw forbidden('Não é possível enviar solicitação para este usuário.');
  const existing = db.prepare('SELECT * FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)').get(me, target.id, target.id, me);
  if (existing?.status === 'accepted') throw conflict('Vocês já são amigos.');
  if (existing && existing.requester_id === target.id) {
    db.prepare("UPDATE friendships SET status = 'accepted' WHERE id = ?").run(existing.id);
    notify(target.id, { type: 'friend_accept', title: `${req.user.display_name} aceitou seu pedido de amizade`, link: '/app' });
    emitTo(rooms.user(target.id), 'relationships:update', {});
    return res.json({ status: 'accepted' });
  }
  if (existing) throw conflict('Solicitação já enviada.');
  if (target.privacy_friend_requests === 'none') throw forbidden('Este usuário não aceita pedidos de amizade.');
  db.prepare("INSERT INTO friendships (id, requester_id, addressee_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)").run(newId(), me, target.id, now());
  notify(target.id, { type: 'friend_request', title: `${req.user.display_name} enviou um pedido de amizade`, body: `@${req.user.username}`, link: '/app?tab=pending' });
  emitTo(rooms.user(target.id), 'relationships:update', {});
  res.status(201).json({ status: 'pending' });
}));

r.post('/me/friends/:id/accept', ah(async (req, res) => {
  const f = db.prepare("SELECT * FROM friendships WHERE id = ? AND addressee_id = ? AND status = 'pending'").get(req.params.id, req.user.id);
  if (!f) throw notFound('Solicitação não encontrada.');
  db.prepare("UPDATE friendships SET status = 'accepted' WHERE id = ?").run(f.id);
  notify(f.requester_id, { type: 'friend_accept', title: `${req.user.display_name} aceitou seu pedido de amizade`, link: '/app' });
  emitTo(rooms.user(f.requester_id), 'relationships:update', {});
  res.json({ ok: true });
}));

r.delete('/me/friends/:id', ah(async (req, res) => {
  const f = db.prepare('SELECT * FROM friendships WHERE id = ? AND (requester_id = ? OR addressee_id = ?)').get(req.params.id, req.user.id, req.user.id);
  if (!f) throw notFound();
  db.prepare('DELETE FROM friendships WHERE id = ?').run(f.id);
  emitTo(rooms.user(f.requester_id === req.user.id ? f.addressee_id : f.requester_id), 'relationships:update', {});
  res.json({ ok: true });
}));

r.post('/me/blocks/:userId', ah(async (req, res) => {
  const target = db.prepare('SELECT id FROM users WHERE id = ?').get(req.params.userId);
  if (!target || target.id === req.user.id) throw badRequest('Usuário inválido.');
  db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(req.user.id, target.id, now());
  db.prepare('DELETE FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)').run(req.user.id, target.id, target.id, req.user.id);
  emitTo(rooms.user(target.id), 'relationships:update', {});
  res.json({ ok: true });
}));

r.delete('/me/blocks/:userId', ah(async (req, res) => {
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user.id, req.params.userId);
  res.json({ ok: true });
}));

// ---- Personal API tokens (developer API) ---------------------------------------

r.get('/me/api-tokens', ah(async (req, res) => {
  res.json(db.prepare('SELECT id, name, last_used_at, created_at FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id));
}));

r.post('/me/api-tokens', ah(async (req, res) => {
  if (req.authVia !== 'session') throw forbidden();
  const { name } = parse(z.object({ name: z.string().trim().min(1).max(60) }), req.body);
  const token = `dxp_${randomToken(32)}`;
  const id = newId();
  db.prepare('INSERT INTO api_tokens (id, user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(id, req.user.id, name, sha256(token), now());
  res.status(201).json({ id, name, token });
}));

r.delete('/me/api-tokens/:id', ah(async (req, res) => {
  db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
}));

// ---- Bots (developer applications) ---------------------------------------------

r.get('/me/bots', ah(async (req, res) => {
  res.json(db.prepare('SELECT * FROM users WHERE bot_owner_id = ? ORDER BY created_at DESC').all(req.user.id).map((b) => publicUser(b)));
}));

r.post('/me/bots', ah(async (req, res) => {
  if (req.authVia !== 'session') throw forbidden();
  const body = parse(z.object({ name: z.string().trim().min(2).max(32), username: z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_.]+$/) }), req.body);
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(body.username)) throw conflict('Nome de usuário em uso.');
  if (db.prepare('SELECT COUNT(*) n FROM users WHERE bot_owner_id = ?').get(req.user.id).n >= 10) throw badRequest('Limite de 10 bots por conta.');
  const token = `dxb_${randomToken(32)}`;
  const id = newId();
  db.prepare(`INSERT INTO users (id, username, display_name, is_bot, bot_owner_id, bot_token_hash, email_verified_at, created_at)
    VALUES (?, ?, ?, 1, ?, ?, ?, ?)`).run(id, body.username, body.name, req.user.id, sha256(token), now(), now());
  res.status(201).json({ bot: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)), token });
}));

r.post('/me/bots/:id/token', ah(async (req, res) => {
  const bot = db.prepare('SELECT * FROM users WHERE id = ? AND bot_owner_id = ?').get(req.params.id, req.user.id);
  if (!bot) throw notFound();
  const token = `dxb_${randomToken(32)}`;
  db.prepare('UPDATE users SET bot_token_hash = ? WHERE id = ?').run(sha256(token), bot.id);
  res.json({ token });
}));

r.delete('/me/bots/:id', ah(async (req, res) => {
  db.prepare('DELETE FROM users WHERE id = ? AND bot_owner_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
}));

export { selfUser };
export default r;
