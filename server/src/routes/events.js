import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { ah, parse, newId, now, badRequest, forbidden, notFound } from '../lib/util.js';
import { requireAuth } from '../lib/auth.js';
import { P, has, requireMember, requirePerm } from '../lib/permissions.js';
import { publicUser } from '../lib/serialize.js';
import { notify } from '../lib/notify.js';
import { audit } from '../lib/audit.js';
import { emitTo, rooms } from '../realtime/hub.js';
import { dispatchHook } from '../lib/hooks.js';
import { log } from '../lib/logger.js';

const r = Router();
r.use(requireAuth);

function eventPayload(e, viewerId) {
  const count = db.prepare('SELECT COUNT(*) n FROM event_rsvps WHERE event_id = ?').get(e.id).n;
  const going = !!db.prepare('SELECT 1 FROM event_rsvps WHERE event_id = ? AND user_id = ?').get(e.id, viewerId);
  const creator = e.creator_id ? publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(e.creator_id)) : null;
  const channel = e.channel_id ? db.prepare('SELECT id, name, type FROM channels WHERE id = ?').get(e.channel_id) : null;
  return { ...e, canceled: !!e.canceled_at, rsvp_count: count, going, creator, channel };
}

const eventBody = z.object({
  title: z.string().trim().min(2).max(100),
  description: z.string().max(2000).default(''),
  location: z.string().max(200).default(''),
  channel_id: z.string().nullable().optional(),
  starts_at: z.number().int(),
  ends_at: z.number().int().nullable().optional(),
  capacity: z.number().int().min(1).max(100000).nullable().optional(),
  reminder_minutes: z.number().int().min(0).max(10080).default(15),
});

r.get('/communities/:id/events', ah(async (req, res) => {
  requireMember(req.params.id, req.user.id);
  const past = req.query.past === '1';
  const rows = db.prepare(`SELECT * FROM events WHERE community_id = ? AND ${past ? 'COALESCE(ends_at, starts_at + 3600000) < ?' : 'COALESCE(ends_at, starts_at + 3600000) >= ?'}
    ORDER BY starts_at ${past ? 'DESC' : 'ASC'} LIMIT 100`).all(req.params.id, now());
  res.json(rows.map((e) => eventPayload(e, req.user.id)));
}));

r.get('/events/upcoming', ah(async (req, res) => {
  const rows = db.prepare(`SELECT e.*, c.name community_name FROM events e JOIN members m ON m.community_id = e.community_id AND m.user_id = ?
    JOIN communities c ON c.id = e.community_id WHERE e.canceled_at IS NULL AND COALESCE(e.ends_at, e.starts_at + 3600000) >= ? ORDER BY e.starts_at LIMIT 20`).all(req.user.id, now());
  res.json(rows.map((e) => ({ ...eventPayload(e, req.user.id), community_name: e.community_name })));
}));

