import { useCallback, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { LayoutDashboard, Users, CreditCard, Receipt, Package, Building2, Flag, SlidersHorizontal, Trash2, Plus, X } from 'lucide-react';
import { api } from '../../lib/api.js';
import { useAuth, useUi } from '../../lib/store.jsx';
import { Avatar, CommunityIcon, Modal, Spinner, Switch, Empty } from '../../components/ui.jsx';
import { fmtDateTime, fmtMoney, fmtRelative } from '../../lib/format.js';
import { MobileNavButton } from '../AppShell.jsx';

const TABS = [['overview', 'Visão geral', LayoutDashboard], ['users', 'Usuários', Users], ['subscriptions', 'Assinaturas', CreditCard], ['payments', 'Pagamentos', Receipt],
  ['plans', 'Planos', Package], ['communities', 'Comunidades', Building2], ['reports', 'Denúncias', Flag], ['settings', 'Configurações globais', SlidersHorizontal]];

export default function PlatformAdmin() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  if (!user.is_platform_admin) return <Navigate to="/app" replace />;
  const tab = TABS.find(([k]) => k === params.get('tab'))?.[0] || 'overview';
  const Body = { overview: Overview, users: UsersTab, subscriptions: SubsTab, payments: PaymentsTab, plans: PlansTab, communities: CommunitiesTab, reports: ReportsTab, settings: SettingsTab }[tab];
  return (
    <div className="settings">
      <nav className="settings-nav">
        <div className="row" style={{ padding: '0 6px' }}><MobileNavButton /></div>
        <div className="group-title">Administração Dixs</div>
        {TABS.map(([k, l, I]) => <button key={k} className={`nav-item ${tab === k ? 'active' : ''}`} onClick={() => setParams({ tab: k })}><I size={16} />{l}</button>)}
      </nav>
      <div className="settings-body"><div className="inner" style={{ maxWidth: 1100 }}><Body /></div></div>
    </div>
  );
}

const H = ({ title, lead, children }) => <div className="row between wrap" style={{ alignItems: 'flex-start', marginBottom: 20 }}><div><h1>{title}</h1>{lead && <p className="lead" style={{ marginBottom: 0 }}>{lead}</p>}</div>{children}</div>;
const Stat = ({ k, v, d }) => <div className="stat"><div className="k">{k}</div><div className="v">{v}</div>{d && <div className="d">{d}</div>}</div>;

function Overview() {
  const [o, setO] = useState(null);
  const { toastError } = useUi();
  useEffect(() => { api.get('/admin/overview').then(setO).catch(toastError); }, [toastError]);
  if (!o) return <Spinner />;
  const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 864e5).toISOString().slice(0, 10));
  const sMap = Object.fromEntries(o.signups_per_day.map((x) => [x.day, x.n]));
  const sMax = Math.max(1, ...days.map((d) => sMap[d] || 0));
  const rMax = Math.max(1, ...o.revenue_by_month.map((x) => x.total));
  const totalPlan = Math.max(1, o.plans.reduce((a, p) => a + p.count, 0));
  return (
    <>
      <H title="Visão geral" lead="Saúde do negócio e da plataforma." />
      {(!o.integrations.payments || !o.integrations.email || !o.integrations.ai) && (
        <div className="alert warning">Integrações pendentes: {[!o.integrations.payments && 'pagamentos (conecte o Stripe na aba Pagamentos)', !o.integrations.email && 'e-mail (SMTP_HOST)', !o.integrations.ai && 'IA (ANTHROPIC_API_KEY)'].filter(Boolean).join(', ')}.</div>
      )}
      <div className="stat-grid">
        <Stat k="MRR" v={fmtMoney(o.mrr_cents)} d={`ARR ${fmtMoney(o.arr_cents)}`} />
        <Stat k="Assinaturas ativas" v={o.subscriptions_active} d={o.subscriptions_comp ? `+${o.subscriptions_comp} cortesia` : 'pagas'} />
        <Stat k="Receita (30d)" v={fmtMoney(o.revenue_30d_cents)} />
        <Stat k="Cancelamentos (30d)" v={o.cancellations_30d} d={`churn ${(o.churn_rate_30d * 100).toFixed(1)}%`} />
        <Stat k="Usuários" v={o.users_total.toLocaleString('pt-BR')} d={`${o.users_online} online agora`} />
        <Stat k="Novos cadastros" v={o.users_new_30d} d={`${o.users_new_7d} nos últimos 7 dias`} />
        <Stat k="Comunidades" v={o.communities_total} d={`${o.communities_new_30d} novas (30d)`} />
        <Stat k="Mensagens (24h)" v={o.messages_24h.toLocaleString('pt-BR')} d={`${o.open_reports} denúncia(s) aberta(s)`} />
      </div>
      <div className="grid-2" style={{ alignItems: 'start' }}>
        <div className="card"><div className="bold small">Cadastros por dia (30d)</div><div className="bars">{days.map((d) => <div key={d} className="bar" style={{ height: `${((sMap[d] || 0) / sMax) * 100}%` }} data-tip={`${d.slice(8)}/${d.slice(5, 7)}: ${sMap[d] || 0}`} />)}</div></div>
        <div className="card"><div className="bold small">Receita por mês</div>{o.revenue_by_month.length === 0 ? <div className="muted small" style={{ padding: '50px 0', textAlign: 'center' }}>Nenhum pagamento registrado ainda.</div> : <div className="bars">{o.revenue_by_month.map((m) => <div key={m.month} className="bar" style={{ height: `${(m.total / rMax) * 100}%`, background: 'var(--success)' }} data-tip={`${m.month}: ${fmtMoney(m.total)}`} />)}</div>}</div>
        <div className="card"><div className="bold small" style={{ marginBottom: 12 }}>Distribuição por plano</div>{o.plans.map((p) => <div key={p.key} style={{ marginBottom: 10 }}><div className="row between small" style={{ marginBottom: 4 }}><span>{p.name}</span><span className="muted">{p.count} ({Math.round((p.count / totalPlan) * 100)}%)</span></div><div className="hbar"><div style={{ width: `${(p.count / totalPlan) * 100}%` }} /></div></div>)}</div>
      </div>
    </>
  );
}

