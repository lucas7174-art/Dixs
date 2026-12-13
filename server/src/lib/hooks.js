import crypto from 'node:crypto';
import { db } from '../db.js';
import { communityPlan } from './plans.js';
import { log } from './logger.js';
import { now } from './util.js';

export const HOOK_EVENTS = ['message.created', 'member.joined', 'event.created', 'forum.post_created'];

/**
 * Deliver a signed event to every active outgoing webhook of a community subscribed to it.
 * Signature: header X-Dixs-Signature = hex(HMAC-SHA256(secret, `${timestamp}.${body}`)).
 */
export function dispatchHook(communityId, event, data) {
  const hooks = db.prepare('SELECT * FROM outgoing_hooks WHERE community_id = ? AND active = 1').all(communityId)
    .filter((h) => h.events.split(',').includes(event));
  if (!hooks.length) return;
  if (!communityPlan(communityId).features.automation) return;
  const body = JSON.stringify({ event, community_id: communityId, data, sent_at: new Date().toISOString() });
  for (const h of hooks) {
    const ts = Math.floor(Date.now() / 1000).toString();
    const sig = crypto.createHmac('sha256', h.secret).update(`${ts}.${body}`).digest('hex');
    fetch(h.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dixs-event': event, 'x-dixs-timestamp': ts, 'x-dixs-signature': sig, 'user-agent': 'Dixs-Webhooks/1.0' },
      body,
      signal: AbortSignal.timeout(8000),
    }).then((res) => {
      db.prepare('UPDATE outgoing_hooks SET last_status = ?, last_delivery_at = ? WHERE id = ?').run(res.status, now(), h.id);
    }).catch((err) => {
      db.prepare('UPDATE outgoing_hooks SET last_status = 0, last_delivery_at = ? WHERE id = ?').run(now(), h.id);
      log.warn('outgoing hook failed', { hookId: h.id, err: err.message });
    });
  }
}
