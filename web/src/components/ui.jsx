import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { useUi, useLiveUser } from '../lib/store.jsx';
import { initials } from '../lib/format.js';

const palette = ['#7c6cff', '#3ecf8e', '#f5b942', '#ff6b6b', '#4fc3f7', '#e879f9', '#fb923c', '#22d3ee'];
export const colorFor = (s = '') => palette[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % palette.length];

export function Avatar({ user, size = 36, status = false, ring }) {
  const live = useLiveUser(user);
  const u = live || {};
  const st = u.status || 'offline';
  return (
    <div className="avatar" style={{ width: size, height: size, fontSize: size * 0.38, background: u.avatar_url ? 'transparent' : colorFor(u.id || u.username || '?'), '--dot-border': ring }}>
      {u.avatar_url ? <img src={u.avatar_url} alt="" loading="lazy" /> : initials(u.display_name || u.username)}
      {status && <span className={`status-dot ${st}`} title={st} />}
    </div>
  );
}

export function CommunityIcon({ community, size = 48, radius = 14 }) {
  return (
    <div style={{ width: size, height: size, borderRadius: radius, background: community?.icon_url ? 'transparent' : colorFor(community?.id || ''), display: 'grid', placeItems: 'center', overflow: 'hidden', fontWeight: 800, color: '#fff', fontSize: size * 0.34, flexShrink: 0 }}>
      {community?.icon_url ? <img src={community.icon_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : initials(community?.name)}
    </div>
  );
}

export function Modal({ title, subtitle, children, footer, onClose, size = '', closeOnBackdrop = true }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => closeOnBackdrop && e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${size}`} role="dialog" aria-modal="true">
        {title && (
          <div className="modal-head row between" style={{ alignItems: 'flex-start' }}>
            <div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
            {onClose && <button className="icon-btn" onClick={onClose} aria-label="Fechar"><X size={18} /></button>}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Toasts() {
  const { toasts, setToasts } = useUi();
  return createPortal(
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.type || ''}`} onClick={() => { t.onClick?.(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>
          {t.type === 'error' ? <AlertTriangle size={18} color="var(--danger)" /> : t.type === 'success' ? <CheckCircle2 size={18} color="var(--success)" /> : <Info size={18} color="var(--accent-2)" />}
          <div className="grow"><div className="t-title">{t.title}</div>{t.body && <div className="t-body">{t.body}</div>}</div>
        </div>
      ))}
    </div>,
    document.body,
  );
}

export function ConfirmHost() {
  const { confirmState, setConfirm } = useUi();
  const [input, setInput] = useState('');
  useEffect(() => setInput(''), [confirmState]);
  if (!confirmState) return null;
  const close = (v) => { confirmState.resolve(v); setConfirm(null); };
  const needs = confirmState.typeToConfirm;
  return (
    <Modal title={confirmState.title} onClose={() => close(false)} footer={<>
      <button className="btn subtle" onClick={() => close(false)}>Cancelar</button>
      <button className={`btn ${confirmState.danger ? 'danger' : 'primary'}`} disabled={needs && input !== needs} onClick={() => close(confirmState.prompt ? input : true)}>{confirmState.confirmLabel || 'Confirmar'}</button>
    </>}>
      {confirmState.body && <p className="text-2" style={{ marginTop: 0 }}>{confirmState.body}</p>}
      {(needs || confirmState.prompt) && <input className="input" autoFocus value={input} placeholder={needs || confirmState.placeholder || ''} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (!needs || input === needs) && close(confirmState.prompt ? input : true)} />}
    </Modal>
  );
}

/** Positioned floating layer anchored at a point; closes on outside click / Escape. */
export function Floating({ x, y, onClose, children, className = 'menu', width = 220 }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
  }, [x, y]);
  useEffect(() => {
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const onKey = (e) => e.key === 'Escape' && onClose();
    setTimeout(() => window.addEventListener('mousedown', onDown), 0);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  return createPortal(<div ref={ref} className={className} style={{ ...pos, minWidth: className === 'menu' ? width : undefined }}>{children}</div>, document.body);
}

export function Menu({ anchor, items, onClose }) {
  return (
    <Floating x={anchor.x} y={anchor.y} onClose={onClose}>
      {items.filter(Boolean).map((it, i) => it === '-' ? <div key={i} className="menu-sep" /> : (
        <button key={i} className={`menu-item ${it.danger ? 'danger' : ''}`} onClick={() => { onClose(); it.onClick(); }}>
          {it.icon}{it.label}
        </button>
      ))}
    </Floating>
  );
}

/** Hook returning [menuElement, openMenu(event, items)] */
export function useMenu() {
  const [state, setState] = useState(null);
  const open = (e, items) => {
    e.preventDefault(); e.stopPropagation();
    const rect = e.currentTarget?.getBoundingClientRect?.();
    setState({ anchor: e.type === 'contextmenu' || !rect ? { x: e.clientX, y: e.clientY } : { x: rect.left, y: rect.bottom + 4 }, items });
  };
  const el = state ? <Menu anchor={state.anchor} items={state.items} onClose={() => setState(null)} /> : null;
  return [el, open];
}

export const EMOJIS = ['👍', '❤️', '😂', '🔥', '🎉', '😮', '😢', '🙏', '👀', '✅', '❌', '💯', '🚀', '👏', '🤔', '😍', '😎', '🥳', '😅', '🙌', '💡', '⭐', '📌', '⚡', '🤝', '💪', '😴', '🤯', '😡', '🫡', '👋', '☕', '🍕', '🎮', '🎧', '📚', '💻', '🐛', '✨', '🌟', '💜', '💚', '💙', '🧡', '🤍', '🖤', '😁', '😊', '😉', '🙂', '🙃', '😬', '😇', '🤩', '😤', '😭', '🥲', '🤗', '🤫', '🤐', '👌', '✌️', '🤞', '👊'];

export function EmojiPicker({ x, y, onPick, onClose }) {
  return (
    <Floating x={x} y={y} onClose={onClose} className="emoji-picker">
      <div className="emoji-grid">
        {EMOJIS.map((e) => <button key={e} onClick={() => { onPick(e); onClose(); }}>{e}</button>)}
      </div>
    </Floating>
  );
}

export function Spinner({ size = 18 }) { return <div className="spinner" style={{ width: size, height: size }} />; }

export function Empty({ icon, title, children }) {
  return <div className="empty">{icon && <div className="empty-icon">{icon}</div>}{title && <h3>{title}</h3>}<div>{children}</div></div>;
}

export function Switch({ checked, onChange, disabled }) {
  return <label className="switch"><input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span /></label>;
}

export function Logo({ to = '/' }) {
  return <a className="logo" href={to}><span className="mark"><svg width="16" height="16" viewBox="0 0 64 64"><path d="M14 10h16c12 0 20 9 20 22s-8 22-20 22H14z" fill="none" stroke="#fff" strokeWidth="8" strokeLinejoin="round" /><circle cx="30" cy="32" r="5" fill="#fff" /></svg></span>dixs</a>;
}

export function PlanGate({ feature, plan, children, label = 'Este recurso' }) {
  if (plan?.features?.[feature]) return children;
  return (
    <div className="alert info row between">
      <span>{label} está disponível em planos superiores{plan?.name ? ` (atual: ${plan.name})` : ''}.</span>
      <a className="btn sm primary" href="/app/billing">Ver planos</a>
    </div>
  );
}
