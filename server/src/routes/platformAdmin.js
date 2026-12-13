import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { ah, parse, newId, now, badRequest, notFound } from '../lib/util.js';
import { requireAuth, requirePlatformAdmin } from '../lib/auth.js';
import { selfUser, serializeCommunity } from '../lib/serialize.js';
import { listPlans, getPlan, userPlan } from '../lib/plans.js';
import { getSettings, updateSettings } from '../lib/settings.js';
import { onlineCount } from '../realtime/presence.js';
import { disconnectUser, emitTo, rooms } from '../realtime/hub.js';
import { billingConfigured } from './billing.js';
import { getStripe, stripeStatus, verifyStripeKey, saveStripeSecretKey, saveStripeWebhookSecret } from '../lib/stripe.js';
import { mailConfigured } from '../lib/mailer.js';
import { notify } from '../lib/notify.js';
import { log } from '../lib/logger.js';

const r = Router();
r.use(requireAuth, requirePlatformAdmin);

const ACTIVE = "status IN ('active','trialing','past_due')";
const monthly = (s) => (s.billing_interval === 'year' ? s.amount_cents / 12 : s.amount_cents);

r.get('/overview', ah(async (_req, res) => {
  const d30 = now() - 30 * 864e5, d7 = now() - 7 * 864e5;
  const subs = db.prepare(`SELECT * FROM subscriptions WHERE ${ACTIVE}`).all();
  const mrr = Math.round(subs.reduce((s, x) => s + monthly(x), 0));
  const dayKey = (col) => `strftime('%Y-%m-%d', ${col} / 1000, 'unixepoch')`;
  const signups = db.prepare(`SELECT ${dayKey('created_at')} day, COUNT(*) n FROM users WHERE is_bot = 0 AND created_at > ? GROUP BY day ORDER BY day`).all(d30);
  const canceled30 = db.prepare('SELECT COUNT(*) n FROM subscriptions WHERE canceled_at > ?').get(d30).n;
  const activeAtStart = db.prepare(`SELECT COUNT(*) n FROM subscriptions WHERE created_at < ? AND (canceled_at IS NULL OR canceled_at > ?)`).get(d30, d30).n;
  const planCounts = listPlans(true).map((p) => ({ key: p.key, name: p.name, count: p.key === 'free'
    ? db.prepare(`SELECT COUNT(*) n FROM users u WHERE is_bot = 0 AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = u.id AND s.${ACTIVE})`).get().n
    : subs.filter((s) => s.plan_key === p.key).length }));
  const revenue30 = db.prepare("SELECT COALESCE(SUM(amount_cents),0) s FROM payments WHERE status = 'paid' AND created_at > ?").get(d30).s;
  const revenueByMonth = db.prepare(`SELECT strftime('%Y-%m', created_at / 1000, 'unixepoch') month, SUM(amount_cents) total FROM payments WHERE status = 'paid' GROUP BY month ORDER BY month DESC LIMIT 12`).all().reverse();
  res.json({
    users_total: db.prepare('SELECT COUNT(*) n FROM users WHERE is_bot = 0').get().n,
    users_new_7d: db.prepare('SELECT COUNT(*) n FROM users WHERE is_bot = 0 AND created_at > ?').get(d7).n,
    users_new_30d: db.prepare('SELECT COUNT(*) n FROM users WHERE is_bot = 0 AND created_at > ?').get(d30).n,
    users_online: onlineCount(),
    communities_total: db.prepare('SELECT COUNT(*) n FROM communities').get().n,
    communities_new_30d: db.prepare('SELECT COUNT(*) n FROM communities WHERE created_at > ?').get(d30).n,
    messages_24h: db.prepare('SELECT COUNT(*) n FROM messages WHERE created_at > ?').get(now() - 864e5).n,
    subscriptions_active: subs.filter((s) => s.amount_cents > 0).length,
    subscriptions_comp: subs.filter((s) => s.amount_cents === 0).length,
    mrr_cents: mrr, arr_cents: mrr * 12,
    cancellations_30d: canceled30,
    churn_rate_30d: activeAtStart ? canceled30 / activeAtStart : 0,
    revenue_30d_cents: revenue30,
    revenue_by_month: revenueByMonth,
    plans: planCounts,
    signups_per_day: signups,
    open_reports: db.prepare("SELECT COUNT(*) n FROM reports WHERE status = 'open'").get().n,
    integrations: { payments: billingConfigured(), email: mailConfigured(), ai: !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) },
  });
}));