function UsersTab() {
  const { user: me } = useAuth();
  const { toast, toastError, confirm } = useUi();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [data, setData] = useState(null);
  const [plans, setPlans] = useState([]);
  const [grant, setGrant] = useState(null);
  const load = useCallback(() => api.get(`/admin/users?q=${encodeURIComponent(q)}&page=${page}`).then(setData).catch(toastError), [q, page, toastError]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  useEffect(() => { api.get('/admin/plans').then(setPlans); }, []);
  const patch = async (u, body, msg) => { try { await api.patch(`/admin/users/${u.id}`, body); toast({ title: msg }); load(); } catch (e) { toastError(e); } };
  return (
    <>
      <H title="Usuários" lead={data ? `${data.total} usuário(s)` : ''}><input className="input" style={{ width: 260 }} placeholder="Buscar por e-mail, usuário ou nome" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} /></H>
      {!data ? <Spinner /> : (
        <>
          <div className="table-wrap"><table className="table"><thead><tr><th>Usuário</th><th>E-mail</th><th>Plano</th><th>Cadastro</th><th>Status</th><th /></tr></thead><tbody>
            {data.items.map((u) => (
              <tr key={u.id}>
                <td><div className="row" style={{ gap: 8 }}><Avatar user={u} size={28} /><div><div className="bold small">{u.display_name}{u.is_platform_admin && <span className="badge accent" style={{ marginLeft: 6 }}>ADMIN</span>}</div><div className="tiny muted">@{u.username} · {u.owned_communities} comunidade(s)</div></div></div></td>
                <td className="small">{u.email} {u.email_verified ? '' : <span className="badge warning">não verificado</span>}</td>
                <td><span className="badge">{plans.find((p) => p.key === u.plan)?.name || u.plan}</span></td>
                <td className="small muted">{fmtRelative(u.created_at)}</td>
                <td>{u.disabled ? <span className="badge danger">Suspenso</span> : <span className="badge success">Ativo</span>}</td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button className="btn sm ghost" onClick={() => setGrant(u)}>Plano</button>{' '}
                  {!u.email_verified && <button className="btn sm ghost" onClick={() => patch(u, { email_verified: true }, 'E-mail marcado como verificado')}>Verificar</button>}{' '}
                  {u.id !== me.id && <>
                    <button className="btn sm ghost" onClick={async () => { if (await confirm({ title: u.is_platform_admin ? 'Remover acesso de administrador?' : 'Tornar administrador da plataforma?', body: 'Administradores têm acesso total a este painel.', confirmLabel: 'Confirmar', danger: !u.is_platform_admin })) patch(u, { is_platform_admin: !u.is_platform_admin }, 'Permissões atualizadas'); }}>{u.is_platform_admin ? 'Rebaixar' : 'Tornar admin'}</button>{' '}
                    <button className={`btn sm ${u.disabled ? 'ghost' : 'danger-ghost'}`} onClick={async () => { if (u.disabled || await confirm({ title: `Suspender ${u.display_name}?`, body: 'Todas as sessões serão encerradas e o login será bloqueado.', danger: true, confirmLabel: 'Suspender' })) patch(u, { disabled: !u.disabled }, u.disabled ? 'Conta reativada' : 'Conta suspensa'); }}>{u.disabled ? 'Reativar' : 'Suspender'}</button>
                  </>}
                </td>
              </tr>
            ))}
          </tbody></table></div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}><button className="btn sm ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</button><span className="small muted">Página {page + 1} de {Math.max(1, Math.ceil(data.total / 50))}</span><button className="btn sm ghost" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Próxima</button></div>
        </>
      )}
      {grant && <GrantModal user={grant} plans={plans} onClose={() => setGrant(null)} onDone={() => { setGrant(null); load(); }} />}
    </>
  );
}

