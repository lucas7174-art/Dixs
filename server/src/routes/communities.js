import { Router } from 'express';
import { z } from 'zod';
import { db, tx } from '../db.js';
import { ah, parse, newId, now, badRequest, conflict, forbidden, notFound, planLimit, randomToken } from '../lib/util.js';
import { requireAuth, requireVerified } from '../lib/auth.js';
import {
  P, DEFAULT_ROLES, PERMISSION_LABELS, has, memberContext, requireMember, requirePerm, visibleChannels, canActOn, ALL,
} from '../lib/permissions.js';
import { publicUser, serializeCommunity } from '../lib/serialize.js';
import { userPlan, communityPlan } from '../lib/plans.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/notify.js';
import { emitTo, rooms, userSocketsJoin, userSocketsLeave } from '../realtime/hub.js';
import { imageUpload, savePublicImage } from './users.js';
import { dispatchHook } from '../lib/hooks.js';
import { kickFromVoice } from '../realtime/socket.js';

const r = Router();

const changed = (communityId, kind, data = {}) => emitTo(rooms.community(communityId), 'community:update', { community_id: communityId, kind, ...data });

// ---- Helpers ---------------------------------------------------------------

export function addMember(community, userId, { roleId, via } = {}) {
  if (db.prepare('SELECT 1 FROM bans WHERE community_id = ? AND user_id = ?').get(community.id, userId)) throw forbidden('Você foi banido desta comunidade.');
  if (db.prepare('SELECT 1 FROM members WHERE community_id = ? AND user_id = ?').get(community.id, userId)) return false;
  const count = db.prepare('SELECT COUNT(*) n FROM members WHERE community_id = ?').get(community.id).n;
  const plan = communityPlan(community.id);
  const cap = Math.min(community.member_limit || Infinity, plan.limits.max_members || Infinity);
  if (count >= cap) throw forbidden('Esta comunidade atingiu o limite de participantes.');
  const role = roleId || community.default_role_id;
  tx(() => {
    db.prepare('INSERT INTO members (community_id, user_id, joined_at) VALUES (?, ?, ?)').run(community.id, userId, now());
    if (role) db.prepare('INSERT OR IGNORE INTO member_roles (community_id, user_id, role_id) VALUES (?, ?, ?)').run(community.id, userId, role);
    db.prepare('UPDATE join_requests SET status = ? WHERE community_id = ? AND user_id = ? AND status = ?').run('approved', community.id, userId, 'pending');
  })();
  userSocketsJoin(userId, rooms.community(community.id));
  audit(community.id, userId, 'member.join', 'user', userId, { via });
  changed(community.id, 'members');
  emitTo(rooms.user(userId), 'communities:update', {});
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  dispatchHook(community.id, 'member.joined', { user: publicUser(u) });
  return true;
}

export function removeMember(communityId, userId) {
  db.prepare('DELETE FROM members WHERE community_id = ? AND user_id = ?').run(communityId, userId);
  userSocketsLeave(userId, rooms.community(communityId));
  for (const ch of db.prepare('SELECT id FROM channels WHERE community_id = ?').all(communityId)) {
    userSocketsLeave(userId, rooms.channel(ch.id));
  }
  kickFromVoice(userId, communityId);
  emitTo(rooms.user(userId), 'communities:update', { removed: communityId });
  changed(communityId, 'members');
}

function communityPayload(communityId, userId) {
  const ctx = memberContext(communityId, userId);
  const c = ctx.community;
  const channels = visibleChannels(communityId, userId).map((ch) => ({
    id: ch.id, name: ch.name, type: ch.type, topic: ch.topic, is_private: !!ch.is_private, category_id: ch.category_id,
    position: ch.position, slowmode_seconds: ch.slowmode_seconds, forum_tags: JSON.parse(ch.forum_tags || '[]'), perms: ch.perms, last_message_at: ch.last_message_at,
  }));
  const categories = db.prepare('SELECT id, name, position FROM categories WHERE community_id = ? ORDER BY position, created_at').all(communityId);
  const roles = db.prepare('SELECT id, key, name, color, position, permissions FROM roles WHERE community_id = ? ORDER BY position DESC').all(communityId);
  const memberCount = db.prepare('SELECT COUNT(*) n FROM members WHERE community_id = ?').get(communityId).n;
  const plan = communityPlan(communityId);
  const notifyLevel = db.prepare('SELECT level FROM community_notify_settings WHERE user_id = ? AND community_id = ?').get(userId, communityId)?.level || 'all';
  return {
    ...serializeCommunity(c, { member_count: memberCount }),
    channels, categories, roles,
    me: { perms: ctx.perms, is_owner: ctx.isOwner, role_ids: ctx.roles.map((x) => x.id), muted_until: ctx.member.muted_until, nickname: ctx.member.nickname, notify_level: notifyLevel },
    plan: { key: plan.key, name: plan.name, features: plan.features, limits: plan.limits },
  };
}

// ---- Discovery & public info (auth optional) -------------------------------

