import { db } from '../db.js';
import { safeJson } from './util.js';

const DEFAULTS = {
  registration_open: true,
  require_email_verification: true,
  maintenance_message: '',
  support_email: '',
  max_message_length: 4000,
  ai_enabled: true,
  default_annual_discount_percent: 20,
};

export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULTS };
  for (const r of rows) if (r.key in DEFAULTS) out[r.key] = safeJson(r.value, DEFAULTS[r.key]);
  return out;
}
export const getSetting = (k) => getSettings()[k];

export function updateSettings(patch) {
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(patch)) if (k in DEFAULTS) up.run(k, JSON.stringify(v));
  return getSettings();
}
