import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Users, MessageSquare, Check, X, UserPlus, Plus, CalendarDays, Ban, MoreVertical, Compass, Sparkles, Phone } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth, useData, useUi, useSocketEvent } from '../lib/store.jsx';
import { Avatar, Modal, Empty, Spinner, useMenu, CommunityIcon } from '../components/ui.jsx';
import { UserPanel, MobileNavButton, CreateCommunityModal } from './AppShell.jsx';
import { STATUS_LABEL, fmtDateTime } from '../lib/format.js';

export function DmSidebar() {
  const { dms, voiceStates } = useData();
  const { user } = useAuth();
  const { id } = useParams();
  const nav = useNavigate();
  const [groupOpen, setGroupOpen] = useState(false);
  const dmTitle = (d) => d.type === 'group_dm' ? (d.name || d.participants.filter((p) => p.id !== user.id).map((p) => p.display_name).join(', ')) : d.participants.find((p) => p.id !== user.id)?.display_name || 'Conversa';
  return (
    <aside className="sidebar">
      <div className="sidebar-header"><span className="grow">Mensagens</span></div>
      <div className="sidebar-scroll home-list">
        <Link to="/app" className={`dm-item ${!id ? 'active' : ''}`}><Users size={20} /> Amigos</Link>
        <Link to="/app/discover" className="dm-item"><Compass size={20} /> Descobrir comunidades</Link>
        <div className="cat-header" style={{ cursor: 'default' }}>Mensagens diretas<button className="icon-btn sm add" style={{ opacity: 1 }} title="Novo grupo" onClick={() => setGroupOpen(true)}><Plus size={14} /></button></div>
        {dms.length === 0 && <div className="small muted" style={{ padding: '6px 8px' }}>Nenhuma conversa ainda.</div>}
        {dms.map((d) => {
          const other = d.participants.find((p) => p.id !== user.id) || d.participants[0];
          const inCall = (voiceStates[d.id] || []).length > 0;
          return (
            <Link key={d.id} to={`/app/dm/${d.id}`} className={`dm-item ${id === d.id ? 'active' : ''} ${d.unread ? 'unread' : ''}`}>
              {d.type === 'group_dm' ? <div className="avatar" style={{ width: 32, height: 32, background: 'var(--accent)' }}>{d.icon_url ? <img src={d.icon_url} alt="" /> : <Users size={16} />}</div> : <Avatar user={other} size={32} status />}
              <div style={{ minWidth: 0 }} className="grow">
                <div className="ellipsis">{dmTitle(d)}</div>
                {d.type === 'group_dm' ? <div className="tiny muted">{d.participants.length} membros</div> : d.last_message && <div className="tiny muted ellipsis">{d.last_message.content}</div>}
              </div>
              {inCall && <Phone size={14} color="var(--success)" />}
              {d.unread && <span className="dot-inline" style={{ background: 'var(--text)' }} />}
            </Link>
          );
        })}
      </div>
      <UserPanel />
      {groupOpen && <NewGroupModal onClose={() => setGroupOpen(false)} onCreated={(dm) => nav(`/app/dm/${dm.id}`)} />}
    </aside>
  );
}

