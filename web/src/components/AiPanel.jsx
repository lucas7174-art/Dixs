import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, FileText, Star, MessageCircleQuestion, Newspaper, Mic, Send } from 'lucide-react';
import { api } from '../lib/api.js';
import { Markdown } from '../lib/markdown.jsx';
import { Spinner } from './ui.jsx';
import { fmtDateTime } from '../lib/format.js';

function useAiCall() {
  const [state, setState] = useState({ loading: false, error: null, data: null });
  const run = async (fn) => {
    setState({ loading: true, error: null, data: null });
    try { const data = await fn(); setState({ loading: false, error: null, data }); return data; }
    catch (err) { setState({ loading: false, error: err, data: null }); return null; }
  };
  return [state, run, setState];
}

function AiError({ error }) {
  if (!error) return null;
  return (
    <div className={`alert ${error.code === 'plan_limit' ? 'info' : 'error'}`}>
      {error.message}
      {error.code === 'plan_limit' && <div style={{ marginTop: 8 }}><a className="btn sm primary" href="/app/billing">Ver plano Business</a></div>}
    </div>
  );
}

/** AI tools for a channel (summaries, highlights, meeting notes) and optionally community-wide Q&A. */
export function AiPanel({ channel, community }) {
  const nav = useNavigate();
  const [tab, setTab] = useState(community ? 'ask' : 'summary');
  const [hours, setHours] = useState(24);
  const [question, setQuestion] = useState('');
  const [state, run, setState] = useAiCall();
  const [meetings, setMeetings] = useState(null);
  const isVoice = channel?.type === 'voice' || channel?.type === 'dm' || channel?.type === 'group_dm';
  const base = community ? `/app/c/${community.id}` : `/app/dm/${channel.id}`;

  useEffect(() => { setState({ loading: false, error: null, data: null }); }, [tab, channel?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === 'meeting' && channel) api.get(`/ai/channels/${channel.id}/meetings`).then(setMeetings).catch(() => setMeetings([])); }, [tab, channel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const tabs = [
    community && ['ask', <MessageCircleQuestion size={14} />, 'Perguntar'],
    channel && channel.type !== 'forum' && ['summary', <FileText size={14} />, 'Resumir'],
    channel && channel.type !== 'forum' && ['highlights', <Star size={14} />, 'Importantes'],
    isVoice && ['meeting', <Mic size={14} />, 'Atas'],
    community && ['digest', <Newspaper size={14} />, 'Boletim'],
  ].filter(Boolean);

  return (
    <div>
      <div className="row" style={{ gap: 8, marginBottom: 12, padding: 10, borderRadius: 10, background: 'var(--accent-soft)' }}>
        <Sparkles size={16} color="var(--accent-2)" />
        <span className="small text-2">A IA só lê canais que você pode ver. Respostas podem conter imprecisões.</span>
      </div>
      <div className="row wrap" style={{ gap: 4, marginBottom: 14 }}>
        {tabs.map(([k, icon, label]) => <button key={k} className={`btn sm ${tab === k ? 'primary' : 'ghost'}`} onClick={() => setTab(k)}>{icon}{label}</button>)}
      </div>

      {tab === 'ask' && (
        <form onSubmit={(e) => { e.preventDefault(); if (question.trim().length >= 3) run(() => api.post(`/ai/communities/${community.id}/ask`, { question })); }}>
          <div className="row" style={{ marginBottom: 12 }}>
            <input className="input sm" placeholder="Ex.: Qual o horário da próxima reunião?" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={500} />
            <button className="icon-btn" disabled={state.loading}><Send size={16} /></button>
          </div>
        </form>
      )}
      {(tab === 'summary' || tab === 'highlights') && (
        <div className="row" style={{ marginBottom: 12 }}>
          <select className="input sm select" value={hours} onChange={(e) => setHours(Number(e.target.value))} style={{ width: 'auto' }}>
            {[[6, '6 horas'], [24, '24 horas'], [72, '3 dias'], [168, '7 dias'], [720, '30 dias']].map(([v, l]) => <option key={v} value={v}>Últimas {l}</option>)}
          </select>
          <button className="btn sm primary" disabled={state.loading} onClick={() => run(() => api.post(`/ai/channels/${channel.id}/${tab === 'summary' ? 'summarize' : 'highlights'}`, { hours }))}>Gerar</button>
        </div>
      )}
      {tab === 'digest' && <button className="btn sm primary" style={{ marginBottom: 12 }} disabled={state.loading} onClick={() => run(() => api.post(`/ai/communities/${community.id}/digest`, { days: 7 }))}>Gerar boletim da semana</button>}
      {tab === 'meeting' && (
        <div style={{ marginBottom: 12 }}>
          <p className="small muted" style={{ marginTop: 0 }}>Ative a transcrição (ícone de legendas) durante a chamada; depois gere a ata com IA.</p>
          {meetings === null ? <Spinner /> : meetings.length === 0 ? <div className="small muted">Nenhuma reunião registrada ainda.</div> : meetings.slice(0, 6).map((m) => (
            <div key={m.id} className="list-row" style={{ padding: 10 }}>
              <div className="grow"><div className="small bold">{fmtDateTime(m.started_at)}</div><div className="tiny muted">{m.ended_at ? 'Encerrada' : 'Em andamento'} · {m.lines} falas transcritas</div></div>
              <button className="btn sm ghost" disabled={state.loading} onClick={() => run(() => api.post(`/ai/channels/${channel.id}/meeting-summary`, { session_id: m.id, post: !!community }))}>{m.summary ? 'Regerar' : 'Gerar ata'}</button>
              {m.summary && <button className="btn sm subtle" onClick={() => setState({ loading: false, error: null, data: { summary: m.summary } })}>Ver</button>}
            </div>
          ))}
        </div>
      )}

      {state.loading && <div className="row small muted"><Spinner size={16} /> Pensando…</div>}
      <AiError error={state.error} />
      {state.data && (
        <div className="card flat" style={{ padding: 14 }}>
          {state.data.summary && <Markdown text={state.data.summary} rich />}
          {state.data.digest && <Markdown text={state.data.digest} rich />}
          {state.data.answer && <>
            <Markdown text={state.data.answer} rich />
            {state.data.sources?.length > 0 && <div style={{ marginTop: 12 }}><div className="label" style={{ marginBottom: 6 }}>Fontes</div>
              {state.data.sources.map((s) => (
                <div key={s.id} className="small" style={{ padding: '6px 8px', borderRadius: 8, background: 'var(--bg-3)', marginBottom: 4, cursor: 'pointer' }}
                  onClick={() => nav(s.kind === 'msg' ? `${base}/${s.channel_id}?m=${s.id}` : `${base}/${s.channel_id}?post=${s.id}`)}>
                  <span className="muted">#{s.channel_name}</span> {s.excerpt}
                </div>
              ))}
            </div>}
          </>}
          {state.data.highlights && (state.data.highlights.length === 0 ? <div className="muted small">Nada de especial no período.</div> : state.data.highlights.map((h) => (
            <div key={h.message_id} style={{ padding: '8px 0', borderBottom: '1px solid var(--border)', cursor: 'pointer' }} onClick={() => nav(`${base}${community ? `/${channel.id}` : ''}?m=${h.message_id}`)}>
              <div className="row" style={{ gap: 6 }}><span className="badge accent">{h.category.replace('_', ' ')}</span><span className="tiny muted">{h.author} · {fmtDateTime(h.created_at)}</span></div>
              <div className="small" style={{ margin: '4px 0' }}>{h.content}</div>
              <div className="tiny muted">💡 {h.reason}</div>
            </div>
          )))}
          {state.data.message_count && <div className="tiny muted" style={{ marginTop: 10 }}>Baseado em {state.data.message_count} mensagens.</div>}
        </div>
      )}
    </div>
  );
}
