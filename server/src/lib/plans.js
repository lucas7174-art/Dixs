import { db } from '../db.js';
import { now, safeJson } from './util.js';

/**
 * Seed values only. After the first boot the platform admin edits plans in the global panel;
 * all limit checks read from the database, never from this constant.
 */
const SEED = [
  {
    key: 'free', name: 'Free', position: 0, price_monthly_cents: 0, annual_discount_percent: 0,
    description: 'Para começar sua primeira comunidade.',
    limits: { max_communities: 1, storage_mb: 500, max_upload_mb: 8, max_members: 100, max_roles: 8, max_webhooks: 0, ai_requests_month: 0 },
    features: { stats: false, integrations: false, ai: false, custom_branding: false, audit_log: false, advanced_moderation: false, priority_support: false, automation: false },
    highlights: ['Mensagens, voz, vídeo e tela', 'Fórum e eventos', 'Administração básica'],
  },
  {
    key: 'pro', name: 'Pro', position: 1, price_monthly_cents: 2990, annual_discount_percent: 20,
    description: 'Para criadores e comunidades em crescimento.',
    limits: { max_communities: 5, storage_mb: 10240, max_upload_mb: 50, max_members: 2000, max_roles: 50, max_webhooks: 10, ai_requests_month: 0 },
    features: { stats: true, integrations: true, ai: false, custom_branding: true, audit_log: true, advanced_moderation: true, priority_support: false, automation: false },
    highlights: ['Tudo do Free'],
  },
  {
    key: 'business', name: 'Business', position: 2, price_monthly_cents: 9990, annual_discount_percent: 20,
    description: 'Para empresas, equipes e organizações.',
    limits: { max_communities: 25, storage_mb: 102400, max_upload_mb: 200, max_members: 50000, max_roles: 250, max_webhooks: 50, ai_requests_month: 2000 },
    features: { stats: true, integrations: true, ai: true, custom_branding: true, audit_log: true, advanced_moderation: true, priority_support: true, automation: true },
    highlights: ['Tudo do Pro', 'Gestão avançada de membros e equipes'],
  },
];

export function seedPlans() {
  const exists = db.prepare('SELECT 1 FROM plans WHERE key = ?');
  const ins = db.prepare(`INSERT INTO plans (key, name, description, price_monthly_cents, annual_discount_percent, limits, features, highlights, position, updated_at)
    VALUES (@key, @name, @description, @price_monthly_cents, @annual_discount_percent, @limits, @features, @highlights, @position, @updated_at)`);
  for (const p of SEED) {
    if (exists.get(p.key)) continue;
    ins.run({ ...p, limits: JSON.stringify(p.limits), features: JSON.stringify(p.features), highlights: JSON.stringify(p.highlights), updated_at: now() });
  }
}

export const serializePlan = (p) => p && ({
  key: p.key, name: p.name, description: p.description,
  price_monthly_cents: p.price_monthly_cents,
  annual_discount_percent: p.annual_discount_percent,
  price_yearly_cents: yearlyPrice(p),
  currency: p.currency, position: p.position, active: !!p.active,
  limits: safeJson(p.limits, {}), features: safeJson(p.features, {}), highlights: safeJson(p.highlights, []),
});

export const yearlyPrice = (p) => Math.round(p.price_monthly_cents * 12 * (1 - p.annual_discount_percent / 100));

export const getPlan = (key) => serializePlan(db.prepare('SELECT * FROM plans WHERE key = ?').get(key));
export const listPlans = (includeInactive = false) =>
  db.prepare(`SELECT * FROM plans ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY position`).all().map(serializePlan);

const ACTIVE = "('active','trialing','past_due')";
export function activeSubscription(userId) {
  return db.prepare(`SELECT * FROM subscriptions WHERE user_id = ? AND status IN ${ACTIVE} ORDER BY created_at DESC LIMIT 1`).get(userId);
}

/** The plan currently in force for a user (free when no active subscription). */
export function userPlan(userId) {
  const sub = activeSubscription(userId);
  return getPlan(sub?.plan_key || 'free') || getPlan('free');
}

/** Community entitlements come from the owner's plan. */
export function communityPlan(communityId) {
  const c = db.prepare('SELECT owner_id FROM communities WHERE id = ?').get(communityId);
  return c ? userPlan(c.owner_id) : getPlan('free');
}

export function aiUsageThisMonth(communityId) {
  const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0);
  return db.prepare('SELECT COUNT(*) n FROM ai_usage WHERE community_id = ? AND created_at >= ?').get(communityId, d.getTime()).n;
}