function GrantModal({ user, plans, onClose, onDone }) {
  const { toast, toastError } = useUi();
  const [f, setF] = useState({ plan: user.plan, months: '', amount: '' });
  const save = async () => { try { await api.post(`/admin/users/${user.id}/plan`, { plan: f.plan, months: f.months ? Number(f.months) : null, amount_cents: f.amount ? Math.round(parseFloat(f.amount.replace(',', '.')) * 100) : 0 }); toast({ type: 'success', title: 'Plano atualizado' }); onDone(); } catch (e) { toastError(e); } };
  return (
    <Modal title={`Plano de ${user.display_name}`} subtitle="Concessão manual (cortesia ou pagamento por fora do gateway). Assinaturas Stripe não são afetadas." onClose={onClose} footer={<><button className="btn subtle" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save}>Salvar</button></>}>
      <div className="field"><label>Plano</label><select className="input select" value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })}>{plans.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</select></div>
      {f.plan !== 'free' && <div className="grid-2">
        <div className="field"><label>Duração (meses)</label><input className="input" type="number" min={1} placeholder="Sem prazo" value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })} /></div>
        <div className="field"><label>Valor mensal recebido (R$)</label><input className="input" placeholder="0,00 = cortesia" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /><span className="hint">Entra no cálculo do MRR.</span></div>
      </div>}
    </Modal>
  );
}

const SUB_STATUS = { active: ['Ativa', 'success'], trialing: ['Teste', 'accent'], past_due: ['Inadimplente', 'warning'], canceled: ['Cancelada', 'danger'], incomplete: ['Incompleta', ''] };
function SubsTab() {
  const { toastError, confirm } = useUi();
  const [status, setStatus] = useState('active');
  const [rows, setRows] = useState(null);
  const load = useCallback(() => api.get(`/admin/subscriptions?status=${status}`).then(setRows).catch(toastError), [status, toastError]);
  useEffect(() => { setRows(null); load(); }, [load]);
  return (
    <>
      <H title="Assinaturas"><div className="seg">{[['active', 'Ativas'], ['canceled', 'Canceladas'], ['all', 'Todas']].map(([k, l]) => <button key={k} className={status === k ? 'active' : ''} onClick={() => setStatus(k)}>{l}</button>)}</div></H>
      {!rows ? <Spinner /> : rows.length === 0 ? <div className="muted">Nenhuma assinatura.</div> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Cliente</th><th>Plano</th><th>Valor</th><th>Origem</th><th>Status</th><th>Período até</th><th /></tr></thead><tbody>
          {rows.map((s) => <tr key={s.id}><td className="small"><b>@{s.username || '—'}</b><div className="tiny muted">{s.email}</div></td><td className="small">{s.plan_key}</td><td className="small">{s.amount_cents ? `${fmtMoney(s.amount_cents)}/${s.billing_interval === 'year' ? 'ano' : 'mês'}` : 'Cortesia'}</td>
            <td className="small">{s.provider === 'stripe' ? 'Stripe' : 'Manual'}</td><td><span className={`badge ${SUB_STATUS[s.status]?.[1] || ''}`}>{SUB_STATUS[s.status]?.[0] || s.status}</span>{s.cancel_at_period_end ? <span className="badge warning" style={{ marginLeft: 4 }}>cancela no fim</span> : null}</td>
            <td className="small muted">{s.current_period_end ? fmtDateTime(s.current_period_end) : '—'}</td>
            <td>{s.status !== 'canceled' && <button className="btn sm danger-ghost" onClick={async () => { if (await confirm({ title: 'Cancelar assinatura imediatamente?', body: s.provider === 'stripe' ? 'A assinatura também será cancelada no Stripe.' : undefined, danger: true, confirmLabel: 'Cancelar agora' })) api.post(`/admin/subscriptions/${s.id}/cancel`).then(load).catch(toastError); }}>Cancelar</button>}</td></tr>)}
        </tbody></table></div>
      )}
    </>
  );
}

