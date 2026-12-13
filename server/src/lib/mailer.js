import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { log } from './logger.js';

let transport = null;
if (config.smtp.host) {
  transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
}

export const mailConfigured = () => Boolean(transport);

const layout = (title, body, cta) => `<!doctype html><html><body style="margin:0;background:#0b0b0d;font-family:Inter,Segoe UI,Arial,sans-serif;color:#e7e7ea">
<div style="max-width:520px;margin:0 auto;padding:40px 24px">
<div style="font-weight:800;font-size:22px;letter-spacing:-.02em;margin-bottom:24px;color:#fff">dixs</div>
<div style="background:#16161a;border:1px solid #26262c;border-radius:14px;padding:28px">
<h1 style="margin:0 0 12px;font-size:20px;color:#fff">${title}</h1>
<p style="margin:0 0 20px;line-height:1.6;color:#b4b4bc">${body}</p>
${cta ? `<a href="${cta.url}" style="display:inline-block;background:#7c6cff;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">${cta.label}</a>
<p style="margin:20px 0 0;font-size:12px;color:#7a7a84;word-break:break-all">Ou copie o link: ${cta.url}</p>` : ''}
</div><p style="font-size:12px;color:#5c5c66;margin-top:20px">Você recebeu este e-mail porque há uma conta Dixs associada a este endereço.</p></div></body></html>`;

/**
 * Sends an e-mail. Without SMTP configured (local development) the message is written
 * to the server log so the flow can still be completed by the developer.
 */
export async function sendMail({ to, subject, title, body, cta }) {
  const html = layout(title || subject, body, cta);
  if (!transport) {
    log.warn('SMTP não configurado — e-mail registrado no log (somente desenvolvimento)', { to, subject, link: cta?.url });
    return { delivered: false };
  }
  await transport.sendMail({ from: config.smtp.from, to, subject, html, text: `${body}\n\n${cta ? cta.url : ''}` });
  return { delivered: true };
}
