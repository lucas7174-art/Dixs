import { db } from '../db.js';
import { forbidden, notFound } from './util.js';

/** Permission bit flags. Stored as an integer bitmask on roles and channel overwrites. */
export const P = {
  VIEW_CHANNEL: 1 << 0,
  SEND_MESSAGES: 1 << 1,
  ATTACH_FILES: 1 << 2,
  ADD_REACTIONS: 1 << 3,
  MENTION_EVERYONE: 1 << 4,
  MANAGE_MESSAGES: 1 << 5,
  PIN_MESSAGES: 1 << 6,
  CONNECT: 1 << 7,
  SPEAK: 1 << 8,
  VIDEO: 1 << 9,
  MUTE_MEMBERS: 1 << 10,
  MOVE_MEMBERS: 1 << 11,
  MANAGE_CHANNELS: 1 << 12,
  MANAGE_ROLES: 1 << 13,
  KICK_MEMBERS: 1 << 14,
  BAN_MEMBERS: 1 << 15,
  MANAGE_COMMUNITY: 1 << 16,
  CREATE_INVITE: 1 << 17,
  MANAGE_EVENTS: 1 << 18,
  MANAGE_INTEGRATIONS: 1 << 19,
  VIEW_AUDIT_LOG: 1 << 20,
  CREATE_POSTS: 1 << 21,
  USE_AI: 1 << 22,
  MODERATE_MEMBERS: 1 << 23, // timeouts / silence
  MANAGE_JOIN_REQUESTS: 1 << 24,
  ADMINISTRATOR: 1 << 30,
};

export const ALL = Object.values(P).reduce((a, b) => a | b, 0);

export const PERMISSION_LABELS = {
  VIEW_CHANNEL: 'Ver canais',
  SEND_MESSAGES: 'Enviar mensagens',
  ATTACH_FILES: 'Anexar arquivos',
  ADD_REACTIONS: 'Adicionar reações',
  MENTION_EVERYONE: 'Mencionar @todos',
  MANAGE_MESSAGES: 'Gerenciar mensagens',
  PIN_MESSAGES: 'Fixar mensagens',
  CONNECT: 'Conectar em voz',
  SPEAK: 'Falar',
  VIDEO: 'Vídeo e tela',
  MUTE_MEMBERS: 'Silenciar em voz',
  MOVE_MEMBERS: 'Desconectar de voz',
  MANAGE_CHANNELS: 'Gerenciar canais',
  MANAGE_ROLES: 'Gerenciar cargos',
  KICK_MEMBERS: 'Expulsar membros',
  BAN_MEMBERS: 'Banir membros',
  MANAGE_COMMUNITY: 'Gerenciar comunidade',
  CREATE_INVITE: 'Criar convites',
  MANAGE_EVENTS: 'Gerenciar eventos',
  MANAGE_INTEGRATIONS: 'Gerenciar integrações',
  VIEW_AUDIT_LOG: 'Ver registro de atividades',
  CREATE_POSTS: 'Publicar no fórum',
  USE_AI: 'Usar assistente de IA',
  MODERATE_MEMBERS: 'Silenciar membros (castigo)',
  MANAGE_JOIN_REQUESTS: 'Gerenciar solicitações de entrada',
  ADMINISTRATOR: 'Administrador (todas as permissões)',
};

const MEMBER_BASE =
  P.VIEW_CHANNEL | P.SEND_MESSAGES | P.ATTACH_FILES | P.ADD_REACTIONS | P.CONNECT | P.SPEAK | P.VIDEO |
  P.CREATE_INVITE | P.CREATE_POSTS | P.USE_AI;

/** Default roles created for every community. Position: higher = more authority. */
export const DEFAULT_ROLES = [
  { key: 'owner', name: 'Proprietário', color: '#f5b942', position: 100, permissions: ALL },
  { key: 'admin', name: 'Administrador', color: '#ff6b6b', position: 80, permissions: P.ADMINISTRATOR },
  {
    key: 'moderator', name: 'Moderador', color: '#4fc3f7', position: 60,
    permissions: MEMBER_BASE | P.MANAGE_MESSAGES | P.PIN_MESSAGES | P.MUTE_MEMBERS | P.MOVE_MEMBERS |
      P.KICK_MEMBERS | P.MODERATE_MEMBERS | P.VIEW_AUDIT_LOG | P.MANAGE_EVENTS | P.MANAGE_JOIN_REQUESTS | P.MENTION_EVERYONE,
  },
  { key: 'member', name: 'Membro', color: '#9aa0aa', position: 20, permissions: MEMBER_BASE },
  { key: 'visitor', name: 'Visitante', color: '#6b6f78', position: 10, permissions: P.VIEW_CHANNEL | P.ADD_REACTIONS | P.CONNECT },
];

export const has = (perms, flag) => (perms & P.ADMINISTRATOR) !== 0 || (perms & flag) === flag;

const qMember = db.prepare('SELECT * FROM members WHERE community_id = ? AND user_id = ?');
const qCommunity = db.prepare('SELECT * FROM communities WHERE id = ?');
const qMemberRoles = db.prepare(
  `SELECT r.* FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.community_id = ? AND mr.user_id = ?`
);
const qOverwrites = db.prepare('SELECT * FROM channel_overwrites WHERE channel_id = ?');
const qChannel = db.prepare('SELECT * FROM channels WHERE id = ?');
const qParticipant = db.prepare('SELECT 1 FROM channel_participants WHERE channel_id = ? AND user_id = ?');

