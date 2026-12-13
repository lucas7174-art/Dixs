import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { ah, parse, newId, now, badRequest, forbidden, notFound } from '../lib/util.js';
import { requireAuth, requireVerified } from '../lib/auth.js';
import { P, has, channelAccess } from '../lib/permissions.js';
import { publicUser } from '../lib/serialize.js';
import { notify } from '../lib/notify.js';
import { emitTo, rooms } from '../realtime/hub.js';
import { audit } from '../lib/audit.js';
import { dispatchHook } from '../lib/hooks.js';

const r = Router();
r.use(requireAuth);

const forumAccess = (channelId, userId) => {
  const a = channelAccess(channelId, userId);
  if (a.channel.type !== 'forum') throw badRequest('Este canal não é um fórum.');
  return a;
};

function postPayload(p, viewerId, full = false) {
  const author = p.author_id ? publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(p.author_id)) : null;
  const likes = db.prepare('SELECT COUNT(*) n FROM forum_likes WHERE post_id = ?').get(p.id).n;
  const comments = db.prepare('SELECT COUNT(*) n FROM forum_comments WHERE post_id = ?').get(p.id).n;
  const liked = !!db.prepare('SELECT 1 FROM forum_likes WHERE post_id = ? AND user_id = ?').get(p.id, viewerId);
  return { id: p.id, channel_id: p.channel_id, title: p.title, content: full ? p.content : p.content.slice(0, 280), tag: p.tag, pinned: !!p.pinned, locked: !!p.locked,
    author, likes, liked, comment_count: comments, edited_at: p.edited_at, last_activity_at: p.last_activity_at, created_at: p.created_at };
}

const touch = (channel) => emitTo(rooms.channel(channel.id), 'forum:update', { channel_id: channel.id });

r.get('/channels/:id/posts', ah(async (req, res) => {
  const { channel } = forumAccess(req.params.id, req.user.id);
  const sort = req.query.sort === 'top' ? '(SELECT COUNT(*) FROM forum_likes l WHERE l.post_id = p.id) DESC' : req.query.sort === 'new' ? 'p.created_at DESC' : 'p.last_activity_at DESC';
  const params = [channel.id];
  let where = 'p.channel_id = ?';
  if (req.query.tag) { where += ' AND p.tag = ?'; params.push(String(req.query.tag)); }
  if (req.query.q) { where += ' AND (p.title LIKE ? OR p.content LIKE ?)'; params.push(`%${req.query.q}%`, `%${req.query.q}%`); }
  const rows = db.prepare(`SELECT p.* FROM forum_posts p WHERE ${where} ORDER BY p.pinned DESC, ${sort} LIMIT 100`).all(...params);
  res.json(rows.map((p) => postPayload(p, req.user.id)));
}));

r.post('/channels/:id/posts', requireVerified, ah(async (req, res) => {
  const { channel, perms } = forumAccess(req.params.id, req.user.id);
  if (!has(perms, P.CREATE_POSTS) || !has(perms, P.SEND_MESSAGES)) throw forbidden('Você não pode publicar neste fórum.');
  const body = parse(z.object({ title: z.string().trim().min(3).max(150), content: z.string().trim().min(1).max(10000), tag: z.string().max(24).nullable().optional() }), req.body);
  const tags = JSON.parse(channel.forum_tags || '[]');
  if (body.tag && !tags.includes(body.tag)) throw badRequest('Categoria inválida para este fórum.');
  const id = newId();
  db.prepare('INSERT INTO forum_posts (id, channel_id, author_id, title, content, tag, last_activity_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, channel.id, req.user.id, body.title, body.content, body.tag || null, now(), now());
  touch(channel);
  if (!channel.is_private) dispatchHook(channel.community_id, 'forum.post_created', { id, title: body.title, channel: { id: channel.id, name: channel.name } });
  res.status(201).json(postPayload(db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(id), req.user.id, true));
}));

const loadPost = (postId, userId) => {
  const p = db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(postId);
  if (!p) throw notFound('Publicação não encontrada.');
  const access = forumAccess(p.channel_id, userId);
  return { p, ...access };
};

r.get('/posts/:pid', ah(async (req, res) => {
  const { p } = loadPost(req.params.pid, req.user.id);
  const comments = db.prepare('SELECT * FROM forum_comments WHERE post_id = ? ORDER BY created_at').all(p.id);
  const cache = new Map();
  const u = (id) => { if (!id) return null; if (!cache.has(id)) cache.set(id, publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id))); return cache.get(id); };
  res.json({ ...postPayload(p, req.user.id, true), comments: comments.map((c) => ({ id: c.id, content: c.content, created_at: c.created_at, author: u(c.author_id) })) });
}));

