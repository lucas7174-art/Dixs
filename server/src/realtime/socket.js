import { Server } from 'socket.io';
import { parseCookie } from 'cookie';
import { db } from '../db.js';
import { config } from '../config.js';
import { resolveAuth } from '../lib/auth.js';
import { P, has, channelAccess, memberContext } from '../lib/permissions.js';
import { publicUser } from '../lib/serialize.js';
import { notify } from '../lib/notify.js';
import { newId, now } from '../lib/util.js';
import { log } from '../lib/logger.js';
import { setIo, rooms, emitTo } from './hub.js';
import { addSocket, removeSocket } from './presence.js';

/** voice channel id -> Map<socketId, state> */
const voice = new Map();
/** socket id -> voice channel id */
const socketVoice = new Map();
/** channel id -> current voice_sessions.id */
const voiceSessions = new Map();

let ioRef = null;

const voiceRoom = (id) => `voice:${id}`;

function voiceList(channelId) {
  return [...(voice.get(channelId)?.values() || [])].map((s) => ({ socket_id: s.socketId, user: s.user, muted: s.muted, deafened: s.deafened, video: s.video, screen: s.screen, server_muted: s.serverMuted }));
}

/** Broadcast the participant list of a voice room to whoever can see that channel. */
function publishVoice(channel) {
  const payload = { channel_id: channel.id, community_id: channel.community_id, participants: voiceList(channel.id) };
  if (channel.community_id) emitTo(rooms.community(channel.community_id), 'voice:state', payload);
  else for (const p of db.prepare('SELECT user_id FROM channel_participants WHERE channel_id = ?').all(channel.id)) emitTo(rooms.user(p.user_id), 'voice:state', payload);
}

function leaveVoice(socket) {
  const channelId = socketVoice.get(socket.id);
  if (!channelId) return;
  socketVoice.delete(socket.id);
  const map = voice.get(channelId);
  map?.delete(socket.id);
  socket.leave(voiceRoom(channelId));
  socket.to(voiceRoom(channelId)).emit('voice:peer-left', { socket_id: socket.id });
  if (!map || map.size === 0) {
    voice.delete(channelId);
    const sid = voiceSessions.get(channelId);
    if (sid) { db.prepare('UPDATE voice_sessions SET ended_at = ? WHERE id = ?').run(now(), sid); voiceSessions.delete(channelId); }
  }
  const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
  if (channel) publishVoice(channel);
}

export function kickFromVoice(userId, communityId) {
  if (!ioRef) return;
  for (const [channelId, map] of voice) {
    for (const [sid, s] of map) {
      if (s.user.id !== userId) continue;
      const ch = db.prepare('SELECT community_id FROM channels WHERE id = ?').get(channelId);
      if (communityId && ch?.community_id !== communityId) continue;
      const sock = ioRef.sockets.sockets.get(sid);
      if (sock) { sock.emit('voice:kicked', { channel_id: channelId }); leaveVoice(sock); }
    }
  }
}

/** Push a user's presence to friends and to every community they belong to. */
export function broadcastPresence(user) {
  if (!ioRef) return;
  const payload = publicUser(user);
  for (const m of db.prepare('SELECT community_id FROM members WHERE user_id = ?').all(user.id)) ioRef.to(rooms.community(m.community_id)).emit('presence', payload);
  for (const f of db.prepare(`SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END uid FROM friendships WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`).all(user.id, user.id, user.id)) {
    ioRef.to(rooms.user(f.uid)).emit('presence', payload);
  }
  ioRef.to(rooms.user(user.id)).emit('presence', payload);
}

function iceServers() {
  const list = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (config.turn.urls.length) list.push({ urls: config.turn.urls, username: config.turn.username, credential: config.turn.credential });
  return list;
}

/** Wraps a socket handler: catches errors and replies through the ack callback. */
const handle = (fn) => async (payload, ack) => {
  const reply = typeof ack === 'function' ? ack : () => {};
  try { reply({ ok: true, ...(await fn(payload || {})) }); }
  catch (err) { reply({ ok: false, error: err.status ? err.message : 'Erro interno.' }); if (!err.status) log.error('socket handler error', { err }); }
};

