import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, BarChart3, Settings as Cog, Shield, Users, Hash, Link2, UserCheck, Ban, ScrollText, Plug, Flag, Sparkles, Plus, Trash2, Copy, Download, Check, X, Minus, GripVertical, Lock } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth, useData, useUi } from '../lib/store.jsx';
import { P, can, isModerator } from '../lib/permissions.js';
import { Avatar, CommunityIcon, Empty, Modal, PlanGate, Spinner, Switch } from '../components/ui.jsx';
import { fmtBytes, fmtDateTime, fmtRelative } from '../lib/format.js';
import { useCommunity, channelIcon, ChannelModal, MemberRolesModal } from './CommunityView.jsx';
import { MobileNavButton } from './AppShell.jsx';

const TABS = [
  ['overview', 'Visão geral', BarChart3, (p) => can(p, P.MANAGE_COMMUNITY)],
  ['settings', 'Configurações', Cog, (p) => can(p, P.MANAGE_COMMUNITY)],
  ['roles', 'Cargos', Shield, (p) => can(p, P.MANAGE_ROLES)],
  ['members', 'Membros', Users, (p) => isModerator(p)],
  ['channels', 'Canais e permissões', Hash, (p) => can(p, P.MANAGE_CHANNELS)],
  ['invites', 'Convites', Link2, (p) => can(p, P.MANAGE_COMMUNITY)],
  ['requests', 'Solicitações', UserCheck, (p) => can(p, P.MANAGE_JOIN_REQUESTS)],
  ['bans', 'Banimentos', Ban, (p) => can(p, P.BAN_MEMBERS)],
  ['reports', 'Denúncias', Flag, (p) => can(p, P.MANAGE_MESSAGES) || can(p, P.KICK_MEMBERS)],
  ['ai', 'Moderação com IA', Sparkles, (p) => can(p, P.MANAGE_MESSAGES)],
  ['audit', 'Registro de atividades', ScrollText, (p) => can(p, P.VIEW_AUDIT_LOG)],
  ['integrations', 'Integrações', Plug, (p) => can(p, P.MANAGE_INTEGRATIONS)],
];

export default function CommunityAdmin() {
  const { cid } = useParams();
  const [params, setParams] = useSearchParams();
  const ctx = useCommunity(cid);
  const { community, error } = ctx;
  if (error) return <Empty title="Sem acesso">{error.message}</Empty>;
  if (!community) return <div className="center-fill"><Spinner /></div>;
  const perms = community.me.perms;
  const tabs = TABS.filter(([, , , ok]) => ok(perms));
  if (!tabs.length) return <Empty title="Sem permissão">Você não tem acesso à administração desta comunidade.</Empty>;
  const tab = tabs.find(([k]) => k === params.get('tab'))?.[0] || tabs[0][0];
  const Body = { overview: Overview, settings: SettingsTab, roles: RolesTab, members: MembersTab, channels: ChannelsTab, invites: InvitesTab, requests: RequestsTab, bans: BansTab, reports: ReportsTab, ai: AiModTab, audit: AuditTab, integrations: IntegrationsTab }[tab];
  return (
    <div className="settings">
      <nav className="settings-nav">
        <div className="row" style={{ padding: '0 6px 10px', gap: 8 }}><MobileNavButton /><Link to={`/app/c/${cid}`} className="btn subtle sm"><ArrowLeft size={14} />Voltar</Link></div>
        <div className="row" style={{ padding: '4px 10px 6px', gap: 10 }}><CommunityIcon community={community} size={32} radius={10} /><div className="grow"><div className="bold" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{community.name}</div><div className="tiny muted">Plano {community.plan.name}</div></div></div>
        <div className="group-title">Administração</div>
        {tabs.map(([k, l, I]) => <button key={k} className={`nav-item ${tab === k ? 'active' : ''}`} onClick={() => setParams({ tab: k })}><I size={16} />{l}</button>)}
      </nav>
      <div className="settings-body"><div className="inner" style={{ maxWidth: tab === 'overview' || tab === 'members' || tab === 'audit' ? 980 : 760 }}><Body {...ctx} community={community} perms={perms} /></div></div>
    </div>
  );
}

const H = ({ title, lead, children }) => <div className="row between wrap" style={{ alignItems: 'flex-start', marginBottom: 20 }}><div><h1>{title}</h1>{lead && <p className="lead" style={{ marginBottom: 0 }}>{lead}</p>}</div>{children}</div>;

