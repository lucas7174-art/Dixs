import { getSetting } from './settings.js';
import { db } from '../db.js';
import { safeJson } from './util.js';
import { isOnline } from '../realtime/presence.js';

export function publicUser(u, { viewerId } = {}) {
  if (!u) return null;
  const online = isOnline(u.id);
  const showStatus = u.privacy_show_online !== 0 || u.id === viewerId;
  let status = 'offline';
  if (u.is_bot) status = 'online';
  else if (online && showStatus) status = u.status === 'invisible' ? 'offline' : u.status;
  return {
    id: u.id, username: u.username, display_name: u.display_name, avatar_url: u.avatar_url,
    banner_color: u.banner_color, bio: u.bio, custom_status: u.custom_status, is_bot: !!u.is_bot,
    status, created_at: u.created_at,
  };
}

export function selfUser(u) {
  return {
    ...publicUser(u, { viewerId: u.id }),
    email: u.email, email_verified: !!u.email_verified_at, must_verify: !u.email_verified_at && !!getSetting('require_email_verification'), chosen_status: u.status,
    is_platform_admin: !!u.is_platform_admin, theme: u.theme,
    privacy: { dms: u.privacy_dms, friend_requests: u.privacy_friend_requests, show_online: !!u.privacy_show_online },
    notify_prefs: safeJson(u.notify_prefs, {}),
  };
}

const qUser = db.prepare('SELECT * FROM users WHERE id = ?');
const qAttachments = db.prepare('SELECT * FROM attachments WHERE message_id = ?');
const qReactions = db.prepare('SELECT emoji, user_id FROM reactions WHERE message_id = ? ORDER BY created_at');
const qMentions = db.prepare('SELECT user_id FROM message_mentions WHERE message_id = ?');
const qMsg = db.prepare('SELECT * FROM messages WHERE id = ?');

export const attachmentUrl = (a) => `/api/attachments/${a.id}/${encodeURIComponent(a.filename)}`;

export function serializeMessage(m, { userCache = new Map(), withReply = true } = {}) {
  const getUser = (id) => {
    if (!id) return null;
    if (!userCache.has(id)) userCache.set(id, publicUser(qUser.get(id)));
    return userCache.get(id);
  };
  const deleted = !!m.deleted_at;
  const reactions = [];
  if (!deleted) {
    const map = new Map();
    for (const r of qReactions.all(m.id)) {
      if (!map.has(r.emoji)) map.set(r.emoji, { emoji: r.emoji, count: 0, users: [] });
      const e = map.get(r.emoji); e.count++; e.users.push(r.user_id);
    }
    reactions.push(...map.values());
  }
  let reply = null;
  if (withReply && m.reply_to_id) {
    const rm = qMsg.get(m.reply_to_id);
    if (rm) reply = { id: rm.id, content: rm.deleted_at ? '' : rm.content.slice(0, 200), deleted: !!rm.deleted_at, author: getUser(rm.author_id) };
  }
  return {
    id: m.id, channel_id: m.channel_id, type: m.type,
    author: m.webhook_id ? { id: `webhook:${m.webhook_id}`, username: m.webhook_name, display_name: m.webhook_name, is_bot: true, is_webhook: true } : getUser(m.author_id),
    content: deleted ? '' : m.content, deleted,
    reply_to: reply, mention_everyone: !!m.mention_everyone,
    mentions: deleted ? [] : qMentions.all(m.id).map((r) => r.user_id),
    attachments: deleted ? [] : qAttachments.all(m.id).map((a) => ({ id: a.id, filename: a.filename, mime: a.mime, size: a.size, width: a.width, height: a.height, url: attachmentUrl(a) })),
    reactions, edited_at: m.edited_at, pinned: !!m.pinned_at, pinned_at: m.pinned_at, created_at: m.created_at,
  };
}

export function serializeCommunity(c, extra = {}) {
  return {
    id: c.id, name: c.name, description: c.description, icon_url: c.icon_url, banner_url: c.banner_url,
    accent_color: c.accent_color, visibility: c.visibility, join_mode: c.join_mode, member_limit: c.member_limit,
    rules: c.rules, tags: c.tags ? c.tags.split(',').filter(Boolean) : [], owner_id: c.owner_id, created_at: c.created_at,
    default_role_id: c.default_role_id,
    ...extra,
  };
}