r.get('/discover', ah(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const tag = String(req.query.tag || '').trim();
  const params = [];
  let where = "c.visibility = 'public'";
  if (q) { where += ' AND (c.name LIKE ? OR c.description LIKE ? OR c.tags LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (tag) { where += ' AND c.tags LIKE ?'; params.push(`%${tag}%`); }
  const rows = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM members m WHERE m.community_id = c.id) member_count
    FROM communities c WHERE ${where} ORDER BY member_count DESC, c.created_at DESC LIMIT 60`).all(...params);
  const mine = req.user ? new Set(db.prepare('SELECT community_id FROM members WHERE user_id = ?').all(req.user.id).map((x) => x.community_id)) : new Set();
  res.json(rows.map((c) => serializeCommunity(c, { member_count: c.member_count, is_member: mine.has(c.id) })));
}));

r.use(requireAuth);

r.get('/', ah(async (req, res) => {
  const rows = db.prepare(`SELECT c.* FROM members m JOIN communities c ON c.id = m.community_id WHERE m.user_id = ? ORDER BY m.joined_at`).all(req.user.id);
  res.json(rows.map((c) => serializeCommunity(c)));
}));

r.post('/', requireVerified, ah(async (req, res) => {
  const body = parse(z.object({
    name: z.string().trim().min(2).max(60),
    description: z.string().max(500).default(''),
    visibility: z.enum(['public', 'private']).default('private'),
    template: z.enum(['default', 'study', 'team', 'gaming']).default('default'),
  }), req.body);
  const plan = userPlan(req.user.id);
  const owned = db.prepare('SELECT COUNT(*) n FROM communities WHERE owner_id = ?').get(req.user.id).n;
  if (owned >= plan.limits.max_communities) {
    throw planLimit(`Seu plano ${plan.name} permite até ${plan.limits.max_communities} comunidade(s). Faça upgrade para criar mais.`, { limit: 'max_communities' });
  }
  const id = newId();
  tx(() => {
    db.prepare(`INSERT INTO communities (id, owner_id, name, description, visibility, join_mode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, req.user.id, body.name, body.description, body.visibility, body.visibility === 'public' ? 'open' : 'invite', now());
    const roleIds = {};
    for (const role of DEFAULT_ROLES) {
      roleIds[role.key] = newId();
      db.prepare('INSERT INTO roles (id, community_id, key, name, color, position, permissions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(roleIds[role.key], id, role.key, role.name, role.color, role.position, role.permissions, now());
    }
    db.prepare('UPDATE communities SET default_role_id = ? WHERE id = ?').run(roleIds.member, id);
    db.prepare('INSERT INTO members (community_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, req.user.id, now());
    db.prepare('INSERT INTO member_roles (community_id, user_id, role_id) VALUES (?, ?, ?)').run(id, req.user.id, roleIds.owner);

    const templates = {
      default: [['Informações', [['boas-vindas', 'announcement'], ['regras', 'text']]], ['Canais de texto', [['geral', 'text'], ['off-topic', 'text']]], ['Fórum', [['discussões', 'forum']]], ['Canais de voz', [['Sala geral', 'voice'], ['Reunião', 'voice']]]],
      study: [['Informações', [['avisos', 'announcement']]], ['Estudos', [['geral', 'text'], ['dúvidas', 'forum'], ['materiais', 'text']]], ['Voz', [['Sala de estudo', 'voice']]]],
      team: [['Empresa', [['comunicados', 'announcement'], ['geral', 'text']]], ['Projetos', [['projetos', 'forum'], ['desenvolvimento', 'text']]], ['Reuniões', [['Daily', 'voice'], ['Reunião geral', 'voice']]]],
      gaming: [['Início', [['avisos', 'announcement'], ['geral', 'text'], ['clipes', 'text']]], ['Jogos', [['procurando-grupo', 'forum']]], ['Voz', [['Squad 1', 'voice'], ['Squad 2', 'voice']]]],
    };
    let cpos = 0;
    for (const [catName, chans] of templates[body.template]) {
      const catId = newId();
      db.prepare('INSERT INTO categories (id, community_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)').run(catId, id, catName, cpos++, now());
      let pos = 0;
      for (const [name, type] of chans) {
        db.prepare('INSERT INTO channels (id, community_id, category_id, type, name, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(newId(), id, catId, type, name, pos++, now());
      }
    }
    // Announcement channels: only moderators+ post by default.
    for (const ch of db.prepare("SELECT id FROM channels WHERE community_id = ? AND type = 'announcement'").all(id)) {
      for (const key of ['member', 'visitor']) {
        db.prepare("INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES (?, 'role', ?, 0, ?)").run(ch.id, roleIds[key], P.SEND_MESSAGES);
      }
    }
  })();
  audit(id, req.user.id, 'community.create', 'community', id);
  userSocketsJoin(req.user.id, rooms.community(id));
  res.status(201).json(communityPayload(id, req.user.id));
}));

r.get('/:id', ah(async (req, res) => {
  requireMember(req.params.id, req.user.id);
  res.json(communityPayload(req.params.id, req.user.id));
}));

/** Preview for non-members (public communities, or private through an invite). */
r.get('/:id/preview', ah(async (req, res) => {
  const c = db.prepare('SELECT * FROM communities WHERE id = ?').get(req.params.id);
  if (!c || c.visibility !== 'public') throw notFound('Comunidade não encontrada.');
  const memberCount = db.prepare('SELECT COUNT(*) n FROM members WHERE community_id = ?').get(c.id).n;
  const pending = db.prepare("SELECT 1 FROM join_requests WHERE community_id = ? AND user_id = ? AND status = 'pending'").get(c.id, req.user.id);
  const isMember = !!db.prepare('SELECT 1 FROM members WHERE community_id = ? AND user_id = ?').get(c.id, req.user.id);
  const channels = db.prepare("SELECT name, type FROM channels WHERE community_id = ? AND is_private = 0 ORDER BY position LIMIT 12").all(c.id);
  res.json(serializeCommunity(c, { member_count: memberCount, request_pending: !!pending, is_member: isMember, channels }));
}));

