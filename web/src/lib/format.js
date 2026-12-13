export const fmtTime = (ts) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
export function fmtDay(ts) {
  const d = new Date(ts), t = new Date();
  const y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return 'Hoje';
  if (d.toDateString() === y.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
}
export const fmtDateTime = (ts) => new Date(ts).toLocaleString('pt-BR', { dateStyle: 'medium', timeStyle: 'short' });
export const fmtDate = (ts) => new Date(ts).toLocaleDateString('pt-BR', { dateStyle: 'medium' });
export function fmtRelative(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 86400 * 7) return `há ${Math.floor(s / 86400)} d`;
  return fmtDate(ts);
}
export const fmtMoney = (cents, currency = 'brl') => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: currency.toUpperCase() });
export function fmtBytes(b) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}
export const initials = (name = '?') => name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || '?';
export const STATUS_LABEL = { online: 'Online', idle: 'Ausente', dnd: 'Ocupado', invisible: 'Invisível', offline: 'Offline' };
