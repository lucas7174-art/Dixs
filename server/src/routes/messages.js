import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { db, tx } from '../db.js';
import { ah, parse, newId, now, badRequest, forbidden, notFound, planLimit, sha256, HttpError } from '../lib/util.js';
import { requireAuth, requireVerified } from '../lib/auth.js';
import { P, has, channelAccess, memberContext, channelPermissions } from '../lib/permissions.js';
import { serializeMessage, publicUser } from '../lib/serialize.js';
import { communityPlan, userPlan } from '../lib/plans.js';
import { storage } from '../lib/storage.js';
import { notify } from '../lib/notify.js';
import { getSetting } from '../lib/settings.js';
import { emitTo, rooms, getIo } from '../realtime/hub.js';
import { dispatchHook } from '../lib/hooks.js';
import { audit } from '../lib/audit.js';
import { isBlockedEither } from './users.js';

const r = Router();

const upload = multer({ dest: storage.tmpDir, limits: { fileSize: 200 * 1024 * 1024, files: 10 } });
const cleanupFiles = (files = []) => files.forEach((f) => fs.promises.unlink(f.path).catch(() => {}));

const qMsg = db.prepare('SELECT * FROM messages WHERE id = ? AND channel_id = ?');

/** Emit an event to everyone allowed to see a channel. */
export async function emitChannel(channel, event, payload) {
  if (!channel.community_id) {
    for (const p of db.prepare('SELECT user_id FROM channel_participants WHERE channel_id = ?').all(channel.id)) emitTo(rooms.user(p.user_id), event, payload);
    return;
  }
  const hasOverwrites = channel.is_private || db.prepare('SELECT 1 FROM channel_overwrites WHERE channel_id = ? LIMIT 1').get(channel.id);
  const io = getIo();
  if (!io) return;
  if (!hasOverwrites) { io.to(rooms.channel(channel.id)).emit(event, payload); return; }
  const sockets = await io.in(rooms.channel(channel.id)).fetchSockets();
  const cache = new Map();
  for (const s of sockets) {
    const uid = s.data.userId;
    if (!cache.has(uid)) cache.set(uid, has(channelPermissions(channel, memberContext(channel.community_id, uid)), P.VIEW_CHANNEL));
    if (cache.get(uid)) s.emit(event, payload); else s.leave(rooms.channel(channel.id));
  }
}

function channelLink(channel) {
  return channel.community_id ? `/app/c/${channel.community_id}/${channel.id}` : `/app/dm/${channel.id}`;
}

/**
 * Create a message — shared by REST, bots and webhooks. Handles mentions, notifications,
 * real-time fan-out and outgoing hooks.
 */