r.patch('/:id', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_COMMUNITY);
  const body = parse(z.object({
    name: z.string().trim().min(2).max(60).optional(),
    description: z.string().max(500).optional(),
    visibility: z.enum(['public', 'private']).optional(),
    join_mode: z.enum(['open', 'request', 'invite']).optional(),
    member_limit: z.number().int().min(2).max(1_000_000).nullable().optional(),
    rules: z.string().max(5000).optional(),
    tags: z.array(z.string().trim().min(1).max(24)).max(8).optional(),
    accent_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    default_role_id: z.string().optional(),
  }), req.body);
  const plan = communityPlan(ctx.community.id);
  if (body.accent_color !== undefined && !plan.features.custom_branding) throw planLimit('Personalização avançada está disponível a partir do plano Pro.');
  if (body.default_role_id) {
    const role = db.prepare('SELECT * FROM roles WHERE id = ? AND community_id = ?').get(body.default_role_id, ctx.community.id);
    if (!role || role.key === 'owner' || has(role.permissions, P.ADMINISTRATOR)) throw badRequest('Cargo padrão inválido.');
  }
  const c = ctx.community;
  const next = {
    id: c.id, name: body.name ?? c.name, description: body.description ?? c.description, visibility: body.visibility ?? c.visibility,
    join_mode: body.join_mode ?? c.join_mode, member_limit: body.member_limit !== undefined ? body.member_limit : c.member_limit,
    rules: body.rules ?? c.rules, tags: body.tags ? body.tags.join(',') : c.tags, accent_color: body.accent_color !== undefined ? body.accent_color : c.accent_color,
    default_role_id: body.default_role_id ?? c.default_role_id,
  };
  db.prepare(`UPDATE communities SET name=@name, description=@description, visibility=@visibility, join_mode=@join_mode, member_limit=@member_limit,
    rules=@rules, tags=@tags, accent_color=@accent_color, default_role_id=@default_role_id WHERE id=@id`).run(next);
  audit(c.id, req.user.id, 'community.update', 'community', c.id, Object.keys(body));
  changed(c.id, 'community');
  res.json(communityPayload(c.id, req.user.id));
}));

r.post('/:id/icon', imageUpload.single('file'), ah(async (req, res) => {
  requirePerm(req.params.id, req.user.id, P.MANAGE_COMMUNITY);
  const url = await savePublicImage(req.file);
  db.prepare('UPDATE communities SET icon_url = ? WHERE id = ?').run(url, req.params.id);
  changed(req.params.id, 'community');
  res.json(communityPayload(req.params.id, req.user.id));
}));

r.post('/:id/banner', imageUpload.single('file'), ah(async (req, res) => {
  requirePerm(req.params.id, req.user.id, P.MANAGE_COMMUNITY);
  if (!communityPlan(req.params.id).features.custom_branding) throw planLimit('Banner personalizado está disponível a partir do plano Pro.');
  const url = await savePublicImage(req.file);
  db.prepare('UPDATE communities SET banner_url = ? WHERE id = ?').run(url, req.params.id);
  changed(req.params.id, 'community');
  res.json(communityPayload(req.params.id, req.user.id));
}));

r.delete('/:id', ah(async (req, res) => {
  const ctx = requireMember(req.params.id, req.user.id);
  if (!ctx.isOwner) throw forbidden('Apenas o proprietário pode excluir a comunidade.');
  const { confirm_name } = parse(z.object({ confirm_name: z.string() }), req.body);
  if (confirm_name !== ctx.community.name) throw badRequest('Digite o nome exato da comunidade para confirmar.');
  emitTo(rooms.community(ctx.community.id), 'communities:update', { removed: ctx.community.id });
  db.prepare('DELETE FROM communities WHERE id = ?').run(ctx.community.id);
  res.json({ ok: true });
}));

r.post('/:id/transfer', ah(async (req, res) => {
  const ctx = requireMember(req.params.id, req.user.id);
  if (!ctx.isOwner) throw forbidden();
  const { user_id } = parse(z.object({ user_id: z.string() }), req.body);
  if (!db.prepare('SELECT 1 FROM members WHERE community_id = ? AND user_id = ?').get(ctx.community.id, user_id)) throw badRequest('O novo proprietário precisa ser membro.');
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(user_id);
  if (target.is_bot) throw badRequest('Bots não podem ser proprietários.');
  const tPlan = userPlan(user_id);
  const owned = db.prepare('SELECT COUNT(*) n FROM communities WHERE owner_id = ?').get(user_id).n;
  if (owned >= tPlan.limits.max_communities) throw badRequest('O plano do novo proprietário não comporta mais comunidades.');
  const ownerRole = db.prepare("SELECT id FROM roles WHERE community_id = ? AND key = 'owner'").get(ctx.community.id);
  const adminRole = db.prepare("SELECT id FROM roles WHERE community_id = ? AND key = 'admin'").get(ctx.community.id);
  tx(() => {
    db.prepare('UPDATE communities SET owner_id = ? WHERE id = ?').run(user_id, ctx.community.id);
    if (ownerRole) {
      db.prepare('DELETE FROM member_roles WHERE community_id = ? AND role_id = ?').run(ctx.community.id, ownerRole.id);
      db.prepare('INSERT OR IGNORE INTO member_roles VALUES (?, ?, ?)').run(ctx.community.id, user_id, ownerRole.id);
    }
    if (adminRole) db.prepare('INSERT OR IGNORE INTO member_roles VALUES (?, ?, ?)').run(ctx.community.id, req.user.id, adminRole.id);
  })();
  audit(ctx.community.id, req.user.id, 'community.transfer', 'user', user_id);
  changed(ctx.community.id, 'roles');
  res.json({ ok: true });
}));