r.patch('/posts/:pid', ah(async (req, res) => {
  const { p, perms, channel } = loadPost(req.params.pid, req.user.id);
  const body = parse(z.object({ title: z.string().trim().min(3).max(150).optional(), content: z.string().trim().min(1).max(10000).optional(), tag: z.string().max(24).nullable().optional(), pinned: z.boolean().optional(), locked: z.boolean().optional() }), req.body);
  const mod = has(perms, P.MANAGE_MESSAGES);
  if ((body.pinned !== undefined || body.locked !== undefined) && !mod) throw forbidden();
  if ((body.title || body.content || body.tag !== undefined) && p.author_id !== req.user.id) throw forbidden('Apenas o autor pode editar a publicação.');
  db.prepare('UPDATE forum_posts SET title = ?, content = ?, tag = ?, pinned = ?, locked = ?, edited_at = ? WHERE id = ?').run(
    body.title ?? p.title, body.content ?? p.content, body.tag !== undefined ? body.tag : p.tag,
    body.pinned !== undefined ? (body.pinned ? 1 : 0) : p.pinned, body.locked !== undefined ? (body.locked ? 1 : 0) : p.locked,
    body.title || body.content ? now() : p.edited_at, p.id);
  touch(channel);
  res.json(postPayload(db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(p.id), req.user.id, true));
}));

r.delete('/posts/:pid', ah(async (req, res) => {
  const { p, perms, channel } = loadPost(req.params.pid, req.user.id);
  if (p.author_id !== req.user.id && !has(perms, P.MANAGE_MESSAGES)) throw forbidden();
  db.prepare('DELETE FROM forum_posts WHERE id = ?').run(p.id);
  if (p.author_id !== req.user.id) audit(channel.community_id, req.user.id, 'forum.post_delete', 'forum_post', p.id, { title: p.title });
  touch(channel);
  res.json({ ok: true });
}));

r.post('/posts/:pid/comments', requireVerified, ah(async (req, res) => {
  const { p, perms, channel } = loadPost(req.params.pid, req.user.id);
  if (!has(perms, P.SEND_MESSAGES)) throw forbidden();
  if (p.locked && !has(perms, P.MANAGE_MESSAGES)) throw forbidden('Esta discussão está trancada.');
  const { content } = parse(z.object({ content: z.string().trim().min(1).max(4000) }), req.body);
  const id = newId();
  db.prepare('INSERT INTO forum_comments (id, post_id, author_id, content, created_at) VALUES (?, ?, ?, ?, ?)').run(id, p.id, req.user.id, content, now());
  db.prepare('UPDATE forum_posts SET last_activity_at = ? WHERE id = ?').run(now(), p.id);
  if (p.author_id && p.author_id !== req.user.id) {
    notify(p.author_id, { type: 'mention', title: `${req.user.display_name} comentou em "${p.title.slice(0, 60)}"`, body: content.slice(0, 140), link: `/app/c/${channel.community_id}/${channel.id}?post=${p.id}`, communityId: channel.community_id });
  }
  touch(channel);
  emitTo(rooms.channel(channel.id), 'forum:comment', { post_id: p.id });
  res.status(201).json({ id, content, created_at: now(), author: publicUser(req.user) });
}));

r.delete('/posts/:pid/comments/:cid', ah(async (req, res) => {
  const { p, perms, channel } = loadPost(req.params.pid, req.user.id);
  const c = db.prepare('SELECT * FROM forum_comments WHERE id = ? AND post_id = ?').get(req.params.cid, p.id);
  if (!c) throw notFound();
  if (c.author_id !== req.user.id && !has(perms, P.MANAGE_MESSAGES)) throw forbidden();
  db.prepare('DELETE FROM forum_comments WHERE id = ?').run(c.id);
  emitTo(rooms.channel(channel.id), 'forum:comment', { post_id: p.id });
  res.json({ ok: true });
}));

r.put('/posts/:pid/like', ah(async (req, res) => {
  const { p, perms } = loadPost(req.params.pid, req.user.id);
  if (!has(perms, P.ADD_REACTIONS)) throw forbidden();
  db.prepare('INSERT OR IGNORE INTO forum_likes (post_id, user_id) VALUES (?, ?)').run(p.id, req.user.id);
  res.json(postPayload(p, req.user.id));
}));

r.delete('/posts/:pid/like', ah(async (req, res) => {
  const { p } = loadPost(req.params.pid, req.user.id);
  db.prepare('DELETE FROM forum_likes WHERE post_id = ? AND user_id = ?').run(p.id, req.user.id);
  res.json(postPayload(p, req.user.id));
}));

export default r;