function PaymentsTab() {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.get('/admin/payments').then(setRows); }, []);
  return (
    <>
      <H title="Pagamentos" lead="Conexão com o Stripe e faturas registradas." />
      <StripeConnection />
      <div className="section-title" style={{ marginTop: 28 }}>Faturas</div>
      {!rows ? <Spinner /> : rows.length === 0 ? <div className="muted">Nenhum pagamento registrado.</div> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Data</th><th>Cliente</th><th>Descrição</th><th>Valor</th><th>Status</th></tr></thead><tbody>
          {rows.map((p) => <tr key={p.id}><td className="small">{fmtDateTime(p.created_at)}</td><td className="small">@{p.username || '—'}</td><td className="small">{p.description || '—'}</td><td>{fmtMoney(p.amount_cents, p.currency)}</td><td><span className={`badge ${p.status === 'paid' ? 'success' : p.status === 'failed' ? 'danger' : ''}`}>{{ paid: 'Pago', failed: 'Falhou', refunded: 'Reembolsado' }[p.status] || p.status}</span></td></tr>)}
        </tbody></table></div>
      )}
    </>
  );
}

const LIMIT_FIELDS = [['max_communities', 'Comunidades por usuário'], ['max_members', 'Membros por comunidade'], ['storage_mb', 'Armazenamento por usuário (MB)'], ['max_upload_mb', 'Tamanho máx. de arquivo (MB)'], ['max_roles', 'Cargos por comunidade'], ['max_webhooks', 'Webhooks por comunidade'], ['ai_requests_month', 'Solicitações de IA/mês por comunidade']];
function StripeConnection() {
  const { toast, toastError, confirm } = useUi();
  const [st, setSt] = useState(null);
  const [key, setKey] = useState('');
  const [wh, setWh] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.get('/admin/stripe').then(setSt).catch(toastError); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!st) return <Spinner />;
  const save = async (patch, done) => {
    setBusy(true);
    try { setSt(await api.put('/admin/stripe', patch)); done(); toast({ type: 'success', title: 'Stripe atualizado' }); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const disconnect = async () => {
    if (!(await confirm({ title: 'Desconectar o Stripe?', body: 'Novas assinaturas ficam indisponíveis até você conectar de novo. Assinaturas existentes continuam no Stripe.', danger: true, confirmLabel: 'Desconectar' }))) return;
    try { setSt(await api.del('/admin/stripe')); } catch (e) { toastError(e); }
  };
  const fromEnv = st.key_source === 'env';
  return (
    <div className="card" style={{ padding: 20 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 10 }}>
          <CreditCard size={20} />
          <strong>Stripe</strong>
          {st.configured
            ? <span className={`badge ${st.mode === 'live' ? 'success' : 'warning'}`}>{st.mode === 'live' ? 'Conectado · cobranças reais' : 'Conectado · modo de teste'}</span>
            : <span className="badge">Não conectado</span>}
        </div>
        {st.configured && !fromEnv && <button className="btn sm danger" onClick={disconnect}>Desconectar</button>}
      </div>
      {st.configured && <div className="small muted" style={{ marginTop: 8 }}>Chave: <span className="code">{st.key_hint}</span>{fromEnv && ' (definida no servidor)'}</div>}
      {!fromEnv && (
        <div className="field" style={{ marginTop: 16 }}>
          <label>{st.configured ? 'Trocar chave secreta' : 'Chave secreta do Stripe'}</label>
          <div className="row">
            <input className="input" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk_test_... ou sk_live_..." />
            <button className="btn primary" disabled={busy || !key.trim()} onClick={() => save({ secret_key: key.trim() }, () => setKey(''))}>{busy ? 'Conferindo…' : 'Conectar'}</button>
          </div>
          <span className="hint">No Stripe: Desenvolvedores → Chaves de API → Chave secreta. Com uma chave <b>sk_test_</b> nada é cobrado de verdade (cartão de teste 4242 4242 4242 4242). A chave é conferida com o Stripe antes de ser salva e nunca volta a ser exibida.</span>
        </div>
      )}
      <div className="field" style={{ marginTop: 16 }}>
        <label>Webhook {st.webhook_configured ? <span className="badge success" style={{ marginLeft: 6 }}>configurado</span> : <span className="badge" style={{ marginLeft: 6 }}>opcional</span>}</label>
        <span className="hint">Mantém renovações, falhas de pagamento e cancelamentos feitos no Stripe em dia. Precisa do app publicado na internet. No Stripe, crie um endpoint em Desenvolvedores → Webhooks com o endereço <span className="code">{st.webhook_url}</span> e os eventos checkout.session.completed, customer.subscription.created, customer.subscription.updated, customer.subscription.deleted, invoice.paid e invoice.payment_failed. Depois cole aqui o segredo de assinatura.</span>
        {st.webhook_source !== 'env' && (
          <div className="row" style={{ marginTop: 8 }}>
            <input className="input" type="password" autoComplete="off" value={wh} onChange={(e) => setWh(e.target.value)} placeholder="whsec_..." />
            <button className="btn" disabled={busy || !wh.trim()} onClick={() => save({ webhook_secret: wh.trim() }, () => setWh(''))}>Salvar</button>
          </div>
        )}
      </div>
    </div>
  );
}

const FEATURE_FIELDS = [['stats', 'Estatísticas avançadas'], ['custom_branding', 'Personalização avançada'], ['integrations', 'Integrações e bots'], ['audit_log', 'Registro de auditoria'], ['advanced_moderation', 'Moderação avançada'], ['automation', 'Automação e relatórios'], ['ai', 'Assistente de IA'], ['priority_support', 'Suporte prioritário']];

function PlansTab() {
  const [plans, setPlans] = useState(null);
  const load = () => api.get('/admin/plans').then(setPlans);
  useEffect(() => { load(); }, []);
  return (
    <>
      <H title="Planos" lead="Preços, desconto anual, limites e benefícios. As mudanças valem imediatamente para todos os assinantes do plano; cobranças Stripe existentes mantêm o valor até a próxima alteração de plano." />
      {!plans ? <Spinner /> : plans.map((p) => <PlanEditor key={p.key} plan={p} onSaved={load} />)}
    </>
  );
}

function PlanEditor({ plan, onSaved }) {
  const { toast, toastError } = useUi();
  const [f, setF] = useState({ ...plan, price: (plan.price_monthly_cents / 100).toFixed(2).replace('.', ','), highlights: [...plan.highlights] });
  const [newHl, setNewHl] = useState('');
  const save = async () => {
    try {
      await api.put(`/admin/plans/${plan.key}`, { name: f.name, description: f.description, price_monthly_cents: Math.round(parseFloat(String(f.price).replace(',', '.')) * 100) || 0, annual_discount_percent: Number(f.annual_discount_percent),
        limits: Object.fromEntries(Object.entries(f.limits).map(([k, v]) => [k, Number(v)])), features: f.features, highlights: f.highlights, active: f.active });
      toast({ type: 'success', title: `Plano ${f.name} salvo` }); onSaved();
    } catch (e) { toastError(e); }
  };
  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <div className="row between" style={{ marginBottom: 12 }}><div className="row"><b style={{ fontSize: 16 }}>{plan.name}</b><code className="tiny muted">{plan.key}</code></div><label className="row small">Ativo <Switch checked={f.active} disabled={plan.key === 'free'} onChange={(v) => setF({ ...f, active: v })} /></label></div>
      <div className="grid-3">
        <div className="field"><label>Nome</label><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="field"><label>Preço mensal (R$)</label><input className="input" disabled={plan.key === 'free'} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></div>
        <div className="field"><label>Desconto anual (%)</label><input className="input" type="number" min={0} max={90} value={f.annual_discount_percent} onChange={(e) => setF({ ...f, annual_discount_percent: e.target.value })} /></div>
      </div>
      <div className="field"><label>Descrição</label><input className="input" maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
      <div className="section-title">Limites</div>
      <div className="grid-3">{LIMIT_FIELDS.map(([k, l]) => <div key={k} className="field"><label>{l}</label><input className="input" type="number" min={0} value={f.limits[k] ?? 0} onChange={(e) => setF({ ...f, limits: { ...f.limits, [k]: e.target.value } })} /></div>)}</div>
      <div className="section-title">Benefícios</div>
      <div className="grid-2">{FEATURE_FIELDS.map(([k, l]) => <div key={k} className="perm-row"><span className="small">{l}</span><Switch checked={!!f.features[k]} onChange={(v) => setF({ ...f, features: { ...f.features, [k]: v } })} /></div>)}</div>
      <div className="section-title">Destaques exibidos na página de preços</div>
      <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}>{f.highlights.map((h, i) => <span key={h + i} className="badge">{h}<button className="link-btn" onClick={() => setF({ ...f, highlights: f.highlights.filter((_, j) => j !== i) })}><X size={11} /></button></span>)}</div>
      <div className="row"><input className="input sm" maxLength={80} placeholder="Novo destaque" value={newHl} onChange={(e) => setNewHl(e.target.value)} /><button className="btn sm ghost" disabled={!newHl.trim()} onClick={() => { setF({ ...f, highlights: [...f.highlights, newHl.trim()] }); setNewHl(''); }}><Plus size={14} />Adicionar</button></div>
      <button className="btn primary" style={{ marginTop: 16 }} onClick={save}>Salvar plano</button>
    </div>
  );
}