// ---- Joining ---------------------------------------------------------------

r.post('/:id/join', requireVerified, ah(async (req, res) => {
  const c = db.prepare('SELECT * FROM communities WHERE id = ?').get(req.params.id);
  if (!c || c.visibility !== 'public') throw notFound('Comunidade não encontrada.');
  if (c.join_mode === 'open') {
    addMember(c, req.user.id, { via: 'discover' });
    return res.json({ status: 'joined' });
  }
  if (c.join_mode === 'request') {
    const { message } = parse(z.object({ message: z.string().max(500).default('') }), req.body || {});
    if (db.prepare('SELECT 1 FROM bans WHERE community_id = ? AND user_id = ?').get(c.id, req.user.id)) throw forbidden('Você foi banido desta comunidade.');
    if (db.prepare('SELECT 1 FROM members WHERE community_id = ? AND user_id = ?').get(c.id, req.user.id)) return res.json({ status: 'joined' });
    try {
      db.prepare("INSERT INTO join_requests (id, community_id, user_id, message, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)").run(newId(), c.id, req.user.id, message, now());
    } catch { throw conflict('Você já tem uma solicitação pendente.'); }
    const reviewers = db.prepare('SELECT user_id FROM members WHERE community_id = ?').all(c.id)
      .filter((m) => has(memberContext(c.id, m.user_id).perms, P.MANAGE_JOIN_REQUESTS)).slice(0, 50);
    for (const m of reviewers) notify(m.user_id, { type: 'join_request', title: `Nova solicitação para ${c.name}`, body: `${req.user.display_name} quer entrar`, link: `/app/c/${c.id}/admin?tab=requests`, communityId: c.id });
    changed(c.id, 'join_requests');
    return res.json({ status: 'requested' });
  }
  throw forbidden('Esta comunidade só aceita novos membros por convite.');
}));

r.post('/:id/leave', ah(async (req, res) => {
  const ctx = requireMember(req.params.id, req.user.id);
  if (ctx.isOwner) throw badRequest('Transfira a propriedade antes de sair da comunidade.');
  removeMember(ctx.community.id, req.user.id);
  audit(ctx.community.id, req.user.id, 'member.leave', 'user', req.user.id);
  res.json({ ok: true });
}));

r.get('/:id/join-requests', ah(async (req, res) => {
  requirePerm(req.params.id, req.user.id, P.MANAGE_JOIN_REQUESTS);
  const rows = db.prepare("SELECT j.*, u.* , j.id jid, j.created_at jcreated FROM join_requests j JOIN users u ON u.id = j.user_id WHERE j.community_id = ? AND j.status = 'pending' ORDER BY j.created_at").all(req.params.id);
  res.json(rows.map((x) => ({ id: x.jid, message: x.message, created_at: x.jcreated, user: publicUser(x) })));
}));

r.post('/:id/join-requests/:rid', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_JOIN_REQUESTS);
  const { approve } = parse(z.object({ approve: z.boolean() }), req.body);
  const jr = db.prepare("SELECT * FROM join_requests WHERE id = ? AND community_id = ? AND status = 'pending'").get(req.params.rid, ctx.community.id);
  if (!jr) throw notFound('Solicitação não encontrada.');
  if (approve) {
    addMember(ctx.community, jr.user_id, { via: 'request' });
    notify(jr.user_id, { type: 'join_approved', title: `Você foi aceito(a) em ${ctx.community.name}`, link: `/app/c/${ctx.community.id}` });
  }
  db.prepare('UPDATE join_requests SET status = ?, reviewed_by = ? WHERE id = ?').run(approve ? 'approved' : 'rejected', req.user.id, jr.id);
  audit(ctx.community.id, req.user.id, approve ? 'join_request.approve' : 'join_request.reject', 'user', jr.user_id);
  changed(ctx.community.id, 'join_requests');
  res.json({ ok: true });
}));

// ---- Invites ---------------------------------------------------------------

r.get('/:id/invites', ah(async (req, res) => {
  requirePerm(req.params.id, req.user.id, P.MANAGE_COMMUNITY);
  const rows = db.prepare('SELECT i.*, u.username FROM invites i JOIN users u ON u.id = i.creator_id WHERE community_id = ? AND revoked_at IS NULL ORDER BY i.created_at DESC').all(req.params.id);
  res.json(rows);
}));

r.post('/:id/invites', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.CREATE_INVITE);
  const body = parse(z.object({
    max_uses: z.number().int().min(1).max(10000).nullable().default(null),
    expires_in_hours: z.number().min(0).max(24 * 30).nullable().default(24 * 7),
  }), req.body || {});
  const code = randomToken(6).replace(/[-_]/g, 'x').slice(0, 8);
  db.prepare('INSERT INTO invites (code, community_id, creator_id, max_uses, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(code, ctx.community.id, req.user.id, body.max_uses, body.expires_in_hours ? now() + body.expires_in_hours * 3600e3 : null, now());
  audit(ctx.community.id, req.user.id, 'invite.create', 'invite', code);
  res.status(201).json(db.prepare('SELECT * FROM invites WHERE code = ?').get(code));
}));

