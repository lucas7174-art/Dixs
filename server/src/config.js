import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;

export const config = {
  env: env.NODE_ENV || 'development',
  isProd: env.NODE_ENV === 'production',
  port: Number(env.PORT || 4000),
  // RENDER_EXTERNAL_URL is set automatically by Render; on a single-host deploy app and API share the URL.
  appUrl: (env.APP_URL || env.RENDER_EXTERNAL_URL || 'http://localhost:5173').replace(/\/$/, ''),
  apiUrl: (env.API_URL || env.APP_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${env.PORT || 4000}`).replace(/\/$/, ''),
  dbPath: env.DATABASE_PATH || path.join(root, 'data', 'dixs.db'),
  uploadDir: env.UPLOAD_DIR || path.join(root, 'data', 'uploads'),
  webDist: env.WEB_DIST || path.join(root, '..', 'web', 'dist'),
  sessionDays: Number(env.SESSION_DAYS || 30),
  cookieName: 'dixs_session',
  smtp: {
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 587),
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    secure: env.SMTP_SECURE === 'true',
    from: env.MAIL_FROM || 'Dixs <no-reply@dixs.app>',
  },
  stripe: {
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
  },
  ai: {
    // The Anthropic SDK also resolves ANTHROPIC_AUTH_TOKEN / `ant auth login` profiles.
    enabled: env.AI_ENABLED !== 'false',
    model: env.AI_MODEL || 'claude-opus-5-5',
  },
  turn: {
    urls: env.TURN_URLS ? env.TURN_URLS.split(',') : [],
    username: env.TURN_USERNAME,
    credential: env.TURN_CREDENTIAL,
  },
  adminEmails: (env.PLATFORM_ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
};