export function createMessage({ channel, author, content, replyToId = null, attachments = [], type = 'default', webhook = null, perms = 0 }) {
  const id = newId();
  const created = now();
  let mentionEveryone = 0;
  const mentioned = new Set();
  if (type === 'default' && content) {
    if (/(^|\s)@(everyone|todos)\b/i.test(content) && channel.community_id && has(perms, P.MENTION_EVERYONE)) mentionEveryone = 1;
    for (const m of content.matchAll(/(?:^|[^\w])@([a-zA-Z0-9_.]{3,32})/g)) {
      const u = db.prepare('SELECT id FROM users WHERE username = ?').get(m[1]);
      if (u && u.id !== author?.id) mentioned.add(u.id);
    }
  }
  if (replyToId && !db.prepare('SELECT 1 FROM messages WHERE id = ? AND channel_id = ?').get(replyToId, channel.id)) replyToId = null;
  // Users only get a mention if they can actually see the channel.
  const canSee = (uid) => {
    if (!channel.community_id) return !!db.prepare('SELECT 1 FROM channel_participants WHERE channel_id = ? AND user_id = ?').get(channel.id, uid);
    return has(channelPermissions(channel, memberContext(channel.community_id, uid)), P.VIEW_CHANNEL);
  };
  const validMentions = [...mentioned].filter(canSee);
  tx(() => {
    db.prepare(`INSERT INTO messages (id, channel_id, author_id, webhook_id, webhook_name, type, content, reply_to_id, mention_everyone, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, channel.id, author?.id || null, webhook?.id || null, webhook?.name || null, type, content, replyToId, mentionEveryone, created);
    for (const uid of validMentions) db.prepare('INSERT OR IGNORE INTO message_mentions (message_id, user_id) VALUES (?, ?)').run(id, uid);
    for (const a of attachments) db.prepare('UPDATE attachments SET message_id = ? WHERE id = ?').run(id, a.id);
    db.prepare('UPDATE channels SET last_message_at = ? WHERE id = ?').run(created, channel.id);
    if (author) db.prepare(`INSERT INTO read_states (channel_id, user_id, last_read_at) VALUES (?, ?, ?) ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`).run(channel.id, author.id, created);
  })();
  const msg = serializeMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(id));
  emitChannel(channel, 'message:new', { ...msg, community_id: channel.community_id });

  const authorName = author?.display_name || webhook?.name || 'Alguém';
  const preview = content.slice(0, 140) || (attachments.length ? '📎 Anexo' : '');
  const community = channel.community_id ? db.prepare('SELECT name FROM communities WHERE id = ?').get(channel.community_id) : null;
  if (!channel.community_id) {
    for (const p of db.prepare('SELECT user_id FROM channel_participants WHERE channel_id = ? AND user_id != ?').all(channel.id, author?.id || '')) {
      if (author && isBlockedEither(author.id, p.user_id)) continue;
      notify(p.user_id, { type: 'dm', title: channel.type === 'group_dm' ? `${authorName} em ${channel.name || 'grupo'}` : authorName, body: preview, link: channelLink(channel), data: { channel_id: channel.id } });
    }
  } else {
    for (const uid of validMentions) {
      notify(uid, { type: 'mention', title: `${authorName} mencionou você em #${channel.name}`, body: preview, link: `${channelLink(channel)}?m=${id}`, data: { channel_id: channel.id, message_id: id, community: community?.name }, communityId: channel.community_id });
    }
    if (mentionEveryone) {
      const members = db.prepare('SELECT user_id FROM members WHERE community_id = ? AND user_id != ? LIMIT 5000').all(channel.community_id, author?.id || '');
      for (const m of members) {
        if (validMentions.includes(m.user_id) || !canSee(m.user_id)) continue;
        notify(m.user_id, { type: 'mention', title: `@todos em #${channel.name} (${community?.name})`, body: `${authorName}: ${preview}`, link: `${channelLink(channel)}?m=${id}`, communityId: channel.community_id });
      }
    }
    if (!channel.is_private) emitTo(rooms.community(channel.community_id), 'channel:activity', { community_id: channel.community_id, channel_id: channel.id, at: created });
    if (!channel.is_private) dispatchHook(channel.community_id, 'message.created', { channel: { id: channel.id, name: channel.name }, message: msg });
  }
  return msg;
}

r.use(requireAuth);

// ---- Channel info ------------------------------------------------------------
r.get('/channels/:id', ah(async (req, res) => {
  const { channel, perms } = channelAccess(req.params.id, req.user.id);
  const out = { id: channel.id, community_id: channel.community_id, type: channel.type, name: channel.name, topic: channel.topic, is_private: !!channel.is_private, slowmode_seconds: channel.slowmode_seconds, forum_tags: JSON.parse(channel.forum_tags || '[]'), perms };
  if (!channel.community_id) {
    const users = db.prepare('SELECT u.* FROM channel_participants p JOIN users u ON u.id = p.user_id WHERE p.channel_id = ?').all(channel.id);
    out.participants = users.map((u) => publicUser(u, { viewerId: req.user.id }));
    out.owner_id = channel.owner_id;
    out.icon_url = channel.icon_url;
  }
  res.json(out);
}));

// ---- History -------------------------------------------------------------------
r.get('/channels/:id/messages', ah(async (req, res) => {
  const { channel } = channelAccess(req.params.id, req.user.id);
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  let rows;
  if (req.query.around) {
    const pivot = db.prepare('SELECT created_at FROM messages WHERE id = ? AND channel_id = ?').get(req.query.around, channel.id);
    if (!pivot) throw notFound('Mensagem não encontrada.');
    const before = db.prepare('SELECT * FROM messages WHERE channel_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?').all(channel.id, pivot.created_at, Math.floor(limit / 2)).reverse();
    const after = db.prepare('SELECT * FROM messages WHERE channel_id = ? AND created_at >= ? ORDER BY created_at ASC LIMIT ?').all(channel.id, pivot.created_at, Math.ceil(limit / 2));
    rows = [...before, ...after];
  } else if (req.query.after) {
    rows = db.prepare('SELECT * FROM messages WHERE channel_id = ? AND created_at > ? ORDER BY created_at ASC LIMIT ?').all(channel.id, Number(req.query.after), limit);
  } else {
    const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
    rows = db.prepare('SELECT * FROM messages WHERE channel_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT ?').all(channel.id, before, limit).reverse();
  }
  const cache = new Map();
  res.json(rows.filter((m) => !m.deleted_at || db.prepare('SELECT 1 FROM messages WHERE reply_to_id = ? LIMIT 1').get(m.id)).map((m) => serializeMessage(m, { userCache: cache })));
}));

// ---- Send ------------------------------------------------------------------------
r.post('/channels/:id/messages', requireVerified, upload.array('files', 10), ah(async (req, res) => {
  const files = req.files || [];
  try {
    const { channel, perms, ctx } = channelAccess(req.params.id, req.user.id);
    if (channel.type === 'forum') throw badRequest('Use as publicações do fórum neste canal.');
    if (!has(perms, P.SEND_MESSAGES)) {
      if (ctx?.member?.muted_until > now()) throw forbidden('Você está silenciado(a) nesta comunidade.');
      throw forbidden('Você não pode enviar mensagens neste canal.');
    }
    const maxLen = getSetting('max_message_length');
    const body = parse(z.object({ content: z.string().max(maxLen, `máximo de ${maxLen} caracteres`).default(''), reply_to_id: z.string().optional().nullable() }), req.body);
    const content = body.content.trim();
    if (!content && !files.length) throw badRequest('Mensagem vazia.');

    if (!channel.community_id && channel.type === 'dm') {
      const other = db.prepare('SELECT user_id FROM channel_participants WHERE channel_id = ? AND user_id != ?').get(channel.id, req.user.id);
      if (other && isBlockedEither(req.user.id, other.user_id)) throw forbidden('Não é possível enviar mensagens para este usuário.');
    }
    if (channel.slowmode_seconds && !has(perms, P.MANAGE_MESSAGES)) {
      const last = db.prepare('SELECT created_at FROM messages WHERE channel_id = ? AND author_id = ? ORDER BY created_at DESC LIMIT 1').get(channel.id, req.user.id);
      const wait = last ? channel.slowmode_seconds * 1000 - (now() - last.created_at) : 0;
      if (wait > 0) throw new HttpError(429, `Modo lento: aguarde ${Math.ceil(wait / 1000)}s.`, 'slowmode');
    }

    const attachments = [];
    if (files.length) {
      if (!has(perms, P.ATTACH_FILES)) throw forbidden('Você não pode anexar arquivos aqui.');
      const plan = channel.community_id ? communityPlan(channel.community_id) : userPlan(req.user.id);
      const maxBytes = plan.limits.max_upload_mb * 1024 * 1024;
      const tooBig = files.find((f) => f.size > maxBytes);
      if (tooBig) throw planLimit(`"${tooBig.originalname}" excede ${plan.limits.max_upload_mb} MB permitidos no plano ${plan.name}.`);
      const incoming = files.reduce((s, f) => s + f.size, 0);
      const used = channel.community_id
        ? db.prepare('SELECT COALESCE(SUM(size),0) s FROM attachments WHERE community_id = ?').get(channel.community_id).s
        : db.prepare('SELECT COALESCE(SUM(size),0) s FROM attachments WHERE uploader_id = ? AND community_id IS NULL').get(req.user.id).s;
      if (used + incoming > plan.limits.storage_mb * 1024 * 1024) throw planLimit(`Armazenamento do plano ${plan.name} esgotado (${plan.limits.storage_mb} MB).`);
      for (const f of files) {
        const key = await storage.putFile(f.path, { visibility: 'private', ext: path.extname(f.originalname).toLowerCase().slice(0, 10) });
        const a = { id: newId(), uploader_id: req.user.id, community_id: channel.community_id, filename: f.originalname.slice(0, 200), mime: f.mimetype || 'application/octet-stream', size: f.size, storage_key: key, created_at: now() };
        db.prepare(`INSERT INTO attachments (id, uploader_id, community_id, filename, mime, size, storage_key, created_at) VALUES (@id, @uploader_id, @community_id, @filename, @mime, @size, @storage_key, @created_at)`).run(a);
        attachments.push(a);
      }
      if (channel.community_id) db.prepare('UPDATE communities SET storage_used = storage_used + ? WHERE id = ?').run(incoming, channel.community_id);
    }
    const msg = createMessage({ channel, author: req.user, content, replyToId: body.reply_to_id, attachments, perms });
    res.status(201).json(msg);
  } catch (err) {
    cleanupFiles(files.filter((f) => fs.existsSync(f.path)));
    throw err;
  }
}));

// ---- Edit / delete ---------------------------------------------------------------
r.patch('/channels/:id/messages/:mid', ah(async (req, res) => {
  const { channel } = channelAccess(req.params.id, req.user.id);
  const m = qMsg.get(req.params.mid, channel.id);
  if (!m || m.deleted_at) throw notFound('Mensagem não encontrada.');
  if (m.author_id !== req.user.id) throw forbidden('Você só pode editar suas próprias mensagens.');
  const { content } = parse(z.object({ content: z.string().trim().min(1).max(getSetting('max_message_length')) }), req.body);
  db.prepare('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?').run(content, now(), m.id);
  const msg = serializeMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id));
  emitChannel(channel, 'message:update', msg);
  res.json(msg);
}));