export function attachSocket(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: config.appUrl, credentials: true },
    maxHttpBufferSize: 1e6,
  });
  ioRef = io;
  setIo(io);

  io.use((socket, next) => {
    const cookies = parseCookie(socket.handshake.headers.cookie || '');
    const token = socket.handshake.auth?.token;
    const auth = resolveAuth(cookies[config.cookieName], token ? `Bot ${token}` : undefined);
    if (!auth || auth.user.disabled_at) return next(new Error('unauthorized'));
    socket.data.userId = auth.user.id;
    next();
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId;
    const me = () => db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    socket.join(rooms.user(userId));
    for (const m of db.prepare('SELECT community_id FROM members WHERE user_id = ?').all(userId)) socket.join(rooms.community(m.community_id));
    if (addSocket(userId) === 1) broadcastPresence(me());
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now(), userId);

    socket.on('channel:subscribe', handle(({ channel_id }) => {
      const { channel } = channelAccess(String(channel_id), userId);
      for (const room of socket.rooms) if (room.startsWith('channel:') && room !== rooms.channel(channel.id)) socket.leave(room);
      socket.join(rooms.channel(channel.id));
      return {};
    }));

    socket.on('channel:unsubscribe', ({ channel_id } = {}) => socket.leave(rooms.channel(String(channel_id))));

    socket.on('typing', handle(({ channel_id }) => {
      const { channel, perms } = channelAccess(String(channel_id), userId);
      if (!has(perms, P.SEND_MESSAGES)) return {};
      const u = me();
      const payload = { channel_id: channel.id, user: { id: u.id, display_name: u.display_name } };
      if (channel.community_id) socket.to(rooms.channel(channel.id)).emit('typing', payload);
      else for (const p of db.prepare('SELECT user_id FROM channel_participants WHERE channel_id = ? AND user_id != ?').all(channel.id, userId)) emitTo(rooms.user(p.user_id), 'typing', payload);
      return {};
    }));

    // ---- Voice / video ---------------------------------------------------------------
    socket.on('voice:states', handle(({ community_id }) => {
      const ctx = memberContext(String(community_id), userId);
      if (!ctx?.member) return { states: {} };
      const states = {};
      for (const [channelId] of voice) {
        try {
          const { channel } = channelAccess(channelId, userId);
          if (channel.community_id === ctx.community.id) states[channelId] = voiceList(channelId);
        } catch { /* not visible */ }
      }
      return { states };
    }));

    socket.on('voice:join', handle(({ channel_id }) => {
      const { channel, perms } = channelAccess(String(channel_id), userId);
      if (!['voice', 'dm', 'group_dm'].includes(channel.type)) throw Object.assign(new Error('Este canal não suporta voz.'), { status: 400 });
      if (!has(perms, P.CONNECT)) throw Object.assign(new Error('Você não pode entrar nesta sala.'), { status: 403 });
      leaveVoice(socket);
      // One voice connection per user: drop other sockets of the same user.
      for (const [, map] of voice) for (const [sid, s] of map) if (s.user.id === userId && sid !== socket.id) { const o = io.sockets.sockets.get(sid); if (o) { o.emit('voice:kicked', { reason: 'elsewhere' }); leaveVoice(o); } }
      if (!voice.has(channel.id)) voice.set(channel.id, new Map());
      const u = me();
      const canSpeak = has(perms, P.SPEAK);
      const state = { socketId: socket.id, user: publicUser(u), muted: !canSpeak, deafened: false, video: false, screen: false, serverMuted: !canSpeak };
      const existing = voiceList(channel.id);
      voice.get(channel.id).set(socket.id, state);
      socketVoice.set(socket.id, channel.id);
      socket.join(voiceRoom(channel.id));
      if (!voiceSessions.has(channel.id)) {
        const sid = newId();
        db.prepare('INSERT INTO voice_sessions (id, channel_id, started_at) VALUES (?, ?, ?)').run(sid, channel.id, now());
        voiceSessions.set(channel.id, sid);
        // Ringing: starting a call in a DM notifies the other participants.
        if (!channel.community_id) {
          for (const p of db.prepare('SELECT user_id FROM channel_participants WHERE channel_id = ? AND user_id != ?').all(channel.id, userId)) {
            notify(p.user_id, { type: 'call', title: `${u.display_name} está chamando você`, body: 'Chamada de voz', link: `/app/dm/${channel.id}?call=1`, data: { channel_id: channel.id } });
          }
        }
      }
      socket.to(voiceRoom(channel.id)).emit('voice:peer-joined', { socket_id: socket.id, user: state.user });
      publishVoice(channel);
      return { channel_id: channel.id, peers: existing, ice_servers: iceServers(), session_id: voiceSessions.get(channel.id), can_speak: canSpeak, can_video: has(perms, P.VIDEO) };
    }));

    socket.on('voice:leave', handle(() => { leaveVoice(socket); return {}; }));

    socket.on('voice:signal', ({ to, data } = {}) => {
      const channelId = socketVoice.get(socket.id);
      if (!channelId || socketVoice.get(to) !== channelId) return;
      io.to(to).emit('voice:signal', { from: socket.id, data });
    });

    socket.on('voice:update', handle((patch) => {
      const channelId = socketVoice.get(socket.id);
      if (!channelId) return {};
      const state = voice.get(channelId)?.get(socket.id);
      const { channel, perms } = channelAccess(channelId, userId);
      if (patch.muted !== undefined) state.muted = state.serverMuted ? true : !!patch.muted;
      if (patch.deafened !== undefined) state.deafened = !!patch.deafened;
      if (patch.video !== undefined) state.video = has(perms, P.VIDEO) ? !!patch.video : false;
      if (patch.screen !== undefined) state.screen = has(perms, P.VIDEO) ? !!patch.screen : false;
      publishVoice(channel);
      io.to(voiceRoom(channelId)).emit('voice:peer-update', { socket_id: socket.id, muted: state.muted, deafened: state.deafened, video: state.video, screen: state.screen, server_muted: state.serverMuted });
      return { state: { muted: state.muted, video: state.video, screen: state.screen } };
    }));

    socket.on('voice:moderate', handle(({ channel_id, socket_id, action }) => {
      const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(String(channel_id));
      if (!channel?.community_id) throw Object.assign(new Error('Ação indisponível.'), { status: 400 });
      const ctx = memberContext(channel.community_id, userId);
      const target = voice.get(channel.id)?.get(socket_id);
      if (!target) throw Object.assign(new Error('Participante não encontrado.'), { status: 404 });
      const tctx = memberContext(channel.community_id, target.user.id);
      if (!ctx.isOwner && tctx?.topPosition >= ctx.topPosition) throw Object.assign(new Error('Você não pode moderar este participante.'), { status: 403 });
      if (action === 'mute' || action === 'unmute') {
        if (!has(ctx.perms, P.MUTE_MEMBERS)) throw Object.assign(new Error('Sem permissão.'), { status: 403 });
        target.serverMuted = action === 'mute';
        if (target.serverMuted) target.muted = true;
        io.to(socket_id).emit('voice:server-mute', { muted: target.serverMuted });
        io.to(voiceRoom(channel.id)).emit('voice:peer-update', { socket_id, muted: target.muted, deafened: target.deafened, video: target.video, screen: target.screen, server_muted: target.serverMuted });
      } else if (action === 'disconnect') {
        if (!has(ctx.perms, P.MOVE_MEMBERS)) throw Object.assign(new Error('Sem permissão.'), { status: 403 });
        const sock = io.sockets.sockets.get(socket_id);
        if (sock) { sock.emit('voice:kicked', { channel_id: channel.id, reason: 'moderator' }); leaveVoice(sock); }
      }
      publishVoice(channel);
      return {};
    }));

    /** Invite someone to the call you are in (notification with a deep link). */
    socket.on('voice:invite', handle(({ user_id }) => {
      const channelId = socketVoice.get(socket.id);
      if (!channelId) throw Object.assign(new Error('Você não está em uma chamada.'), { status: 400 });
      const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
      channelAccess(channelId, String(user_id)); // invitee must be able to see it
      const u = me();
      notify(String(user_id), { type: 'call', title: `${u.display_name} convidou você para uma chamada`, body: channel.name ? `🔊 ${channel.name}` : 'Chamada', link: channel.community_id ? `/app/c/${channel.community_id}/${channel.id}?join=1` : `/app/dm/${channel.id}?call=1`, communityId: channel.community_id });
      return {};
    }));

    socket.on('voice:transcript', ({ text } = {}) => {
      const channelId = socketVoice.get(socket.id);
      const sid = channelId && voiceSessions.get(channelId);
      if (!sid || typeof text !== 'string' || !text.trim()) return;
      db.prepare('INSERT INTO voice_transcripts (id, channel_id, session_key, user_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(newId(), channelId, sid, userId, text.trim().slice(0, 1000), now());
      io.to(voiceRoom(channelId)).emit('voice:caption', { socket_id: socket.id, user_id: userId, text: text.trim().slice(0, 1000) });
    });

    socket.on('disconnect', () => {
      leaveVoice(socket);
      if (removeSocket(userId) === 0) {
        db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now(), userId);
        const u = me();
        if (u) broadcastPresence(u);
      }
    });
  });

  return io;
}
