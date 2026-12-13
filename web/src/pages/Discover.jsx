import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Compass, Search, Users } from 'lucide-react';
import { api } from '../lib/api.js';
import { useData, useUi } from '../lib/store.jsx';
import { Empty, Modal, Spinner, CommunityIcon } from '../components/ui.jsx';
import { MobileNavButton } from './AppShell.jsx';

const TAGS = ['tecnologia', 'games', 'estudos', 'música', 'arte', 'negócios', 'programação', 'esportes'];

export default function Discover() {
  const [q, setQ] = useState('');
  const [tag, setTag] = useState('');
  const [list, setList] = useState(null);
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => {
      const qs = new URLSearchParams(); if (q) qs.set('q', q); if (tag) qs.set('tag', tag);
      api.get(`/communities/discover?${qs}`).then(setList).catch(() => setList([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, tag]);

  return (
    <div className="page-scroll">
      <div className="discover-hero">
        <div className="row" style={{ marginBottom: 8 }}><MobileNavButton /><Compass size={22} color="var(--accent-2)" /></div>
        <h1>Descubra comunidades</h1>
        <p className="muted" style={{ margin: '0 0 18px' }}>Encontre grupos públicos sobre o que você gosta e participe da conversa.</p>
        <div className="row" style={{ maxWidth: 560, position: 'relative' }}>
          <Search size={16} className="muted" style={{ position: 'absolute', left: 12 }} />
          <input className="input" style={{ paddingLeft: 36, height: 44 }} placeholder="Buscar por nome, descrição ou tag" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="row wrap" style={{ gap: 6, marginTop: 14 }}>
          <button className={`btn sm ${!tag ? 'primary' : 'ghost'}`} onClick={() => setTag('')}>Todas</button>
          {TAGS.map((t) => <button key={t} className={`btn sm ${tag === t ? 'primary' : 'ghost'}`} onClick={() => setTag(tag === t ? '' : t)}>{t}</button>)}
        </div>
      </div>
      {!list ? <div className="center-fill" style={{ height: 200 }}><Spinner /></div>
        : list.length === 0 ? <Empty icon={<Compass size={24} />} title="Nenhuma comunidade encontrada">Tente outra busca — ou crie a sua e torne-a pública.</Empty>
        : <div className="community-grid">{list.map((c) => <CommunityCard key={c.id} c={c} onClick={() => setPreview(c)} />)}</div>}
      {preview && <PreviewModal c={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

function CommunityCard({ c, onClick }) {
  return (
    <div className="community-card" onClick={onClick}>
      <div className="cover" style={c.banner_url ? { backgroundImage: `url(${c.banner_url})` } : c.accent_color ? { background: c.accent_color } : undefined} />
      <div className="icon">{c.icon_url ? <img src={c.icon_url} alt="" /> : c.name.slice(0, 2).toUpperCase()}</div>
      <div className="info">
        <b>{c.name}</b>
        <div className="desc">{c.description || 'Sem descrição.'}</div>
        <div className="row between small muted"><span className="row" style={{ gap: 5 }}><Users size={13} />{c.member_count} membro(s)</span>{c.is_member ? <span className="badge success">Membro</span> : c.join_mode === 'request' ? <span className="badge">Por solicitação</span> : null}</div>
      </div>
    </div>
  );
}

function PreviewModal({ c, onClose }) {
  const nav = useNavigate();
  const { loadCommunities } = useData();
  const { toastError, toast } = useUi();
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/communities/${c.id}/join`, {});
      if (r.status === 'joined') { await loadCommunities(); nav(`/app/c/${c.id}`); }
      else { toast({ type: 'success', title: 'Solicitação enviada', body: 'Você será notificado quando for aprovada.' }); onClose(); }
    } catch (err) { toastError(err); setBusy(false); }
  };
  return (
    <Modal onClose={onClose} title={null}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ display: 'grid', placeItems: 'center', marginBottom: 12 }}><CommunityIcon community={c} size={72} radius={22} /></div>
        <h2 style={{ margin: '0 0 6px' }}>{c.name}</h2>
        <div className="row small muted" style={{ justifyContent: 'center', gap: 6 }}><Users size={14} />{c.member_count} membro(s)</div>
        {c.description && <p className="text-2" style={{ whiteSpace: 'pre-wrap' }}>{c.description}</p>}
        {c.tags.length > 0 && <div className="row wrap" style={{ justifyContent: 'center', gap: 6, marginBottom: 12 }}>{c.tags.map((t) => <span key={t} className="badge">{t}</span>)}</div>}
        {c.rules && <div className="card flat small" style={{ textAlign: 'left', whiteSpace: 'pre-wrap', maxHeight: 180, overflowY: 'auto', marginBottom: 14 }}><b>Regras</b><br />{c.rules}</div>}
        {c.is_member ? <button className="btn primary lg block" onClick={() => nav(`/app/c/${c.id}`)}>Abrir comunidade</button>
          : c.join_mode === 'invite' ? <div className="alert info">Esta comunidade aceita novos membros apenas por convite.</div>
          : <button className="btn primary lg block" disabled={busy} onClick={join}>{c.join_mode === 'request' ? 'Solicitar entrada' : 'Entrar na comunidade'}</button>}
      </div>
    </Modal>
  );
}
