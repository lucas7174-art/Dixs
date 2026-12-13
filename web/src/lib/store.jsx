import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { connectSocket, disconnectSocket, getSocket } from './socket.js';

// ---------------- Auth ----------------
const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, user: null, plan: null });
  const refresh = useCallback(async () => {
    try {
      const r = await api.get('/auth/me');
      setState({ loading: false, user: r.user, plan: r.plan || null });
      return r.user;
    } catch {
      setState({ loading: false, user: null, plan: null });
      return null;
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    document.documentElement.dataset.theme = state.user?.theme || localStorage.getItem('dixs-theme') || 'dark';
  }, [state.user?.theme]);
  const value = useMemo(() => ({
    ...state,
    refresh,
    setMe: (r) => setState((s) => ({ ...s, user: r.user ?? s.user, plan: r.plan ?? s.plan })),
    async logout() {
      await api.post('/auth/logout').catch(() => {});
      disconnectSocket();
      setState({ loading: false, user: null, plan: null });
    },
  }), [state, refresh]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => useContext(AuthCtx);

// ---------------- UI: toasts + confirm ----------------
const UiCtx = createContext(null);
let toastSeq = 0;

export function UiProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirm] = useState(null);
  const toast = useCallback((t) => {
    const id = ++toastSeq;
    const item = typeof t === 'string' ? { title: t } : t;
    setToasts((x) => [...x.slice(-4), { id, ...item }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), item.duration || 4500);
  }, []);
  const toastError = useCallback((err) => toast({ type: 'error', title: err?.message || 'Algo deu errado.' }), [toast]);
  const confirm = useCallback((opts) => new Promise((resolve) => setConfirm({ ...opts, resolve })), []);
  const value = useMemo(() => ({ toast, toastError, confirm, toasts, setToasts, confirmState, setConfirm }), [toast, toastError, confirm, toasts, confirmState]);
  return <UiCtx.Provider value={value}>{children}</UiCtx.Provider>;
}
export const useUi = () => useContext(UiCtx);

// ---------------- Realtime app data ----------------
const DataCtx = createContext(null);

export function DataProvider({ children }) {
  const { user } = useAuth();
  const [communities, setCommunities] = useState([]);
  const [dms, setDms] = useState([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [presence, setPresence] = useState({});
  const [connected, setConnected] = useState(false);
  const [voiceStates, setVoiceStates] = useState({}); // channelId -> participants
  const [activity, setActivity] = useState({}); // channelId -> { at, community_id }
  const [readStates, setReadStates] = useState({}); // channelId -> last_read_at
  const listeners = useRef(new Set());

  const loadCommunities = useCallback(() => api.get('/communities').then(setCommunities).catch(() => {}), []);
  const loadDms = useCallback(() => api.get('/dms').then(setDms).catch(() => {}), []);
  const loadNotifCount = useCallback(() => api.get('/notifications').then((r) => setUnreadNotifications(r.unread)).catch(() => {}), []);

  useEffect(() => {
    if (!user) return undefined;
    loadCommunities(); loadDms(); loadNotifCount();
    api.get('/read-states').then((rows) => setReadStates(Object.fromEntries(rows.map((r) => [r.channel_id, r.last_read_at])))).catch(() => {});
    const s = connectSocket();
    const on = (ev, fn) => { s.on(ev, fn); return () => s.off(ev, fn); };
    const offs = [
      on('connect', () => setConnected(true)),
      on('disconnect', () => setConnected(false)),
      on('communities:update', () => loadCommunities()),
      on('dms:update', () => loadDms()),
      on('presence', (u) => setPresence((p) => ({ ...p, [u.id]: u }))),
      on('notification', (n) => {
        setUnreadNotifications((c) => c + 1);
        for (const fn of listeners.current) fn(n);
      }),
      on('voice:state', ({ channel_id, participants }) => setVoiceStates((v) => ({ ...v, [channel_id]: participants }))),
      on('channel:activity', ({ channel_id, community_id, at }) => setActivity((a) => ({ ...a, [channel_id]: { at, community_id } }))),
      on('message:new', (m) => {
        setActivity((a) => ({ ...a, [m.channel_id]: { at: m.created_at, community_id: m.community_id } }));
        if (!m.community_id) loadDms();
      }),
    ];
    if (s.connected) setConnected(true);
    return () => offs.forEach((f) => f());
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const markRead = useCallback((channelId) => {
    setReadStates((r) => ({ ...r, [channelId]: Date.now() }));
    api.post(`/channels/${channelId}/ack`).catch(() => {});
  }, []);

  const value = useMemo(() => ({
    communities, setCommunities, loadCommunities, dms, loadDms, unreadNotifications, setUnreadNotifications, loadNotifCount,
    presence, connected, voiceStates, setVoiceStates, activity, readStates, markRead,
    onNotification: (fn) => { listeners.current.add(fn); return () => listeners.current.delete(fn); },
    socket: getSocket(),
  }), [communities, dms, unreadNotifications, presence, connected, voiceStates, activity, readStates, loadCommunities, loadDms, loadNotifCount, markRead]);
  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}
export const useData = () => useContext(DataCtx);

/** Merge live presence into a user object. */
export function useLiveUser(u) {
  const { presence } = useData() || {};
  if (!u) return u;
  return presence?.[u.id] ? { ...u, ...presence[u.id] } : u;
}

/** Subscribe to a socket event for the lifetime of a component. */
export function useSocketEvent(event, handler, deps = []) {
  useEffect(() => {
    const s = getSocket();
    s.on(event, handler);
    return () => s.off(event, handler);
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}