r.post('/communities/:id/events', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_EVENTS);
  const body = parse(eventBody, req.body);
  if (body.starts_at < now() - 60e3) throw badRequest('A data de início deve estar no futuro.');
  if (body.ends_at && body.ends_at <= body.starts_at) throw badRequest('O término deve ser após o início.');
  if (body.channel_id && !db.prepare('SELECT 1 FROM channels WHERE id = ? AND community_id = ?').get(body.channel_id, ctx.community.id)) throw badRequest('Canal inválido.');
  const id = newId();
  db.prepare(`INSERT INTO events (id, community_id, creator_id, channel_id, title, description, location, starts_at, ends_at, capacity, reminder_minutes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, ctx.community.id, req.user.id, body.channel_id || null, body.title, body.description, body.location,
    body.starts_at, body.ends_at || null, body.capacity || null, body.reminder_minutes, now());
  db.prepare('INSERT INTO event_rsvps (event_id, user_id, created_at) VALUES (?, ?, ?)').run(id, req.user.id, now());
  audit(ctx.community.id, req.user.id, 'event.create', 'event', id, { title: body.title });
  for (const m of db.prepare('SELECT user_id FROM members WHERE community_id = ? AND user_id != ? LIMIT 5000').all(ctx.community.id, req.user.id)) {
    notify(m.user_id, { type: 'event', title: `Novo evento em ${ctx.community.name}`, body: body.title, link: `/app/c/${ctx.community.id}/events`, communityId: ctx.community.id });
  }
  emitTo(rooms.community(ctx.community.id), 'community:update', { community_id: ctx.community.id, kind: 'events' });
  dispatchHook(ctx.community.id, 'event.created', { id, title: body.title, starts_at: body.starts_at });
  res.status(201).json(eventPayload(db.prepare('SELECT * FROM events WHERE id = ?').get(id), req.user.id));
}));

r.patch('/events/:eid', ah(async (req, res) => {
  const e = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.eid);
  if (!e) throw notFound('Evento não encontrado.');
  const ctx = requirePerm(e.community_id, req.user.id, P.MANAGE_EVENTS);
  const body = parse(eventBody.partial().extend({ canceled: z.boolean().optional() }), req.body);
  db.prepare(`UPDATE events SET title = ?, description = ?, location = ?, channel_id = ?, starts_at = ?, ends_at = ?, capacity = ?, reminder_minutes = ?, canceled_at = ?,
    reminder_sent_at = CASE WHEN ? != starts_at THEN NULL ELSE reminder_sent_at END WHERE id = ?`).run(
    body.title ?? e.title, body.description ?? e.description, body.location ?? e.location, body.channel_id !== undefined ? body.channel_id : e.channel_id,
    body.starts_at ?? e.starts_at, body.ends_at !== undefined ? body.ends_at : e.ends_at, body.capacity !== undefined ? body.capacity : e.capacity,
    body.reminder_minutes ?? e.reminder_minutes, body.canceled === undefined ? e.canceled_at : body.canceled ? now() : null, body.starts_at ?? e.starts_at, e.id);
  if (body.canceled && !e.canceled_at) {
    for (const rs of db.prepare('SELECT user_id FROM event_rsvps WHERE event_id = ? AND user_id != ?').all(e.id, req.user.id)) {
      notify(rs.user_id, { type: 'event', title: `Evento cancelado: ${e.title}`, body: ctx.community.name, link: `/app/c/${e.community_id}/events`, communityId: e.community_id });
    }
  }
  audit(e.community_id, req.user.id, 'event.update', 'event', e.id);
  emitTo(rooms.community(e.community_id), 'community:update', { community_id: e.community_id, kind: 'events' });
  res.json(eventPayload(db.prepare('SELECT * FROM events WHERE id = ?').get(e.id), req.user.id));
}));

r.delete('/events/:eid', ah(async (req, res) => {
  const e = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.eid);
  if (!e) throw notFound();
  requirePerm(e.community_id, req.user.id, P.MANAGE_EVENTS);
  db.prepare('DELETE FROM events WHERE id = ?').run(e.id);
  audit(e.community_id, req.user.id, 'event.delete', 'event', e.id, { title: e.title });
  emitTo(rooms.community(e.community_id), 'community:update', { community_id: e.community_id, kind: 'events' });
  res.json({ ok: true });
}));

r.put('/events/:eid/rsvp', ah(async (req, res) => {
  const e = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.eid);
  if (!e) throw notFound();
  requireMember(e.community_id, req.user.id);
  if (e.canceled_at) throw badRequest('Este evento foi cancelado.');
  if (e.capacity && db.prepare('SELECT COUNT(*) n FROM event_rsvps WHERE event_id = ?').get(e.id).n >= e.capacity) throw badRequest('Evento lotado.');
  db.prepare('INSERT OR IGNORE INTO event_rsvps (event_id, user_id, created_at) VALUES (?, ?, ?)').run(e.id, req.user.id, now());
  res.json(eventPayload(e, req.user.id));
}));

r.delete('/events/:eid/rsvp', ah(async (req, res) => {
  const e = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.eid);
  if (!e) throw notFound();
  db.prepare('DELETE FROM event_rsvps WHERE event_id = ? AND user_id = ?').run(e.id, req.user.id);
  res.json(eventPayload(e, req.user.id));
}));

r.get('/events/:eid/attendees', ah(async (req, res) => {
  const e = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.eid);
  if (!e) throw notFound();
  requireMember(e.community_id, req.user.id);
  res.json(db.prepare('SELECT u.* FROM event_rsvps r JOIN users u ON u.id = r.user_id WHERE r.event_id = ? ORDER BY r.created_at').all(e.id).map((u) => publicUser(u)));
}));

/** Background job: send reminders to attendees before an event starts. */
export function startEventReminders() {
  const tick = () => {
    try {
      const due = db.prepare(`SELECT e.*, c.name community_name FROM events e JOIN communities c ON c.id = e.community_id
        WHERE e.canceled_at IS NULL AND e.reminder_sent_at IS NULL AND e.reminder_minutes > 0 AND e.starts_at - e.reminder_minutes * 60000 <= ? AND e.starts_at > ?`).all(now(), now() - 60e3);
      for (const e of due) {
        db.prepare('UPDATE events SET reminder_sent_at = ? WHERE id = ?').run(now(), e.id);
        const mins = Math.max(0, Math.round((e.starts_at - now()) / 60e3));
        for (const rs of db.prepare('SELECT user_id FROM event_rsvps WHERE event_id = ?').all(e.id)) {
          notify(rs.user_id, { type: 'event_reminder', title: `⏰ ${e.title} começa ${mins ? `em ${mins} min` : 'agora'}`, body: e.community_name, link: e.channel_id ? `/app/c/${e.community_id}/${e.channel_id}` : `/app/c/${e.community_id}/events`, communityId: e.community_id });
        }
      }
    } catch (err) { log.error('event reminder tick failed', { err }); }
  };
  setInterval(tick, 30e3).unref();
  tick();
}

export default r;