r.delete('/channels/:id/messages/:mid', ah(async (req, res) => {
  const { channel, perms } = channelAccess(req.params.id, req.user.id);
  const m = qMsg.get(req.params.mid, channel.id);
  if (!m || m.deleted_at) throw notFound('Mensagem não encontrada.');
  const own = m.author_id === req.user.id;
  if (!own && !has(perms, P.MANAGE_MESSAGES)) throw forbidden();
  db.prepare("UPDATE messages SET deleted_at = ?, content = '', pinned_at = NULL WHERE id = ?").run(now(), m.id);
  for (const a of db.prepare('SELECT * FROM attachments WHERE message_id = ?').all(m.id)) {
    await storage.remove(a.storage_key);
    if (a.community_id) db.prepare('UPDATE communities SET storage_used = MAX(0, storage_used - ?) WHERE id = ?').run(a.size, a.community_id);
  }
  db.prepare('DELETE FROM attachments WHERE message_id = ?').run(m.id);
  db.prepare('DELETE FROM reactions WHERE message_id = ?').run(m.id);
  if (!own && channel.community_id) audit(channel.community_id, req.user.id, 'message.delete', 'message', m.id, { author_id: m.author_id, channel: channel.name });
  emitChannel(channel, 'message:delete', { id: m.id, channel_id: channel.id });
  res.json({ ok: true });
}));

