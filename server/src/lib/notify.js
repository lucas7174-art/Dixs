import { db } from '../db.js';
import { newId, now, safeJson } from './util.js';
import { emitTo, rooms } from '../realtime/hub.js';

export const NOTIFY_DEFAULTS = { mentions: true, dms: true, invites: true, events: true, friends: true, community: true, sound: true, desktop: false };

export function userNotifyPrefs(user) {
  return { ...NOTIFY_DEFAULTS, ...safeJson(user.notify_prefs, {}) };
}

const categoryOf = { mention: 'mentions', dm: 'dms', invite: 'invites', event: 'events', event_reminder: 'events', friend_request: 'friends', friend_accept: 'friends', join_request: 'community', join_approved: 'community', call: 'dms', report: 'community', system: null };

/**
 * Create a persistent notification and push it in real time, honoring the user's
 * per-category preferences and per-community notification level.
 */
export function notify(userId, { type, title, body = '', link = null, data = {}, communityId = null }) {
  const user = db.prepare('SELECT id, notify_prefs, is_bot FROM users WHERE id = ?').get(userId);
  if (!user || user.is_bot) return null;
  const prefs = userNotifyPrefs(user);
  const cat = categoryOf[type];
  if (cat && prefs[cat] === false) return null;
  if (communityId) {
    const s = db.prepare('SELECT level FROM community_notify_settings WHERE user_id = ? AND community_id = ?').get(userId, communityId);
    if (s?.level === 'none') return null;
  }
  const n = { id: newId(), user_id: userId, type, title, body: body.slice(0, 300), link, data: JSON.stringify(data), created_at: now() };
  db.prepare(`INSERT INTO notifications (id, user_id, type, title, body, link, data, created_at) VALUES (@id, @user_id, @type, @title, @body, @link, @data, @created_at)`).run(n);
  const payload = { ...n, data, read_at: null };
  emitTo(rooms.user(userId), 'notification', payload);
  return payload;
}
