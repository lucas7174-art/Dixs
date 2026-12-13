import express, { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { config } from '../config.js';
import { ah, parse, newId, now, badRequest, notFound, HttpError } from '../lib/util.js';
import { requireAuth, requireVerified } from '../lib/auth.js';
import { listPlans, getPlan, activeSubscription, yearlyPrice, userPlan } from '../lib/plans.js';
import { log } from '../lib/logger.js';
import { notify } from '../lib/notify.js';
import { emitTo, rooms } from '../realtime/hub.js';

import { getStripe, stripeWebhookSecret } from '../lib/stripe.js';

export const billingConfigured = () => Boolean(getStripe());

const r = Router();

const requireStripe = () => {
  const stripe = getStripe();
  if (!stripe) throw new HttpError(503, 'Pagamentos ainda não estão configurados nesta instalação. Conecte o Stripe no Painel global → Pagamentos (ou defina STRIPE_SECRET_KEY no servidor).', 'billing_not_configured');
  return stripe;
};

// Where Stripe sends the person back. In production, the configured public URL; locally, the
// address the browser is actually using (localhost vs 127.0.0.1 have separate login cookies).
const returnBase = (req) => (config.isProd ? config.appUrl : `${req.protocol}://${req.get('host')}`);

const amountFor = (plan, interval) => (interval === 'year' ? yearlyPrice(plan) : plan.price_monthly_cents);

async function ensureProduct(planKey) {
  const row = db.prepare('SELECT * FROM plans WHERE key = ?').get(planKey);
  if (row.stripe_product_id) return row.stripe_product_id;
  const product = await requireStripe().products.create({ name: `Dixs ${row.name}`, metadata: { plan_key: row.key } });
  db.prepare('UPDATE plans SET stripe_product_id = ? WHERE key = ?').run(product.id, row.key);
  return product.id;
}

async function ensureCustomer(user) {
  const existing = db.prepare("SELECT customer_id FROM billing_customers WHERE user_id = ? AND provider = 'stripe'").get(user.id);
  if (existing) return existing.customer_id;
  const customer = await requireStripe().customers.create({ email: user.email, name: user.display_name, metadata: { user_id: user.id } });
  db.prepare("INSERT INTO billing_customers (user_id, provider, customer_id) VALUES (?, 'stripe', ?)").run(user.id, customer.id);
  return customer.id;
}

const priceData = async (plan, interval) => ({
  currency: plan.currency || 'brl',
  product: await ensureProduct(plan.key),
  unit_amount: amountFor(plan, interval),
  recurring: { interval },
});

// ---- Public ----------------------------------------------------------------------
r.get('/plans', ah(async (_req, res) => {
  res.json({ plans: listPlans(), payments_enabled: billingConfigured() });
}));

// ---- Authenticated ---------------------------------------------------------------
r.get('/me', requireAuth, ah(async (req, res) => {
  const sub = activeSubscription(req.user.id);
  const plan = userPlan(req.user.id);
  const payments = db.prepare('SELECT id, amount_cents, currency, status, description, created_at FROM payments WHERE user_id = ? ORDER BY created_at DESC LIMIT 24').all(req.user.id);
  const owned = db.prepare('SELECT COUNT(*) n FROM communities WHERE owner_id = ?').get(req.user.id).n;
  const storage = db.prepare('SELECT COALESCE(SUM(a.size),0) s FROM attachments a JOIN communities c ON c.id = a.community_id WHERE c.owner_id = ?').get(req.user.id).s;
  res.json({
    plan, payments_enabled: billingConfigured(),
    subscription: sub ? { id: sub.id, plan_key: sub.plan_key, interval: sub.billing_interval, status: sub.status, amount_cents: sub.amount_cents, provider: sub.provider,
      current_period_end: sub.current_period_end, cancel_at_period_end: !!sub.cancel_at_period_end } : null,
    usage: { communities: owned, storage_bytes: storage },
    payments,
  });
}));

r.post('/checkout', requireAuth, requireVerified, ah(async (req, res) => {
  const s = requireStripe();
  const body = parse(z.object({ plan: z.string(), interval: z.enum(['month', 'year']) }), req.body);
  const plan = getPlan(body.plan);
  if (!plan || !plan.active || plan.price_monthly_cents <= 0) throw badRequest('Plano inválido.');
  const current = activeSubscription(req.user.id);

  // Existing paid Stripe subscription: change the plan in place (prorated).
  if (current?.provider === 'stripe' && current.provider_subscription_id) {
    const sub = await s.subscriptions.retrieve(current.provider_subscription_id);
    const updated = await s.subscriptions.update(sub.id, {
      items: [{ id: sub.items.data[0].id, price_data: await priceData(plan, body.interval) }],
      proration_behavior: 'create_prorations',
      cancel_at_period_end: false,
      metadata: { user_id: req.user.id, plan_key: plan.key, interval: body.interval },
    });
    upsertSubscription(updated); // the webhook confirms it too; this makes the change visible right away
    return res.json({ updated: true });
  }

  const session = await s.checkout.sessions.create({
    mode: 'subscription',
    customer: await ensureCustomer(req.user),
    line_items: [{ price_data: await priceData(plan, body.interval), quantity: 1 }],
    subscription_data: { metadata: { user_id: req.user.id, plan_key: plan.key, interval: body.interval } },
    metadata: { user_id: req.user.id, plan_key: plan.key, interval: body.interval },
    client_reference_id: req.user.id,
    allow_promotion_codes: true,
    locale: 'pt-BR',
    success_url: `${returnBase(req)}/app/billing?status=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${returnBase(req)}/app/billing?status=canceled`,
  });
  res.json({ url: session.url });
}));

r.post('/portal', requireAuth, ah(async (req, res) => {
  const s = requireStripe();
  const customer = db.prepare("SELECT customer_id FROM billing_customers WHERE user_id = ? AND provider = 'stripe'").get(req.user.id);
  if (!customer) throw notFound('Nenhuma assinatura paga encontrada.');
  const session = await s.billingPortal.sessions.create({ customer: customer.customer_id, return_url: `${returnBase(req)}/app/billing` });
  res.json({ url: session.url });
}));

/**
 * Called when Stripe sends the person back after paying. Reads the checkout session straight from
 * Stripe so the plan activates even when webhooks are not reachable (e.g. running on your own computer).
 * Idempotent with the webhook: both write through the same upserts.
 */
r.post('/sync', requireAuth, ah(async (req, res) => {
  const s = requireStripe();
  const { session_id } = parse(z.object({ session_id: z.string().startsWith('cs_').max(255) }), req.body);
  const session = await s.checkout.sessions.retrieve(session_id, { expand: ['subscription', 'subscription.latest_invoice'] });
  if (session.client_reference_id !== req.user.id) throw notFound();
  const sub = session.subscription;
  if (sub && typeof sub === 'object') {
    upsertSubscription(sub);
    const inv = sub.latest_invoice;
    if (inv && typeof inv === 'object' && inv.status === 'paid') recordInvoice(inv, 'paid');
  }
  res.json({ ok: true, status: session.status, payment_status: session.payment_status });
}));

r.post('/cancel', requireAuth, ah(async (req, res) => {
  const sub = activeSubscription(req.user.id);
  if (!sub) throw notFound('Você não possui assinatura ativa.');
  if (sub.provider === 'stripe') {
    await requireStripe().subscriptions.update(sub.provider_subscription_id, { cancel_at_period_end: true });
  }
  db.prepare('UPDATE subscriptions SET cancel_at_period_end = 1, updated_at = ? WHERE id = ?').run(now(), sub.id);
  res.json({ ok: true });
}));

r.post('/resume', requireAuth, ah(async (req, res) => {
  const sub = activeSubscription(req.user.id);
  if (!sub) throw notFound();
  if (sub.provider === 'stripe') await requireStripe().subscriptions.update(sub.provider_subscription_id, { cancel_at_period_end: false });
  db.prepare('UPDATE subscriptions SET cancel_at_period_end = 0, updated_at = ? WHERE id = ?').run(now(), sub.id);
  res.json({ ok: true });
}));

// ---- Stripe webhook (raw body, signature verified) ----------------------------------
const periodEnd = (sub) => (sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null);
const invoiceSubscriptionId = (inv) => inv.subscription || inv.parent?.subscription_details?.subscription || null;

function upsertSubscription(sub) {
  const userId = sub.metadata?.user_id || db.prepare("SELECT user_id FROM billing_customers WHERE customer_id = ?").get(sub.customer)?.user_id;
  if (!userId) { log.warn('stripe subscription without user', { sub: sub.id }); return; }
  const planKey = sub.metadata?.plan_key || 'pro';
  const item = sub.items?.data?.[0];
  const interval = item?.price?.recurring?.interval === 'year' ? 'year' : 'month';
  const amount = item?.price?.unit_amount ?? 0;
  const end = periodEnd(sub);
  const existing = db.prepare('SELECT * FROM subscriptions WHERE provider_subscription_id = ?').get(sub.id);
  const row = {
    status: sub.status, plan_key: planKey, billing_interval: interval, amount_cents: amount,
    current_period_end: end ? end * 1000 : null, cancel_at_period_end: sub.cancel_at_period_end ? 1 : 0,
    canceled_at: sub.status === 'canceled' ? (sub.canceled_at ? sub.canceled_at * 1000 : now()) : null, updated_at: now(),
  };
  if (existing) {
    db.prepare(`UPDATE subscriptions SET status=@status, plan_key=@plan_key, billing_interval=@billing_interval, amount_cents=@amount_cents, current_period_end=@current_period_end,
      cancel_at_period_end=@cancel_at_period_end, canceled_at=@canceled_at, updated_at=@updated_at WHERE id=@id`).run({ ...row, id: existing.id });
  } else {
    // A new paid subscription replaces any manual/complimentary one.
    db.prepare("UPDATE subscriptions SET status = 'canceled', canceled_at = ?, updated_at = ? WHERE user_id = ? AND provider = 'manual' AND status = 'active'").run(now(), now(), userId);
    db.prepare(`INSERT INTO subscriptions (id, user_id, plan_key, billing_interval, status, amount_cents, provider, provider_customer_id, provider_subscription_id,
      current_period_end, cancel_at_period_end, canceled_at, created_at, updated_at) VALUES (@id, @user_id, @plan_key, @billing_interval, @status, @amount_cents, 'stripe',
      @customer, @sid, @current_period_end, @cancel_at_period_end, @canceled_at, @created_at, @updated_at)`)
      .run({ ...row, id: newId(), user_id: userId, customer: sub.customer, sid: sub.id, created_at: now() });
    if (['active', 'trialing'].includes(sub.status)) notify(userId, { type: 'system', title: `Bem-vindo(a) ao plano ${getPlan(planKey)?.name}!`, body: 'Sua assinatura está ativa.', link: '/app/billing' });
  }
  emitTo(rooms.user(userId), 'billing:update', {});
}

function recordInvoice(inv, status) {
  const subId = invoiceSubscriptionId(inv);
  const sub = subId ? db.prepare('SELECT * FROM subscriptions WHERE provider_subscription_id = ?').get(subId) : null;
  const userId = sub?.user_id || db.prepare('SELECT user_id FROM billing_customers WHERE customer_id = ?').get(inv.customer)?.user_id || null;
  db.prepare(`INSERT INTO payments (id, user_id, subscription_id, amount_cents, currency, status, provider, provider_ref, description, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'stripe', ?, ?, ?) ON CONFLICT(provider_ref) DO UPDATE SET status = excluded.status`)
    .run(newId(), userId, sub?.id || null, status === 'paid' ? inv.amount_paid : inv.amount_due, inv.currency, status, inv.id, inv.lines?.data?.[0]?.description || 'Assinatura Dixs', now());
  if (status === 'failed' && userId) notify(userId, { type: 'system', title: 'Falha no pagamento da assinatura', body: 'Atualize sua forma de pagamento para manter seu plano.', link: '/app/billing' });
}

export const stripeWebhook = express.raw({ type: 'application/json' });
export const stripeWebhookHandler = ah(async (req, res) => {
  const s = requireStripe();
  const webhookSecret = stripeWebhookSecret();
  if (!webhookSecret) throw new HttpError(503, 'Segredo do webhook do Stripe não configurado.');
  let event;
  try {
    event = s.webhooks.constructEvent(req.body, req.headers['stripe-signature'], webhookSecret);
  } catch (err) {
    log.warn('invalid stripe signature', { err: err.message });
    return res.status(400).send('invalid signature');
  }
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      if (session.subscription) upsertSubscription(await s.subscriptions.retrieve(session.subscription));
      break;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      upsertSubscription(event.data.object);
      break;
    case 'invoice.paid':
    case 'invoice.payment_succeeded':
      recordInvoice(event.data.object, 'paid');
      break;
    case 'invoice.payment_failed':
      recordInvoice(event.data.object, 'failed');
      break;
    default:
      break;
  }
  res.json({ received: true });
});

export default r;
