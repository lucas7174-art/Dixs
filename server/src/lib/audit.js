import { db } from '../db.js';
import { newId, now } from './util.js';

const ins = db.prepare(`INSERT INTO audit_logs (id, community_id, actor_id, action, target_type, target_id, data, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

export function audit(communityId, actorId, action, targetType = null, targetId = null, data = {}) {
  ins.run(newId(), communityId, actorId, action, targetType, targetId, JSON.stringify(data), now());
}
