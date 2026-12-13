import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Clock, MapPin, Plus, Users, Bell, Hash, Volume2, MoreHorizontal } from 'lucide-react';
import { api } from '../lib/api.js';
import { useUi, useSocketEvent } from '../lib/store.jsx';
import { P, can } from '../lib/permissions.js';
import { Avatar, Modal, Spinner, Empty, useMenu } from './ui.jsx';
import { fmtDateTime, fmtTime } from '../lib/format.js';

const toLocalInput = (ts) => { if (!ts) return ''; const d = new Date(ts); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocalInput = (v) => (v ? new Date(v).getTime() : null);

export default function EventsView({ community }) {
  const { toastError, confirm, toast } = useUi();
  const [tab, setTab] = useState('upcoming');
  const [events, setEvents] = useState(null);
  const [edit, setEdit] = useState(null);
  const [attendeesOf, setAttendeesOf] = useState(null);
  const [menu, openMenu] = useMenu();
  const manage = can(community.me.perms, P.MANAGE_EVENTS);

  const load = useCallback(() => api.get(`/communities/${community.id}/events${tab === 'past' ? '?past=1' : ''}`).then(setEvents).catch(toastError), [community.id, tab, toastError]);
  useEffect(() => { setEvents(null); load(); }, [load]);
  useSocketEvent('community:update', (e) => e.community_id === community.id && e.kind === 'events' && load(), [load]);

  const rsvp = async (ev) => {
    try {
      const r = await api[ev.going ? 'del' : 'put'](`/events/${ev.id}/rsvp`);
      setEvents((list) => list.map((x) => (x.id === ev.id ? r : x)));
      if (!ev.going) toast({ type: 'success', title: 'Inscrição confirmada', body: ev.reminder_minutes ? `Você receberá um lembrete ${ev.reminder_minutes} min antes.` : undefined });
    } catch (err) { toastError(err); }
  };

  return (
    <div style={{ flex: 1, overflowY: 'auto' }}>
      <div className="row between wrap" style={{ padding: '20px 24px 0', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>Eventos</h2>
          <div className="small muted">Encontros, lives, aulas e reuniões de {community.name}.</div>
        </div>
        {manage && <button className="btn primary" onClick={() => setEdit({})}><Plus size={16} />Criar evento</button>}
      </div>
      <div className="tabs" style={{ padding: '0 24px', marginTop: 12 }}>
        <button className={`tab ${tab === 'upcoming' ? 'active' : ''}`} onClick={() => setTab('upcoming')}>Próximos</button>
        <button className={`tab ${tab === 'past' ? 'active' : ''}`} onClick={() => setTab('past')}>Anteriores</button>
      </div>
      <div style={{ padding: '0 24px 40px', maxWidth: 900 }}>
        {!events ? <div className="center-fill"><Spinner /></div> : events.length === 0 ? (
          <Empty icon={<CalendarDays size={24} />} title={tab === 'past' ? 'Nenhum evento anterior' : 'Nenhum evento agendado'}>{manage && tab === 'upcoming' ? 'Crie um evento para reunir a comunidade.' : 'Quando houver eventos, eles aparecerão aqui.'}</Empty>
        ) : events.map((ev) => {
          const d = new Date(ev.starts_at);
          const live = ev.starts_at <= Date.now() && (ev.ends_at || ev.starts_at + 3600e3) > Date.now();
          const full = ev.capacity && ev.rsvp_count >= ev.capacity && !ev.going;
          return (
            <div key={ev.id} className="event-card" style={{ opacity: ev.canceled ? 0.6 : 1 }}>
              <div className="event-date"><div className="m">{d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</div><div className="d">{d.getDate()}</div></div>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  {live && !ev.canceled && <span className="badge success">AO VIVO</span>}
                  {ev.canceled && <span className="badge danger">CANCELADO</span>}
                  <h3 style={{ margin: 0, fontSize: 16 }}>{ev.title}</h3>
                </div>
                <div className="row wrap small text-2" style={{ gap: 14, marginTop: 6 }}>
                  <span className="row" style={{ gap: 5 }}><Clock size={14} />{fmtDateTime(ev.starts_at)}{ev.ends_at && ` – ${fmtTime(ev.ends_at)}`}</span>
                  {ev.channel && <span className="row" style={{ gap: 5 }}>{ev.channel.type === 'voice' ? <Volume2 size={14} /> : <Hash size={14} />}{ev.channel.name}</span>}
                  {ev.location && <span className="row" style={{ gap: 5 }}><MapPin size={14} />{ev.location}</span>}
                  <button className="link-btn row small" style={{ gap: 5 }} onClick={() => setAttendeesOf(ev)}><Users size={14} />{ev.rsvp_count}{ev.capacity ? `/${ev.capacity}` : ''} inscrito(s)</button>
                  {ev.reminder_minutes > 0 && <span className="row" style={{ gap: 5 }}><Bell size={14} />lembrete {ev.reminder_minutes} min antes</span>}
                </div>
                {ev.description && <p className="small" style={{ margin: '10px 0 0', whiteSpace: 'pre-wrap', color: 'var(--text-2)' }}>{ev.description}</p>}
                {ev.creator && <div className="row tiny muted" style={{ gap: 6, marginTop: 10 }}><Avatar user={ev.creator} size={16} />Criado por {ev.creator.display_name}</div>}
              </div>
              <div className="col" style={{ gap: 8, alignItems: 'flex-end' }}>
                {!ev.canceled && tab === 'upcoming' && <button className={`btn sm ${ev.going ? 'ghost' : 'primary'}`} disabled={full} onClick={() => rsvp(ev)}>{ev.going ? 'Inscrito ✓' : full ? 'Lotado' : 'Participar'}</button>}
                {manage && <button className="icon-btn sm" title="Opções" onClick={(e) => openMenu(e, [
                  { label: 'Editar', onClick: () => setEdit(ev) },
                  !ev.canceled && { label: 'Cancelar evento', onClick: async () => { if (await confirm({ title: 'Cancelar evento?', body: 'Os inscritos serão notificados.', danger: true, confirmLabel: 'Cancelar evento' })) api.patch(`/events/${ev.id}`, { canceled: true }).then(load).catch(toastError); } },
                  ev.canceled && { label: 'Reativar evento', onClick: () => api.patch(`/events/${ev.id}`, { canceled: false }).then(load).catch(toastError) },
                  { label: 'Excluir', danger: true, onClick: async () => { if (await confirm({ title: 'Excluir evento?', danger: true, confirmLabel: 'Excluir' })) api.del(`/events/${ev.id}`).then(load).catch(toastError); } },
                ])}><MoreHorizontal size={16} /></button>}
              </div>
            </div>
          );
        })}
      </div>
      {menu}
      {edit && <EventModal community={community} event={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      {attendeesOf && <AttendeesModal event={attendeesOf} onClose={() => setAttendeesOf(null)} />}
    </div>
  );
}

function EventModal({ community, event, onClose, onSaved }) {
  const { toastError } = useUi();
  const defStart = Date.now() + 24 * 3600e3 - (Date.now() % 3600e3);
  const [f, setF] = useState({
    title: event?.title || '', description: event?.description || '', location: event?.location || '', channel_id: event?.channel_id || '',
    starts_at: toLocalInput(event?.starts_at || defStart), ends_at: toLocalInput(event?.ends_at), capacity: event?.capacity || '', reminder_minutes: event?.reminder_minutes ?? 15,
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    const body = { title: f.title, description: f.description, location: f.location, channel_id: f.channel_id || null, starts_at: fromLocalInput(f.starts_at),
      ends_at: fromLocalInput(f.ends_at), capacity: f.capacity ? Number(f.capacity) : null, reminder_minutes: Number(f.reminder_minutes) };
    try { if (event) await api.patch(`/events/${event.id}`, body); else await api.post(`/communities/${community.id}/events`, body); onSaved(); }
    catch (err) { toastError(err); setBusy(false); }
  };
  const channels = community.channels.filter((c) => c.type === 'voice' || c.type === 'text' || c.type === 'announcement');
  return (
    <Modal title={event ? 'Editar evento' : 'Criar evento'} onClose={onClose} footer={<><button className="btn subtle" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || f.title.trim().length < 2 || !f.starts_at} onClick={save}>{event ? 'Salvar' : 'Criar evento'}</button></>}>
      <div className="field"><label>Título</label><input className="input" autoFocus maxLength={100} value={f.title} onChange={set('title')} placeholder="Ex.: Live de lançamento" /></div>
      <div className="grid-2">
        <div className="field"><label>Início</label><input className="input" type="datetime-local" value={f.starts_at} onChange={set('starts_at')} /></div>
        <div className="field"><label>Término (opcional)</label><input className="input" type="datetime-local" value={f.ends_at} onChange={set('ends_at')} /></div>
      </div>
      <div className="grid-2">
        <div className="field"><label>Canal</label><select className="input select" value={f.channel_id} onChange={set('channel_id')}><option value="">Nenhum</option>{channels.map((c) => <option key={c.id} value={c.id}>{c.type === 'voice' ? '🔊' : '#'} {c.name}</option>)}</select></div>
        <div className="field"><label>Local / link externo</label><input className="input" maxLength={200} value={f.location} onChange={set('location')} placeholder="Opcional" /></div>
      </div>
      <div className="grid-2">
        <div className="field"><label>Vagas (opcional)</label><input className="input" type="number" min={1} value={f.capacity} onChange={set('capacity')} placeholder="Ilimitado" /></div>
        <div className="field"><label>Lembrete</label><select className="input select" value={f.reminder_minutes} onChange={set('reminder_minutes')}>
          {[[0, 'Sem lembrete'], [5, '5 minutos antes'], [15, '15 minutos antes'], [30, '30 minutos antes'], [60, '1 hora antes'], [1440, '1 dia antes']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select></div>
      </div>
      <div className="field"><label>Descrição</label><textarea className="textarea" rows={4} maxLength={2000} value={f.description} onChange={set('description')} /></div>
    </Modal>
  );
}

function AttendeesModal({ event, onClose }) {
  const [list, setList] = useState(null);
  useEffect(() => { api.get(`/events/${event.id}/attendees`).then(setList); }, [event.id]);
  return (
    <Modal title="Participantes" subtitle={event.title} onClose={onClose}>
      {!list ? <Spinner /> : list.length === 0 ? <div className="muted small">Ninguém inscrito ainda.</div> : list.map((u) => (
        <div key={u.id} className="row" style={{ gap: 10, padding: '6px 0' }}><Avatar user={u} size={30} status /><div><div className="bold small">{u.display_name}</div><div className="tiny muted">@{u.username}</div></div></div>
      ))}
    </Modal>
  );
}