/** Returns { member, community, roles, perms, topPosition, isOwner } or null if not a member. */
export function memberContext(communityId, userId) {
  const community = qCommunity.get(communityId);
  if (!community) return null;
  const member = qMember.get(communityId, userId);
  if (!member) return { community, member: null, roles: [], perms: 0, topPosition: -1, isOwner: false };
  const roles = qMemberRoles.all(communityId, userId);
  const isOwner = community.owner_id === userId;
  let perms = 0;
  let topPosition = 0;
  for (const r of roles) {
    perms |= r.permissions;
    topPosition = Math.max(topPosition, r.position);
  }
  if (isOwner) { perms = ALL; topPosition = Infinity; }
  if (perms & P.ADMINISTRATOR) perms = ALL;
  return { community, member, roles, perms, topPosition, isOwner };
}

/** Effective permissions in a channel after applying role and member overwrites. */
export function channelPermissions(channel, ctx) {
  if (!ctx?.member) return 0;
  if (ctx.isOwner || has(ctx.perms, P.ADMINISTRATOR)) return ALL;
  let perms = ctx.perms;
  const overwrites = qOverwrites.all(channel.id);
  if (overwrites.length) {
    const roleIds = new Set(ctx.roles.map((r) => r.id));
    let allow = 0, deny = 0;
    for (const o of overwrites) {
      if (o.target_type === 'role' && roleIds.has(o.target_id)) { allow |= o.allow; deny |= o.deny; }
    }
    perms = (perms & ~deny) | allow;
    const own = overwrites.find((o) => o.target_type === 'member' && o.target_id === ctx.member.user_id);
    if (own) perms = (perms & ~own.deny) | own.allow;
  }
  // Private channels require an explicit VIEW_CHANNEL allow through an overwrite.
  if (channel.is_private) {
    const roleIds = new Set(ctx.roles.map((r) => r.id));
    const explicit = overwrites.some(
      (o) => (o.allow & P.VIEW_CHANNEL) &&
        ((o.target_type === 'role' && roleIds.has(o.target_id)) || (o.target_type === 'member' && o.target_id === ctx.member.user_id))
    );
    if (!explicit && !has(ctx.perms, P.MANAGE_CHANNELS)) perms &= ~P.VIEW_CHANNEL;
  }
  if (!(perms & P.VIEW_CHANNEL)) return 0;
  // Timed-out members can read but not speak.
  if (ctx.member.muted_until && ctx.member.muted_until > Date.now()) {
    perms &= ~(P.SEND_MESSAGES | P.ADD_REACTIONS | P.SPEAK | P.CREATE_POSTS | P.ATTACH_FILES);
  }
  return perms;
}

/** Resolve channel access for a user (community channel or DM). Throws if not visible. */
export function channelAccess(channelId, userId) {
  const channel = qChannel.get(channelId);
  if (!channel) throw notFound('Canal não encontrado.');
  if (!channel.community_id) {
    if (!qParticipant.get(channelId, userId)) throw notFound('Conversa não encontrada.');
    const dmPerms = P.VIEW_CHANNEL | P.SEND_MESSAGES | P.ATTACH_FILES | P.ADD_REACTIONS | P.CONNECT | P.SPEAK | P.VIDEO | P.PIN_MESSAGES | P.USE_AI;
    return { channel, ctx: null, perms: dmPerms };
  }
  const ctx = memberContext(channel.community_id, userId);
  const perms = channelPermissions(channel, ctx);
  if (!has(perms, P.VIEW_CHANNEL)) throw notFound('Canal não encontrado.');
  return { channel, ctx, perms };
}

export function requireMember(communityId, userId) {
  const ctx = memberContext(communityId, userId);
  if (!ctx) throw notFound('Comunidade não encontrada.');
  if (!ctx.member) throw forbidden('Você não é membro desta comunidade.');
  return ctx;
}

export function requirePerm(communityId, userId, flag) {
  const ctx = requireMember(communityId, userId);
  if (!has(ctx.perms, flag)) throw forbidden();
  return ctx;
}

/** Role hierarchy: actor can only act on members whose highest role is below the actor's. */
export function canActOn(ctx, targetUserId) {
  if (ctx.isOwner) return targetUserId !== ctx.community.owner_id;
  if (targetUserId === ctx.community.owner_id) return false;
  const target = memberContext(ctx.community.id, targetUserId);
  if (!target?.member) return true;
  return ctx.topPosition > target.topPosition;
}

/** Channels in a community that the user can see. */
export function visibleChannels(communityId, userId) {
  const ctx = memberContext(communityId, userId);
  if (!ctx?.member) return [];
  return db.prepare('SELECT * FROM channels WHERE community_id = ? ORDER BY position, created_at').all(communityId)
    .map((c) => ({ ...c, perms: channelPermissions(c, ctx) }))
    .filter((c) => has(c.perms, P.VIEW_CHANNEL));
}