function CommunitiesTab() {
  const { toast, toastError, confirm } = useUi();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  const load = useCallback(() => api.get(`/admin/communities?q=${encodeURIComponent(q)}`).then(setRows).catch(toastError), [q, toastError]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  return (
    <>
      <H title="Comunidades"><input className="input" style={{ width: 240 }} placeholder="Buscar comunidade" value={q} onChange={(e) => setQ(e.target.value)} /></H>
      {!rows ? <Spinner /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Comunidade</th><th>Proprietário</th><th>Membros</th><th>Visibilidade</th><th>Criada</th><th /></tr></thead><tbody>
          {rows.map((c) => <tr key={c.id}><td><div className="row" style={{ gap: 8 }}><CommunityIcon community={c} size={28} radius={8} /><b className="small">{c.name}</b></div></td><td className="small">@{c.owner_username}</td><td className="small">{c.member_count}</td><td><span className="badge">{c.visibility === 'public' ? 'Pública' : 'Privada'}</span></td><td className="small muted">{fmtRelative(c.created_at)}</td>
            <td><button className="icon-btn danger" title="Remover comunidade" onClick={async () => { if (await confirm({ title: `Remover ${c.name}?`, body: 'A comunidade e todo o seu conteúdo serão excluídos. O proprietário será notificado.', typeToConfirm: c.name, danger: true, confirmLabel: 'Remover' })) { try { await api.del(`/admin/communities/${c.id}`); toast({ title: 'Comunidade removida' }); load(); } catch (e) { toastError(e); } } }}><Trash2 size={15} /></button></td></tr>)}
        </tbody></table></div>
      )}
    </>
  );
}

