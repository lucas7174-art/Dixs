import { Router } from 'express';
import { db } from '../db.js';
import { ah, now, notFound, badRequest } from '../lib/util.js';
import { requireAuth, requireVerified } from '../lib/auth.js';
import { serializeCommunity } from '../lib/serialize.js';
import { addMember } from './communities.js';

const r = Router();

function validInvite(code) {
  const inv = db.prepare('SELECT * FROM invites WHERE code = ?').get(code);
  if (!inv || inv.revoked_at) throw notFound('Convite inválido.');
  if (inv.expires_at && inv.expires_at < now()) throw badRequest('Este convite expirou.', 'invite_expired');
  if (inv.max_uses && inv.uses >= inv.max_uses) throw badRequest('Este convite atingiu o limite de usos.', 'invite_exhausted');
  return inv;
}

r.get('/:code', ah(async (req, res) => {
  const inv = validInvite(req.params.code);
  const c = db.prepare('SELECT * FROM communities WHERE id = ?').get(inv.community_id);
  const count = db.prepare('SELECT COUNT(*) n FROM members WHERE community_id = ?').get(c.id).n;
  const inviter = db.prepare('SELECT display_name, username, avatar_url FROM users WHERE id = ?').get(inv.creator_id);
  const isMember = req.user ? !!db.prepare('SELECT 1 FROM members WHERE community_id = ? AND user_id = ?').get(c.id, req.user.id) : false;
  res.json({ code: inv.code, inviter, expires_at: inv.expires_at, community: serializeCommunity(c, { member_count: count, is_member: isMember }) });
}));

r.post('/:code/accept', requireAuth, requireVerified, ah(async (req, res) => {
  const inv = validInvite(req.params.code);
  const c = db.prepare('SELECT * FROM communities WHERE id = ?').get(inv.community_id);
  const added = addMember(c, req.user.id, { via: `invite:${inv.code}` });
  if (added) db.prepare('UPDATE invites SET uses = uses + 1 WHERE code = ?').run(inv.code);
  res.json({ community_id: c.id });
}));

export default r;
