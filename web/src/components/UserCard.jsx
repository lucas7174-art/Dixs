import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessageSquare, UserPlus, Check, Ban } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth, useUi, useLiveUser } from '../lib/store.jsx';
import { Avatar, Floating, colorFor } from './ui.jsx';
import { STATUS_LABEL, fmtDate } from '../lib/format.js';
import { Markdown } from '../lib/markdown.jsx';

export function UserCard({ user, x, y, onClose, member, roles }) {
  const { user: me } = useAuth();
  const { toastError, toast } = useUi();
  const nav = useNavigate();
  const [profile, setProfile] = useState(null);
  const live = useLiveUser(profile || user);
  useEffect(() => { api.get(`/users/${user.id}`).then(setProfile).catch(() => setProfile(user)); }, [user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const openDm = async () => {
    try { const dm = await api.post('/dms', { user_id: user.id }); onClose(); nav(`/app/dm/${dm.id}`); } catch (err) { toastError(err); }
  };
  const addFriend = async () => {
    try { const r = await api.post('/users/me/friends', { username: user.username }); toast({ type: 'success', title: r.status === 'accepted' ? 'Agora vocês são amigos!' : 'Pedido de amizade enviado.' }); setProfile((p) => ({ ...p, relationship: r.status === 'accepted' ? 'friend' : 'outgoing' })); } catch (err) { toastError(err); }
  };
  const memberRoles = (member?.role_ids || []).map((id) => roles?.find((r) => r.id === id)).filter(Boolean);

  return (
    <Floating x={x + 12} y={y - 40} onClose={onClose} className="popover-card">
      <div style={{ height: 64, background: live.banner_color || colorFor(live.id) }} />
      <div style={{ padding: '0 16px 16px' }}>
        <div style={{ marginTop: -32, marginBottom: 8 }}><Avatar user={live} size={72} status ring="var(--bg-2)" /></div>
        <div style={{ fontSize: 18, fontWeight: 700 }}>{member?.nickname || live.display_name}</div>
        <div className="muted small">@{live.username}{live.is_bot && <span className="badge accent" style={{ marginLeft: 6 }}>BOT</span>}</div>
        <div className="small text-2" style={{ marginTop: 4 }}>{live.custom_status || STATUS_LABEL[live.status]}</div>
        {live.bio && <><div className="divider" style={{ margin: '12px 0' }} /><div className="label" style={{ marginBottom: 4 }}>Sobre</div><Markdown text={live.bio} className="small" /></>}
        {memberRoles.length > 0 && <><div className="label" style={{ margin: '12px 0 6px' }}>Cargos</div><div className="row wrap" style={{ gap: 4 }}>{memberRoles.map((r) => <span key={r.id} className="badge"><span className="color-swatch" style={{ background: r.color || 'var(--text-3)', width: 8, height: 8 }} />{r.name}</span>)}</div></>}
        <div className="tiny muted" style={{ marginTop: 12 }}>Membro do Dixs desde {fmtDate(live.created_at)}</div>
        {profile?.mutual_communities?.length > 0 && <div className="tiny muted">{profile.mutual_communities.length} comunidade(s) em comum</div>}
        {user.id !== me.id && !live.is_bot && (
          <div className="row" style={{ marginTop: 14, gap: 8 }}>
            <button className="btn primary sm grow" onClick={openDm}><MessageSquare size={15} />Mensagem</button>
            {profile?.relationship === 'none' && <button className="btn ghost sm" onClick={addFriend} title="Adicionar amigo"><UserPlus size={15} /></button>}
            {profile?.relationship === 'friend' && <span className="badge success"><Check size={12} />Amigos</span>}
            {profile?.relationship === 'outgoing' && <span className="badge">Pendente</span>}
            {profile?.relationship === 'blocked' && <span className="badge danger"><Ban size={12} />Bloqueado</span>}
          </div>
        )}
        <button className="btn subtle sm block" style={{ marginTop: 8 }} onClick={() => { onClose(); nav(`/app/u/${live.username}`); }}>Ver perfil completo</button>
      </div>
    </Floating>
  );
}
