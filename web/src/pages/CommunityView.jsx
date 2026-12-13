import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { Hash, Volume2, MessagesSquare, Megaphone, Lock, ChevronDown, ChevronRight, Plus, Settings, UserPlus, LogOut, Bell, Users, Pin, Search, Sparkles, X, CalendarDays, Shield, Copy, Pencil, Trash2, MicOff, Video, MonitorUp, FolderPlus } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth, useData, useUi, useSocketEvent } from '../lib/store.jsx';
import { emitAck } from '../lib/socket.js';
import { P, can, isModerator } from '../lib/permissions.js';
import { Avatar, CommunityIcon, Modal, Spinner, useMenu, Empty, Switch } from '../components/ui.jsx';
import { UserCard } from '../components/UserCard.jsx';
import Chat, { PinsPanel, SearchPanel } from '../components/Chat.jsx';
import VoiceStage from '../components/VoiceStage.jsx';
import { AiPanel } from '../components/AiPanel.jsx';
import ForumView from '../components/ForumView.jsx';
import EventsView from '../components/EventsView.jsx';
import { UserPanel, MobileNavButton } from './AppShell.jsx';
import { Markdown } from '../lib/markdown.jsx';

export const channelIcon = (type, size = 18) => ({ text: <Hash size={size} />, voice: <Volume2 size={size} />, forum: <MessagesSquare size={size} />, announcement: <Megaphone size={size} /> }[type] || <Hash size={size} />);

export function useCommunity(cid) {
  const [community, setCommunity] = useState(null);
  const [error, setError] = useState(null);
  const [members, setMembers] = useState([]);
  const load = useCallback(() => api.get(`/communities/${cid}`).then((c) => { setCommunity(c); setError(null); }).catch(setError), [cid]);
  const loadMembers = useCallback(() => api.get(`/communities/${cid}/members`).then(setMembers).catch(() => {}), [cid]);
  useEffect(() => { setCommunity(null); setError(null); setMembers([]); load(); loadMembers(); }, [cid, load, loadMembers]);
  useSocketEvent('community:update', (e) => {
    if (e.community_id !== cid) return;
    if (['members', 'roles'].includes(e.kind)) loadMembers();
    if (['channels', 'roles', 'community', 'members'].includes(e.kind)) load();
  }, [cid]);
  useSocketEvent('communities:update', (e) => { if (e?.removed === cid || !e?.removed) load(); }, [cid]);
  useSocketEvent('presence', (u) => setMembers((ms) => ms.map((m) => (m.user.id === u.id ? { ...m, user: { ...m.user, ...u } } : m))), []);
  return { community, error, members, reload: load, reloadMembers: loadMembers, setCommunity };
}

