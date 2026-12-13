import { Check } from 'lucide-react';
import { fmtMoney } from '../lib/format.js';

const LIMIT_LABELS = {
  max_communities: (v) => (v >= 1000 ? 'Comunidades ilimitadas' : `${v} comunidade${v > 1 ? 's' : ''} própria${v > 1 ? 's' : ''}`),
  max_members: (v) => `Até ${v.toLocaleString('pt-BR')} membros por comunidade`,
  storage_mb: (v) => `${v >= 1024 ? `${(v / 1024).toLocaleString('pt-BR')} GB` : `${v} MB`} de armazenamento`,
  max_upload_mb: (v) => `Arquivos de até ${v} MB`,
  max_roles: (v) => `Até ${v} cargos personalizados`,
  max_webhooks: (v) => (v > 0 ? `${v} webhooks por comunidade` : null),
  ai_requests_month: (v) => (v > 0 ? `${v.toLocaleString('pt-BR')} solicitações de IA/mês` : null),
};
const FEATURE_LABELS = {
  stats: 'Estatísticas da comunidade', custom_branding: 'Personalização avançada (cores e banner)', integrations: 'Integrações, bots e webhooks',
  audit_log: 'Registro de auditoria', advanced_moderation: 'Moderação avançada', automation: 'Automação e relatórios exportáveis', ai: 'Assistente de IA', priority_support: 'Suporte prioritário',
};

export function planBullets(plan) {
  const out = [];
  for (const [k, fn] of Object.entries(LIMIT_LABELS)) if (plan.limits?.[k] !== undefined) { const t = fn(plan.limits[k]); if (t) out.push(t); }
  for (const [k, label] of Object.entries(FEATURE_LABELS)) if (plan.features?.[k]) out.push(label);
  return [...(plan.highlights || []), ...out];
}

export default function PlanCards({ plans, interval, currentKey, onSelect, busyKey, ctaFor }) {
  return (
    <div className="pricing-grid">
      {plans.map((p) => {
        const featured = p.key === 'pro';
        const yearly = interval === 'year' && p.price_monthly_cents > 0;
        const price = yearly ? p.price_yearly_cents / 12 : p.price_monthly_cents;
        const cta = ctaFor ? ctaFor(p) : null;
        return (
          <div key={p.key} className={`plan-card ${featured ? 'featured' : ''}`}>
            {featured && <span className="badge accent ribbon" style={{ background: 'var(--accent)', color: '#fff' }}>Mais popular</span>}
            <h3>{p.name}</h3>
            <div className="small muted" style={{ marginTop: 6, minHeight: 36 }}>{p.description}</div>
            <div className="price">{p.price_monthly_cents === 0 ? 'Grátis' : fmtMoney(Math.round(price), p.currency)}{p.price_monthly_cents > 0 && <small> /mês</small>}</div>
            <div className="small muted" style={{ minHeight: 18 }}>{yearly ? `${fmtMoney(p.price_yearly_cents, p.currency)} cobrados anualmente · ${p.annual_discount_percent}% de desconto` : p.price_monthly_cents > 0 ? 'cobrança mensal' : 'para sempre'}</div>
            <ul>{planBullets(p).map((b) => <li key={b}><Check size={16} />{b}</li>)}</ul>
            {cta || (onSelect && (
              <button className={`btn lg block ${featured ? 'primary' : 'ghost'}`} disabled={currentKey === p.key || busyKey === p.key} onClick={() => onSelect(p)}>
                {currentKey === p.key ? 'Plano atual' : busyKey === p.key ? 'Aguarde…' : p.price_monthly_cents === 0 ? 'Usar o Free' : `Assinar ${p.name}`}
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function IntervalToggle({ interval, setInterval, discount }) {
  return (
    <div className="seg">
      <button className={interval === 'month' ? 'active' : ''} onClick={() => setInterval('month')}>Mensal</button>
      <button className={interval === 'year' ? 'active' : ''} onClick={() => setInterval('year')}>Anual{discount ? ` (−${discount}%)` : ''}</button>
    </div>
  );
}
