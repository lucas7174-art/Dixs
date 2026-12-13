import { useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate, useOutletContext } from 'react-router-dom';
import { Plus, Compass, Bell, Shield, Settings as Gear, Mic, MicOff, Headphones, PhoneOff, Signal, MessageCircle, Menu as MenuIcon, Check, Trash2, LogIn } from 'lucide-react';
import { DataProvider, useAuth, useData, useUi } from '../lib/store.jsx';
import { VoiceProvider, useVoice } from '../lib/voice.jsx';
import { api } from '../lib/api.js';
import { Avatar, CommunityIcon, Modal, Floating, useMenu, Empty } from '../components/ui.jsx';
import { fmtRelative, STATUS_LABEL } from '../lib/format.js';

export default function AppShell() {
  return (
    <DataProvider>
      <VoiceProvider>
        <Shell />
      </VoiceProvider>
    </DataProvider>
  );
}

/** Pages get `openNav` from the outlet context for the mobile hamburger. */
export const useShell = () => useOutletContext();

function Shell() {
  const { user, refresh } = useAuth();
  const [navOpen, setNavOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setNavOpen(false), [loc.pathname]);
  useNotificationAlerts();
  const [config, setConfig] = useState(null);
  useEffect(() => { api.get('/config').then(setConfig).catch(() => {}); }, []);
  const [resent, setResent] = useState(false);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100dvh' }}>
      {config?.maintenance_message && <div className="banner-bar warning">{config.maintenance_message}</div>}
      {!user.email_verified && (
        <div className="banner-bar">
          Confirme seu e-mail ({user.email}) para criar comunidades e enviar mensagens.
          <button disabled={resent} onClick={async () => { await api.post('/auth/resend-verification').catch(() => {}); setResent(true); }}>{resent ? 'Enviado ✓' : 'Reenviar e-mail'}</button>
          <button onClick={refresh}>Já confirmei</button>
        </div>
      )}
      <div className={`app ${navOpen ? 'nav-open' : ''}`} style={{ flex: 1, minHeight: 0 }} onClick={(e) => { if (navOpen && e.target === e.currentTarget) setNavOpen(false); }}>
        <Rail />
        <Outlet context={{ openNav: () => setNavOpen(true), closeNav: () => setNavOpen(false) }} />
      </div>
    </div>
  );
}

export function MobileNavButton() {
  const ctx = useOutletContext();
  return <button className="icon-btn mobile-only" onClick={ctx?.openNav} aria-label="Menu"><MenuIcon size={18} /></button>;
}