export default function CommunityView() {
  const { cid, chid } = useParams();
  const { community, error, members, reload, reloadMembers } = useCommunity(cid);
  const { voiceStates, setVoiceStates, markRead } = useData();
  const nav = useNavigate();

  useEffect(() => {
    if (!community) return;
    emitAck('voice:states', { community_id: cid }).then((r) => r.ok && setVoiceStates((v) => ({ ...v, ...r.states })));
  }, [community?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Default channel
  useEffect(() => {
    if (community && !chid) {
      const first = community.channels.find((c) => c.type === 'text') || community.channels[0];
      if (first) nav(`/app/c/${cid}/${first.id}`, { replace: true });
    }
  }, [community, chid, cid, nav]);

  const roleById = useMemo(() => new Map((community?.roles || []).map((r) => [r.id, r])), [community?.roles]);
  const decorated = useMemo(() => members.map((m) => {
    const top = m.role_ids.map((id) => roleById.get(id)).filter((r) => r && r.key !== 'member' && r.key !== 'visitor').sort((a, b) => b.position - a.position)[0];
    return { ...m, color: top?.color, topRole: top };
  }), [members, roleById]);

  if (error) return error.status === 403 ? <NotMember cid={cid} /> : <main className="main"><Empty title="Comunidade não encontrada">{error.message}</Empty></main>;
  if (!community) return <><aside className="sidebar"><div className="center-fill"><Spinner /></div></aside><main className="main" /></>;

  const channel = community.channels.find((c) => c.id === chid);
  const isEvents = chid === 'events';

  return (
    <>
      <CommunitySidebar community={community} activeId={chid} voiceStates={voiceStates} />
      <main className="main">
        {isEvents ? <EventsView community={community} />
          : channel ? <ChannelMain key={channel.id} community={community} channel={channel} members={decorated} reloadMembers={reloadMembers} voiceParticipants={voiceStates[channel.id] || []} markRead={markRead} reload={reload} />
            : <Empty title="Nenhum canal">{can(community.me.perms, P.MANAGE_CHANNELS) ? 'Crie o primeiro canal pela barra lateral.' : 'Você ainda não tem acesso a nenhum canal.'}</Empty>}
      </main>
    </>
  );
}

function NotMember({ cid }) {
  const [preview, setPreview] = useState(null);
  const [err, setErr] = useState(null);
  const { loadCommunities } = useData();
  const { toastError, toast } = useUi();
  const nav = useNavigate();
  useEffect(() => { api.get(`/communities/${cid}/preview`).then(setPreview).catch(setErr); }, [cid]);
  const join = async () => {
    try {
      const r = await api.post(`/communities/${cid}/join`, {});
      if (r.status === 'joined') { await loadCommunities(); nav(`/app/c/${cid}`, { replace: true }); window.location.reload(); }
      else { toast({ type: 'success', title: 'Solicitação enviada! Você será avisado quando for aprovada.' }); setPreview({ ...preview, request_pending: true }); }
    } catch (e) { toastError(e); }
  };
  return (
    <main className="main"><div className="center-fill">
      {err ? <Empty title="Comunidade privada">Você precisa de um convite para entrar.</Empty> : !preview ? <Spinner /> : (
        <div className="card" style={{ maxWidth: 440, textAlign: 'center', padding: 28 }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}><CommunityIcon community={preview} size={72} radius={20} /></div>
          <h2 style={{ margin: '0 0 4px' }}>{preview.name}</h2>
          <p className="muted">{preview.description}</p>
          <p className="small muted">{preview.member_count} membros</p>
          {preview.rules && <div className="card flat" style={{ textAlign: 'left', maxHeight: 160, overflowY: 'auto', marginBottom: 14 }}><div className="label">Regras</div><Markdown text={preview.rules} className="small" /></div>}
          {preview.request_pending ? <div className="badge warning">Solicitação pendente</div>
            : <button className="btn primary lg" onClick={join}>{preview.join_mode === 'request' ? 'Solicitar entrada' : 'Entrar na comunidade'}</button>}
        </div>
      )}
    </div></main>
  );
}

// ---------------------------------------------------------------------------
function CommunitySidebar({ community, activeId, voiceStates }) {
  const nav = useNavigate();
  const { activity, readStates, loadCommunities } = useData();
  const { confirm, toastError } = useUi();
  const [collapsed, setCollapsed] = useState(() => JSON.parse(localStorage.getItem(`dixs-collapsed-${community.id}`) || '{}'));
  const [menu, openMenu] = useMenu();
  const [modal, setModal] = useState(null);
  const perms = community.me.perms;

  const toggle = (id) => { const n = { ...collapsed, [id]: !collapsed[id] }; setCollapsed(n); localStorage.setItem(`dixs-collapsed-${community.id}`, JSON.stringify(n)); };
  const groups = [{ id: null, name: null }, ...community.categories].map((cat) => ({ ...cat, channels: community.channels.filter((c) => (c.category_id || null) === cat.id).sort((a, b) => a.position - b.position) }));

  const headerMenu = (e) => openMenu(e, [
    can(perms, P.CREATE_INVITE) && { label: 'Convidar pessoas', icon: <UserPlus size={15} />, onClick: () => setModal({ type: 'invite' }) },
    isModerator(perms) && { label: 'Administração', icon: <Shield size={15} />, onClick: () => nav(`/app/c/${community.id}/admin`) },
    can(perms, P.MANAGE_CHANNELS) && { label: 'Criar canal', icon: <Plus size={15} />, onClick: () => setModal({ type: 'channel' }) },
    can(perms, P.MANAGE_CHANNELS) && { label: 'Criar categoria', icon: <FolderPlus size={15} />, onClick: () => setModal({ type: 'category' }) },
    { label: 'Eventos', icon: <CalendarDays size={15} />, onClick: () => nav(`/app/c/${community.id}/events`) },
    { label: 'Notificações', icon: <Bell size={15} />, onClick: () => setModal({ type: 'notify' }) },
    !community.me.is_owner && '-',
    !community.me.is_owner && { label: 'Sair da comunidade', icon: <LogOut size={15} />, danger: true, onClick: async () => {
      if (!(await confirm({ title: `Sair de ${community.name}?`, danger: true, confirmLabel: 'Sair' }))) return;
      try { await api.post(`/communities/${community.id}/leave`); await loadCommunities(); nav('/app'); } catch (err) { toastError(err); }
    } },
  ]);

  return (
    <aside className="sidebar">
      {community.banner_url && <div className="sidebar-banner" style={{ backgroundImage: `url(${community.banner_url})` }} />}
      <div className="sidebar-header clickable" onClick={headerMenu} style={community.banner_url ? { marginTop: -52, position: 'relative', zIndex: 1, color: '#fff', borderBottom: 0 } : undefined}>
        <span className="grow ellipsis">{community.name}</span><ChevronDown size={18} />
      </div>
      <div className="sidebar-scroll">
        <Link to={`/app/c/${community.id}/events`} className={`chan ${activeId === 'events' ? 'active' : ''}`}><CalendarDays size={18} />Eventos</Link>
        {isModerator(perms) && <Link to={`/app/c/${community.id}/admin`} className="chan"><Shield size={18} />Administração</Link>}
        {groups.map((g) => (g.id === null && g.channels.length === 0 ? null : (
          <div key={g.id || 'root'}>
            {g.id && (
              <div className="cat-header" onClick={() => toggle(g.id)} onContextMenu={(e) => can(perms, P.MANAGE_CHANNELS) && openMenu(e, [
                { label: 'Renomear categoria', icon: <Pencil size={15} />, onClick: async () => { const name = await confirm({ title: 'Renomear categoria', prompt: true, placeholder: g.name, confirmLabel: 'Salvar' }); if (name) api.patch(`/communities/${community.id}/categories/${g.id}`, { name }).catch(toastError); } },
                { label: 'Excluir categoria', icon: <Trash2 size={15} />, danger: true, onClick: async () => { if (await confirm({ title: `Excluir ${g.name}?`, body: 'Os canais não serão excluídos.', danger: true, confirmLabel: 'Excluir' })) api.del(`/communities/${community.id}/categories/${g.id}`).catch(toastError); } },
              ])}>
                {collapsed[g.id] ? <ChevronRight size={12} /> : <ChevronDown size={12} />}<span className="ellipsis">{g.name}</span>
                {can(perms, P.MANAGE_CHANNELS) && <button className="icon-btn sm add" title="Criar canal" onClick={(e) => { e.stopPropagation(); setModal({ type: 'channel', categoryId: g.id }); }}><Plus size={14} /></button>}
              </div>
            )}
            {g.channels.filter((c) => !collapsed[g.id] || c.id === activeId).map((c) => {
              const unread = activity[c.id]?.at > (readStates[c.id] || 0) && c.id !== activeId;
              const vs = voiceStates[c.id] || [];
              return (
                <div key={c.id}>
                  <Link to={`/app/c/${community.id}/${c.id}`} className={`chan ${c.id === activeId ? 'active' : ''} ${unread ? 'unread' : ''}`}
                    onContextMenu={(e) => can(perms, P.MANAGE_CHANNELS) && openMenu(e, [
                      { label: 'Editar canal', icon: <Pencil size={15} />, onClick: () => setModal({ type: 'edit-channel', channel: c }) },
                      { label: 'Copiar link', icon: <Copy size={15} />, onClick: () => navigator.clipboard.writeText(`${location.origin}/app/c/${community.id}/${c.id}`) },
                    ])}>
                    {channelIcon(c.type)}<span className="ellipsis grow">{c.name}</span>{c.is_private && <Lock size={12} />}
                    {can(perms, P.MANAGE_CHANNELS) && <span className="actions"><button className="icon-btn sm" title="Editar canal" onClick={(e) => { e.preventDefault(); setModal({ type: 'edit-channel', channel: c }); }}><Settings size={13} /></button></span>}
                  </Link>
                  {c.type === 'voice' && vs.length > 0 && (
                    <div className="voice-users">
                      {vs.map((p) => (
                        <div key={p.socket_id} className="voice-user">
                          <Avatar user={p.user} size={20} /><span className="ellipsis grow">{p.user.display_name}</span>
                          {p.video && <Video size={12} />}{p.screen && <MonitorUp size={12} />}{(p.muted || p.server_muted) && <MicOff size={12} color="var(--danger)" />}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )))}
      </div>
      <UserPanel />
      {menu}
      {modal?.type === 'invite' && <InviteModal community={community} onClose={() => setModal(null)} />}
      {modal?.type === 'channel' && <ChannelModal community={community} categoryId={modal.categoryId} onClose={() => setModal(null)} onCreated={(id) => nav(`/app/c/${community.id}/${id}`)} />}
      {modal?.type === 'edit-channel' && <ChannelModal community={community} channel={modal.channel} onClose={() => setModal(null)} />}
      {modal?.type === 'category' && <CategoryModal community={community} onClose={() => setModal(null)} />}
      {modal?.type === 'notify' && <NotifyModal community={community} onClose={() => setModal(null)} />}
    </aside>
  );
}

function NotifyModal({ community, onClose }) {
  const [level, setLevel] = useState(community.me.notify_level);
  const save = async (l) => { setLevel(l); await api.put(`/communities/${community.id}/notify-level`, { level: l }); };
  return (
    <Modal title="Notificações da comunidade" onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Pronto</button>}>
      {[['all', 'Todas', 'Menções, eventos e avisos da comunidade.'], ['mentions', 'Apenas menções', 'Somente quando alguém mencionar você.'], ['none', 'Nada', 'Silenciar esta comunidade.']].map(([k, l, d]) => (
        <label key={k} className="list-row" style={{ cursor: 'pointer' }}>
          <input type="radio" name="lvl" checked={level === k} onChange={() => save(k)} style={{ accentColor: 'var(--accent)' }} />
          <div><div className="bold">{l}</div><div className="small muted">{d}</div></div>
        </label>
      ))}
    </Modal>
  );
}

export function InviteModal({ community, onClose }) {
  const { toast, toastError } = useUi();
  const [invite, setInvite] = useState(null);
  const [opts, setOpts] = useState({ expires_in_hours: 168, max_uses: null });
  const [friends, setFriends] = useState([]);
  const [sent, setSent] = useState(new Set());
  const create = useCallback(async (o) => { try { setInvite(await api.post(`/communities/${community.id}/invites`, o)); } catch (err) { toastError(err); } }, [community.id, toastError]);
  useEffect(() => { create(opts); api.get('/users/me/relationships').then((r) => setFriends(r.friends.map((f) => f.user))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const link = invite ? `${location.origin}/invite/${invite.code}` : '';
  return (
    <Modal title={`Convidar para ${community.name}`} onClose={onClose}>
      {friends.length > 0 && <>
        <div className="label" style={{ marginBottom: 6 }}>Amigos</div>
        <div style={{ maxHeight: 200, overflowY: 'auto', marginBottom: 14 }}>
          {friends.map((f) => (
            <div key={f.id} className="member"><Avatar user={f} size={28} status /><span className="grow">{f.display_name}</span>
              <button className="btn sm ghost" disabled={sent.has(f.id)} onClick={async () => { try { await api.post(`/communities/${community.id}/invite-user`, { user_id: f.id }); setSent(new Set([...sent, f.id])); } catch (err) { toastError(err); } }}>{sent.has(f.id) ? 'Enviado' : 'Convidar'}</button></div>
          ))}
        </div>
      </>}
      <div className="label" style={{ marginBottom: 6 }}>Link de convite</div>
      <div className="row"><input className="input" readOnly value={link} onFocus={(e) => e.target.select()} /><button className="btn primary" onClick={() => { navigator.clipboard.writeText(link); toast({ type: 'success', title: 'Link copiado!' }); }}><Copy size={15} />Copiar</button></div>
      <div className="row" style={{ marginTop: 12 }}>
        <select className="input sm select" value={opts.expires_in_hours ?? 0} onChange={(e) => { const o = { ...opts, expires_in_hours: Number(e.target.value) || null }; setOpts(o); create(o); }}>
          {[[1, 'Expira em 1 hora'], [24, 'Expira em 1 dia'], [168, 'Expira em 7 dias'], [720, 'Expira em 30 dias'], [0, 'Nunca expira']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select className="input sm select" value={opts.max_uses ?? 0} onChange={(e) => { const o = { ...opts, max_uses: Number(e.target.value) || null }; setOpts(o); create(o); }}>
          {[[0, 'Usos ilimitados'], [1, '1 uso'], [5, '5 usos'], [10, '10 usos'], [50, '50 usos'], [100, '100 usos']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
    </Modal>
  );
}

function CategoryModal({ community, onClose }) {
  const { toastError } = useUi();
  const [name, setName] = useState('');
  const save = async () => { try { await api.post(`/communities/${community.id}/categories`, { name }); onClose(); } catch (err) { toastError(err); } };
  return (
    <Modal title="Criar categoria" onClose={onClose} footer={<><button className="btn subtle" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!name.trim()} onClick={save}>Criar</button></>}>
      <div className="field"><label>Nome</label><input className="input" autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} /></div>
    </Modal>
  );
}

export function ChannelModal({ community, channel, categoryId, onClose, onCreated }) {
  const { toastError, confirm } = useUi();
  const nav = useNavigate();
  const editing = !!channel;
  const [form, setForm] = useState({
    name: channel?.name || '', type: channel?.type || 'text', topic: channel?.topic || '', category_id: channel ? channel.category_id : (categoryId ?? community.categories[0]?.id ?? null),
    is_private: channel?.is_private || false, slowmode_seconds: channel?.slowmode_seconds || 0, forum_tags: (channel?.forum_tags || []).join(', '), allowed_role_ids: [],
  });
  const roles = community.roles.filter((r) => r.key !== 'owner');
  const save = async () => {
    const body = { ...form, forum_tags: form.forum_tags.split(',').map((t) => t.trim()).filter(Boolean) };
    if (!body.is_private) delete body.allowed_role_ids;
    try {
      if (editing) { delete body.type; await api.patch(`/communities/${community.id}/channels/${channel.id}`, body); onClose(); }
      else { const r = await api.post(`/communities/${community.id}/channels`, body); onClose(); onCreated?.(r.id); }
    } catch (err) { toastError(err); }
  };
  const del = async () => {
    if (!(await confirm({ title: `Excluir #${channel.name}?`, body: 'Todas as mensagens do canal serão perdidas.', typeToConfirm: channel.name, danger: true, confirmLabel: 'Excluir canal' }))) return;
    try { await api.del(`/communities/${community.id}/channels/${channel.id}`); onClose(); nav(`/app/c/${community.id}`); } catch (err) { toastError(err); }
  };
  return (
    <Modal title={editing ? `Editar ${channel.type === 'voice' ? '' : '#'}${channel.name}` : 'Criar canal'} onClose={onClose}
      footer={<>{editing && <button className="btn danger-ghost" onClick={del}><Trash2 size={15} />Excluir</button>}<div className="grow" /><button className="btn subtle" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!form.name.trim()} onClick={save}>{editing ? 'Salvar' : 'Criar canal'}</button></>}>
      {!editing && (
        <div className="field"><label>Tipo</label>
          <div className="col" style={{ gap: 6 }}>
            {[['text', 'Texto', 'Mensagens, imagens, arquivos e reações.'], ['voice', 'Voz e vídeo', 'Chamadas, câmera e compartilhamento de tela.'], ['forum', 'Fórum', 'Publicações organizadas com comentários e curtidas.'], ['announcement', 'Anúncios', 'Apenas moderadores publicam.']].map(([k, l, d]) => (
              <label key={k} className="list-row" style={{ cursor: 'pointer', marginBottom: 0, borderColor: form.type === k ? 'var(--accent)' : undefined }}>
                <input type="radio" checked={form.type === k} onChange={() => setForm({ ...form, type: k })} style={{ accentColor: 'var(--accent)' }} />{channelIcon(k)}
                <div><div className="bold">{l}</div><div className="small muted">{d}</div></div>
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="field"><label>Nome</label><input className="input" autoFocus value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={form.type === 'voice' ? 'Sala de reunião' : 'novo-canal'} /></div>
      {form.type !== 'voice' && <div className="field"><label>Tópico</label><input className="input" value={form.topic} maxLength={300} onChange={(e) => setForm({ ...form, topic: e.target.value })} /></div>}
      <div className="field"><label>Categoria</label>
        <select className="input select" value={form.category_id || ''} onChange={(e) => setForm({ ...form, category_id: e.target.value || null })}>
          <option value="">Sem categoria</option>{community.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {form.type === 'forum' && <div className="field"><label>Categorias do fórum</label><input className="input" value={form.forum_tags} onChange={(e) => setForm({ ...form, forum_tags: e.target.value })} placeholder="Dúvidas, Ideias, Anúncios" /><span className="hint">Separe por vírgula.</span></div>}
      {(form.type === 'text' || form.type === 'forum') && <div className="field"><label>Modo lento</label>
        <select className="input select" value={form.slowmode_seconds} onChange={(e) => setForm({ ...form, slowmode_seconds: Number(e.target.value) })}>
          {[[0, 'Desativado'], [5, '5 segundos'], [30, '30 segundos'], [60, '1 minuto'], [300, '5 minutos'], [3600, '1 hora']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select></div>}
      <div className="list-row"><Lock size={18} /><div className="grow"><div className="bold">Canal privado</div><div className="small muted">Somente cargos selecionados (e administradores) podem ver.</div></div><Switch checked={form.is_private} onChange={(v) => setForm({ ...form, is_private: v })} /></div>
      {form.is_private && (
        <div className="field"><label>Cargos com acesso</label>
          <div className="row wrap" style={{ gap: 6 }}>
            {roles.map((r) => (
              <label key={r.id} className="checkbox badge" style={{ padding: '6px 10px' }}>
                <input type="checkbox" checked={form.allowed_role_ids.includes(r.id)} onChange={(e) => setForm({ ...form, allowed_role_ids: e.target.checked ? [...form.allowed_role_ids, r.id] : form.allowed_role_ids.filter((x) => x !== r.id) })} />
                <span className="color-swatch" style={{ background: r.color || 'var(--text-3)', width: 8, height: 8 }} />{r.name}
              </label>
            ))}
          </div>
          {editing && <span className="hint">Permissões detalhadas por cargo/membro: Administração → Canais.</span>}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
function ChannelMain({ community, channel, members, reloadMembers, voiceParticipants, markRead, reload }) {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [panel, setPanel] = useState(() => (window.innerWidth > 1100 ? 'members' : null));
  const [card, setCard] = useState(null);
  const perms = channel.perms;
  useEffect(() => { markRead(channel.id); }, [channel.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const memberUsers = members.map((m) => m.user);
  const muted = community.me.muted_until && community.me.muted_until > Date.now();

  const chatIntro = (
    <div className="chan-intro">
      <div className="big-icon">{channelIcon(channel.type, 30)}</div>
      <h2>Bem-vindo(a) a {channel.type === 'voice' ? '' : '#'}{channel.name}!</h2>
      <p className="muted" style={{ margin: 0 }}>{channel.topic || 'Este é o começo do canal.'}</p>
    </div>
  );

  return (
    <>
      <div className="topbar">
        <MobileNavButton />
        <div className="title">{channelIcon(channel.type)}<span className="ellipsis">{channel.name}</span>{channel.is_private && <Lock size={13} />}</div>
        {channel.topic && <div className="topic ellipsis">{channel.topic}</div>}
        <div className="tools">
          {channel.type !== 'forum' && <button className={`icon-btn ${panel === 'pins' ? 'active' : ''}`} title="Fixadas" onClick={() => setPanel(panel === 'pins' ? null : 'pins')}><Pin size={18} /></button>}
          <button className={`icon-btn ${panel === 'search' ? 'active' : ''}`} title="Buscar" onClick={() => setPanel(panel === 'search' ? null : 'search')}><Search size={18} /></button>
          {can(perms, P.USE_AI) && <button className={`icon-btn ${panel === 'ai' ? 'active' : ''}`} title="Assistente de IA" onClick={() => setPanel(panel === 'ai' ? null : 'ai')}><Sparkles size={18} /></button>}
          <button className={`icon-btn ${panel === 'members' ? 'active' : ''}`} title="Membros" onClick={() => setPanel(panel === 'members' ? null : 'members')}><Users size={18} /></button>
        </div>
      </div>
      {muted && <div className="banner-bar warning">Você está silenciado(a) nesta comunidade até {new Date(community.me.muted_until).toLocaleString('pt-BR')}.</div>}
      <div className="content-row">
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {channel.type === 'voice' ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <div style={{ flex: '1 1 60%', display: 'flex', minHeight: 260 }}>
                <VoiceStage channel={channel} communityId={community.id} perms={perms} title={channel.name} participants={voiceParticipants} inviteCandidates={memberUsers} />
              </div>
              <div style={{ flex: '1 1 40%', display: 'flex', flexDirection: 'column', minHeight: 200, borderTop: '1px solid var(--border)' }}>
                <Chat channel={channel} members={members} placeholder={`Chat de ${channel.name}`} intro={chatIntro} />
              </div>
            </div>
          ) : channel.type === 'forum' ? (
            <ForumView community={community} channel={channel} openPost={params.get('post')} />
          ) : (
            <Chat channel={channel} members={members} placeholder={`Conversar em #${channel.name}`} intro={chatIntro} />
          )}
        </div>
        {panel && (
          <aside className={`panel-right ${panel === 'members' ? 'members' : ''}`}>
            <div className="panel-head"><span className="grow">{{ pins: 'Mensagens fixadas', search: 'Buscar na comunidade', members: `Membros — ${members.length}`, ai: 'Assistente de IA' }[panel]}</span><button className="icon-btn sm" onClick={() => setPanel(null)}><X size={16} /></button></div>
            <div className="panel-body">
              {panel === 'pins' && <PinsPanel channel={channel} onJump={(mid) => nav(`/app/c/${community.id}/${channel.id}?m=${mid}`)} />}
              {panel === 'search' && <SearchPanel communityId={community.id} onJump={(m) => nav(`/app/c/${community.id}/${m.channel_id}?m=${m.id}`)} />}
              {panel === 'ai' && <AiPanel channel={channel} community={community} />}
              {panel === 'members' && <MemberList community={community} members={members} onOpen={(m, e) => setCard({ m, x: e.clientX - 340, y: e.clientY })} reloadMembers={reloadMembers} reload={reload} />}
            </div>
          </aside>
        )}
      </div>
      {card && <UserCard user={card.m.user} member={card.m} roles={community.roles} x={card.x} y={card.y} onClose={() => setCard(null)} />}
    </>
  );
}

export function MemberList({ community, members, onOpen, reloadMembers }) {
  const { user } = useAuth();
  const { confirm, toastError, toast } = useUi();
  const [menu, openMenu] = useMenu();
  const [rolesFor, setRolesFor] = useState(null);
  const perms = community.me.perms;
  const online = members.filter((m) => m.user.status !== 'offline');
  const offline = members.filter((m) => m.user.status === 'offline');
  const byRole = new Map();
  for (const m of online) {
    const key = m.topRole?.id || '_online';
    if (!byRole.has(key)) byRole.set(key, { role: m.topRole, list: [] });
    byRole.get(key).list.push(m);
  }
  const groups = [...byRole.values()].sort((a, b) => (b.role?.position || 0) - (a.role?.position || 0));

  const modMenu = (e, m) => {
    if (m.user.id === user.id) return onOpen(m, e);
    const items = [
      { label: 'Ver perfil', onClick: () => onOpen(m, e) },
      can(perms, P.MANAGE_ROLES) && { label: 'Gerenciar cargos', icon: <Shield size={15} />, onClick: () => setRolesFor(m) },
      can(perms, P.MODERATE_MEMBERS) && '-',
      can(perms, P.MODERATE_MEMBERS) && { label: m.muted_until > Date.now() ? 'Remover silêncio' : 'Silenciar…', icon: <MicOff size={15} />, onClick: async () => {
        if (m.muted_until > Date.now()) { await api.post(`/communities/${community.id}/members/${m.user.id}/timeout`, { minutes: 0 }).catch(toastError); return reloadMembers(); }
        const v = await confirm({ title: `Silenciar ${m.user.display_name}`, body: 'Por quantos minutos? (ex.: 10, 60, 1440)', prompt: true, placeholder: '60', confirmLabel: 'Silenciar' });
        const minutes = Number(v);
        if (v !== false && minutes > 0) { try { await api.post(`/communities/${community.id}/members/${m.user.id}/timeout`, { minutes }); toast({ type: 'success', title: 'Membro silenciado.' }); reloadMembers(); } catch (err) { toastError(err); } }
      } },
      can(perms, P.KICK_MEMBERS) && { label: 'Expulsar', danger: true, onClick: async () => {
        const reason = await confirm({ title: `Expulsar ${m.user.display_name}?`, body: 'A pessoa poderá voltar com um novo convite. Motivo (opcional):', prompt: true, danger: true, confirmLabel: 'Expulsar' });
        if (reason !== false) api.post(`/communities/${community.id}/members/${m.user.id}/kick`, { reason }).then(() => toast({ type: 'success', title: 'Membro expulso.' })).catch(toastError);
      } },
      can(perms, P.BAN_MEMBERS) && { label: 'Banir', danger: true, onClick: async () => {
        const reason = await confirm({ title: `Banir ${m.user.display_name}?`, body: 'A pessoa não poderá voltar. Motivo (opcional):', prompt: true, danger: true, confirmLabel: 'Banir' });
        if (reason !== false) api.post(`/communities/${community.id}/members/${m.user.id}/ban`, { reason, delete_messages_hours: 24 }).then(() => toast({ type: 'success', title: 'Usuário banido.' })).catch(toastError);
      } },
    ];
    openMenu(e, items);
  };

  const Row = ({ m }) => (
    <div className={`member ${m.user.status === 'offline' ? 'offline' : ''}`} onClick={(e) => onOpen(m, e)} onContextMenu={(e) => modMenu(e, m)}>
      <Avatar user={m.user} size={32} status />
      <div style={{ minWidth: 0 }} className="grow">
        <div className="name ellipsis" style={{ color: m.color }}>{m.nickname || m.user.display_name}{m.user.is_bot && <span className="badge accent" style={{ marginLeft: 4 }}>BOT</span>}{m.user.id === community.owner_id && ' 👑'}</div>
        {(m.user.custom_status || m.muted_until > Date.now()) && <div className="sub ellipsis">{m.muted_until > Date.now() ? '🔇 Silenciado' : m.user.custom_status}</div>}
      </div>
    </div>
  );

  return (
    <>
      {groups.map((g) => <div key={g.role?.id || 'on'}><div className="member-group">{g.role?.name || 'Online'} — {g.list.length}</div>{g.list.map((m) => <Row key={m.user.id} m={m} />)}</div>)}
      {offline.length > 0 && <><div className="member-group">Offline — {offline.length}</div>{offline.map((m) => <Row key={m.user.id} m={m} />)}</>}
      {menu}
      {rolesFor && <MemberRolesModal community={community} member={rolesFor} onClose={() => { setRolesFor(null); reloadMembers(); }} />}
    </>
  );
}

export function MemberRolesModal({ community, member, onClose }) {
  const { toastError } = useUi();
  const [sel, setSel] = useState(new Set(member.role_ids));
  const save = async () => { try { await api.patch(`/communities/${community.id}/members/${member.user.id}`, { role_ids: [...sel] }); onClose(); } catch (err) { toastError(err); } };
  return (
    <Modal title={`Cargos de ${member.user.display_name}`} onClose={onClose} footer={<><button className="btn subtle" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save}>Salvar</button></>}>
      {community.roles.filter((r) => r.key !== 'owner').map((r) => (
        <label key={r.id} className="list-row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={sel.has(r.id)} onChange={(e) => { const n = new Set(sel); e.target.checked ? n.add(r.id) : n.delete(r.id); setSel(n); }} style={{ accentColor: 'var(--accent)' }} />
          <span className="color-swatch" style={{ background: r.color || 'var(--text-3)' }} /><span className="grow bold">{r.name}</span>
        </label>
      ))}
    </Modal>
  );
}
