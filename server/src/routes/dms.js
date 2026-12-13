import { Router } from 'express';
import { z } from 'zod';
import { db, tx } from '../db.js';
import { ah, parse, newId, now, badRequest, forbidden, notFound } from '../lib/util.js';
import { requireAuth, requireVerified } from '../lib/auth.js';
import { publicUser } from '../lib/serialize.js';
import { emitTo, rooms } from '../realtime/hub.js';
import { isBlockedEither, areFriends, imageUpload, savePublicImage } from './users.js';
import { createMessage } from './messages.js';

const r = Router();
r.use(requireAuth);

function dmPayload(channelId, viewerId) {
  const ch = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
  const users = db.prepare('SELECT u.* FROM channel_participants p JOIN users u ON u.id = p.user_id WHERE p.channel_id = ?').all(channelId);
  const last = db.prepare('SELECT content, author_id, created_at, deleted_at FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT 1').get(channelId);
  const read = db.prepare('SELECT last_read_at FROM read_states WHERE channel_id = ? AND user_id = ?').get(channelId, viewerId);
  return {
    id: ch.id, type: ch.type, name: ch.name, icon_url: ch.icon_url, owner_id: ch.owner_id, last_message_at: ch.last_message_at,
    participants: users.map((u) => publicUser(u, { viewerId })),
    last_message: last ? { content: last.deleted_at ? '' : last.content.slice(0, 120), author_id: last.author_id, created_at: last.created_at } : null,
    unread: !!(last && last.author_id !== viewerId && (!read || read.last_read_at < last.created_at)),
  };
}

function canDm(from, to) {
  if (to.is_bot) return false;
  if (isBlockedEither(from.id, to.id)) return false;
  if (to.privacy_dms === 'none') return areFriends(from.id, to.id);
  if (to.privacy_dms === 'friends') return areFriends(from.id, to.id);
  return true;
}

r.get('/', ah(async (req, res) => {
  const rows = db.prepare(`SELECT c.id FROM channel_participants p JOIN channels c ON c.id = p.channel_id WHERE p.user_id = ? AND c.community_id IS NULL
    ORDER BY COALESCE(c.last_message_at, c.created_at) DESC LIMIT 200`).all(req.user.id);
  res.json(rows.map((x) => dmPayload(x.id, req.user.id)));
}));

/** Open (or reuse) a 1:1 conversation. */
r.post('/', requireVerified, ah(async (req, res) => {
  const { user_id } = parse(z.object({ user_id: z.string() }), req.body);
  if (user_id === req.user.id) throw badRequest('Você não pode conversar consigo mesmo.');
  const other = db.prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL').get(user_id);
  if (!other) throw notFound('Usuário não encontrado.');
  const existing = db.prepare(`SELECT c.id FROM channels c JOIN channel_participants a ON a.channel_id = c.id AND a.user_id = ?
    JOIN channel_participants b ON b.channel_id = c.id AND b.user_id = ? WHERE c.type = 'dm'`).get(req.user.id, user_id);
  if (existing) return res.json(dmPayload(existing.id, req.user.id));
  if (!canDm(req.user, other)) throw forbidden('Este usuário não aceita mensagens diretas de você.');
  const id = newId();
  tx(() => {
    db.prepare("INSERT INTO channels (id, type, created_at) VALUES (?, 'dm', ?)").run(id, now());
    db.prepare('INSERT INTO channel_participants (channel_id, user_id, joined_at) VALUES (?, ?, ?), (?, ?, ?)').run(id, req.user.id, now(), id, user_id, now());
  })();
  emitTo(rooms.user(user_id), 'dms:update', {});
  res.status(201).json(dmPayload(id, req.user.id));
}));