r.delete('/:id/invites/:code', ah(async (req, res) => {
  const ctx = requireMember(req.params.id, req.user.id);
  const inv = db.prepare('SELECT * FROM invites WHERE code = ? AND community_id = ?').get(req.params.code, ctx.community.id);
  if (!inv) throw notFound();
  if (inv.creator_id !== req.user.id && !has(ctx.perms, P.MANAGE_COMMUNITY)) throw forbidden();
  db.prepare('UPDATE invites SET revoked_at = ? WHERE code = ?').run(now(), inv.code);
  audit(ctx.community.id, req.user.id, 'invite.revoke', 'invite', inv.code);
  res.json({ ok: true });
}));

/** Invite a specific user directly: sends a notification carrying a fresh single-use invite. */
r.post('/:id/invite-user', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.CREATE_INVITE);
  const { user_id } = parse(z.object({ user_id: z.string() }), req.body);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(user_id);
  if (!target) throw notFound('Usuário não encontrado.');
  const code = randomToken(6).replace(/[-_]/g, 'x').slice(0, 8);
  db.prepare('INSERT INTO invites (code, community_id, creator_id, max_uses, expires_at, created_at) VALUES (?, ?, ?, 1, ?, ?)').run(code, ctx.community.id, req.user.id, now() + 7 * 864e5, now());
  notify(user_id, { type: 'invite', title: `${req.user.display_name} convidou você para ${ctx.community.name}`, link: `/invite/${code}`, data: { code, community_id: ctx.community.id } });
  res.json({ ok: true, code });
}));

// ---- Members ---------------------------------------------------------------

r.get('/:id/members', ah(async (req, res) => {
  requireMember(req.params.id, req.user.id);
  const rows = db.prepare(`SELECT u.*, m.nickname, m.joined_at, m.muted_until FROM members m JOIN users u ON u.id = m.user_id WHERE m.community_id = ? ORDER BY u.display_name COLLATE NOCASE`).all(req.params.id);
  const roleRows = db.prepare('SELECT user_id, role_id FROM member_roles WHERE community_id = ?').all(req.params.id);
  const byUser = new Map();
  for (const rr of roleRows) { if (!byUser.has(rr.user_id)) byUser.set(rr.user_id, []); byUser.get(rr.user_id).push(rr.role_id); }
  res.json(rows.map((u) => ({ user: publicUser(u, { viewerId: req.user.id }), nickname: u.nickname, joined_at: u.joined_at, muted_until: u.muted_until, role_ids: byUser.get(u.id) || [] })));
}));

r.patch('/:id/members/:userId', ah(async (req, res) => {
  const { id, userId } = req.params;
  const body = parse(z.object({
    nickname: z.string().trim().max(32).nullable().optional(),
    role_ids: z.array(z.string()).optional(),
  }), req.body);
  const ctx = requireMember(id, req.user.id);
  if (body.nickname !== undefined) {
    if (userId !== req.user.id && !has(ctx.perms, P.MANAGE_ROLES)) throw forbidden();
    db.prepare('UPDATE members SET nickname = ? WHERE community_id = ? AND user_id = ?').run(body.nickname || null, id, userId);
  }
  if (body.role_ids) {
    if (!has(ctx.perms, P.MANAGE_ROLES)) throw forbidden();
    if (!canActOn(ctx, userId) && userId !== req.user.id) throw forbidden('Você não pode alterar cargos deste membro.');
    const roles = db.prepare('SELECT * FROM roles WHERE community_id = ?').all(id);
    const byId = new Map(roles.map((x) => [x.id, x]));
    const current = new Set(db.prepare('SELECT role_id FROM member_roles WHERE community_id = ? AND user_id = ?').all(id, userId).map((x) => x.role_id));
    const desired = new Set(body.role_ids.filter((x) => byId.has(x)));
    const touched = [...new Set([...current, ...desired])].filter((x) => current.has(x) !== desired.has(x));
    for (const rid of touched) {
      const role = byId.get(rid);
      if (role.key === 'owner') throw forbidden('O cargo de proprietário só muda por transferência.');
      if (!ctx.isOwner && role.position >= ctx.topPosition) throw forbidden(`Você não pode gerenciar o cargo ${role.name}.`);
    }
    tx(() => {
      for (const rid of touched) {
        if (desired.has(rid)) db.prepare('INSERT OR IGNORE INTO member_roles VALUES (?, ?, ?)').run(id, userId, rid);
        else db.prepare('DELETE FROM member_roles WHERE community_id = ? AND user_id = ? AND role_id = ?').run(id, userId, rid);
      }
    })();
    audit(id, req.user.id, 'member.roles', 'user', userId, { roles: [...desired] });
  }
  changed(id, 'members');
  res.json({ ok: true });
}));

r.post('/:id/members/:userId/kick', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.KICK_MEMBERS);
  const { reason } = parse(z.object({ reason: z.string().max(300).default('') }), req.body || {});
  if (!canActOn(ctx, req.params.userId)) throw forbidden('Você não pode expulsar este membro.');
  removeMember(ctx.community.id, req.params.userId);
  audit(ctx.community.id, req.user.id, 'member.kick', 'user', req.params.userId, { reason });
  notify(req.params.userId, { type: 'system', title: `Você foi removido(a) de ${ctx.community.name}`, body: reason });
  res.json({ ok: true });
}));

