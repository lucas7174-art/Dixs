import { Router } from 'express';
import { db } from '../db.js';
import { ah, now, safeJson } from '../lib/util.js';
import { requireAuth } from '../lib/auth.js';

const r = Router();
r.use(requireAuth);

r.get('/', ah(async (req, res) => {
  const before = Number(req.query.before) || Date.now() + 1;
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT 50').all(req.user.id, before);
  const unread = db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(req.user.id).n;
  res.json({ unread, items: rows.map((n) => ({ ...n, data: safeJson(n.data, {}) })) });
}));

r.post('/read', ah(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 200) : null;
  if (ids?.length) {
    const ph = ids.map(() => '?').join(',');
    db.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${ph})`).run(now(), req.user.id, ...ids);
  } else {
    db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(now(), req.user.id);
  }
  res.json({ ok: true });
}));

r.delete('/', ah(async (req, res) => {
  db.prepare('DELETE FROM notifications WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
}));

export default r;