// ---- Reactions -------------------------------------------------------------------
const emojiOk = (e) => typeof e === 'string' && e.length > 0 && e.length <= 32;

r.put('/channels/:id/messages/:mid/reactions/:emoji', ah(async (req, res) => {
  const { channel, perms } = channelAccess(req.params.id, req.user.id);
  if (!has(perms, P.ADD_REACTIONS)) throw forbidden();
  const emoji = decodeURIComponent(req.params.emoji);
  if (!emojiOk(emoji)) throw badRequest('Emoji inválido.');
  const m = qMsg.get(req.params.mid, channel.id);
  if (!m || m.deleted_at) throw notFound();
  const distinct = db.prepare('SELECT COUNT(DISTINCT emoji) n FROM reactions WHERE message_id = ?').get(m.id).n;
  if (distinct >= 20 && !db.prepare('SELECT 1 FROM reactions WHERE message_id = ? AND emoji = ?').get(m.id, emoji)) throw badRequest('Limite de reações atingido.');
  db.prepare('INSERT OR IGNORE INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(m.id, req.user.id, emoji, now());
  const msg = serializeMessage(m);
  emitChannel(channel, 'message:reactions', { id: m.id, channel_id: channel.id, reactions: msg.reactions });
  res.json({ ok: true });
}));

r.delete('/channels/:id/messages/:mid/reactions/:emoji', ah(async (req, res) => {
  const { channel } = channelAccess(req.params.id, req.user.id);
  const m = qMsg.get(req.params.mid, channel.id);
  if (!m) throw notFound();
  db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(m.id, req.user.id, decodeURIComponent(req.params.emoji));
  const msg = serializeMessage(m);
  emitChannel(channel, 'message:reactions', { id: m.id, channel_id: channel.id, reactions: msg.reactions });
  res.json({ ok: true });
}));

// ---- Pins ------------------------------------------------------------------------
r.get('/channels/:id/pins', ah(async (req, res) => {
  const { channel } = channelAccess(req.params.id, req.user.id);
  const rows = db.prepare('SELECT * FROM messages WHERE channel_id = ? AND pinned_at IS NOT NULL AND deleted_at IS NULL ORDER BY pinned_at DESC').all(channel.id);
  res.json(rows.map((m) => serializeMessage(m)));
}));

r.put('/channels/:id/pins/:mid', ah(async (req, res) => {
  const { channel, perms } = channelAccess(req.params.id, req.user.id);
  if (!has(perms, P.PIN_MESSAGES) && !has(perms, P.MANAGE_MESSAGES)) throw forbidden();
  const m = qMsg.get(req.params.mid, channel.id);
  if (!m || m.deleted_at) throw notFound();
  if (db.prepare('SELECT COUNT(*) n FROM messages WHERE channel_id = ? AND pinned_at IS NOT NULL').get(channel.id).n >= 50) throw badRequest('Limite de 50 mensagens fixadas.');
  db.prepare('UPDATE messages SET pinned_at = ?, pinned_by = ? WHERE id = ?').run(now(), req.user.id, m.id);
  if (channel.community_id) audit(channel.community_id, req.user.id, 'message.pin', 'message', m.id);
  emitChannel(channel, 'message:update', serializeMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id)));
  res.json({ ok: true });
}));