r.post('/:id/members/:userId/ban', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.BAN_MEMBERS);
  const body = parse(z.object({ reason: z.string().max(300).default(''), delete_messages_hours: z.number().min(0).max(168).default(0) }), req.body || {});
  const target = req.params.userId;
  if (!canActOn(ctx, target)) throw forbidden('Você não pode banir este usuário.');
  db.prepare('INSERT OR REPLACE INTO bans (community_id, user_id, reason, banned_by, created_at) VALUES (?, ?, ?, ?, ?)').run(ctx.community.id, target, body.reason, req.user.id, now());
  if (body.delete_messages_hours > 0) {
    db.prepare(`UPDATE messages SET deleted_at = ? WHERE author_id = ? AND created_at > ? AND channel_id IN (SELECT id FROM channels WHERE community_id = ?)`)
      .run(now(), target, now() - body.delete_messages_hours * 3600e3, ctx.community.id);
  }
  removeMember(ctx.community.id, target);
  audit(ctx.community.id, req.user.id, 'member.ban', 'user', target, { reason: body.reason });
  res.json({ ok: true });
}));

r.get('/:id/bans', ah(async (req, res) => {
  requirePerm(req.params.id, req.user.id, P.BAN_MEMBERS);
  const rows = db.prepare('SELECT b.reason, b.created_at, u.* FROM bans b JOIN users u ON u.id = b.user_id WHERE b.community_id = ? ORDER BY b.created_at DESC').all(req.params.id);
  res.json(rows.map((x) => ({ user: publicUser(x), reason: x.reason, created_at: x.created_at })));
}));

r.delete('/:id/bans/:userId', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.BAN_MEMBERS);
  db.prepare('DELETE FROM bans WHERE community_id = ? AND user_id = ?').run(ctx.community.id, req.params.userId);
  audit(ctx.community.id, req.user.id, 'member.unban', 'user', req.params.userId);
  res.json({ ok: true });
}));

/** Silence (timeout) a member for N minutes; 0 lifts it. */
r.post('/:id/members/:userId/timeout', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MODERATE_MEMBERS);
  const body = parse(z.object({ minutes: z.number().int().min(0).max(60 * 24 * 28), reason: z.string().max(300).default('') }), req.body);
  if (!canActOn(ctx, req.params.userId)) throw forbidden('Você não pode silenciar este membro.');
  const until = body.minutes ? now() + body.minutes * 60e3 : null;
  db.prepare('UPDATE members SET muted_until = ? WHERE community_id = ? AND user_id = ?').run(until, ctx.community.id, req.params.userId);
  audit(ctx.community.id, req.user.id, body.minutes ? 'member.timeout' : 'member.timeout_clear', 'user', req.params.userId, { minutes: body.minutes, reason: body.reason });
  if (body.minutes) notify(req.params.userId, { type: 'system', title: `Você foi silenciado(a) em ${ctx.community.name}`, body: `Por ${body.minutes} min. ${body.reason}`.trim() });
  changed(ctx.community.id, 'members');
  emitTo(rooms.user(req.params.userId), 'communities:update', {});
  res.json({ ok: true, muted_until: until });
}));

// ---- Roles -------------------------------------------------------------------

r.get('/:id/permissions-catalog', ah(async (_req, res) => {
  res.json(Object.entries(P).map(([key, bit]) => ({ key, bit, label: PERMISSION_LABELS[key] })));
}));

const roleBody = z.object({
  name: z.string().trim().min(1).max(32).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
  permissions: z.number().int().min(0).optional(),
  position: z.number().int().min(1).max(99).optional(),
});

r.post('/:id/roles', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_ROLES);
  const body = parse(roleBody.extend({ name: z.string().trim().min(1).max(32) }), req.body);
  const plan = communityPlan(ctx.community.id);
  const count = db.prepare('SELECT COUNT(*) n FROM roles WHERE community_id = ?').get(ctx.community.id).n;
  if (count >= plan.limits.max_roles) throw planLimit(`Limite de ${plan.limits.max_roles} cargos no plano ${plan.name}.`);
  const position = Math.min(body.position ?? 30, ctx.isOwner ? 99 : ctx.topPosition - 1);
  const perms = (body.permissions ?? 0) & (ctx.isOwner ? ALL : ctx.perms);
  const id = newId();
  db.prepare('INSERT INTO roles (id, community_id, name, color, position, permissions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, ctx.community.id, body.name, body.color || null, position, perms, now());
  audit(ctx.community.id, req.user.id, 'role.create', 'role', id, { name: body.name });
  changed(ctx.community.id, 'roles');
  res.status(201).json(db.prepare('SELECT * FROM roles WHERE id = ?').get(id));
}));

r.patch('/:id/roles/:roleId', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_ROLES);
  const role = db.prepare('SELECT * FROM roles WHERE id = ? AND community_id = ?').get(req.params.roleId, ctx.community.id);
  if (!role) throw notFound('Cargo não encontrado.');
  if (role.key === 'owner') throw forbidden('O cargo de proprietário não pode ser editado.');
  if (!ctx.isOwner && role.position >= ctx.topPosition) throw forbidden('Você só pode editar cargos abaixo do seu.');
  const body = parse(roleBody, req.body);
  // Cannot grant permissions you do not have yourself.
  let perms = role.permissions;
  if (body.permissions !== undefined) perms = ctx.isOwner ? body.permissions : (body.permissions & ctx.perms) | (role.permissions & ~ctx.perms);
  const position = body.position !== undefined ? Math.min(body.position, ctx.isOwner ? 99 : ctx.topPosition - 1) : role.position;
  db.prepare('UPDATE roles SET name = ?, color = ?, permissions = ?, position = ? WHERE id = ?')
    .run(body.name ?? role.name, body.color !== undefined ? body.color : role.color, perms, position, role.id);
  audit(ctx.community.id, req.user.id, 'role.update', 'role', role.id, { name: body.name ?? role.name });
  changed(ctx.community.id, 'roles');
  res.json(db.prepare('SELECT * FROM roles WHERE id = ?').get(role.id));
}));

