import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { config } from './config.js';
import './db.js';
import { log } from './lib/logger.js';
import { seedPlans } from './lib/plans.js';
import { authOptional } from './lib/auth.js';
import { HttpError } from './lib/util.js';
import { storage } from './lib/storage.js';
import { getSettings } from './lib/settings.js';
import { attachSocket } from './realtime/socket.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import communityRoutes from './routes/communities.js';
import communityAdminRoutes from './routes/communityAdmin.js';
import messageRoutes, { webhookRouter } from './routes/messages.js';
import dmRoutes from './routes/dms.js';
import inviteRoutes from './routes/invites.js';
import eventRoutes, { startEventReminders } from './routes/events.js';
import forumRoutes from './routes/forum.js';
import notificationRoutes from './routes/notifications.js';
import aiRoutes from './routes/ai.js';
import billingRoutes, { stripeWebhook, stripeWebhookHandler } from './routes/billing.js';
import platformAdminRoutes from './routes/platformAdmin.js';

seedPlans();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      scriptSrc: ["'self'"],
      frameAncestors: ["'none'"],
      // Force HTTPS only in production: locally the app is served over plain http.
      upgradeInsecureRequests: config.isProd ? [] : null,
    },
  },
  strictTransportSecurity: config.isProd,
  crossOriginEmbedderPolicy: false,
}));
app.use(cors({ origin: config.appUrl, credentials: true }));

// Stripe needs the raw body for signature verification: register before the JSON parser.
app.post('/api/billing/webhook', stripeWebhook, stripeWebhookHandler);

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(authOptional);

// Request log (method, path, status, duration).
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    if (req.path.startsWith('/api')) log.info('http', { method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start, user: req.user?.id });
  });
  next();
});

app.use('/api', rateLimit({ windowMs: 60e3, limit: 600, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => req.user?.id || req.ip, validate: false }));

app.get('/api/health', (_req, res) => res.json({ ok: true, time: Date.now() }));
app.get('/api/config', (_req, res) => {
  const s = getSettings();
  res.json({ registration_open: s.registration_open, maintenance_message: s.maintenance_message, support_email: s.support_email, max_message_length: s.max_message_length });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/communities', communityRoutes);
app.use('/api/communities', communityAdminRoutes);
app.use('/api/dms', dmRoutes);
app.use('/api/invites', inviteRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/admin', platformAdminRoutes);
app.use('/api/webhooks', webhookRouter);
app.use('/api', eventRoutes);
app.use('/api', forumRoutes);
app.use('/api', messageRoutes);

app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Rota não encontrada.', 'not_found')));

// Public media (avatars, icons, banners).
app.use('/media', express.static(storage.publicDir, { maxAge: '30d', immutable: true, fallthrough: false }));

// Serve the built web app (production).
if (fs.existsSync(config.webDist)) {
  app.use(express.static(config.webDist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api|media|socket\.io).*/, (_req, res) => res.sendFile(path.join(config.webDist, 'index.html')));
}

// Error handler: known errors → JSON message; unknown → logged, generic message.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra || {}) });
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo grande demais.' : 'Falha no envio do arquivo.';
    return res.status(413).json({ error: msg, code: err.code });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.', code: 'bad_json' });
  if (err?.type === 'StripeAuthenticationError') {
    log.error('stripe auth error', { path: req.path });
    return res.status(502).json({ error: 'O Stripe recusou a chave configurada. Confira a conexão em Painel global → Pagamentos.', code: 'payment_provider' });
  }
  if (String(err?.type || '').startsWith('Stripe') || err?.rawType === 'invalid_request_error') {
    log.error('stripe error', { err, path: req.path });
    return res.status(502).json({ error: 'Falha ao comunicar com o provedor de pagamentos.', code: 'payment_provider' });
  }
  log.error('unhandled error', { err, path: req.path, method: req.method, user: req.user?.id });
  res.status(500).json({ error: 'Erro interno. Tente novamente.', code: 'internal' });
});

const server = http.createServer(app);
attachSocket(server);
startEventReminders();

server.listen(config.port, () => log.info(`Dixs API ouvindo em :${config.port}`, { env: config.env }));

process.on('unhandledRejection', (err) => log.error('unhandledRejection', { err }));
process.on('uncaughtException', (err) => { log.error('uncaughtException', { err }); });

export { app, server };