/** Group conversation (up to 10 people). */
r.post('/group', requireVerified, ah(async (req, res) => {
  const body = parse(z.object({ user_ids: z.array(z.string()).min(1).max(9), name: z.string().trim().max(60).default('') }), req.body);
  const ids = [...new Set(body.user_ids)].filter((x) => x !== req.user.id);
  const users = ids.map((x) => db.prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL').get(x)).filter(Boolean);
  if (!users.length) throw badRequest('Escolha ao menos um participante.');
  for (const u of users) if (!areFriends(req.user.id, u.id)) throw forbidden(`Você só pode adicionar amigos a grupos (${u.display_name}).`);
  const id = newId();
  tx(() => {
    db.prepare("INSERT INTO channels (id, type, name, owner_id, created_at) VALUES (?, 'group_dm', ?, ?, ?)").run(id, body.name, req.user.id, now());
    for (const uid of [req.user.id, ...users.map((u) => u.id)]) db.prepare('INSERT INTO channel_participants (channel_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, uid, now());
  })();
  const ch = db.prepare('SELECT * FROM channels WHERE id = ?').get(id);
  createMessage({ channel: ch, author: req.user, content: `${req.user.display_name} criou o grupo.`, type: 'system' });
  for (const u of users) emitTo(rooms.user(u.id), 'dms:update', {});
  res.status(201).json(dmPayload(id, req.user.id));
}));

r.patch('/:id', ah(async (req, res) => {
  const ch = db.prepare("SELECT * FROM channels WHERE id = ? AND type = 'group_dm'").get(req.params.id);
  if (!ch || !db.prepare('SELECT 1 FROM channel_participants WHERE channel_id = ? AND user_id = ?').get(ch.id, req.user.id)) throw notFound();
  const { name } = parse(z.object({ name: z.string().trim().max(60) }), req.body);
  db.prepare('UPDATE channels SET name = ? WHERE id = ?').run(name, ch.id);
  for (const p of db.prepare('SELECT user_id FROM channel_participants WHERE channel_id = ?').all(ch.id)) emitTo(rooms.user(p.user_id), 'dms:update', {});
  res.json(dmPayload(ch.id, req.user.id));
}));

r.post('/:id/icon', imageUpload.single('file'), ah(async (req, res) => {
  const ch = db.prepare("SELECT * FROM channels WHERE id = ? AND type = 'group_dm'").get(req.params.id);
  if (!ch || !db.prepare('SELECT 1 FROM channel_participants WHERE channel_id = ? AND user_id = ?').get(ch.id, req.user.id)) throw notFound();
  db.prepare('UPDATE channels SET icon_url = ? WHERE id = ?').run(await savePublicImage(req.file), ch.id);
  res.json(dmPayload(ch.id, req.user.id));
}));

r.post('/:id/participants', ah(async (req, res) => {
  const ch = db.prepare("SELECT * FROM channels WHERE id = ? AND type = 'group_dm'").get(req.params.id);
  if (!ch || !db.prepare('SELECT 1 FROM channel_participants WHERE channel_id = ? AND user_id = ?').get(ch.id, req.user.id)) throw notFound();
  const { user_id } = parse(z.object({ user_id: z.string() }), req.body);
  if (!areFriends(req.user.id, user_id)) throw forbidden('Você só pode adicionar amigos.');
  if (db.prepare('SELECT COUNT(*) n FROM channel_participants WHERE channel_id = ?').get(ch.id).n >= 10) throw badRequest('Grupos têm no máximo 10 pessoas.');
  db.prepare('INSERT OR IGNORE INTO channel_participants (channel_id, user_id, joined_at) VALUES (?, ?, ?)').run(ch.id, user_id, now());
  const u = db.prepare('SELECT display_name FROM users WHERE id = ?').get(user_id);
  createMessage({ channel: ch, author: req.user, content: `${req.user.display_name} adicionou ${u.display_name}.`, type: 'system' });
  for (const p of db.prepare('SELECT user_id FROM channel_participants WHERE channel_id = ?').all(ch.id)) emitTo(rooms.user(p.user_id), 'dms:update', {});
  res.json(dmPayload(ch.id, req.user.id));
}));

/** Leave a group (or remove someone if you own it). */
r.delete('/:id/participants/:userId', ah(async (req, res) => {
  const ch = db.prepare("SELECT * FROM channels WHERE id = ? AND type = 'group_dm'").get(req.params.id);
  if (!ch || !db.prepare('SELECT 1 FROM channel_participants WHERE channel_id = ? AND user_id = ?').get(ch.id, req.user.id)) throw notFound();
  const target = req.params.userId;
  if (target !== req.user.id && ch.owner_id !== req.user.id) throw forbidden();
  db.prepare('DELETE FROM channel_participants WHERE channel_id = ? AND user_id = ?').run(ch.id, target);
  const remaining = db.prepare('SELECT user_id FROM channel_participants WHERE channel_id = ?').all(ch.id);
  if (!remaining.length) db.prepare('DELETE FROM channels WHERE id = ?').run(ch.id);
  else {
    if (ch.owner_id === target) db.prepare('UPDATE channels SET owner_id = ? WHERE id = ?').run(remaining[0].user_id, ch.id);
    const u = db.prepare('SELECT display_name FROM users WHERE id = ?').get(target);
    createMessage({ channel: ch, author: req.user, content: `${u?.display_name || 'Alguém'} saiu do grupo.`, type: 'system' });
  }
  for (const p of [...remaining, { user_id: target }]) emitTo(rooms.user(p.user_id), 'dms:update', {});
  res.json({ ok: true });
}));

export default r;