r.delete('/channels/:id/pins/:mid', ah(async (req, res) => {
  const { channel, perms } = channelAccess(req.params.id, req.user.id);
  if (!has(perms, P.PIN_MESSAGES) && !has(perms, P.MANAGE_MESSAGES)) throw forbidden();
  const m = qMsg.get(req.params.mid, channel.id);
  if (!m) throw notFound();
  db.prepare('UPDATE messages SET pinned_at = NULL, pinned_by = NULL WHERE id = ?').run(m.id);
  emitChannel(channel, 'message:update', serializeMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id)));
  res.json({ ok: true });
}));

// ---- Read state --------------------------------------------------------------------
r.post('/channels/:id/ack', ah(async (req, res) => {
  const { channel } = channelAccess(req.params.id, req.user.id);
  db.prepare(`INSERT INTO read_states (channel_id, user_id, last_read_at) VALUES (?, ?, ?) ON CONFLICT(channel_id, user_id) DO UPDATE SET last_read_at = excluded.last_read_at`).run(channel.id, req.user.id, now());
  res.json({ ok: true });
}));

r.get('/read-states', ah(async (req, res) => {
  res.json(db.prepare('SELECT channel_id, last_read_at FROM read_states WHERE user_id = ?').all(req.user.id));
}));

// ---- Search ------------------------------------------------------------------------
r.get('/search/messages', ah(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const ftsQuery = q.split(/\s+/).filter(Boolean).map((t) => `"${t.replace(/"/g, '')}"*`).join(' ');
  let channelIds;
  if (req.query.channel_id) {
    channelIds = [channelAccess(String(req.query.channel_id), req.user.id).channel.id];
  } else if (req.query.community_id) {
    const ctx = memberContext(String(req.query.community_id), req.user.id);
    if (!ctx?.member) throw notFound();
    channelIds = db.prepare('SELECT * FROM channels WHERE community_id = ?').all(ctx.community.id).filter((c) => has(channelPermissions(c, ctx), P.VIEW_CHANNEL)).map((c) => c.id);
  } else {
    channelIds = db.prepare('SELECT channel_id FROM channel_participants WHERE user_id = ?').all(req.user.id).map((x) => x.channel_id);
  }
  if (!channelIds.length) return res.json([]);
  const ph = channelIds.map(() => '?').join(',');
  let extra = '';
  const params = [ftsQuery, ...channelIds];
  if (req.query.author) { extra += ' AND m.author_id = (SELECT id FROM users WHERE username = ?)'; params.push(String(req.query.author).replace(/^@/, '')); }
  const rows = db.prepare(`SELECT m.* FROM messages_fts f JOIN messages m ON m.rowid = f.rowid
    WHERE messages_fts MATCH ? AND m.channel_id IN (${ph}) AND m.deleted_at IS NULL ${extra} ORDER BY m.created_at DESC LIMIT 50`).all(...params);
  const chNames = new Map(db.prepare(`SELECT id, name FROM channels WHERE id IN (${ph})`).all(...channelIds).map((c) => [c.id, c.name]));
  res.json(rows.map((m) => ({ ...serializeMessage(m, { withReply: false }), channel_name: chNames.get(m.channel_id) })));
}));