function NewGroupModal({ onClose, onCreated }) {
  const { toastError } = useUi();
  const { loadDms } = useData();
  const [friends, setFriends] = useState([]);
  const [sel, setSel] = useState(new Set());
  const [name, setName] = useState('');
  useEffect(() => { api.get('/users/me/relationships').then((r) => setFriends(r.friends.map((f) => f.user))); }, []);
  const create = async () => {
    try { const dm = await api.post('/dms/group', { user_ids: [...sel], name }); await loadDms(); onClose(); onCreated(dm); } catch (err) { toastError(err); }
  };
  return (
    <Modal title="Nova conversa em grupo" subtitle="Escolha até 9 amigos." onClose={onClose} footer={<><button className="btn subtle" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!sel.size} onClick={create}>Criar grupo</button></>}>
      <div className="field"><label>Nome do grupo (opcional)</label><input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
      {friends.length === 0 ? <div className="muted">Adicione amigos para criar grupos.</div> : (
        <div style={{ maxHeight: 300, overflowY: 'auto' }}>
          {friends.map((f) => (
            <label key={f.id} className="checkbox member" style={{ padding: 8 }}>
              <input type="checkbox" checked={sel.has(f.id)} disabled={!sel.has(f.id) && sel.size >= 9} onChange={(e) => { const n = new Set(sel); e.target.checked ? n.add(f.id) : n.delete(f.id); setSel(n); }} />
              <Avatar user={f} size={28} status /><span>{f.display_name}</span><span className="muted small">@{f.username}</span>
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}

export default function Home() {
  const { user } = useAuth();
  const { communities } = useData();
  const { toast, toastError, confirm } = useUi();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'online';
  const [rel, setRel] = useState(null);
  const [addName, setAddName] = useState('');
  const [events, setEvents] = useState([]);
  const [creating, setCreating] = useState(false);
  const [menu, openMenu] = useMenu();

  const load = useCallback(() => api.get('/users/me/relationships').then(setRel), []);
  useEffect(() => { load(); api.get('/events/upcoming').then(setEvents).catch(() => {}); }, [load]);
  useSocketEvent('relationships:update', load, []);
  useSocketEvent('presence', (u) => setRel((r) => r && ({ ...r, friends: r.friends.map((f) => (f.user.id === u.id ? { ...f, user: { ...f.user, ...u } } : f)) })), []);

  const add = async (e) => {
    e.preventDefault();
    try { const r = await api.post('/users/me/friends', { username: addName.trim().replace(/^@/, '') }); toast({ type: 'success', title: r.status === 'accepted' ? 'Agora vocês são amigos!' : `Pedido enviado para @${addName}.` }); setAddName(''); load(); } catch (err) { toastError(err); }
  };
  const dm = async (u) => { try { const d = await api.post('/dms', { user_id: u.id }); nav(`/app/dm/${d.id}`); } catch (err) { toastError(err); } };

  const list = !rel ? [] : tab === 'online' ? rel.friends.filter((f) => f.user.status !== 'offline') : tab === 'all' ? rel.friends : tab === 'pending' ? [...rel.incoming.map((x) => ({ ...x, dir: 'in' })), ...rel.outgoing.map((x) => ({ ...x, dir: 'out' }))] : tab === 'blocked' ? rel.blocked.map((u) => ({ id: u.id, user: u })) : [];

  return (
    <>
      <DmSidebar />
      <main className="main">
        <div className="topbar">
          <MobileNavButton />
          <div className="title home-title"><Users size={18} /> Amigos</div>
          <div className="seg seg-scroll" style={{ marginLeft: 8 }}>
            {[['online', 'Online'], ['all', 'Todos'], ['pending', `Pendentes${rel?.incoming.length ? ` (${rel.incoming.length})` : ''}`], ['blocked', 'Bloqueados'], ['add', 'Adicionar']].map(([k, l]) => (
              <button key={k} className={tab === k ? 'active' : ''} onClick={() => setParams({ tab: k })}>{l}</button>
            ))}
          </div>
        </div>
        <div className="content-row">
          <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
            {tab === 'add' ? (
              <div style={{ maxWidth: 620 }}>
                <h2 style={{ margin: '0 0 4px' }}>Adicionar amigo</h2>
                <p className="muted" style={{ marginTop: 0 }}>Envie um pedido usando o nome de usuário.</p>
                <form className="row" onSubmit={add}><input className="input" placeholder="@nomedeusuario" value={addName} onChange={(e) => setAddName(e.target.value)} /><button className="btn primary" disabled={!addName.trim()}>Enviar pedido</button></form>
              </div>
            ) : !rel ? <div className="center-fill"><Spinner /></div> : list.length === 0 ? (
              <Empty icon={<Users size={24} />} title={tab === 'pending' ? 'Nenhum pedido pendente' : tab === 'blocked' ? 'Ninguém bloqueado' : 'Nenhum amigo por aqui'}>
                {tab !== 'blocked' && tab !== 'pending' && <button className="btn primary" style={{ marginTop: 12 }} onClick={() => setParams({ tab: 'add' })}><UserPlus size={16} />Adicionar amigo</button>}
              </Empty>
            ) : (
              <>
                <div className="label" style={{ marginBottom: 8 }}>{tab === 'online' ? 'Online' : tab === 'all' ? 'Todos os amigos' : tab === 'pending' ? 'Pendentes' : 'Bloqueados'} — {list.length}</div>
                {list.map((f) => (
                  <div key={f.id} className="friend-row">
                    <Avatar user={f.user} size={38} status />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="bold">{f.user.display_name} <span className="muted small" style={{ fontWeight: 400 }}>@{f.user.username}</span></div>
                      <div className="small muted">{f.dir === 'in' ? 'Pedido recebido' : f.dir === 'out' ? 'Pedido enviado' : tab === 'blocked' ? 'Bloqueado' : f.user.custom_status || STATUS_LABEL[f.user.status]}</div>
                    </div>
                    {f.dir === 'in' && <button className="icon-btn" title="Aceitar" onClick={async () => { await api.post(`/users/me/friends/${f.id}/accept`); load(); }}><Check size={18} color="var(--success)" /></button>}
                    {f.dir && <button className="icon-btn" title="Recusar" onClick={async () => { await api.del(`/users/me/friends/${f.id}`); load(); }}><X size={18} /></button>}
                    {tab === 'blocked' && <button className="btn sm ghost" onClick={async () => { await api.del(`/users/me/blocks/${f.user.id}`); load(); }}>Desbloquear</button>}
                    {!f.dir && tab !== 'blocked' && <>
                      <button className="icon-btn" title="Mensagem" onClick={() => dm(f.user)}><MessageSquare size={18} /></button>
                      <button className="icon-btn" onClick={(e) => openMenu(e, [
                        { label: 'Ver perfil', onClick: () => nav(`/app/u/${f.user.username}`) },
                        { label: 'Remover amizade', danger: true, onClick: async () => { if (await confirm({ title: `Remover ${f.user.display_name}?`, danger: true, confirmLabel: 'Remover' })) { await api.del(`/users/me/friends/${f.id}`); load(); } } },
                        { label: 'Bloquear', danger: true, icon: <Ban size={15} />, onClick: async () => { if (await confirm({ title: `Bloquear ${f.user.display_name}?`, body: 'Vocês não poderão trocar mensagens diretas.', danger: true, confirmLabel: 'Bloquear' })) { await api.post(`/users/me/blocks/${f.user.id}`); load(); } } },
                      ])}><MoreVertical size={18} /></button>
                    </>}
                  </div>
                ))}
              </>
            )}
          </div>
          <aside className="panel-right members" style={{ width: 340 }}>
            <div className="panel-body">
              <h3 style={{ margin: '4px 0 12px', fontSize: 16 }}>Olá, {user.display_name.split(' ')[0]} 👋</h3>
              {communities.length === 0 && (
                <div className="card flat" style={{ marginBottom: 16 }}>
                  <b>Comece sua primeira comunidade</b>
                  <p className="small muted">Crie um espaço com canais de texto, voz, fórum e eventos.</p>
                  <div className="row"><button className="btn primary sm" onClick={() => setCreating(true)}><Plus size={15} />Criar</button><button className="btn ghost sm" onClick={() => nav('/app/discover')}><Compass size={15} />Explorar</button></div>
                </div>
              )}
              <div className="label" style={{ margin: '4px 0 8px' }}><CalendarDays size={12} style={{ verticalAlign: -1 }} /> Próximos eventos</div>
              {events.length === 0 ? <div className="small muted" style={{ marginBottom: 16 }}>Nenhum evento nas suas comunidades.</div> : events.slice(0, 5).map((e) => (
                <Link key={e.id} to={`/app/c/${e.community_id}/events`} className="card flat" style={{ display: 'block', padding: 12, marginBottom: 8, color: 'inherit', textDecoration: 'none' }}>
                  <div className="bold small">{e.title}</div>
                  <div className="tiny muted">{e.community_name} · {fmtDateTime(e.starts_at)}</div>
                  <div className="tiny" style={{ marginTop: 4, color: e.going ? 'var(--success)' : 'var(--text-3)' }}>{e.going ? '✓ Você vai' : `${e.rsvp_count} confirmados`}</div>
                </Link>
              ))}
              <div className="label" style={{ margin: '16px 0 8px' }}>Suas comunidades</div>
              {communities.slice(0, 8).map((c) => (
                <Link key={c.id} to={`/app/c/${c.id}`} className="member" style={{ color: 'inherit', textDecoration: 'none' }}><CommunityIcon community={c} size={28} radius={9} /><span className="ellipsis">{c.name}</span></Link>
              ))}
              <div className="card flat" style={{ marginTop: 16, background: 'linear-gradient(135deg, var(--accent-soft), transparent)' }}>
                <div className="row" style={{ gap: 8 }}><Sparkles size={16} color="var(--accent-2)" /><b className="small">Assistente de IA</b></div>
                <p className="tiny muted" style={{ margin: '6px 0 8px' }}>Resuma conversas, encontre respostas e gere atas de reunião (plano Business).</p>
                <Link to="/app/billing" className="small">Conhecer planos →</Link>
              </div>
            </div>
          </aside>
        </div>
        {menu}
        {creating && <CreateCommunityModal onClose={() => setCreating(false)} />}
      </main>
    </>
  );
}
