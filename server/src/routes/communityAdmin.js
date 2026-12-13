import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { ah, parse, newId, now, badRequest, forbidden, notFound, planLimit, randomToken, sha256 } from '../lib/util.js';
import { requireAuth } from '../lib/auth.js';
import { P, has, requireMember, requirePerm } from '../lib/permissions.js';
import { publicUser } from '../lib/serialize.js';
import { communityPlan, aiUsageThisMonth } from '../lib/plans.js';
import { audit } from '../lib/audit.js';
import { HOOK_EVENTS } from '../lib/hooks.js';
import { addMember, removeMember } from './communities.js';
import { config } from '../config.js';

const r = Router();
r.use(requireAuth);

const needFeature = (communityId, feature, label) => {
  const plan = communityPlan(communityId);
  if (!plan.features[feature]) throw planLimit(`${label} não está incluído no plano ${plan.name} do proprietário.`, { feature });
  return plan;
};

// ---- Audit log -----------------------------------------------------------------
r.get('/:id/audit-log', ah(async (req, res) => {
  requirePerm(req.params.id, req.user.id, P.VIEW_AUDIT_LOG);
  needFeature(req.params.id, 'audit_log', 'O registro de atividades');
  const before = Number(req.query.before) || Date.now() + 1;
  const rows = db.prepare(`SELECT a.*, u.username, u.display_name, u.avatar_url FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.community_id = ? AND a.created_at < ? ORDER BY a.created_at DESC LIMIT 100`).all(req.params.id, before);
  res.json(rows.map((x) => ({ id: x.id, action: x.action, target_type: x.target_type, target_id: x.target_id, data: JSON.parse(x.data), created_at: x.created_at,
    actor: x.actor_id ? { id: x.actor_id, username: x.username, display_name: x.display_name, avatar_url: x.avatar_url } : null })));
}));

// ---- Statistics ----------------------------------------------------------------
r.get('/:id/stats', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_COMMUNITY);
  const plan = communityPlan(ctx.community.id);
  const id = ctx.community.id;
  const days = plan.features.stats ? 30 : 7;
  const since = Date.now() - days * 864e5;
  const base = {
    members: db.prepare('SELECT COUNT(*) n FROM members WHERE community_id = ?').get(id).n,
    channels: db.prepare('SELECT COUNT(*) n FROM channels WHERE community_id = ?').get(id).n,
    storage_used_bytes: db.prepare('SELECT COALESCE(SUM(size),0) s FROM attachments WHERE community_id = ?').get(id).s,
    storage_limit_bytes: plan.limits.storage_mb * 1024 * 1024,
    messages_total: db.prepare('SELECT COUNT(*) n FROM messages m JOIN channels c ON c.id = m.channel_id WHERE c.community_id = ? AND m.deleted_at IS NULL').get(id).n,
    advanced: !!plan.features.stats,
    days,
  };
  const dayKey = "strftime('%Y-%m-%d', created_at / 1000, 'unixepoch')";
  const messagesPerDay = db.prepare(`SELECT ${dayKey} day, COUNT(*) n FROM messages WHERE created_at > ? AND deleted_at IS NULL AND channel_id IN (SELECT id FROM channels WHERE community_id = ?) GROUP BY day ORDER BY day`).all(since, id);
  const joinsPerDay = db.prepare(`SELECT strftime('%Y-%m-%d', joined_at / 1000, 'unixepoch') day, COUNT(*) n FROM members WHERE community_id = ? AND joined_at > ? GROUP BY day ORDER BY day`).all(id, since);
  if (!plan.features.stats) return res.json({ ...base, messages_per_day: messagesPerDay, joins_per_day: joinsPerDay });
  const activeMembers = db.prepare(`SELECT COUNT(DISTINCT author_id) n FROM messages WHERE created_at > ? AND channel_id IN (SELECT id FROM channels WHERE community_id = ?)`).get(since, id).n;
  const topChannels = db.prepare(`SELECT c.id, c.name, COUNT(m.id) n FROM channels c LEFT JOIN messages m ON m.channel_id = c.id AND m.created_at > ? AND m.deleted_at IS NULL
    WHERE c.community_id = ? AND c.type IN ('text','announcement') GROUP BY c.id ORDER BY n DESC LIMIT 8`).all(since, id);
  const topMembers = db.prepare(`SELECT u.id, u.username, u.display_name, u.avatar_url, COUNT(m.id) n FROM messages m JOIN users u ON u.id = m.author_id
    WHERE m.created_at > ? AND m.deleted_at IS NULL AND m.channel_id IN (SELECT id FROM channels WHERE community_id = ?) GROUP BY u.id ORDER BY n DESC LIMIT 8`).all(since, id);
  const hourly = db.prepare(`SELECT CAST(strftime('%H', created_at / 1000, 'unixepoch', 'localtime') AS INTEGER) hour, COUNT(*) n FROM messages
    WHERE created_at > ? AND channel_id IN (SELECT id FROM channels WHERE community_id = ?) GROUP BY hour`).all(since, id);
  const leaves = db.prepare("SELECT COUNT(*) n FROM audit_logs WHERE community_id = ? AND action IN ('member.leave','member.kick','member.ban') AND created_at > ?").get(id, since).n;
  const events = db.prepare('SELECT COUNT(*) n FROM events WHERE community_id = ? AND created_at > ?').get(id, since).n;
  const posts = db.prepare('SELECT COUNT(*) n FROM forum_posts WHERE created_at > ? AND channel_id IN (SELECT id FROM channels WHERE community_id = ?)').get(since, id).n;
  res.json({ ...base, messages_per_day: messagesPerDay, joins_per_day: joinsPerDay, active_members: activeMembers, top_channels: topChannels, top_members: topMembers,
    hourly_activity: hourly, departures: leaves, events_created: events, forum_posts: posts, ai_requests_this_month: aiUsageThisMonth(id) });
}));

