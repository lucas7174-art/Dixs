import crypto from 'node:crypto';

export const now = () => Date.now();
export const newId = () => {
  // Time-sortable id: 12 hex chars of ms timestamp + 10 random hex chars.
  return Date.now().toString(16).padStart(12, '0') + crypto.randomBytes(5).toString('hex');
};
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const safeJson = (s, fallback) => {
  try { return s ? JSON.parse(s) : fallback; } catch { return fallback; }
};

export class HttpError extends Error {
  constructor(status, message, code, extra) {
    super(message);
    this.status = status;
    this.code = code || 'error';
    this.extra = extra;
  }
}
export const badRequest = (m, code = 'bad_request') => new HttpError(400, m, code);
export const unauthorized = (m = 'Não autenticado.') => new HttpError(401, m, 'unauthorized');
export const forbidden = (m = 'Você não tem permissão para isso.') => new HttpError(403, m, 'forbidden');
export const notFound = (m = 'Não encontrado.') => new HttpError(404, m, 'not_found');
export const conflict = (m, code = 'conflict') => new HttpError(409, m, code);
export const planLimit = (m, extra) => new HttpError(402, m, 'plan_limit', extra);

/** Wrap async route handlers so thrown errors reach the error middleware. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Validate req[part] against a zod schema and return parsed data. */
export const parse = (schema, data) => {
  const r = schema.safeParse(data);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw new HttpError(400, `${issue.path.join('.') || 'dados'}: ${issue.message}`, 'validation');
  }
  return r.data;
};
