/** In-memory presence: socket count per user. For multi-node deployments, back this with Redis. */
const sockets = new Map();
export const isOnline = (userId) => (sockets.get(userId) || 0) > 0;
export const addSocket = (userId) => { const n = (sockets.get(userId) || 0) + 1; sockets.set(userId, n); return n; };
export const removeSocket = (userId) => { const n = Math.max(0, (sockets.get(userId) || 0) - 1); if (n) sockets.set(userId, n); else sockets.delete(userId); return n; };
export const onlineCount = () => sockets.size;
