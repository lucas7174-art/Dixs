import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';

/**
 * Local disk storage driver. The interface (put/stream/remove/exists) is kept small so an
 * S3-compatible driver can replace it without touching route code.
 */
const base = config.uploadDir;
fs.mkdirSync(path.join(base, 'private'), { recursive: true });
fs.mkdirSync(path.join(base, 'public'), { recursive: true });

const safeKey = (k) => {
  const p = path.normalize(k).replace(/^(\.\.(\/|\\|$))+/, '');
  if (p.includes('..')) throw new Error('invalid key');
  return p;
};

export const storage = {
  /** Moves a temp upload into storage. visibility: 'public' (avatars, icons) | 'private' (attachments). */
  async putFile(tmpPath, { visibility = 'private', ext = '' } = {}) {
    const key = `${visibility}/${new Date().toISOString().slice(0, 7)}/${crypto.randomBytes(16).toString('hex')}${ext}`;
    const dest = path.join(base, safeKey(key));
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.rename(tmpPath, dest).catch(async () => {
      await fs.promises.copyFile(tmpPath, dest);
      await fs.promises.unlink(tmpPath);
    });
    return key;
  },
  pathFor: (key) => path.join(base, safeKey(key)),
  async remove(key) { await fs.promises.unlink(path.join(base, safeKey(key))).catch(() => {}); },
  publicUrl: (key) => `/media/${key.replace(/^public\//, '')}`,
  publicDir: path.join(base, 'public'),
  tmpDir: path.join(base, 'tmp'),
};
fs.mkdirSync(storage.tmpDir, { recursive: true });