// ---------------------------------------------------------------- Overview / stats
function Overview({ community }) {
  const { toastError } = useUi();
  const [s, setS] = useState(null);
  useEffect(() => { api.get(`/communities/${community.id}/stats`).then(setS).catch(toastError); }, [community.id, toastError]);
  const downloadCsv = async () => {
    const res = await fetch(`/api/communities/${community.id}/reports/activity.csv`, { credentials: 'include' });
    if (!res.ok) { const d = await res.json().catch(() => ({})); return toastError({ message: d.error || 'Falha ao gerar relatório.' }); }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = `dixs-atividade-${community.name}.csv`; a.click(); URL.revokeObjectURL(url);
  };
  if (!s) return <Spinner />;
  const days = Array.from({ length: s.days }, (_, i) => { const d = new Date(Date.now() - (s.days - 1 - i) * 864e5); return d.toISOString().slice(0, 10); });
  const msgMap = Object.fromEntries(s.messages_per_day.map((x) => [x.day, x.n]));
  const joinMap = Object.fromEntries(s.joins_per_day.map((x) => [x.day, x.n]));
  return (
    <>
      <H title="Visão geral" lead={`Atividade dos últimos ${s.days} dias.`}>{community.plan.features.automation && <button className="btn ghost" onClick={downloadCsv}><Download size={16} />Exportar CSV</button>}</H>
      <div className="stat-grid">
        <Stat k="Membros" v={s.members} />
        <Stat k={`Mensagens (${s.days}d)`} v={s.messages_per_day.reduce((a, x) => a + x.n, 0)} d={`${s.messages_total.toLocaleString('pt-BR')} no total`} />
        <Stat k={`Novos membros (${s.days}d)`} v={s.joins_per_day.reduce((a, x) => a + x.n, 0)} />
        {s.advanced && <Stat k="Membros ativos" v={s.active_members} d={`${s.departures} saída(s)`} />}
        <Stat k="Armazenamento" v={fmtBytes(s.storage_used_bytes)} d={`de ${fmtBytes(s.storage_limit_bytes)}`} />
        {s.advanced && <Stat k="IA neste mês" v={s.ai_requests_this_month} d={`${s.events_created} evento(s) · ${s.forum_posts} post(s)`} />}
      </div>
      <div className="card" style={{ marginBottom: 16 }}><div className="bold small">Mensagens por dia</div><Bars days={days} map={msgMap} /></div>
      <div className="card" style={{ marginBottom: 16 }}><div className="bold small">Novos membros por dia</div><Bars days={days} map={joinMap} color="var(--success)" /></div>
      {s.advanced ? (
        <div className="grid-2" style={{ alignItems: 'start' }}>
          <div className="card"><div className="bold small" style={{ marginBottom: 10 }}>Canais mais ativos</div><HList items={s.top_channels.map((c) => ({ id: c.id, label: `# ${c.name}`, n: c.n }))} /></div>
          <div className="card"><div className="bold small" style={{ marginBottom: 10 }}>Membros mais ativos</div><HList items={s.top_members.map((u) => ({ id: u.id, label: u.display_name, n: u.n, user: u }))} /></div>
          <div className="card" style={{ gridColumn: '1 / -1' }}><div className="bold small">Atividade por hora do dia</div>
            <Bars days={Array.from({ length: 24 }, (_, h) => h)} map={Object.fromEntries(s.hourly_activity.map((x) => [x.hour, x.n]))} label={(h) => `${h}h`} /></div>
        </div>
      ) : <PlanGate feature="stats" plan={community.plan} label="Estatísticas avançadas (30 dias, canais e membros mais ativos, horários)" />}
    </>
  );
}
const Stat = ({ k, v, d }) => <div className="stat"><div className="k">{k}</div><div className="v">{typeof v === 'number' ? v.toLocaleString('pt-BR') : v}</div>{d && <div className="d">{d}</div>}</div>;
function Bars({ days, map, color, label }) {
  const max = Math.max(1, ...days.map((d) => map[d] || 0));
  return <div className="bars">{days.map((d) => <div key={d} className="bar" style={{ height: `${((map[d] || 0) / max) * 100}%`, background: color }} data-tip={`${label ? label(d) : new Date(`${d}T12:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}: ${map[d] || 0}`} />)}</div>;
}
function HList({ items }) {
  const max = Math.max(1, ...items.map((i) => i.n));
  if (!items.length) return <div className="muted small">Sem dados no período.</div>;
  return items.map((i) => <div key={i.id} style={{ marginBottom: 10 }}><div className="row between small" style={{ marginBottom: 4 }}><span className="row" style={{ gap: 6 }}>{i.user && <Avatar user={i.user} size={18} />}{i.label}</span><span className="muted">{i.n}</span></div><div className="hbar"><div style={{ width: `${(i.n / max) * 100}%` }} /></div></div>);
}

// ---------------------------------------------------------------- Settings
function SettingsTab({ community, members, reload }) {
  const { user } = useAuth();
  const { toast, toastError, confirm } = useUi();
  const { loadCommunities } = useData();
  const nav = useNavigate();
  const init = () => ({ name: community.name, description: community.description || '', visibility: community.visibility, join_mode: community.join_mode, member_limit: community.member_limit || '', rules: community.rules || '', tags: community.tags.join(', '), accent_color: community.accent_color || '#7c6cff', default_role_id: community.default_role_id || '' });
  const [f, setF] = useState(init);
  const [transferTo, setTransferTo] = useState('');
  const iconRef = useRef(); const bannerRef = useRef();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    const body = { name: f.name, description: f.description, visibility: f.visibility, join_mode: f.join_mode, member_limit: f.member_limit ? Number(f.member_limit) : null, rules: f.rules, tags: f.tags.split(',').map((t) => t.trim()).filter(Boolean) };
    if (f.default_role_id) body.default_role_id = f.default_role_id;
    if (community.plan.features.custom_branding && f.accent_color !== (community.accent_color || '#7c6cff')) body.accent_color = f.accent_color;
    try { await api.patch(`/communities/${community.id}`, body); toast({ type: 'success', title: 'Configurações salvas' }); reload(); loadCommunities(); } catch (e) { toastError(e); }
  };
  const upload = async (kind, file) => { if (!file) return; const fd = new FormData(); fd.append('file', file); try { await api.upload(`/communities/${community.id}/${kind}`, fd); reload(); loadCommunities(); toast({ type: 'success', title: 'Imagem atualizada' }); } catch (e) { toastError(e); } };
  const assignable = community.roles.filter((r) => r.key !== 'owner' && !(r.permissions & P.ADMINISTRATOR));
  return (
    <>
      <H title="Configurações" lead="Identidade, visibilidade e regras da comunidade." />
      <div className="row" style={{ gap: 18, marginBottom: 20 }}>
        <CommunityIcon community={community} size={80} radius={22} />
        <div className="col" style={{ gap: 8 }}>
          <input ref={iconRef} type="file" hidden accept="image/*" onChange={(e) => upload('icon', e.target.files[0])} />
          <input ref={bannerRef} type="file" hidden accept="image/*" onChange={(e) => upload('banner', e.target.files[0])} />
          <div className="row"><button className="btn sm primary" onClick={() => iconRef.current.click()}>Alterar ícone</button><button className="btn sm ghost" onClick={() => bannerRef.current.click()}>Alterar banner</button></div>
          <span className="tiny muted">PNG, JPG, GIF ou WEBP. O banner aparece na página de descoberta.</span>
        </div>
      </div>
      {community.banner_url && <div style={{ height: 110, borderRadius: 12, backgroundImage: `url(${community.banner_url})`, backgroundSize: 'cover', backgroundPosition: 'center', marginBottom: 18 }} />}
      <div className="field"><label>Nome</label><input className="input" maxLength={60} value={f.name} onChange={set('name')} /></div>
      <div className="field"><label>Descrição</label><textarea className="textarea" maxLength={500} value={f.description} onChange={set('description')} /></div>
      <div className="grid-2">
        <div className="field"><label>Visibilidade</label><select className="input select" value={f.visibility} onChange={set('visibility')}><option value="private">Privada — somente por convite/link</option><option value="public">Pública — aparece na descoberta</option></select></div>
        <div className="field"><label>Entrada de novos membros</label><select className="input select" value={f.join_mode} onChange={set('join_mode')}><option value="open">Aberta</option><option value="request">Por solicitação (aprovação)</option><option value="invite">Somente convite</option></select></div>
      </div>
      <div className="grid-2">
        <div className="field"><label>Limite de membros</label><input className="input" type="number" min={2} value={f.member_limit} onChange={set('member_limit')} placeholder={`Plano: até ${community.plan.limits.max_members}`} /></div>
        <div className="field"><label>Cargo padrão para novos membros</label><select className="input select" value={f.default_role_id} onChange={set('default_role_id')}>{assignable.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
      </div>
      <div className="field"><label>Tags (separadas por vírgula)</label><input className="input" value={f.tags} onChange={set('tags')} placeholder="tecnologia, estudos" /></div>
      <div className="field"><label>Regras da comunidade</label><textarea className="textarea" rows={6} maxLength={5000} value={f.rules} onChange={set('rules')} placeholder={'1. Seja respeitoso.\n2. Sem spam.'} /><span className="hint">Exibidas a quem entra e usadas pela moderação com IA.</span></div>
      <div className="field"><label className="row">Cor de destaque {!community.plan.features.custom_branding && <span className="badge accent">PRO</span>}</label><input type="color" disabled={!community.plan.features.custom_branding} value={f.accent_color} onChange={set('accent_color')} style={{ width: 60, height: 34, border: 0, background: 'none' }} /></div>
      <button className="btn primary" onClick={save}>Salvar alterações</button>

      {community.me.is_owner && <>
        <div className="section-title" style={{ color: 'var(--danger)', marginTop: 40 }}>Zona de perigo</div>
        <div className="card flat" style={{ borderColor: 'rgba(255,92,92,.3)' }}>
          <div className="bold">Transferir propriedade</div>
          <div className="small muted" style={{ marginBottom: 10 }}>O novo proprietário terá controle total; você passa a ser Administrador.</div>
          <div className="row"><select className="input select" value={transferTo} onChange={(e) => setTransferTo(e.target.value)}><option value="">Escolha um membro…</option>{members.filter((m) => m.user.id !== user.id && !m.user.is_bot).map((m) => <option key={m.user.id} value={m.user.id}>{m.user.display_name} (@{m.user.username})</option>)}</select>
            <button className="btn danger-ghost" disabled={!transferTo} onClick={async () => { if (await confirm({ title: 'Transferir propriedade?', body: 'Esta ação só pode ser desfeita pelo novo proprietário.', danger: true, confirmLabel: 'Transferir' })) { try { await api.post(`/communities/${community.id}/transfer`, { user_id: transferTo }); toast({ title: 'Propriedade transferida' }); reload(); } catch (e) { toastError(e); } } }}>Transferir</button></div>
          <hr style={{ border: 0, borderTop: '1px solid var(--border)', margin: '18px 0' }} />
          <div className="row between"><div><div className="bold">Excluir comunidade</div><div className="small muted">Remove canais, mensagens, arquivos e membros permanentemente.</div></div>
            <button className="btn danger" onClick={async () => { const name = await confirm({ title: 'Excluir comunidade?', body: `Digite "${community.name}" para confirmar.`, typeToConfirm: community.name, danger: true, confirmLabel: 'Excluir para sempre' }); if (name) { try { await api.del(`/communities/${community.id}`, { confirm_name: community.name }); await loadCommunities(); nav('/app'); } catch (e) { toastError(e); } } }}>Excluir</button></div>
        </div>
      </>}
    </>
  );
}

// ---------------------------------------------------------------- Roles
function RolesTab({ community, reload }) {
  const { toastError, confirm } = useUi();
  const [catalog, setCatalog] = useState([]);
  const [sel, setSel] = useState(null);
  useEffect(() => { api.get(`/communities/${community.id}/permissions-catalog`).then(setCatalog); }, [community.id]);
  const role = community.roles.find((r) => r.id === sel) || null;
  const create = async () => { try { const r = await api.post(`/communities/${community.id}/roles`, { name: 'Novo cargo', permissions: P.VIEW_CHANNEL | P.SEND_MESSAGES | P.ADD_REACTIONS | P.CONNECT | P.SPEAK }); await reload(); setSel(r.id); } catch (e) { toastError(e); } };
  return (
    <>
      <H title="Cargos" lead={`Cargos mais altos na lista têm prioridade. ${community.roles.length}/${community.plan.limits.max_roles} cargos usados.`}><button className="btn primary" onClick={create}><Plus size={16} />Criar cargo</button></H>
      <div className="row" style={{ alignItems: 'flex-start', gap: 20 }}>
        <div style={{ width: 220, flexShrink: 0 }}>
          {community.roles.map((r) => (
            <button key={r.id} className={`nav-item ${sel === r.id ? 'active' : ''}`} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '8px 10px', borderRadius: 8, border: 0, background: sel === r.id ? 'var(--bg-active)' : 'transparent', color: 'var(--text)', cursor: 'pointer', textAlign: 'left' }} onClick={() => setSel(r.id)}>
              <span className="color-swatch" style={{ background: r.color || 'var(--text-3)' }} /><span className="grow">{r.name}</span>{r.key === 'owner' && <Lock size={12} className="muted" />}<span className="tiny muted">{r.position}</span>
            </button>
          ))}
        </div>
        <div className="grow">{role ? <RoleEditor key={role.id} community={community} role={role} catalog={catalog} reload={reload} onDeleted={() => setSel(null)} confirm={confirm} /> : <div className="muted">Selecione um cargo para editar nome, cor, posição e permissões.</div>}</div>
      </div>
    </>
  );
}

function RoleEditor({ community, role, catalog, reload, onDeleted, confirm }) {
  const { toast, toastError } = useUi();
  const [f, setF] = useState({ name: role.name, color: role.color || '#99aab5', position: role.position, permissions: role.permissions });
  const locked = role.key === 'owner';
  const toggle = (bit) => setF({ ...f, permissions: f.permissions & bit ? f.permissions & ~bit : f.permissions | bit });
  const save = async () => { try { await api.patch(`/communities/${community.id}/roles/${role.id}`, { name: f.name, color: f.color, position: Number(f.position), permissions: f.permissions }); toast({ type: 'success', title: 'Cargo salvo' }); reload(); } catch (e) { toastError(e); } };
  return (
    <div className="card">
      {locked && <div className="alert info">O cargo de Proprietário tem todas as permissões e não pode ser alterado.</div>}
      <div className="grid-3">
        <div className="field" style={{ gridColumn: 'span 2' }}><label>Nome</label><input className="input" disabled={locked} maxLength={32} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label>Posição (1–99)</label><input className="input" type="number" min={1} max={99} disabled={locked} value={f.position} onChange={(e) => setF({ ...f, position: e.target.value })} /></div>
      </div>
      <div className="field"><label>Cor</label><input type="color" disabled={locked} value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} style={{ width: 60, height: 34, border: 0, background: 'none' }} /></div>
      <div className="section-title">Permissões</div>
      <div className="perm-grid">{catalog.map((c) => <div key={c.key} className="perm-row"><span>{c.label}{c.key === 'ADMINISTRATOR' && <div className="tiny muted">Concede todas as permissões e ignora restrições de canais.</div>}</span><Switch disabled={locked} checked={(f.permissions & c.bit) === c.bit} onChange={() => toggle(c.bit)} /></div>)}</div>
      {!locked && <div className="row between" style={{ marginTop: 18 }}>
        <button className="btn primary" onClick={save}>Salvar cargo</button>
        {!['owner', 'member'].includes(role.key) && <button className="btn danger-ghost" onClick={async () => { if (await confirm({ title: `Excluir o cargo ${role.name}?`, danger: true, confirmLabel: 'Excluir' })) { try { await api.del(`/communities/${community.id}/roles/${role.id}`); onDeleted(); reload(); } catch (e) { toastError(e); } } }}><Trash2 size={15} />Excluir cargo</button>}
      </div>}
    </div>
  );
}

// ---------------------------------------------------------------- Members
function MembersTab({ community, members, reloadMembers, perms }) {
  const { toast, toastError, confirm } = useUi();
  const [q, setQ] = useState('');
  const [rolesFor, setRolesFor] = useState(null);
  const roleById = Object.fromEntries(community.roles.map((r) => [r.id, r]));
  const list = members.filter((m) => !q || `${m.user.display_name} ${m.user.username} ${m.nickname || ''}`.toLowerCase().includes(q.toLowerCase()));
  const act = async (fn, ok) => { try { await fn(); if (ok) toast({ title: ok }); reloadMembers(); } catch (e) { toastError(e); } };
  return (
    <>
      <H title="Membros" lead={`${members.length} membro(s).`}><input className="input" style={{ width: 240 }} placeholder="Buscar membro" value={q} onChange={(e) => setQ(e.target.value)} /></H>
      <div className="table-wrap"><table className="table"><thead><tr><th>Membro</th><th>Cargos</th><th>Entrou</th><th>Status</th><th style={{ textAlign: 'right' }}>Ações</th></tr></thead><tbody>
        {list.map((m) => {
          const muted = m.muted_until && m.muted_until > Date.now();
          const isOwner = m.user.id === community.owner_id;
          return (
            <tr key={m.user.id}>
              <td><div className="row" style={{ gap: 10 }}><Avatar user={m.user} size={30} status /><div><div className="bold small">{m.nickname || m.user.display_name}</div><div className="tiny muted">@{m.user.username}</div></div></div></td>
              <td><div className="row wrap" style={{ gap: 4 }}>{m.role_ids.map((id) => roleById[id]).filter(Boolean).map((r) => <span key={r.id} className="badge" style={{ color: r.color || undefined }}>{r.name}</span>)}</div></td>
              <td className="small muted">{fmtRelative(m.joined_at)}</td>
              <td>{muted ? <span className="badge warning">Silenciado até {new Date(m.muted_until).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span> : <span className="tiny muted">—</span>}</td>
              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                {!isOwner && <>
                  {can(perms, P.MANAGE_ROLES) && <button className="btn sm ghost" onClick={() => setRolesFor(m)}>Cargos</button>}{' '}
                  {can(perms, P.MODERATE_MEMBERS) && (muted
                    ? <button className="btn sm ghost" onClick={() => act(() => api.post(`/communities/${community.id}/members/${m.user.id}/timeout`, { minutes: 0 }), 'Silêncio removido')}>Remover silêncio</button>
                    : <button className="btn sm ghost" onClick={async () => { const v = await confirm({ title: `Silenciar ${m.user.display_name}`, body: 'Por quantos minutos? O membro não poderá enviar mensagens nem falar em salas de voz.', prompt: true, placeholder: 'Minutos (padrão: 60)', confirmLabel: 'Silenciar' }); if (v !== false) act(() => api.post(`/communities/${community.id}/members/${m.user.id}/timeout`, { minutes: Math.max(1, parseInt(v, 10) || 60) }), 'Membro silenciado'); }}>Silenciar</button>)}{' '}
                  {can(perms, P.KICK_MEMBERS) && <button className="btn sm danger-ghost" onClick={async () => { const reason = await confirm({ title: `Expulsar ${m.user.display_name}?`, body: 'O membro poderá voltar com um novo convite.', prompt: true, placeholder: 'Motivo (opcional)', danger: true, confirmLabel: 'Expulsar' }); if (reason !== false) act(() => api.post(`/communities/${community.id}/members/${m.user.id}/kick`, { reason: typeof reason === 'string' ? reason : '' }), 'Membro expulso'); }}>Expulsar</button>}{' '}
                  {can(perms, P.BAN_MEMBERS) && <button className="btn sm danger-ghost" onClick={async () => { const reason = await confirm({ title: `Banir ${m.user.display_name}?`, body: 'O membro não poderá voltar.', prompt: true, placeholder: 'Motivo (opcional)', danger: true, confirmLabel: 'Banir' }); if (reason !== false) act(() => api.post(`/communities/${community.id}/members/${m.user.id}/ban`, { reason: typeof reason === 'string' ? reason : '' }), 'Membro banido'); }}>Banir</button>}
                </>}
                {isOwner && <span className="badge accent">Proprietário</span>}
              </td>
            </tr>
          );
        })}
      </tbody></table></div>
      {rolesFor && <MemberRolesModal community={community} member={rolesFor} onClose={() => { setRolesFor(null); reloadMembers(); }} />}
    </>
  );
}

// ---------------------------------------------------------------- Channels & overwrites
function ChannelsTab({ community, members, reload }) {
  const { toastError, confirm } = useUi();
  const [edit, setEdit] = useState(null);
  const [perm, setPerm] = useState(null);
  const groups = [{ id: null, name: 'Sem categoria' }, ...community.categories].map((g) => ({ ...g, channels: community.channels.filter((c) => (c.category_id || null) === g.id).sort((a, b) => a.position - b.position) }));
  return (
    <>
      <H title="Canais e permissões" lead="Crie canais, organize categorias e ajuste permissões por cargo ou membro."><button className="btn primary" onClick={() => setEdit({})}><Plus size={16} />Criar canal</button></H>
      {groups.map((g) => (g.channels.length > 0 || g.id) && (
        <div key={g.id || 'none'} style={{ marginBottom: 18 }}>
          <div className="section-title row between" style={{ marginTop: 0 }}>{g.name}{g.id && <button className="icon-btn sm danger" title="Excluir categoria" onClick={async () => { if (await confirm({ title: `Excluir categoria ${g.name}?`, body: 'Os canais ficarão sem categoria.', danger: true, confirmLabel: 'Excluir' })) api.del(`/communities/${community.id}/categories/${g.id}`).then(reload).catch(toastError); }}><Trash2 size={13} /></button>}</div>
          {g.channels.map((c) => (
            <div key={c.id} className="friend-row" style={{ padding: '8px 10px' }}>
              <GripVertical size={14} className="muted" />{channelIcon(c.type, 16)}<span className="grow">{c.name}{c.is_private && <Lock size={12} className="muted" style={{ marginLeft: 6 }} />}</span>
              <span className="tiny muted">{{ text: 'Texto', voice: 'Voz', forum: 'Fórum', announcement: 'Anúncios' }[c.type]}</span>
              <button className="btn sm ghost" onClick={() => setEdit({ channel: c })}>Editar</button>
              <button className="btn sm ghost" onClick={() => setPerm(c)}><Shield size={13} />Permissões</button>
            </div>
          ))}
          {g.channels.length === 0 && <div className="tiny muted" style={{ padding: '4px 10px' }}>Nenhum canal.</div>}
        </div>
      ))}
      {edit && <ChannelModal community={community} channel={edit.channel} onClose={() => { setEdit(null); reload(); }} onCreated={() => { setEdit(null); reload(); }} />}
      {perm && <OverwritesModal community={community} channel={perm} members={members} onClose={() => { setPerm(null); reload(); }} />}
    </>
  );
}

const CHANNEL_PERMS = ['VIEW_CHANNEL', 'SEND_MESSAGES', 'ATTACH_FILES', 'ADD_REACTIONS', 'MENTION_EVERYONE', 'MANAGE_MESSAGES', 'PIN_MESSAGES', 'CREATE_POSTS', 'CONNECT', 'SPEAK', 'VIDEO', 'MUTE_MEMBERS', 'MOVE_MEMBERS', 'USE_AI'];

function OverwritesModal({ community, channel, members, onClose }) {
  const { toast, toastError } = useUi();
  const [rows, setRows] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [target, setTarget] = useState(null);
  const [draft, setDraft] = useState({ allow: 0, deny: 0 });
  const load = useCallback(() => api.get(`/communities/${community.id}/channels/${channel.id}/overwrites`).then(setRows), [community.id, channel.id]);
  useEffect(() => { load(); api.get(`/communities/${community.id}/permissions-catalog`).then(setCatalog); }, [load, community.id]);
  const labels = Object.fromEntries(catalog.map((c) => [c.key, c.label]));
  const pick = (t) => { setTarget(t); const o = rows.find((r) => r.target_type === t.type && r.target_id === t.id); setDraft({ allow: o?.allow || 0, deny: o?.deny || 0 }); };
  const setBit = (bit, state) => setDraft((d) => ({ allow: state === 'allow' ? d.allow | bit : d.allow & ~bit, deny: state === 'deny' ? d.deny | bit : d.deny & ~bit }));
  const save = async () => { try { await api.put(`/communities/${community.id}/channels/${channel.id}/overwrites`, { target_type: target.type, target_id: target.id, ...draft }); toast({ type: 'success', title: 'Permissões salvas' }); load(); } catch (e) { toastError(e); } };
  const targets = [...community.roles.filter((r) => r.key !== 'owner').map((r) => ({ type: 'role', id: r.id, name: r.name, color: r.color })), ...(rows || []).filter((r) => r.target_type === 'member' && r.user).map((r) => ({ type: 'member', id: r.target_id, name: r.user.display_name }))];
  const [addMember, setAddMember] = useState('');
  return (
    <Modal title={`Permissões de #${channel.name}`} subtitle={channel.is_private ? 'Canal privado: somente cargos/membros com "Ver canais" permitido aqui têm acesso.' : 'Sobrescreva as permissões de cargos ou membros específicos neste canal.'} size="wide" onClose={onClose}>
      {!rows ? <Spinner /> : (
        <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
          <div style={{ width: 200, flexShrink: 0 }}>
            {targets.map((t) => { const has = rows.some((r) => r.target_type === t.type && r.target_id === t.id); return (
              <button key={`${t.type}:${t.id}`} onClick={() => pick(t)} style={{ display: 'flex', width: '100%', gap: 8, alignItems: 'center', padding: '7px 9px', borderRadius: 8, border: 0, cursor: 'pointer', textAlign: 'left', color: 'var(--text)', background: target?.id === t.id ? 'var(--bg-active)' : 'transparent' }}>
                {t.type === 'role' ? <span className="color-swatch" style={{ background: t.color || 'var(--text-3)' }} /> : <Users size={13} />}<span className="grow small">{t.name}</span>{has && <span className="badge accent" style={{ padding: '0 5px' }}>•</span>}
              </button>); })}
            <div className="section-title">Adicionar membro</div>
            <select className="input sm select" value={addMember} onChange={(e) => { const m = members.find((x) => x.user.id === e.target.value); setAddMember(''); if (m) pick({ type: 'member', id: m.user.id, name: m.user.display_name }); }}><option value="">Escolher…</option>{members.map((m) => <option key={m.user.id} value={m.user.id}>{m.user.display_name}</option>)}</select>
          </div>
          <div className="grow">
            {!target ? <div className="muted small">Escolha um cargo ou membro.</div> : (
              <>
                <div className="bold" style={{ marginBottom: 8 }}>{target.name}</div>
                <div className="row tiny muted" style={{ justifyContent: 'flex-end', gap: 22, paddingRight: 8 }}><span>Negar</span><span>Herdar</span><span>Permitir</span></div>
                {CHANNEL_PERMS.map((k) => { const bit = P[k]; const st = draft.allow & bit ? 'allow' : draft.deny & bit ? 'deny' : 'inherit'; return (
                  <div key={k} className="perm-row"><span className="small">{labels[k] || k}</span>
                    <div className="tri"><button className={`deny ${st === 'deny' ? 'on' : ''}`} onClick={() => setBit(bit, 'deny')}><X size={14} /></button><button className={`inherit ${st === 'inherit' ? 'on' : ''}`} onClick={() => setBit(bit, 'inherit')}><Minus size={14} /></button><button className={`allow ${st === 'allow' ? 'on' : ''}`} onClick={() => setBit(bit, 'allow')}><Check size={14} /></button></div>
                  </div>); })}
                <button className="btn primary" style={{ marginTop: 14 }} onClick={save}>Salvar permissões</button>
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- Invites
function InvitesTab({ community }) {
  const { toast, toastError } = useUi();
  const [list, setList] = useState(null);
  const [f, setF] = useState({ max_uses: '', expires_in_hours: '168' });
  const load = useCallback(() => api.get(`/communities/${community.id}/invites`).then(setList).catch(toastError), [community.id, toastError]);
  useEffect(() => { load(); }, [load]);
  const create = async () => { try { const inv = await api.post(`/communities/${community.id}/invites`, { max_uses: f.max_uses ? Number(f.max_uses) : null, expires_in_hours: f.expires_in_hours === '0' ? null : Number(f.expires_in_hours) }); copy(inv.code); load(); } catch (e) { toastError(e); } };
  const link = (code) => `${window.location.origin}/invite/${code}`;
  const copy = (code) => { navigator.clipboard?.writeText(link(code)); toast({ type: 'success', title: 'Link copiado', body: link(code) }); };
  return (
    <>
      <H title="Convites" lead="Gere links de convite com validade e limite de usos." />
      <div className="card flat row wrap" style={{ marginBottom: 18, alignItems: 'flex-end' }}>
        <div className="field" style={{ margin: 0 }}><label>Expira em</label><select className="input select" value={f.expires_in_hours} onChange={(e) => setF({ ...f, expires_in_hours: e.target.value })}><option value="1">1 hora</option><option value="24">1 dia</option><option value="168">7 dias</option><option value="720">30 dias</option><option value="0">Nunca</option></select></div>
        <div className="field" style={{ margin: 0 }}><label>Máximo de usos</label><input className="input" type="number" min={1} placeholder="Ilimitado" value={f.max_uses} onChange={(e) => setF({ ...f, max_uses: e.target.value })} /></div>
        <button className="btn primary" onClick={create}><Plus size={16} />Gerar link</button>
      </div>
      {!list ? <Spinner /> : list.length === 0 ? <div className="muted">Nenhum convite ativo.</div> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Código</th><th>Criado por</th><th>Usos</th><th>Expira</th><th /></tr></thead><tbody>
          {list.map((i) => <tr key={i.code}><td><code>{i.code}</code></td><td className="small">@{i.username}</td><td className="small">{i.uses}{i.max_uses ? `/${i.max_uses}` : ''}</td><td className="small muted">{i.expires_at ? (i.expires_at < Date.now() ? 'Expirado' : fmtDateTime(i.expires_at)) : 'Nunca'}</td>
            <td style={{ textAlign: 'right' }}><button className="icon-btn sm" title="Copiar link" onClick={() => copy(i.code)}><Copy size={14} /></button><button className="icon-btn sm danger" title="Revogar" onClick={() => api.del(`/communities/${community.id}/invites/${i.code}`).then(load).catch(toastError)}><Trash2 size={14} /></button></td></tr>)}
        </tbody></table></div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Join requests
function RequestsTab({ community, reloadMembers }) {
  const { toastError } = useUi();
  const [list, setList] = useState(null);
  const load = useCallback(() => api.get(`/communities/${community.id}/join-requests`).then(setList).catch(toastError), [community.id, toastError]);
  useEffect(() => { load(); }, [load]);
  const decide = async (id, approve) => { try { await api.post(`/communities/${community.id}/join-requests/${id}`, { approve }); load(); reloadMembers(); } catch (e) { toastError(e); } };
  return (
    <>
      <H title="Solicitações de entrada" lead={community.join_mode === 'request' ? 'Aprove ou recuse quem pediu para entrar.' : 'A entrada por solicitação está desativada nas configurações.'} />
      {!list ? <Spinner /> : list.length === 0 ? <div className="muted">Nenhuma solicitação pendente.</div> : list.map((r) => (
        <div key={r.id} className="friend-row"><Avatar user={r.user} size={36} /><div className="grow"><div className="bold">{r.user.display_name} <span className="small muted">@{r.user.username}</span></div>{r.message && <div className="small text-2">“{r.message}”</div>}<div className="tiny muted">{fmtRelative(r.created_at)}</div></div>
          <button className="btn sm primary" onClick={() => decide(r.id, true)}><Check size={14} />Aprovar</button><button className="btn sm danger-ghost" onClick={() => decide(r.id, false)}>Recusar</button></div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- Bans
function BansTab({ community }) {
  const { toastError } = useUi();
  const [list, setList] = useState(null);
  const load = useCallback(() => api.get(`/communities/${community.id}/bans`).then(setList).catch(toastError), [community.id, toastError]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <H title="Banimentos" lead="Usuários banidos não podem entrar novamente, nem por convite." />
      {!list ? <Spinner /> : list.length === 0 ? <div className="muted">Nenhum usuário banido.</div> : list.map((b) => (
        <div key={b.user.id} className="friend-row"><Avatar user={b.user} size={34} /><div className="grow"><div className="bold">{b.user.display_name} <span className="small muted">@{b.user.username}</span></div><div className="tiny muted">{b.reason ? `Motivo: ${b.reason} · ` : ''}{fmtDateTime(b.created_at)}</div></div>
          <button className="btn sm ghost" onClick={() => api.del(`/communities/${community.id}/bans/${b.user.id}`).then(load).catch(toastError)}>Revogar banimento</button></div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- Reports
const REASONS = { spam: 'Spam', harassment: 'Assédio', hate: 'Discurso de ódio', violence: 'Violência', nsfw: 'Conteúdo sexual', illegal: 'Ilegal', impersonation: 'Falsidade ideológica', other: 'Outro' };
function ReportsTab({ community }) {
  const { toastError } = useUi();
  const [status, setStatus] = useState('open');
  const [list, setList] = useState(null);
  const load = useCallback(() => api.get(`/communities/${community.id}/reports?status=${status}`).then(setList).catch(toastError), [community.id, status, toastError]);
  useEffect(() => { setList(null); load(); }, [load]);
  const resolve = async (r, st) => {
    try {
      if (st === 'resolved' && r.target_type === 'message' && r.snapshot?.channel?.id) await api.del(`/channels/${r.snapshot.channel.id}/messages/${r.target_id}`).catch(() => {});
      await api.post(`/communities/${community.id}/reports/${r.id}`, { status: st, resolution: st === 'resolved' ? 'Conteúdo removido pela moderação.' : 'Sem violação.' }); load();
    } catch (e) { toastError(e); }
  };
  return (
    <>
      <H title="Denúncias" lead="Conteúdo denunciado por membros desta comunidade."><div className="seg"><button className={status === 'open' ? 'active' : ''} onClick={() => setStatus('open')}>Abertas</button><button className={status === 'closed' ? 'active' : ''} onClick={() => setStatus('closed')}>Encerradas</button></div></H>
      {!list ? <Spinner /> : list.length === 0 ? <Empty icon={<Flag size={22} />} title="Nada por aqui">{status === 'open' ? 'Nenhuma denúncia aberta.' : 'Nenhuma denúncia encerrada.'}</Empty> : list.map((r) => (
        <div key={r.id} className="card flat" style={{ marginBottom: 10 }}>
          <div className="row between"><div className="row" style={{ gap: 8 }}><span className="badge danger">{REASONS[r.reason] || r.reason}</span><span className="small muted">{r.target_type === 'message' ? 'Mensagem' : r.target_type === 'user' ? 'Usuário' : r.target_type === 'forum_post' ? 'Publicação' : r.target_type} · por @{r.reporter_username || '—'} · {fmtRelative(r.created_at)}</span></div>{r.status !== 'open' && <span className="badge">{r.status === 'resolved' ? 'Resolvida' : 'Descartada'}</span>}</div>
          {r.details && <div className="small" style={{ marginTop: 6 }}>{r.details}</div>}
          <div className="code" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{r.snapshot?.channel && `#${r.snapshot.channel.name} · `}{r.snapshot?.author?.display_name || r.snapshot?.display_name || ''}{'\n'}{r.snapshot?.content || r.snapshot?.title || r.snapshot?.bio || ''}</div>
          {r.status === 'open' && <div className="row" style={{ marginTop: 10 }}>{r.target_type === 'message' && <button className="btn sm danger" onClick={() => resolve(r, 'resolved')}>Excluir mensagem e resolver</button>}{r.target_type !== 'message' && <button className="btn sm primary" onClick={() => resolve(r, 'resolved')}>Marcar como resolvida</button>}<button className="btn sm ghost" onClick={() => resolve(r, 'dismissed')}>Descartar</button></div>}
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- AI moderation
const SEV = { alta: 'danger', media: 'warning', baixa: '' };
const ACTION = { nenhuma: 'Nenhuma ação', avisar: 'Avisar', excluir_mensagem: 'Excluir mensagem', silenciar: 'Silenciar', expulsar: 'Expulsar', banir: 'Banir' };
function AiModTab({ community }) {
  const { toast, toastError } = useUi();
  const [hours, setHours] = useState(24);
  const [channelId, setChannelId] = useState('');
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const scan = async () => { setBusy(true); setRes(null); try { setRes(await api.post(`/ai/communities/${community.id}/moderation-scan`, { hours: Number(hours), channel_id: channelId || undefined })); } catch (e) { toastError(e); } setBusy(false); };
  const del = async (f) => { try { await api.del(`/channels/${f.channel_id}/messages/${f.message_id}`); setRes((r) => ({ ...r, flags: r.flags.filter((x) => x.message_id !== f.message_id) })); toast({ title: 'Mensagem excluída' }); } catch (e) { toastError(e); } };
  return (
    <>
      <H title="Moderação com IA" lead="A IA analisa mensagens recentes e sugere possíveis violações. A decisão final é sempre de um moderador humano." />
      <PlanGate feature="ai" plan={community.plan} label="O assistente de IA">
        <div className="card flat row wrap" style={{ alignItems: 'flex-end', marginBottom: 18 }}>
          <div className="field" style={{ margin: 0 }}><label>Período</label><select className="input select" value={hours} onChange={(e) => setHours(e.target.value)}><option value={6}>Últimas 6h</option><option value={24}>Últimas 24h</option><option value={72}>Últimos 3 dias</option><option value={168}>Últimos 7 dias</option></select></div>
          <div className="field" style={{ margin: 0 }}><label>Canal</label><select className="input select" value={channelId} onChange={(e) => setChannelId(e.target.value)}><option value="">Todos os canais de texto</option>{community.channels.filter((c) => c.type === 'text' || c.type === 'announcement').map((c) => <option key={c.id} value={c.id}># {c.name}</option>)}</select></div>
          <button className="btn primary" disabled={busy} onClick={scan}>{busy ? <Spinner size={16} /> : <Sparkles size={16} />}Analisar</button>
        </div>
        {res && (res.flags.length === 0 ? <div className="alert success">{res.scanned} mensagem(ns) analisada(s). Nenhuma possível violação encontrada.</div> : <>
          <div className="small muted" style={{ marginBottom: 10 }}>{res.scanned} mensagem(ns) analisada(s) · {res.flags.length} sinalizada(s)</div>
          {res.flags.map((f) => (
            <div key={f.message_id} className="card flat" style={{ marginBottom: 10 }}>
              <div className="row between"><div className="row" style={{ gap: 6 }}><span className={`badge ${SEV[f.severity]}`}>{f.severity}</span><span className="badge">{f.category.replace(/_/g, ' ')}</span><span className="small muted">#{f.channel_name} · {f.author} · {fmtRelative(f.created_at)}</span></div><span className="small muted">Sugestão: {ACTION[f.suggested_action]}</span></div>
              <div className="code" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{f.content}</div>
              <div className="small text-2" style={{ marginTop: 6 }}>{f.explanation}</div>
              <div className="row" style={{ marginTop: 8 }}><Link className="btn sm ghost" to={`/app/c/${community.id}/${f.channel_id}?m=${f.message_id}`}>Ver no canal</Link><button className="btn sm danger-ghost" onClick={() => del(f)}>Excluir mensagem</button><button className="btn sm subtle" onClick={() => setRes((r) => ({ ...r, flags: r.flags.filter((x) => x.message_id !== f.message_id) }))}>Ignorar</button></div>
            </div>
          ))}
        </>)}
      </PlanGate>
    </>
  );
}

// ---------------------------------------------------------------- Audit
const AUDIT_LABELS = {
  'community.update': 'atualizou a comunidade', 'community.transfer': 'transferiu a propriedade', 'member.join': 'entrou', 'member.leave': 'saiu', 'member.kick': 'expulsou um membro', 'member.ban': 'baniu um membro', 'member.unban': 'revogou um banimento',
  'member.timeout': 'silenciou um membro', 'member.timeout_clear': 'removeu o silêncio de um membro', 'community.create': 'criou a comunidade', 'member.roles': 'alterou cargos de um membro', 'role.create': 'criou um cargo', 'role.update': 'editou um cargo', 'role.delete': 'excluiu um cargo', 'channel.create': 'criou um canal', 'channel.update': 'editou um canal',
  'channel.delete': 'excluiu um canal', 'channel.permissions': 'alterou permissões de canal', 'category.create': 'criou uma categoria', 'category.delete': 'excluiu uma categoria', 'invite.create': 'criou um convite', 'invite.revoke': 'revogou um convite',
  'message.delete': 'excluiu uma mensagem', 'message.pin': 'fixou uma mensagem', 'event.create': 'criou um evento', 'event.update': 'editou um evento', 'event.delete': 'excluiu um evento', 'webhook.create': 'criou um webhook', 'webhook.delete': 'excluiu um webhook',
  'bot.add': 'adicionou um bot', 'bot.remove': 'removeu um bot', 'join_request.approve': 'aprovou uma solicitação', 'join_request.reject': 'recusou uma solicitação', 'report.resolved': 'resolveu uma denúncia', 'report.dismissed': 'descartou uma denúncia', 'forum.post_delete': 'excluiu uma publicação', 'hook.create': 'criou uma automação',
};
function AuditTab({ community }) {
  const { toastError } = useUi();
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState('');
  useEffect(() => { if (community.plan.features.audit_log) api.get(`/communities/${community.id}/audit-log`).then(setRows).catch(toastError); }, [community.id, community.plan.features.audit_log, toastError]);
  const shown = useMemo(() => (rows || []).filter((r) => !filter || r.action.startsWith(filter)), [rows, filter]);
  return (
    <>
      <H title="Registro de atividades" lead="Histórico de ações administrativas e de moderação.">{rows && <select className="input select" style={{ width: 200 }} value={filter} onChange={(e) => setFilter(e.target.value)}><option value="">Todas as ações</option><option value="member">Membros</option><option value="role">Cargos</option><option value="channel">Canais</option><option value="message">Mensagens</option><option value="invite">Convites</option><option value="event">Eventos</option></select>}</H>
      <PlanGate feature="audit_log" plan={community.plan} label="O registro de atividades">
        {!rows ? <Spinner /> : shown.length === 0 ? <div className="muted">Nenhuma atividade registrada.</div> : shown.map((r) => (
          <div key={r.id} className="friend-row" style={{ padding: '8px 10px' }}><Avatar user={r.actor || { display_name: 'Sistema' }} size={28} /><div className="grow small"><b>{r.actor?.display_name || 'Sistema'}</b> {AUDIT_LABELS[r.action] || r.action}{r.data?.name ? ` “${r.data.name}”` : r.data?.title ? ` “${r.data.title}”` : ''}{r.data?.reason ? <span className="muted"> — {r.data.reason}</span> : null}</div><span className="tiny muted">{fmtDateTime(r.created_at)}</span></div>
        ))}
      </PlanGate>
    </>
  );
}

// ---------------------------------------------------------------- Integrations
function IntegrationsTab({ community }) {
  const { toast, toastError, confirm } = useUi();
  const [hooks, setHooks] = useState(null);
  const [out, setOut] = useState(null);
  const [bots, setBots] = useState(null);
  const [wh, setWh] = useState({ name: '', channel_id: '' });
  const [oh, setOh] = useState({ url: '', events: [] });
  const [botName, setBotName] = useState('');
  const [secret, setSecret] = useState(null);
  const load = useCallback(() => {
    api.get(`/communities/${community.id}/webhooks`).then(setHooks).catch(toastError);
    api.get(`/communities/${community.id}/hooks`).then(setOut).catch(toastError);
    api.get(`/communities/${community.id}/bots`).then(setBots).catch(toastError);
  }, [community.id, toastError]);
  useEffect(() => { load(); }, [load]);
  const textChannels = community.channels.filter((c) => c.type === 'text' || c.type === 'announcement');
  return (
    <>
      <H title="Integrações" lead="Webhooks, automações e bots conectam sua comunidade a serviços externos." />
      <PlanGate feature="integrations" plan={community.plan} label="Integrações">
        <div className="section-title" style={{ marginTop: 0 }}>Webhooks de entrada ({hooks?.length || 0}/{community.plan.limits.max_webhooks})</div>
        <p className="small muted" style={{ marginTop: 0 }}>Serviços externos publicam mensagens em um canal com um POST JSON <code>{'{ "content": "...", "username": "..." }'}</code>.</p>
        <div className="row wrap" style={{ marginBottom: 10 }}>
          <input className="input" style={{ width: 200 }} placeholder="Nome (ex.: GitHub)" value={wh.name} onChange={(e) => setWh({ ...wh, name: e.target.value })} />
          <select className="input select" style={{ width: 200 }} value={wh.channel_id} onChange={(e) => setWh({ ...wh, channel_id: e.target.value })}><option value="">Canal…</option>{textChannels.map((c) => <option key={c.id} value={c.id}># {c.name}</option>)}</select>
          <button className="btn primary" disabled={!wh.name || !wh.channel_id} onClick={async () => { try { const r = await api.post(`/communities/${community.id}/webhooks`, wh); setWh({ name: '', channel_id: '' }); setSecret({ title: 'URL do webhook', value: r.url }); load(); } catch (e) { toastError(e); } }}>Criar webhook</button>
        </div>
        {hooks?.map((w) => <div key={w.id} className="friend-row"><Plug size={16} className="muted" /><div className="grow"><div className="bold small">{w.name}</div><div className="tiny muted"># {w.channel_name} · {fmtDateTime(w.created_at)}</div></div><button className="icon-btn danger" onClick={async () => { if (await confirm({ title: 'Excluir webhook?', danger: true, confirmLabel: 'Excluir' })) api.del(`/communities/${community.id}/webhooks/${w.id}`).then(load); }}><Trash2 size={15} /></button></div>)}

        <div className="section-title">Webhooks de saída (automação)</div>
        <PlanGate feature="automation" plan={community.plan} label="Automação">
          <p className="small muted" style={{ marginTop: 0 }}>Receba eventos da comunidade em sua URL. Cada entrega é assinada com HMAC-SHA256 no cabeçalho <code>X-Dixs-Signature</code>.</p>
          <div className="field"><label>URL de destino</label><input className="input" placeholder="https://exemplo.com/dixs" value={oh.url} onChange={(e) => setOh({ ...oh, url: e.target.value })} /></div>
          <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>{out?.events.map((ev) => <button key={ev} className={`btn sm ${oh.events.includes(ev) ? 'primary' : 'ghost'}`} onClick={() => setOh({ ...oh, events: oh.events.includes(ev) ? oh.events.filter((x) => x !== ev) : [...oh.events, ev] })}>{ev}</button>)}</div>
          <button className="btn primary" disabled={!oh.url || !oh.events.length} onClick={async () => { try { const r = await api.post(`/communities/${community.id}/hooks`, oh); setOh({ url: '', events: [] }); setSecret({ title: 'Segredo de assinatura', value: r.secret }); load(); } catch (e) { toastError(e); } }}>Adicionar automação</button>
          {out?.hooks.map((h) => <div key={h.id} className="friend-row"><div className="grow"><div className="small bold" style={{ wordBreak: 'break-all' }}>{h.url}</div><div className="tiny muted">{h.events} · {h.last_delivery_at ? `última entrega ${fmtRelative(h.last_delivery_at)} (HTTP ${h.last_status})` : 'nenhuma entrega ainda'}</div></div><button className="icon-btn danger" onClick={() => api.del(`/communities/${community.id}/hooks/${h.id}`).then(load)}><Trash2 size={15} /></button></div>)}
        </PlanGate>

        <div className="section-title">Bots</div>
        <p className="small muted" style={{ marginTop: 0 }}>Crie bots em Configurações → Desenvolvedor e adicione-os aqui pelo nome de usuário.</p>
        <div className="row" style={{ marginBottom: 10 }}><input className="input" style={{ width: 240 }} placeholder="@usuario_do_bot" value={botName} onChange={(e) => setBotName(e.target.value)} /><button className="btn primary" disabled={!botName} onClick={async () => { try { await api.post(`/communities/${community.id}/bots`, { username: botName }); setBotName(''); toast({ type: 'success', title: 'Bot adicionado' }); load(); } catch (e) { toastError(e); } }}>Adicionar bot</button></div>
        {bots?.map((b) => <div key={b.id} className="friend-row"><Avatar user={b} size={30} /><div className="grow"><div className="bold small">{b.display_name}</div><div className="tiny muted">@{b.username}</div></div><button className="btn sm danger-ghost" onClick={() => api.del(`/communities/${community.id}/bots/${b.id}`).then(load)}>Remover</button></div>)}
      </PlanGate>
      {secret && <Modal title={secret.title} subtitle="Copie agora — por segurança, não será exibido novamente." onClose={() => setSecret(null)} footer={<button className="btn primary" onClick={() => setSecret(null)}>Concluído</button>}>
        <code className="code">{secret.value}</code><button className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => { navigator.clipboard?.writeText(secret.value); toast({ title: 'Copiado' }); }}><Copy size={14} />Copiar</button>
      </Modal>}
    </>
  );
}