r.delete('/:id/roles/:roleId', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_ROLES);
  const role = db.prepare('SELECT * FROM roles WHERE id = ? AND community_id = ?').get(req.params.roleId, ctx.community.id);
  if (!role) throw notFound();
  if (role.key === 'owner' || role.id === ctx.community.default_role_id) throw badRequest('Este cargo não pode ser excluído.');
  if (!ctx.isOwner && role.position >= ctx.topPosition) throw forbidden();
  db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
  db.prepare("DELETE FROM channel_overwrites WHERE target_type = 'role' AND target_id = ?").run(role.id);
  audit(ctx.community.id, req.user.id, 'role.delete', 'role', role.id, { name: role.name });
  changed(ctx.community.id, 'roles');
  res.json({ ok: true });
}));

// ---- Categories & channels ---------------------------------------------------

r.post('/:id/categories', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_CHANNELS);
  const { name } = parse(z.object({ name: z.string().trim().min(1).max(40) }), req.body);
  const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 p FROM categories WHERE community_id = ?').get(ctx.community.id).p;
  const id = newId();
  db.prepare('INSERT INTO categories (id, community_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)').run(id, ctx.community.id, name, pos, now());
  audit(ctx.community.id, req.user.id, 'category.create', 'category', id, { name });
  changed(ctx.community.id, 'channels');
  res.status(201).json({ id, name, position: pos });
}));

r.patch('/:id/categories/:catId', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_CHANNELS);
  const body = parse(z.object({ name: z.string().trim().min(1).max(40).optional(), position: z.number().int().min(0).optional() }), req.body);
  const cat = db.prepare('SELECT * FROM categories WHERE id = ? AND community_id = ?').get(req.params.catId, ctx.community.id);
  if (!cat) throw notFound();
  db.prepare('UPDATE categories SET name = ?, position = ? WHERE id = ?').run(body.name ?? cat.name, body.position ?? cat.position, cat.id);
  changed(ctx.community.id, 'channels');
  res.json({ ok: true });
}));

r.delete('/:id/categories/:catId', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_CHANNELS);
  db.prepare('DELETE FROM categories WHERE id = ? AND community_id = ?').run(req.params.catId, ctx.community.id);
  audit(ctx.community.id, req.user.id, 'category.delete', 'category', req.params.catId);
  changed(ctx.community.id, 'channels');
  res.json({ ok: true });
}));

const channelBody = z.object({
  name: z.string().trim().min(1).max(60).transform((s) => s.replace(/\s+/g, '-').toLowerCase()).optional(),
  type: z.enum(['text', 'voice', 'forum', 'announcement']).optional(),
  topic: z.string().max(300).optional(),
  category_id: z.string().nullable().optional(),
  is_private: z.boolean().optional(),
  position: z.number().int().min(0).optional(),
  slowmode_seconds: z.number().int().min(0).max(21600).optional(),
  forum_tags: z.array(z.string().trim().min(1).max(24)).max(20).optional(),
  allowed_role_ids: z.array(z.string()).optional(),
  allowed_user_ids: z.array(z.string()).optional(),
});

function applyPrivateAccess(channelId, communityId, roleIds = [], userIds = []) {
  const validRoles = new Set(db.prepare('SELECT id FROM roles WHERE community_id = ?').all(communityId).map((x) => x.id));
  for (const rid of roleIds.filter((x) => validRoles.has(x))) {
    db.prepare(`INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES (?, 'role', ?, ?, 0)
      ON CONFLICT(channel_id, target_type, target_id) DO UPDATE SET allow = allow | excluded.allow`).run(channelId, rid, P.VIEW_CHANNEL);
  }
  for (const uid of userIds) {
    if (!db.prepare('SELECT 1 FROM members WHERE community_id = ? AND user_id = ?').get(communityId, uid)) continue;
    db.prepare(`INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES (?, 'member', ?, ?, 0)
      ON CONFLICT(channel_id, target_type, target_id) DO UPDATE SET allow = allow | excluded.allow`).run(channelId, uid, P.VIEW_CHANNEL);
  }
}

