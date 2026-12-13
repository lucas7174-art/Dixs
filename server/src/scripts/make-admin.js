// Usage: npm run seed:admin -- email@exemplo.com
import { db } from '../db.js';
const email = (process.argv[2] || '').toLowerCase();
if (!email) { console.error('Informe o e-mail: npm run seed:admin -- email@exemplo.com'); process.exit(1); }
const r = db.prepare('UPDATE users SET is_platform_admin = 1 WHERE email = ?').run(email);
console.log(r.changes ? `✔ ${email} agora é administrador da plataforma.` : `Usuário ${email} não encontrado.`);