/** CSV report (Business: relatórios avançados). */
r.get('/:id/reports/activity.csv', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_COMMUNITY);
  needFeature(ctx.community.id, 'automation', 'Relatórios avançados');
  const rows = db.prepare(`SELECT u.username, u.display_name, m.joined_at,
      (SELECT COUNT(*) FROM messages x WHERE x.author_id = u.id AND x.deleted_at IS NULL AND x.channel_id IN (SELECT id FROM channels WHERE community_id = m.community_id)) messages,
      (SELECT MAX(created_at) FROM messages x WHERE x.author_id = u.id AND x.channel_id IN (SELECT id FROM channels WHERE community_id = m.community_id)) last_message
    FROM members m JOIN users u ON u.id = m.user_id WHERE m.community_id = ? ORDER BY messages DESC`).all(ctx.community.id);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = ['usuario,nome,entrou_em,mensagens,ultima_mensagem', ...rows.map((x) => [x.username, x.display_name, new Date(x.joined_at).toISOString(), x.messages, x.last_message ? new Date(x.last_message).toISOString() : ''].map(esc).join(','))].join('\n');
  res.setHeader('content-type', 'text/csv; charset=utf-8');
  res.setHeader('content-disposition', `attachment; filename="dixs-atividade-${ctx.community.id}.csv"`);
  res.send('﻿' + csv);
}));

// ---- Incoming webhooks ------------------------------------------------------------
r.get('/:id/webhooks', ah(async (req, res) => {
  requirePerm(req.params.id, req.user.id, P.MANAGE_INTEGRATIONS);
  res.json(db.prepare('SELECT w.id, w.name, w.channel_id, w.created_at, c.name channel_name FROM webhooks w JOIN channels c ON c.id = w.channel_id WHERE w.community_id = ? ORDER BY w.created_at DESC').all(req.params.id));
}));

r.post('/:id/webhooks', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_INTEGRATIONS);
  const plan = needFeature(ctx.community.id, 'integrations', 'Integrações');
  const body = parse(z.object({ name: z.string().trim().min(1).max(40), channel_id: z.string() }), req.body);
  const ch = db.prepare("SELECT * FROM channels WHERE id = ? AND community_id = ? AND type IN ('text','announcement')").get(body.channel_id, ctx.community.id);
  if (!ch) throw badRequest('Canal inválido.');
  const n = db.prepare('SELECT COUNT(*) n FROM webhooks WHERE community_id = ?').get(ctx.community.id).n;
  if (n >= plan.limits.max_webhooks) throw planLimit(`Limite de ${plan.limits.max_webhooks} webhooks no plano ${plan.name}.`);
  const id = newId();
  const token = randomToken(32);
  db.prepare('INSERT INTO webhooks (id, community_id, channel_id, name, token_hash, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, ctx.community.id, ch.id, body.name, sha256(token), req.user.id, now());
  audit(ctx.community.id, req.user.id, 'webhook.create', 'webhook', id, { name: body.name });
  res.status(201).json({ id, name: body.name, url: `${config.apiUrl}/api/webhooks/${id}/${token}` });
}));

r.delete('/:id/webhooks/:wid', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_INTEGRATIONS);
  db.prepare('DELETE FROM webhooks WHERE id = ? AND community_id = ?').run(req.params.wid, ctx.community.id);
  audit(ctx.community.id, req.user.id, 'webhook.delete', 'webhook', req.params.wid);
  res.json({ ok: true });
}));

// ---- Outgoing webhooks (automation) ------------------------------------------------
r.get('/:id/hooks', ah(async (req, res) => {
  requirePerm(req.params.id, req.user.id, P.MANAGE_INTEGRATIONS);
  res.json({ events: HOOK_EVENTS, hooks: db.prepare('SELECT id, url, events, active, last_status, last_delivery_at, created_at FROM outgoing_hooks WHERE community_id = ?').all(req.params.id) });
}));

