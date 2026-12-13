import { io } from 'socket.io-client';

let socket = null;
export function getSocket() {
  if (!socket) {
    socket = io({ withCredentials: true, transports: ['websocket', 'polling'], autoConnect: false });
  }
  return socket;
}
export function connectSocket() { const s = getSocket(); if (!s.connected) s.connect(); return s; }
export function disconnectSocket() { if (socket) { socket.disconnect(); socket = null; } }
export const emitAck = (event, payload) => getSocket().timeout(10000).emitWithAck(event, payload).catch(() => ({ ok: false, error: 'Sem resposta do servidor.' }));
