import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { MessageSquare, UserPlus, Ban, Check, Clock, Bot } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth, useUi, useLiveUser } from '../lib/store.jsx';
import { Avatar, CommunityIcon, Spinner, Empty } from '../components/ui.jsx';
import { fmtDate, STATUS_LABEL } from '../lib/format.js';
import { Markdown } from '../lib/markdown.jsx';
import { MobileNavButton } from './AppShell.jsx';

export default function ProfilePage() {
  const { username } = useParams();
  const { user: me } = useAuth();
  const { toast, toastError, confirm } = useUi();
  const nav = useNavigate();
  const [p, setP] = useState(null);
  const [err, setErr] = useState(null);
  const load = () => api.get(`/users/by-username/${encodeURIComponent(username)}`).then(setP).catch((e) => setErr(e.message));
  useEffect(() => { setP(null); setErr(null); load(); }, [username]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = useLiveUser(p);
  if (err) return <Empty title="Perfil indisponível">{err}</Empty>;
  if (!p) return <div className="center-fill"><Spinner /></div>;
  const self = p.id === me.id;
  const u = live || p;

  const message = async () => { try { const dm = await api.post('/dms', { user_id: p.id }); nav(`/app/dm/${dm.id}`); } catch (e) { toastError(e); } };
  const addFriend = async () => { try { const r = await api.post('/users/me/friends', { username: p.username }); toast({ type: 'success', title: r.status === 'accepted' ? 'Agora vocês são amigos!' : 'Pedido enviado' }); load(); } catch (e) { toastError(e); } };
  const block = async () => {
    if (p.relationship === 'blocked') { await api.del(`/users/me/blocks/${p.id}`); load(); return; }
    if (await confirm({ title: `Bloquear ${p.display_name}?`, body: 'Esta pessoa não poderá enviar mensagens privadas nem pedidos de amizade para você. A amizade, se houver, será desfeita.', danger: true, confirmLabel: 'Bloquear' })) {
      try { await api.post(`/users/me/blocks/${p.id}`); load(); } catch (e) { toastError(e); }
    }
  };

  return (
    <div className="page-scroll">
      <div className="profile-banner" style={u.banner_color ? { background: u.banner_color } : undefined}><div style={{ padding: 12 }}><MobileNavButton /></div></div>
      <div style={{ maxWidth: 860, margin: '0 auto', padding: '0 24px 60px' }}>
        <div className="row wrap" style={{ alignItems: 'flex-end', marginTop: -54, gap: 18 }}>
          <div style={{ border: '6px solid var(--bg-0)', borderRadius: '50%', background: 'var(--bg-0)' }}><Avatar user={u} size={110} status /></div>
          <div className="grow" style={{ paddingBottom: 8 }}>
            <h1 style={{ margin: 0, fontSize: 26, letterSpacing: '-.02em' }} className="row">{u.display_name}{u.is_bot && <span className="badge accent"><Bot size={11} />BOT</span>}</h1>
            <div className="muted">@{u.username} · {STATUS_LABEL[u.status] || 'Offline'}</div>
          </div>
          <div className="row wrap" style={{ paddingBottom: 8 }}>
            {self ? <Link to="/app/settings" className="btn primary">Editar perfil</Link> : (
              <>
                {p.relationship !== 'blocked' && <button className="btn primary" onClick={message}><MessageSquare size={16} />Mensagem</button>}
                {p.relationship === 'none' && !u.is_bot && <button className="btn ghost" onClick={addFriend}><UserPlus size={16} />Adicionar amigo</button>}
                {p.relationship === 'incoming' && <button className="btn ghost" onClick={addFriend}><Check size={16} />Aceitar amizade</button>}
                {p.relationship === 'outgoing' && <span className="badge"><Clock size={11} />Pedido enviado</span>}
                {p.relationship === 'friend' && <span className="badge success"><Check size={11} />Amigos</span>}
                <button className={`btn ${p.relationship === 'blocked' ? 'ghost' : 'danger-ghost'}`} onClick={block}><Ban size={16} />{p.relationship === 'blocked' ? 'Desbloquear' : 'Bloquear'}</button>
              </>
            )}
          </div>
        </div>
        <div className="grid-2" style={{ marginTop: 24, alignItems: 'start' }}>
          <div className="card">
            {u.custom_status && <div className="small" style={{ marginBottom: 12 }}>💬 {u.custom_status}</div>}
            <div className="section-title" style={{ marginTop: 0 }}>Sobre</div>
            {u.bio ? <Markdown text={u.bio} /> : <div className="muted small">Nenhuma biografia.</div>}
            <div className="section-title">Membro desde</div>
            <div className="small">{fmtDate(u.created_at)}</div>
          </div>
          {!self && <div className="card">
            <div className="section-title" style={{ marginTop: 0 }}>Comunidades em comum ({p.mutual_communities.length})</div>
            {p.mutual_communities.length === 0 ? <div className="muted small">Nenhuma.</div> : p.mutual_communities.map((c) => (
              <Link key={c.id} to={`/app/c/${c.id}`} className="row" style={{ padding: '6px 0', color: 'inherit' }}><CommunityIcon community={c} size={32} radius={10} /><span className="bold small">{c.name}</span></Link>
            ))}
          </div>}
        </div>
      </div>
    </div>
  );
}