r.post('/:id/hooks', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_INTEGRATIONS);
  const plan = needFeature(ctx.community.id, 'automation', 'Automação');
  const body = parse(z.object({ url: z.string().url().refine((u) => /^https:\/\//.test(u) || !config.isProd, 'use https'), events: z.array(z.enum(HOOK_EVENTS)).min(1) }), req.body);
  const n = db.prepare('SELECT COUNT(*) n FROM outgoing_hooks WHERE community_id = ?').get(ctx.community.id).n;
  if (n >= plan.limits.max_webhooks) throw planLimit('Limite de webhooks do plano atingido.');
  const id = newId();
  const secret = `whsec_${randomToken(24)}`;
  db.prepare('INSERT INTO outgoing_hooks (id, community_id, url, events, secret, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, ctx.community.id, body.url, body.events.join(','), secret, req.user.id, now());
  audit(ctx.community.id, req.user.id, 'hook.create', 'hook', id, { url: body.url });
  res.status(201).json({ id, secret });
}));

r.delete('/:id/hooks/:hid', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_INTEGRATIONS);
  db.prepare('DELETE FROM outgoing_hooks WHERE id = ? AND community_id = ?').run(req.params.hid, ctx.community.id);
  res.json({ ok: true });
}));

// ---- Bots ---------------------------------------------------------------------------
r.get('/:id/bots', ah(async (req, res) => {
  requirePerm(req.params.id, req.user.id, P.MANAGE_INTEGRATIONS);
  res.json(db.prepare('SELECT u.* FROM community_bots b JOIN users u ON u.id = b.bot_id WHERE b.community_id = ?').all(req.params.id).map((u) => publicUser(u)));
}));

r.post('/:id/bots', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_INTEGRATIONS);
  needFeature(ctx.community.id, 'integrations', 'Bots');
  const { username } = parse(z.object({ username: z.string().trim().min(1) }), req.body);
  const bot = db.prepare('SELECT * FROM users WHERE username = ? AND is_bot = 1').get(username.replace(/^@/, ''));
  if (!bot) throw notFound('Bot não encontrado.');
  db.prepare('INSERT OR IGNORE INTO community_bots (community_id, bot_id, added_by, created_at) VALUES (?, ?, ?, ?)').run(ctx.community.id, bot.id, req.user.id, now());
  addMember(ctx.community, bot.id, { via: 'bot' });
  audit(ctx.community.id, req.user.id, 'bot.add', 'user', bot.id);
  res.json({ ok: true });
}));

r.delete('/:id/bots/:botId', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_INTEGRATIONS);
  db.prepare('DELETE FROM community_bots WHERE community_id = ? AND bot_id = ?').run(ctx.community.id, req.params.botId);
  removeMember(ctx.community.id, req.params.botId);
  audit(ctx.community.id, req.user.id, 'bot.remove', 'user', req.params.botId);
  res.json({ ok: true });
}));

// ---- Community-level reports (moderation queue) ---------------------------------------
r.get('/:id/reports', ah(async (req, res) => {
  const ctx = requireMember(req.params.id, req.user.id);
  if (!has(ctx.perms, P.MANAGE_MESSAGES) && !has(ctx.perms, P.KICK_MEMBERS)) throw forbidden();
  const status = req.query.status === 'closed' ? "r.status != 'open'" : "r.status = 'open'";
  const rows = db.prepare(`SELECT r.*, u.username reporter_username FROM reports r LEFT JOIN users u ON u.id = r.reporter_id WHERE r.community_id = ? AND ${status} ORDER BY r.created_at DESC LIMIT 100`).all(ctx.community.id);
  res.json(rows.map((x) => ({ ...x, snapshot: JSON.parse(x.snapshot) })));
}));

r.post('/:id/reports/:rid', ah(async (req, res) => {
  const ctx = requireMember(req.params.id, req.user.id);
  if (!has(ctx.perms, P.MANAGE_MESSAGES) && !has(ctx.perms, P.KICK_MEMBERS)) throw forbidden();
  const body = parse(z.object({ status: z.enum(['resolved', 'dismissed']), resolution: z.string().max(500).default('') }), req.body);
  const rep = db.prepare('SELECT * FROM reports WHERE id = ? AND community_id = ?').get(req.params.rid, ctx.community.id);
  if (!rep) throw notFound();
  db.prepare('UPDATE reports SET status = ?, resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?').run(body.status, body.resolution, req.user.id, now(), rep.id);
  audit(ctx.community.id, req.user.id, `report.${body.status}`, 'report', rep.id);
  res.json({ ok: true });
}));

export default r;