// ---- Users ----------------------------------------------------------------------------
r.get('/users', ah(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const page = Math.max(0, Number(req.query.page) || 0);
  const where = q ? 'AND (u.email LIKE ? OR u.username LIKE ? OR u.display_name LIKE ?)' : '';
  const params = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];
  const rows = db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM communities c WHERE c.owner_id = u.id) owned FROM users u WHERE u.is_bot = 0 ${where} ORDER BY u.created_at DESC LIMIT 50 OFFSET ?`).all(...params, page * 50);
  const total = db.prepare(`SELECT COUNT(*) n FROM users u WHERE u.is_bot = 0 ${where}`).get(...params).n;
  res.json({ total, items: rows.map((u) => ({ ...selfUser(u), disabled: !!u.disabled_at, owned_communities: u.owned, plan: userPlan(u.id).key, last_seen_at: u.last_seen_at })) });
}));

r.patch('/users/:id', ah(async (req, res) => {
  const body = parse(z.object({ disabled: z.boolean().optional(), is_platform_admin: z.boolean().optional(), email_verified: z.boolean().optional() }), req.body);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) throw notFound();
  if (u.id === req.user.id && (body.disabled || body.is_platform_admin === false)) throw badRequest('Você não pode suspender ou rebaixar a própria conta.');
  if (body.disabled !== undefined) {
    db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?').run(body.disabled ? now() : null, u.id);
    if (body.disabled) { db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id); disconnectUser(u.id); }
  }
  if (body.is_platform_admin !== undefined) db.prepare('UPDATE users SET is_platform_admin = ? WHERE id = ?').run(body.is_platform_admin ? 1 : 0, u.id);
  if (body.email_verified !== undefined) db.prepare('UPDATE users SET email_verified_at = ? WHERE id = ?').run(body.email_verified ? now() : null, u.id);
  log.info('platform admin updated user', { admin: req.user.id, user: u.id, body });
  res.json({ ok: true });
}));

/** Grant a plan manually (complimentary / offline payment). */
r.post('/users/:id/plan', ah(async (req, res) => {
  const body = parse(z.object({ plan: z.string(), months: z.number().int().min(1).max(120).nullable().default(null), amount_cents: z.number().int().min(0).default(0) }), req.body);
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) throw notFound();
  db.prepare("UPDATE subscriptions SET status = 'canceled', canceled_at = ?, updated_at = ? WHERE user_id = ? AND provider = 'manual' AND status = 'active'").run(now(), now(), u.id);
  if (body.plan !== 'free') {
    if (!getPlan(body.plan)) throw badRequest('Plano inválido.');
    db.prepare(`INSERT INTO subscriptions (id, user_id, plan_key, billing_interval, status, amount_cents, provider, current_period_end, created_at, updated_at)
      VALUES (?, ?, ?, 'month', 'active', ?, 'manual', ?, ?, ?)`).run(newId(), u.id, body.plan, body.amount_cents, body.months ? now() + body.months * 30 * 864e5 : null, now(), now());
    notify(u.id, { type: 'system', title: `Seu plano foi atualizado para ${getPlan(body.plan).name}`, link: '/app/billing' });
  }
  emitTo(rooms.user(u.id), 'billing:update', {});
  res.json({ ok: true });
}));

// ---- Subscriptions & payments ---------------------------------------------------------
r.get('/subscriptions', ah(async (req, res) => {
  const status = String(req.query.status || 'active');
  const where = status === 'all' ? '1=1' : status === 'canceled' ? "s.status = 'canceled'" : `s.${ACTIVE}`;
  const rows = db.prepare(`SELECT s.*, u.username, u.email FROM subscriptions s LEFT JOIN users u ON u.id = s.user_id WHERE ${where} ORDER BY s.created_at DESC LIMIT 200`).all();
  res.json(rows);
}));

r.post('/subscriptions/:id/cancel', ah(async (req, res) => {
  const s = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(req.params.id);
  if (!s) throw notFound();
  if (s.provider === 'stripe') {
    const stripe = getStripe();
    if (!stripe) throw badRequest('Stripe não está conectado; não é possível cancelar essa assinatura no gateway.');
    await stripe.subscriptions.cancel(s.provider_subscription_id);
  }
  db.prepare("UPDATE subscriptions SET status = 'canceled', canceled_at = ?, updated_at = ? WHERE id = ?").run(now(), now(), s.id);
  emitTo(rooms.user(s.user_id), 'billing:update', {});
  res.json({ ok: true });
}));

r.get('/payments', ah(async (_req, res) => {
  res.json(db.prepare('SELECT p.*, u.username, u.email FROM payments p LEFT JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 200').all());
}));

// ---- Stripe connection (keys can be pasted here instead of editing the server's .env) ----------
r.get('/stripe', ah(async (_req, res) => res.json(stripeStatus())));
r.put('/stripe', ah(async (req, res) => {
  const body = parse(z.object({
    secret_key: z.string().trim().regex(/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/, 'A chave secreta começa com sk_test_ ou sk_live_.').optional(),
    webhook_secret: z.string().trim().regex(/^whsec_[A-Za-z0-9]+$/, 'O segredo do webhook começa com whsec_.').optional(),
  }), req.body);
  const st = stripeStatus();
  if (body.secret_key) {
    if (st.key_source === 'env') throw badRequest('A chave está definida no servidor (STRIPE_SECRET_KEY) e não pode ser trocada pelo painel.');
    try { await verifyStripeKey(body.secret_key); } catch (err) { throw badRequest(err.message); }
    saveStripeSecretKey(body.secret_key);
  }
  if (body.webhook_secret) {
    if (st.webhook_source === 'env') throw badRequest('O segredo do webhook está definido no servidor (STRIPE_WEBHOOK_SECRET).');
    saveStripeWebhookSecret(body.webhook_secret);
  }
  log.info('stripe settings updated', { admin: req.user.id, key: !!body.secret_key, webhook: !!body.webhook_secret });
  res.json(stripeStatus());
}));
r.delete('/stripe', ah(async (req, res) => {
  if (stripeStatus().key_source === 'env') throw badRequest('A chave está definida no servidor (STRIPE_SECRET_KEY).');
  saveStripeSecretKey(null);
  saveStripeWebhookSecret(null);
  log.info('stripe disconnected', { admin: req.user.id });
  res.json(stripeStatus());
}));

// ---- Plans (limits & benefits are configurable) ------------------------------------------
r.get('/plans', ah(async (_req, res) => res.json(listPlans(true))));

r.put('/plans/:key', ah(async (req, res) => {
  const p = db.prepare('SELECT * FROM plans WHERE key = ?').get(req.params.key);
  if (!p) throw notFound();
  const body = parse(z.object({
    name: z.string().trim().min(1).max(40), description: z.string().max(300),
    price_monthly_cents: z.number().int().min(0), annual_discount_percent: z.number().int().min(0).max(90),
    limits: z.record(z.string(), z.number().min(0)), features: z.record(z.string(), z.boolean()),
    highlights: z.array(z.string().max(80)).max(12), active: z.boolean(),
  }), req.body);
  if (p.key === 'free' && body.price_monthly_cents !== 0) throw badRequest('O plano Free deve ter preço zero.');
  db.prepare(`UPDATE plans SET name = ?, description = ?, price_monthly_cents = ?, annual_discount_percent = ?, limits = ?, features = ?, highlights = ?, active = ?, updated_at = ? WHERE key = ?`)
    .run(body.name, body.description, body.price_monthly_cents, body.annual_discount_percent, JSON.stringify(body.limits), JSON.stringify(body.features), JSON.stringify(body.highlights), body.active ? 1 : 0, now(), p.key);
  log.info('plan updated', { admin: req.user.id, plan: p.key });
  res.json(getPlan(p.key));
}));

// ---- Communities ---------------------------------------------------------------------------
r.get('/communities', ah(async (req, res) => {
  const q = String(req.query.q || '').trim();
  const rows = db.prepare(`SELECT c.*, u.username owner_username, (SELECT COUNT(*) FROM members m WHERE m.community_id = c.id) member_count FROM communities c
    JOIN users u ON u.id = c.owner_id ${q ? 'WHERE c.name LIKE ?' : ''} ORDER BY c.created_at DESC LIMIT 100`).all(...(q ? [`%${q}%`] : []));
  res.json(rows.map((c) => serializeCommunity(c, { member_count: c.member_count, owner_username: c.owner_username })));
}));

r.delete('/communities/:id', ah(async (req, res) => {
  const c = db.prepare('SELECT * FROM communities WHERE id = ?').get(req.params.id);
  if (!c) throw notFound();
  emitTo(rooms.community(c.id), 'communities:update', { removed: c.id });
  db.prepare('DELETE FROM communities WHERE id = ?').run(c.id);
  notify(c.owner_id, { type: 'system', title: `A comunidade ${c.name} foi removida pela equipe Dixs`, body: 'Violação dos termos de uso.' });
  log.warn('community removed by platform admin', { admin: req.user.id, community: c.id });
  res.json({ ok: true });
}));

// ---- Reports -----------------------------------------------------------------------------
r.get('/reports', ah(async (req, res) => {
  const status = req.query.status === 'closed' ? "r.status != 'open'" : "r.status = 'open'";
  const rows = db.prepare(`SELECT r.*, u.username reporter_username, c.name community_name FROM reports r LEFT JOIN users u ON u.id = r.reporter_id
    LEFT JOIN communities c ON c.id = r.community_id WHERE ${status} ORDER BY r.created_at DESC LIMIT 200`).all();
  res.json(rows.map((x) => ({ ...x, snapshot: JSON.parse(x.snapshot) })));
}));

r.post('/reports/:id', ah(async (req, res) => {
  const body = parse(z.object({ status: z.enum(['resolved', 'dismissed']), resolution: z.string().max(500).default(''), action: z.enum(['none', 'delete_message', 'suspend_user']).default('none') }), req.body);
  const rep = db.prepare('SELECT * FROM reports WHERE id = ?').get(req.params.id);
  if (!rep) throw notFound();
  if (body.action === 'delete_message' && rep.target_type === 'message') {
    db.prepare("UPDATE messages SET deleted_at = ?, content = '' WHERE id = ?").run(now(), rep.target_id);
  }
  if (body.action === 'suspend_user') {
    const snap = JSON.parse(rep.snapshot);
    const uid = rep.target_type === 'user' ? rep.target_id : snap.author?.id || snap.author_id;
    if (uid && uid !== req.user.id) { db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?').run(now(), uid); db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid); disconnectUser(uid); }
  }
  db.prepare('UPDATE reports SET status = ?, resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?').run(body.status, `${body.resolution} [${body.action}]`.trim(), req.user.id, now(), rep.id);
  res.json({ ok: true });
}));

// ---- Global settings ------------------------------------------------------------------------
r.get('/settings', ah(async (_req, res) => res.json(getSettings())));
r.put('/settings', ah(async (req, res) => {
  const body = parse(z.object({
    registration_open: z.boolean().optional(), require_email_verification: z.boolean().optional(), maintenance_message: z.string().max(300).optional(),
    support_email: z.string().max(200).optional(), max_message_length: z.number().int().min(200).max(20000).optional(), ai_enabled: z.boolean().optional(),
    default_annual_discount_percent: z.number().int().min(0).max(90).optional(),
  }), req.body);
  log.info('settings updated', { admin: req.user.id, keys: Object.keys(body) });
  res.json(updateSettings(body));
}));

export default r;