r.post('/:id/channels', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_CHANNELS);
  const body = parse(channelBody.extend({ name: channelBody.shape.name.unwrap(), type: z.enum(['text', 'voice', 'forum', 'announcement']) }), req.body);
  if (body.type === 'voice') body.name = req.body.name.trim().slice(0, 60);
  if (body.category_id && !db.prepare('SELECT 1 FROM categories WHERE id = ? AND community_id = ?').get(body.category_id, ctx.community.id)) throw badRequest('Categoria inválida.');
  if (db.prepare('SELECT COUNT(*) n FROM channels WHERE community_id = ?').get(ctx.community.id).n >= 500) throw badRequest('Limite de 500 canais.');
  const id = newId();
  const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 p FROM channels WHERE community_id = ? AND category_id IS ?').get(ctx.community.id, body.category_id || null).p;
  db.prepare(`INSERT INTO channels (id, community_id, category_id, type, name, topic, is_private, position, slowmode_seconds, forum_tags, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, ctx.community.id, body.category_id || null, body.type, body.name, body.topic || '',
    body.is_private ? 1 : 0, pos, body.slowmode_seconds || 0, JSON.stringify(body.forum_tags || []), now());
  if (body.is_private) applyPrivateAccess(id, ctx.community.id, body.allowed_role_ids, [...(body.allowed_user_ids || []), req.user.id]);
  if (body.type === 'announcement') {
    for (const key of ['member', 'visitor']) {
      const role = db.prepare('SELECT id FROM roles WHERE community_id = ? AND key = ?').get(ctx.community.id, key);
      if (role) db.prepare(`INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES (?, 'role', ?, 0, ?)
        ON CONFLICT(channel_id, target_type, target_id) DO UPDATE SET deny = deny | excluded.deny`).run(id, role.id, P.SEND_MESSAGES);
    }
  }
  audit(ctx.community.id, req.user.id, 'channel.create', 'channel', id, { name: body.name, type: body.type, private: !!body.is_private });
  changed(ctx.community.id, 'channels');
  res.status(201).json({ id });
}));

r.patch('/:id/channels/:channelId', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_CHANNELS);
  const ch = db.prepare('SELECT * FROM channels WHERE id = ? AND community_id = ?').get(req.params.channelId, ctx.community.id);
  if (!ch) throw notFound('Canal não encontrado.');
  const body = parse(channelBody, req.body);
  if (ch.type === 'voice' && req.body.name) body.name = String(req.body.name).trim().slice(0, 60);
  db.prepare(`UPDATE channels SET name = ?, topic = ?, category_id = ?, is_private = ?, position = ?, slowmode_seconds = ?, forum_tags = ? WHERE id = ?`).run(
    body.name ?? ch.name, body.topic ?? ch.topic, body.category_id !== undefined ? body.category_id : ch.category_id,
    body.is_private !== undefined ? (body.is_private ? 1 : 0) : ch.is_private, body.position ?? ch.position,
    body.slowmode_seconds ?? ch.slowmode_seconds, body.forum_tags ? JSON.stringify(body.forum_tags) : ch.forum_tags, ch.id);
  if (body.is_private && (body.allowed_role_ids || body.allowed_user_ids)) applyPrivateAccess(ch.id, ctx.community.id, body.allowed_role_ids, body.allowed_user_ids);
  audit(ctx.community.id, req.user.id, 'channel.update', 'channel', ch.id, { name: body.name ?? ch.name });
  changed(ctx.community.id, 'channels');
  res.json({ ok: true });
}));

r.delete('/:id/channels/:channelId', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_CHANNELS);
  const ch = db.prepare('SELECT * FROM channels WHERE id = ? AND community_id = ?').get(req.params.channelId, ctx.community.id);
  if (!ch) throw notFound();
  db.prepare('DELETE FROM channels WHERE id = ?').run(ch.id);
  audit(ctx.community.id, req.user.id, 'channel.delete', 'channel', ch.id, { name: ch.name });
  changed(ctx.community.id, 'channels');
  res.json({ ok: true });
}));

/** Channel permission overwrites (per role or per member). */
r.get('/:id/channels/:channelId/overwrites', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_CHANNELS);
  const ch = db.prepare('SELECT id FROM channels WHERE id = ? AND community_id = ?').get(req.params.channelId, ctx.community.id);
  if (!ch) throw notFound();
  const rows = db.prepare('SELECT * FROM channel_overwrites WHERE channel_id = ?').all(ch.id);
  res.json(rows.map((o) => ({ ...o, user: o.target_type === 'member' ? publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(o.target_id)) : undefined })));
}));

r.put('/:id/channels/:channelId/overwrites', ah(async (req, res) => {
  const ctx = requirePerm(req.params.id, req.user.id, P.MANAGE_CHANNELS);
  const ch = db.prepare('SELECT id FROM channels WHERE id = ? AND community_id = ?').get(req.params.channelId, ctx.community.id);
  if (!ch) throw notFound();
  const body = parse(z.object({ target_type: z.enum(['role', 'member']), target_id: z.string(), allow: z.number().int().min(0), deny: z.number().int().min(0) }), req.body);
  if (!has(ctx.perms, P.MANAGE_ROLES) && !ctx.isOwner) throw forbidden('Requer permissão de gerenciar cargos.');
  if (body.allow === 0 && body.deny === 0) {
    db.prepare('DELETE FROM channel_overwrites WHERE channel_id = ? AND target_type = ? AND target_id = ?').run(ch.id, body.target_type, body.target_id);
  } else {
    db.prepare(`INSERT INTO channel_overwrites (channel_id, target_type, target_id, allow, deny) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(channel_id, target_type, target_id) DO UPDATE SET allow = excluded.allow, deny = excluded.deny`).run(ch.id, body.target_type, body.target_id, body.allow, body.deny);
  }
  audit(ctx.community.id, req.user.id, 'channel.permissions', 'channel', ch.id, body);
  changed(ctx.community.id, 'channels');
  res.json({ ok: true });
}));

// ---- Notification level -------------------------------------------------------

r.put('/:id/notify-level', ah(async (req, res) => {
  requireMember(req.params.id, req.user.id);
  const { level } = parse(z.object({ level: z.enum(['all', 'mentions', 'none']) }), req.body);
  db.prepare(`INSERT INTO community_notify_settings (user_id, community_id, level) VALUES (?, ?, ?)
    ON CONFLICT(user_id, community_id) DO UPDATE SET level = excluded.level`).run(req.user.id, req.params.id, level);
  res.json({ ok: true });
}));

export default r;
