import Stripe from 'stripe';
import { db } from '../db.js';
import { config } from '../config.js';

/**
 * Stripe credentials come from the server environment (STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET)
 * or, when those are not set, from what the platform admin saved in the global admin panel.
 * Saved values live in the settings table under keys that getSettings() never returns.
 */
const K_SECRET = 'secret:stripe_secret_key';
const K_WEBHOOK = 'secret:stripe_webhook_secret';

const readSecret = (key) => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return null;
  try { return JSON.parse(row.value) || null; } catch { return null; }
};
const writeSecret = (key, value) => {
  if (value) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  else db.prepare('DELETE FROM settings WHERE key = ?').run(key);
};

export const stripeSecretKey = () => config.stripe.secretKey || readSecret(K_SECRET);
export const stripeWebhookSecret = () => config.stripe.webhookSecret || readSecret(K_WEBHOOK);

let cached = { key: null, client: null };
export function getStripe() {
  const key = stripeSecretKey();
  if (!key) return null;
  if (cached.key !== key) cached = { key, client: new Stripe(key) };
  return cached.client;
}

export const keyMode = (key) => (!key ? null : /^(sk|rk)_live_/.test(key) ? 'live' : 'test');
const hint = (key) => (key ? `${key.slice(0, 8)}…${key.slice(-4)}` : null);

export function stripeStatus() {
  const key = stripeSecretKey();
  const wh = stripeWebhookSecret();
  return {
    configured: !!key,
    mode: keyMode(key),
    key_hint: hint(key),
    key_source: config.stripe.secretKey ? 'env' : key ? 'panel' : null,
    webhook_configured: !!wh,
    webhook_source: config.stripe.webhookSecret ? 'env' : wh ? 'panel' : null,
    webhook_url: `${config.apiUrl}/api/billing/webhook`,
  };
}

/** Checks the key against Stripe before saving it. Throws a readable Error when it does not work. */
export async function verifyStripeKey(key) {
  try {
    await new Stripe(key).balance.retrieve();
  } catch (err) {
    if (err?.type === 'StripeAuthenticationError') throw new Error('O Stripe recusou essa chave. Confira se copiou a chave secreta inteira.');
    if (err?.type === 'StripePermissionError') throw new Error('Essa chave não tem permissão suficiente. Use a chave secreta (sk_...), não uma chave restrita.');
    throw new Error(`Não foi possível falar com o Stripe para conferir a chave (${err?.message || 'erro de rede'}).`);
  }
}

export function saveStripeSecretKey(key) {
  const before = keyMode(stripeSecretKey());
  writeSecret(K_SECRET, key);
  // Products and customers created in test mode do not exist in live mode (and vice versa).
  if (before !== keyMode(stripeSecretKey())) {
    db.prepare('UPDATE plans SET stripe_product_id = NULL').run();
    db.prepare("DELETE FROM billing_customers WHERE provider = 'stripe'").run();
  }
}
export const saveStripeWebhookSecret = (value) => writeSecret(K_WEBHOOK, value);