const REASONS = { spam: 'Spam', harassment: 'Assédio', hate: 'Discurso de ódio', violence: 'Violência', nsfw: 'Conteúdo sexual', illegal: 'Ilegal', impersonation: 'Falsidade ideológica', other: 'Outro' };
function ReportsTab() {
  const { toastError } = useUi();
  const [status, setStatus] = useState('open');
  const [rows, setRows] = useState(null);
  const load = useCallback(() => api.get(`/admin/reports?status=${status}`).then(setRows).catch(toastError), [status, toastError]);
  useEffect(() => { setRows(null); load(); }, [load]);
  const act = (r, st, action) => api.post(`/admin/reports/${r.id}`, { status: st, action, resolution: 'Analisado pela equipe Dixs.' }).then(load).catch(toastError);
  return (
    <>
      <H title="Denúncias" lead="Denúncias de toda a plataforma, incluindo comunidades e perfis."><div className="seg"><button className={status === 'open' ? 'active' : ''} onClick={() => setStatus('open')}>Abertas</button><button className={status === 'closed' ? 'active' : ''} onClick={() => setStatus('closed')}>Encerradas</button></div></H>
      {!rows ? <Spinner /> : rows.length === 0 ? <Empty icon={<Flag size={22} />} title="Nenhuma denúncia">Tudo em ordem.</Empty> : rows.map((r) => (
        <div key={r.id} className="card flat" style={{ marginBottom: 10 }}>
          <div className="row between wrap"><div className="row" style={{ gap: 8 }}><span className="badge danger">{REASONS[r.reason] || r.reason}</span><span className="small muted">{r.target_type}{r.community_name ? ` em ${r.community_name}` : ''} · por @{r.reporter_username || '—'} · {fmtRelative(r.created_at)}</span></div>{r.status !== 'open' && <span className="badge">{r.status} {r.resolution}</span>}</div>
          {r.details && <div className="small" style={{ marginTop: 6 }}>{r.details}</div>}
          <pre className="code" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{JSON.stringify(r.snapshot, null, 2).slice(0, 1200)}</pre>
          {r.status === 'open' && <div className="row wrap" style={{ marginTop: 10 }}>
            {r.target_type === 'message' && <button className="btn sm danger" onClick={() => act(r, 'resolved', 'delete_message')}>Excluir mensagem</button>}
            {(r.target_type === 'message' || r.target_type === 'user') && <button className="btn sm danger-ghost" onClick={() => act(r, 'resolved', 'suspend_user')}>Suspender autor</button>}
            <button className="btn sm primary" onClick={() => act(r, 'resolved', 'none')}>Resolver</button>
            <button className="btn sm ghost" onClick={() => act(r, 'dismissed', 'none')}>Descartar</button>
          </div>}
        </div>
      ))}
    </>
  );
}