// ---- Reports ------------------------------------------------------------------------
r.post('/reports', ah(async (req, res) => {
  const body = parse(z.object({
    target_type: z.enum(['message', 'user', 'community', 'forum_post']), target_id: z.string(),
    reason: z.enum(['spam', 'harassment', 'hate', 'violence', 'nsfw', 'illegal', 'impersonation', 'other']), details: z.string().max(1000).default(''),
    channel_id: z.string().optional(),
  }), req.body);
  let communityId = null, snapshot = {};
  if (body.target_type === 'message') {
    if (!body.channel_id) throw badRequest('channel_id é obrigatório.');
    const { channel } = channelAccess(body.channel_id, req.user.id);
    const m = qMsg.get(body.target_id, channel.id);
    if (!m) throw notFound();
    communityId = channel.community_id;
    const author = db.prepare('SELECT id, username, display_name FROM users WHERE id = ?').get(m.author_id);
    snapshot = { content: m.content, author, channel: { id: channel.id, name: channel.name }, created_at: m.created_at };
  } else if (body.target_type === 'user') {
    const u = db.prepare('SELECT id, username, display_name, bio FROM users WHERE id = ?').get(body.target_id);
    if (!u) throw notFound();
    snapshot = u;
  } else if (body.target_type === 'community') {
    const c = db.prepare('SELECT id, name, description FROM communities WHERE id = ?').get(body.target_id);
    if (!c) throw notFound();
    snapshot = c; // community reports go only to the platform team
  } else {
    const p = db.prepare('SELECT * FROM forum_posts WHERE id = ?').get(body.target_id);
    if (!p) throw notFound();
    const { channel } = channelAccess(p.channel_id, req.user.id);
    communityId = channel.community_id;
    snapshot = { title: p.title, content: p.content, author_id: p.author_id };
  }
  db.prepare(`INSERT INTO reports (id, reporter_id, community_id, target_type, target_id, reason, details, snapshot, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(newId(), req.user.id, body.target_type === 'community' ? null : communityId, body.target_type, body.target_id, body.reason, body.details, JSON.stringify(snapshot), now());
  res.status(201).json({ ok: true });
}));

// ---- Attachments (access-checked download) --------------------------------------------
r.get('/attachments/:id/:filename', ah(async (req, res) => {
  const a = db.prepare('SELECT a.*, m.channel_id FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ?').get(req.params.id);
  if (!a) throw notFound();
  channelAccess(a.channel_id, req.user.id);
  const inline = /^(image|video|audio)\//.test(a.mime) || a.mime === 'application/pdf';
  res.setHeader('content-type', a.mime);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('cache-control', 'private, max-age=86400');
  if (!inline || a.mime === 'image/svg+xml') res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
  res.sendFile(storage.pathFor(a.storage_key));
}));

export default r;

// ---- Incoming webhook endpoint (no session; token in URL) -------------------------------
export const webhookRouter = Router();
webhookRouter.post('/:id/:token', ah(async (req, res) => {
  const w = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(req.params.id);
  if (!w || w.token_hash !== sha256(req.params.token)) throw notFound('Webhook não encontrado.');
  const body = parse(z.object({ content: z.string().trim().min(1).max(4000), username: z.string().trim().min(1).max(40).optional() }), req.body);
  const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(w.channel_id);
  if (!channel) throw notFound();
  const msg = createMessage({ channel, author: null, content: body.content, webhook: { id: w.id, name: body.username || w.name } });
  res.status(201).json({ id: msg.id });
}));