// ---------------------------------------------------------------------------
function Rail() {
  const { user } = useAuth();
  const { communities, dms, unreadNotifications, activity, readStates } = useData();
  const nav = useNavigate();
  const loc = useLocation();
  const [creating, setCreating] = useState(false);
  const [notifOpen, setNotifOpen] = useState(null);
  const dmUnread = dms.filter((d) => d.unread).length;
  const inHome = loc.pathname === '/app' || loc.pathname.startsWith('/app/dm');

  return (
    <nav className="rail" aria-label="Comunidades">
      <div className={`rail-item ${inHome ? 'active' : ''}`}>
        <span className="pip" />
        <button className="rail-btn logo" title="Início e mensagens" onClick={() => nav('/app')}><MessageCircle size={22} /></button>
        {dmUnread > 0 && <span className="pill-count rail-badge">{dmUnread}</span>}
      </div>
      <div className="rail-item">
        <button className="rail-btn" title="Notificações" onClick={(e) => setNotifOpen(e.currentTarget.getBoundingClientRect())}><Bell size={20} /></button>
        {unreadNotifications > 0 && <span className="pill-count rail-badge">{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}
      </div>
      <div className="rail-sep" />
      {communities.map((c) => {
        const active = loc.pathname.startsWith(`/app/c/${c.id}`);
        const unread = !active && Object.entries(activity).some(([chid, a]) => a.community_id === c.id && a.at > (readStates[chid] || 0));
        return (
          <div key={c.id} className={`rail-item ${active ? 'active' : ''} ${unread ? 'unread' : ''}`} title={c.name}>
            <span className="pip" />
            <button className="rail-btn" style={{ padding: 0, background: 'transparent' }} onClick={() => nav(`/app/c/${c.id}`)}>
              <CommunityIcon community={c} size={48} radius={active ? 14 : 16} />
            </button>
          </div>
        );
      })}
      <div className="rail-item"><button className="rail-btn add" title="Criar ou entrar em comunidade" onClick={() => setCreating(true)}><Plus size={22} /></button></div>
      <div className={`rail-item ${loc.pathname === '/app/discover' ? 'active' : ''}`}><span className="pip" /><button className="rail-btn add" title="Descobrir comunidades" onClick={() => nav('/app/discover')}><Compass size={22} /></button></div>
      {user.is_platform_admin && <div className={`rail-item ${loc.pathname === '/app/admin' ? 'active' : ''}`}><span className="pip" /><button className="rail-btn" title="Painel da plataforma" onClick={() => nav('/app/admin')}><Shield size={20} /></button></div>}
      {creating && <CreateCommunityModal onClose={() => setCreating(false)} />}
      {notifOpen && <NotificationsPopover anchor={notifOpen} onClose={() => setNotifOpen(null)} />}
    </nav>
  );
}

// ---------------------------------------------------------------------------
export function CreateCommunityModal({ onClose }) {
  const { loadCommunities } = useData();
  const { toastError } = useUi();
  const nav = useNavigate();
  const [mode, setMode] = useState('create');
  const [form, setForm] = useState({ name: '', description: '', visibility: 'private', template: 'default' });
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const create = async () => {
    setBusy(true); setError(null);
    try {
      const c = await api.post('/communities', form);
      await loadCommunities();
      onClose();
      nav(`/app/c/${c.id}`);
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  const join = async () => {
    const code = invite.trim().split('/').filter(Boolean).pop();
    if (!code) return;
    setBusy(true);
    try {
      const r = await api.post(`/invites/${code}/accept`);
      await loadCommunities();
      onClose();
      nav(`/app/c/${r.community_id}`);
    } catch (err) { toastError(err); } finally { setBusy(false); }
  };

  return (
    <Modal title={mode === 'create' ? 'Criar comunidade' : 'Entrar em uma comunidade'} subtitle={mode === 'create' ? 'Seu espaço para conversar, organizar e se reunir.' : 'Cole um link ou código de convite.'} onClose={onClose}
      footer={<>
        <button className="btn subtle" onClick={() => setMode(mode === 'create' ? 'join' : 'create')}>{mode === 'create' ? 'Tenho um convite' : 'Criar a minha'}</button>
        <div className="grow" />
        {mode === 'create'
          ? <button className="btn primary" disabled={busy || form.name.trim().length < 2} onClick={create}>Criar comunidade</button>
          : <button className="btn primary" disabled={busy || !invite.trim()} onClick={join}><LogIn size={16} />Entrar</button>}
      </>}>
      {mode === 'create' ? (
        <>
          {error && <div className="alert error">{error.message}{error.code === 'plan_limit' && <> <a href="/app/billing">Ver planos</a></>}</div>}
          <div className="field"><label>Nome</label><input className="input" autoFocus maxLength={60} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Comunidade Dev Brasil" /></div>
          <div className="field"><label>Descrição</label><textarea className="textarea" maxLength={500} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Sobre o que é a comunidade?" /></div>
          <div className="field"><label>Modelo</label>
            <div className="seg">
              {[['default', 'Geral'], ['team', 'Equipe'], ['study', 'Estudos'], ['gaming', 'Gamers']].map(([k, l]) => <button key={k} className={form.template === k ? 'active' : ''} onClick={() => setForm({ ...form, template: k })}>{l}</button>)}
            </div>
          </div>
          <div className="field"><label>Visibilidade</label>
            <div className="seg">
              <button className={form.visibility === 'private' ? 'active' : ''} onClick={() => setForm({ ...form, visibility: 'private' })}>Privada</button>
              <button className={form.visibility === 'public' ? 'active' : ''} onClick={() => setForm({ ...form, visibility: 'public' })}>Pública</button>
            </div>
            <span className="hint">{form.visibility === 'public' ? 'Aparece na página Descobrir; qualquer pessoa pode entrar (ajustável depois).' : 'Apenas pessoas com convite podem entrar.'}</span>
          </div>
        </>
      ) : (
        <div className="field"><label>Convite</label><input className="input" autoFocus value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="https://.../invite/abc123 ou abc123" onKeyDown={(e) => e.key === 'Enter' && join()} /></div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
function NotificationsPopover({ anchor, onClose }) {
  const { setUnreadNotifications } = useData();
  const nav = useNavigate();
  const [items, setItems] = useState(null);
  useEffect(() => {
    api.get('/notifications').then((r) => setItems(r.items));
  }, []);
  const markAll = async () => { await api.post('/notifications/read'); setItems((x) => x.map((n) => ({ ...n, read_at: Date.now() }))); setUnreadNotifications(0); };
  const open = async (n) => {
    if (!n.read_at) { api.post('/notifications/read', { ids: [n.id] }); setUnreadNotifications((c) => Math.max(0, c - 1)); }
    onClose();
    if (n.link) nav(n.link);
  };
  return (
    <Floating x={anchor.right + 8} y={anchor.top} onClose={onClose} className="popover-card">
      <div className="row between" style={{ padding: '12px 14px', borderBottom: '1px solid var(--border)' }}>
        <b>Notificações</b>
        <div className="row" style={{ gap: 2 }}>
          <button className="icon-btn sm" title="Marcar todas como lidas" onClick={markAll}><Check size={15} /></button>
          <button className="icon-btn sm" title="Limpar" onClick={async () => { await api.del('/notifications'); setItems([]); setUnreadNotifications(0); }}><Trash2 size={15} /></button>
        </div>
      </div>
      <div style={{ maxHeight: 420, overflowY: 'auto', padding: 6 }}>
        {!items ? <div className="center-fill"><div className="spinner" /></div> : items.length === 0 ? <Empty icon={<Bell size={22} />} title="Tudo em dia">Nenhuma notificação.</Empty> : items.map((n) => (
          <button key={n.id} className="menu-item" style={{ alignItems: 'flex-start', opacity: n.read_at ? 0.6 : 1 }} onClick={() => open(n)}>
            <span className="dot-inline" style={{ background: n.read_at ? 'transparent' : 'var(--accent)', marginTop: 6 }} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div style={{ color: 'var(--text)', fontWeight: 600 }}>{n.title}</div>
              {n.body && <div className="small ellipsis">{n.body}</div>}
              <div className="tiny muted">{fmtRelative(n.created_at)}</div>
            </div>
          </button>
        ))}
      </div>
      <div style={{ padding: 8, borderTop: '1px solid var(--border)' }}><button className="btn subtle sm block" onClick={() => { onClose(); nav('/app/settings?tab=notifications'); }}>Preferências de notificação</button></div>
    </Floating>
  );
}

/** Toast + optional desktop notification + sound for incoming notifications. */
function useNotificationAlerts() {
  const { onNotification } = useData();
  const { user } = useAuth();
  const { toast } = useUi();
  const nav = useNavigate();
  const loc = useLocation();
  useEffect(() => onNotification((n) => {
    const prefs = user.notify_prefs || {};
    if (user.chosen_status === 'dnd') return;
    const here = n.data?.channel_id && loc.pathname.includes(n.data.channel_id) && !document.hidden;
    if (here) return;
    toast({ title: n.title, body: n.body, onClick: () => n.link && nav(n.link) });
    if (prefs.sound !== false) beep();
    if (prefs.desktop && document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      const dn = new Notification(n.title, { body: n.body, icon: '/favicon.svg', tag: n.id });
      dn.onclick = () => { window.focus(); if (n.link) nav(n.link); };
    }
  }), [onNotification, user, loc.pathname]); // eslint-disable-line react-hooks/exhaustive-deps
}

let ctx;
function beep() {
  try {
    ctx ||= new AudioContext();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(880, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.08);
    g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.26);
  } catch { /* no audio */ }
}

// ---------------------------------------------------------------------------
/** Bottom-of-sidebar panel: voice connection status + current user. */
export function UserPanel() {
  const { user, setMe, logout } = useAuth();
  const voice = useVoice();
  const nav = useNavigate();
  const [menu, openMenu] = useMenu();
  const setStatus = async (status) => setMe(await api.patch('/users/me', { status }));

  return (
    <>
      {voice.room && (
        <div className="voice-bar">
          <div className="row">
            <Signal size={16} color="var(--success)" />
            <div className="grow" style={{ minWidth: 0, cursor: 'pointer' }} onClick={() => nav(voice.room.communityId ? `/app/c/${voice.room.communityId}/${voice.room.channelId}` : `/app/dm/${voice.room.channelId}`)}>
              <div className="small bold" style={{ color: 'var(--success)' }}>Voz conectada</div>
              <div className="tiny muted ellipsis">{voice.room.name}</div>
            </div>
            <button className="icon-btn" title="Sair da chamada" onClick={voice.leave}><PhoneOff size={17} /></button>
          </div>
        </div>
      )}
      <div className="user-panel">
        <div className="who" onClick={(e) => openMenu(e, [
          ...['online', 'idle', 'dnd', 'invisible'].map((s) => ({ label: STATUS_LABEL[s], icon: <span className={`dot-inline status-dot ${s}`} style={{ position: 'static', border: 0 }} />, onClick: () => setStatus(s) })),
          '-',
          { label: 'Meu perfil', onClick: () => nav(`/app/u/${user.username}`) },
          { label: 'Configurações', onClick: () => nav('/app/settings') },
          { label: 'Planos e assinatura', onClick: () => nav('/app/billing') },
          '-',
          { label: 'Sair', danger: true, onClick: async () => { await logout(); nav('/'); } },
        ])}>
          <Avatar user={{ ...user, status: user.chosen_status === 'invisible' ? 'offline' : user.chosen_status }} size={34} status ring="var(--bg-0)" />
          <div style={{ minWidth: 0 }}>
            <div className="small bold ellipsis">{user.display_name}</div>
            <div className="tiny muted ellipsis">{user.custom_status || STATUS_LABEL[user.chosen_status]}</div>
          </div>
        </div>
        {voice.room && <>
          <button className={`icon-btn ${voice.local.muted ? 'danger' : ''}`} title={voice.local.muted ? 'Ativar microfone' : 'Silenciar'} onClick={() => voice.setMuted(!voice.local.muted)}>{voice.local.muted ? <MicOff size={17} /> : <Mic size={17} />}</button>
          <button className={`icon-btn ${voice.local.deafened ? 'danger' : ''}`} title="Ensurdecer" onClick={() => voice.setDeafened(!voice.local.deafened)}><Headphones size={17} /></button>
        </>}
        <button className="icon-btn" title="Configurações" onClick={() => nav('/app/settings')}><Gear size={17} /></button>
      </div>
      {menu}
    </>
  );
}