function SettingsTab() {
  const { toast, toastError } = useUi();
  const [s, setS] = useState(null);
  useEffect(() => { api.get('/admin/settings').then(setS); }, []);
  if (!s) return <Spinner />;
  const save = async (patch) => { try { setS(await api.put('/admin/settings', patch)); toast({ type: 'success', title: 'Configuração salva' }); } catch (e) { toastError(e); } };
  return (
    <>
      <H title="Configurações globais" lead="Valem para toda a plataforma." />
      <div className="check-row"><div><div className="t">Cadastros abertos</div><div className="d">Permite que novas contas sejam criadas.</div></div><Switch checked={s.registration_open} onChange={(v) => save({ registration_open: v })} /></div>
      <div className="check-row"><div><div className="t">Exigir e-mail verificado</div><div className="d">Usuários precisam confirmar o e-mail para enviar mensagens e entrar em comunidades.</div></div><Switch checked={s.require_email_verification} onChange={(v) => save({ require_email_verification: v })} /></div>
      <div className="check-row"><div><div className="t">Assistente de IA</div><div className="d">Liga/desliga a IA em toda a plataforma.</div></div><Switch checked={s.ai_enabled} onChange={(v) => save({ ai_enabled: v })} /></div>
      <LocalField label="Aviso de manutenção (banner para todos os usuários)" value={s.maintenance_message} onSave={(v) => save({ maintenance_message: v })} placeholder="Vazio = sem aviso" />
      <LocalField label="E-mail de suporte" value={s.support_email} onSave={(v) => save({ support_email: v })} />
      <LocalField label="Tamanho máximo de mensagem (caracteres)" type="number" value={s.max_message_length} onSave={(v) => save({ max_message_length: Number(v) })} />
      <LocalField label="Desconto anual padrão (%)" type="number" value={s.default_annual_discount_percent} onSave={(v) => save({ default_annual_discount_percent: Number(v) })} hint="Usado como referência; o desconto efetivo de cada plano é editado em Planos." />
    </>
  );
}
function LocalField({ label, value, onSave, type = 'text', placeholder, hint }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  return <div className="field" style={{ marginTop: 16 }}><label>{label}</label><div className="row"><input className="input" type={type} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} /><button className="btn" disabled={String(v) === String(value ?? '')} onClick={() => onSave(v)}>Salvar</button></div>{hint && <span className="hint">{hint}</span>}</div>;
}
