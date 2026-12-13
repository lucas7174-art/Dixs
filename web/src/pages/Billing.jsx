import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CreditCard, ExternalLink } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth, useUi } from '../lib/store.jsx';
import { Spinner } from '../components/ui.jsx';
import { fmtBytes, fmtDate, fmtMoney, fmtDateTime } from '../lib/format.js';
import PlanCards, { IntervalToggle } from '../components/PlanCards.jsx';
import { MobileNavButton } from './AppShell.jsx';

const STATUS = { active: ['Ativa', 'success'], trialing: ['Em teste', 'accent'], past_due: ['Pagamento pendente', 'warning'], canceled: ['Cancelada', 'danger'] };
const PAY_STATUS = { paid: ['Pago', 'success'], failed: ['Falhou', 'danger'], refunded: ['Reembolsado', 'warning'], pending: ['Pendente', ''] };

export default function Billing() {
  const { refresh } = useAuth();
  const { toast, toastError, confirm } = useUi();
  const [params, setParams] = useSearchParams();
  const [me, setMe] = useState(null);
  const [plans, setPlans] = useState(null);
  const [interval, setInterval] = useState('month');
  const [busy, setBusy] = useState(null);
  const load = () => Promise.all([api.get('/billing/me').then(setMe), api.get('/billing/plans').then((r) => setPlans(r.plans))]).catch(toastError);
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const s = params.get('status');
    const sessionId = params.get('session_id');
    if (s === 'success') {
      toast({ type: 'success', title: 'Pagamento recebido!', body: 'Ativando sua assinatura…' });
      const done = () => { load(); refresh(); };
      if (sessionId) api.post('/billing/sync', { session_id: sessionId }).then(done).catch((err) => { toastError(err); done(); });
      else setTimeout(done, 2500);
    }
    if (s === 'canceled') toast({ title: 'Checkout cancelado.' });
    if (s) { params.delete('status'); params.delete('session_id'); setParams(params, { replace: true }); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (me?.subscription?.interval) setInterval(me.subscription.interval); }, [me?.subscription?.interval]);

  const select = async (plan) => {
    if (plan.price_monthly_cents === 0) {
      if (me.subscription) return cancel();
      return;
    }
    setBusy(plan.key);
    try {
      const r = await api.post('/billing/checkout', { plan: plan.key, interval });
      if (r.url) { window.location.href = r.url; return; }
      toast({ type: 'success', title: 'Plano alterado', body: 'A diferença será ajustada proporcionalmente na próxima fatura.' });
      setTimeout(() => { load(); refresh(); }, 2000);
    } catch (e) { toastError(e); }
    setBusy(null);
  };
  const cancel = async () => {
    if (!(await confirm({ title: 'Cancelar assinatura?', body: 'Você mantém os recursos até o fim do período atual. Depois, sua conta volta ao plano Free.', danger: true, confirmLabel: 'Cancelar assinatura' }))) return;
    try { await api.post('/billing/cancel'); toast({ title: 'Assinatura será cancelada ao fim do período.' }); load(); } catch (e) { toastError(e); }
  };
  const resume = async () => { try { await api.post('/billing/resume'); toast({ type: 'success', title: 'Assinatura reativada' }); load(); } catch (e) { toastError(e); } };
  const portal = async () => { try { const r = await api.post('/billing/portal'); window.location.href = r.url; } catch (e) { toastError(e); } };

  if (!me || !plans) return <div className="center-fill"><Spinner /></div>;
  const sub = me.subscription;
  const storageLimit = (me.plan.limits.storage_mb || 0) * 1024 * 1024;
  const discount = plans.find((p) => p.price_monthly_cents > 0)?.annual_discount_percent;
  return (
    <div className="page-scroll"><div style={{ maxWidth: 1080, margin: '0 auto', padding: '28px 24px 60px' }}>
      <div className="row" style={{ marginBottom: 6 }}><MobileNavButton /><h1 style={{ margin: 0, fontSize: 24, letterSpacing: '-.02em' }}>Planos e assinatura</h1></div>
      <p className="muted" style={{ marginTop: 0 }}>Gerencie seu plano, uso e pagamentos.</p>
      {!me.payments_enabled && <div className="alert warning">Pagamentos ainda não estão configurados nesta instalação (defina STRIPE_SECRET_KEY no servidor). O administrador da plataforma também pode conceder planos manualmente.</div>}
      <div className="grid-3" style={{ marginBottom: 28 }}>
        <div className="stat"><div className="k">Plano atual</div><div className="v">{me.plan.name}</div>
          <div className="d">{sub ? <><span className={`badge ${STATUS[sub.status]?.[1] || ''}`}>{STATUS[sub.status]?.[0] || sub.status}</span> {sub.amount_cents ? `${fmtMoney(sub.amount_cents)}/${sub.interval === 'year' ? 'ano' : 'mês'}` : sub.provider === 'manual' ? 'concedido pelo administrador' : ''}</> : 'Gratuito'}</div>
          {sub?.current_period_end && <div className="d">{sub.cancel_at_period_end ? 'Termina em ' : 'Renova em '}{fmtDate(sub.current_period_end)}</div>}
        </div>
        <div className="stat"><div className="k">Comunidades próprias</div><div className="v">{me.usage.communities}<span className="small muted"> / {me.plan.limits.max_communities}</span></div><div className="hbar" style={{ marginTop: 8 }}><div style={{ width: `${Math.min(100, (me.usage.communities / (me.plan.limits.max_communities || 1)) * 100)}%` }} /></div></div>
        <div className="stat"><div className="k">Armazenamento</div><div className="v" style={{ fontSize: 20 }}>{fmtBytes(me.usage.storage_bytes)}<span className="small muted"> / {fmtBytes(storageLimit)}</span></div><div className="hbar" style={{ marginTop: 8 }}><div style={{ width: `${Math.min(100, (me.usage.storage_bytes / (storageLimit || 1)) * 100)}%` }} /></div></div>
      </div>
      {sub && (
        <div className="row wrap" style={{ marginBottom: 28 }}>
          {sub.provider === 'stripe' && <button className="btn ghost" onClick={portal}><CreditCard size={16} />Métodos de pagamento e faturas<ExternalLink size={14} /></button>}
          {sub.cancel_at_period_end ? <button className="btn primary" onClick={resume}>Reativar assinatura</button> : sub.provider === 'stripe' && <button className="btn danger-ghost" onClick={cancel}>Cancelar assinatura</button>}
        </div>
      )}
      <div className="row between wrap" style={{ marginBottom: 18 }}><h2 style={{ margin: 0, fontSize: 18 }}>Mudar de plano</h2><IntervalToggle interval={interval} setInterval={setInterval} discount={discount} /></div>
      <PlanCards plans={plans} interval={interval} currentKey={me.plan.key === 'free' || sub?.interval === interval ? me.plan.key : null} onSelect={me.payments_enabled ? select : null} busyKey={busy} />
      <h2 style={{ margin: '36px 0 12px', fontSize: 18 }}>Histórico de pagamentos</h2>
      {me.payments.length === 0 ? <div className="muted small">Nenhum pagamento ainda.</div> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Data</th><th>Descrição</th><th>Valor</th><th>Status</th></tr></thead><tbody>
          {me.payments.map((p) => <tr key={p.id}><td className="small">{fmtDateTime(p.created_at)}</td><td>{p.description || '—'}</td><td>{fmtMoney(p.amount_cents, p.currency)}</td><td><span className={`badge ${PAY_STATUS[p.status]?.[1] || ''}`}>{PAY_STATUS[p.status]?.[0] || p.status}</span></td></tr>)}
        </tbody></table></div>
      )}
    </div></div>
  );
}
