import { useEffect, useState } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { Phone, Users, Pin, Search, Pencil, LogOut, UserPlus, Sparkles, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth, useData, useUi } from '../lib/store.jsx';
import { useVoice } from '../lib/voice.jsx';
import { DmSidebar } from './Home.jsx';
import { MobileNavButton } from './AppShell.jsx';
import Chat, { PinsPanel, SearchPanel } from '../components/Chat.jsx';
import VoiceStage from '../components/VoiceStage.jsx';
import { AiPanel } from '../components/AiPanel.jsx';
import { Avatar, Spinner, Modal } from '../components/ui.jsx';
import { STATUS_LABEL } from '../lib/format.js';

export default function DmView() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const { voiceStates, loadDms, presence } = useData();
  const { toastError, confirm } = useUi();
  const voice = useVoice();
  const nav = useNavigate();
  const [channel, setChannel] = useState(null);
  const [panel, setPanel] = useState(null);
  const [showCall, setShowCall] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = () => api.get(`/channels/${id}`).then(setChannel).catch((err) => { toastError(err); nav('/app'); });
  useEffect(() => { setChannel(null); setPanel(null); load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (params.get('call') && channel) { setShowCall(true); params.delete('call'); setParams(params, { replace: true }); }
  }, [params, channel]); // eslint-disable-line react-hooks/exhaustive-deps
  const inCallHere = voice.room?.channelId === id;
  useEffect(() => { if (inCallHere) setShowCall(true); }, [inCallHere]);

  if (!channel) return <><DmSidebar /><main className="main"><div className="center-fill"><Spinner size={24} /></div></main></>;

  const others = channel.participants.filter((p) => p.id !== user.id).map((p) => ({ ...p, ...(presence[p.id] || {}) }));
  const isGroup = channel.type === 'group_dm';
  const title = isGroup ? (channel.name || others.map((o) => o.display_name).join(', ')) : others[0]?.display_name;
  const callParticipants = voiceStates[id] || [];
  const members = channel.participants.map((u) => ({ user: u }));

  return (
    <>
      <DmSidebar />
      <main className="main">
        <div className="topbar">
          <MobileNavButton />
          <div className="title">
            {isGroup ? <Users size={20} /> : <Avatar user={others[0]} size={26} status />}
            <span className="ellipsis">{title}</span>
            {!isGroup && <span className="muted small" style={{ fontWeight: 400 }}>{STATUS_LABEL[others[0]?.status]}</span>}
          </div>
          <div className="tools">
            <button className={`icon-btn ${showCall ? 'active' : ''}`} title="Chamada de voz/vídeo" onClick={() => setShowCall((s) => !s)}><Phone size={18} color={callParticipants.length ? 'var(--success)' : undefined} /></button>
            <button className={`icon-btn ${panel === 'pins' ? 'active' : ''}`} title="Fixadas" onClick={() => setPanel(panel === 'pins' ? null : 'pins')}><Pin size={18} /></button>
            <button className={`icon-btn ${panel === 'search' ? 'active' : ''}`} title="Buscar" onClick={() => setPanel(panel === 'search' ? null : 'search')}><Search size={18} /></button>
            <button className={`icon-btn ${panel === 'ai' ? 'active' : ''}`} title="Assistente de IA" onClick={() => setPanel(panel === 'ai' ? null : 'ai')}><Sparkles size={18} /></button>
            {isGroup && <>
              <button className={`icon-btn ${panel === 'members' ? 'active' : ''}`} title="Membros" onClick={() => setPanel(panel === 'members' ? null : 'members')}><Users size={18} /></button>
            </>}
          </div>
        </div>
        {showCall && <div style={{ height: '46%', minHeight: 280, display: 'flex', borderBottom: '1px solid var(--border)' }}>
          <VoiceStage channel={channel} perms={channel.perms} title={title} participants={callParticipants} inviteCandidates={channel.participants} />
        </div>}
        <div className="content-row">
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <Chat channel={channel} members={members} placeholder={`Conversar com ${title}`}
              intro={<div className="chan-intro">
                {isGroup ? <div className="big-icon"><Users size={28} /></div> : <Avatar user={others[0]} size={72} />}
                <h2 style={{ marginTop: 12 }}>{title}</h2>
                <p className="muted">{isGroup ? 'Este é o início do grupo.' : <>Este é o começo da sua conversa com <b>@{others[0]?.username}</b>.</>}</p>
              </div>} />
          </div>
          {panel && (
            <aside className="panel-right">
              <div className="panel-head"><span className="grow">{{ pins: 'Mensagens fixadas', search: 'Buscar', members: 'Membros', ai: 'Assistente de IA' }[panel]}</span><button className="icon-btn sm" onClick={() => setPanel(null)}><X size={16} /></button></div>
              <div className="panel-body">
                {panel === 'pins' && <PinsPanel channel={channel} onJump={(mid) => nav(`/app/dm/${id}?m=${mid}`)} />}
                {panel === 'search' && <SearchPanel channelId={id} onJump={(m) => nav(`/app/dm/${id}?m=${m.id}`)} />}
                {panel === 'ai' && <AiPanel channel={channel} />}
                {panel === 'members' && <>
                  {channel.participants.map((u) => <div key={u.id} className="member"><Avatar user={u} size={30} status /><span className="grow">{u.display_name}{u.id === channel.owner_id && <span className="badge" style={{ marginLeft: 6 }}>Dono</span>}</span>
                    {channel.owner_id === user.id && u.id !== user.id && <button className="icon-btn sm" title="Remover" onClick={async () => { await api.del(`/dms/${id}/participants/${u.id}`); load(); }}><X size={14} /></button>}
                  </div>)}
                  <div className="col" style={{ marginTop: 12 }}>
                    <button className="btn ghost sm" onClick={() => setAdding(true)}><UserPlus size={15} />Adicionar amigo</button>
                    <button className="btn ghost sm" onClick={async () => { const name = await confirm({ title: 'Renomear grupo', prompt: true, placeholder: channel.name || 'Nome do grupo', confirmLabel: 'Salvar' }); if (name !== false) { await api.patch(`/dms/${id}`, { name }); load(); loadDms(); } }}><Pencil size={15} />Renomear</button>
                    <button className="btn danger-ghost sm" onClick={async () => { if (await confirm({ title: 'Sair do grupo?', danger: true, confirmLabel: 'Sair' })) { await api.del(`/dms/${id}/participants/${user.id}`); loadDms(); nav('/app'); } }}><LogOut size={15} />Sair do grupo</button>
                  </div>
                </>}
              </div>
            </aside>
          )}
        </div>
        {adding && <AddToGroup channelId={id} existing={channel.participants} onClose={() => { setAdding(false); load(); }} />}
      </main>
    </>
  );
}

function AddToGroup({ channelId, existing, onClose }) {
  const { toastError } = useUi();
  const [friends, setFriends] = useState([]);
  useEffect(() => { api.get('/users/me/relationships').then((r) => setFriends(r.friends.map((f) => f.user).filter((u) => !existing.some((e) => e.id === u.id)))); }, [existing]);
  return (
    <Modal title="Adicionar ao grupo" onClose={onClose}>
      {friends.length === 0 ? <div className="muted">Nenhum amigo disponível.</div> : friends.map((u) => (
        <div key={u.id} className="member"><Avatar user={u} size={30} /><span className="grow">{u.display_name}</span>
          <button className="btn sm primary" onClick={async () => { try { await api.post(`/dms/${channelId}/participants`, { user_id: u.id }); onClose(); } catch (err) { toastError(err); } }}>Adicionar</button></div>
      ))}
    </Modal>
  );
}
