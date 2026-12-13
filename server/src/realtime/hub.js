/** Holds the Socket.IO server so route modules can emit without circular imports. */
let io = null;
export const setIo = (server) => { io = server; };
export const emitTo = (room, event, payload) => { if (io) io.to(room).emit(event, payload); };
export const rooms = {
  user: (id) => `user:${id}`,
  channel: (id) => `channel:${id}`,
  community: (id) => `community:${id}`,
};
/** Make every socket of a user join/leave a room (e.g. after joining a community). */
export async function userSocketsJoin(userId, room) { if (io) io.in(rooms.user(userId)).socketsJoin(room); }
export async function userSocketsLeave(userId, room) { if (io) io.in(rooms.user(userId)).socketsLeave(room); }
export async function disconnectUser(userId) { if (io) io.in(rooms.user(userId)).disconnectSockets(true); }
export const getIo = () => io;
