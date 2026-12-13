import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/store.jsx';
import { Logo, Spinner } from '../components/ui.jsx';
import PlanCards, { IntervalToggle } from '../components/PlanCards.jsx';

export default function PricingPage() {
  const { user } = useAuth();
  const [pricing, setPricing] = useState(null);
  const [interval, setInterval] = useState('month');
  useEffect(() => { api.get('/billing/plans').then(setPricing).catch(() => {}); }, []);
  const discount = pricing?.plans?.find((p) => p.price_monthly_cents > 0)?.annual_discount_percent;
  return (
    <div className="landing" data-theme="dark">
      <header className="l-nav"><div className="l-wrap"><Logo /><div className="grow" />{user ? <Link to="/app" className="btn primary">Abrir o Dixs</Link> : <Link to="/register" className="btn primary">Criar conta grátis</Link>}</div></header>
      <section className="l-section l-pricing" style={{ paddingTop: 64 }}>
        <div className="l-wrap">
          <div className="row between wrap" style={{ alignItems: 'flex-end', marginBottom: 32 }}>
            <div><div className="kicker">Planos e preços</div><h2 style={{ marginBottom: 0 }}>Escolha o plano ideal</h2></div>
            <IntervalToggle interval={interval} setInterval={setInterval} discount={discount} />
          </div>
          {pricing ? <PlanCards plans={pricing.plans} interval={interval} ctaFor={(p) => <Link to={user ? '/app/billing' : `/register?next=${encodeURIComponent('/app/billing')}`} className={`btn lg block ${p.key === 'pro' ? 'primary' : 'ghost'}`}>{p.price_monthly_cents === 0 ? 'Começar grátis' : `Assinar ${p.name}`}</Link>} /> : <Spinner />}
        </div>
      </section>
    </div>
  );
}
