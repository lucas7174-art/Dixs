import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Reply, Pencil, Trash2, SmilePlus, Pin, Flag, MoreHorizontal, Paperclip, Send, X, FileText, Download, Hash, Copy, Bot, Sparkles } from 'lucide-react';
import { api } from '../lib/api.js';
import { getSocket, emitAck } from '../lib/socket.js';
import { useAuth, useData, useUi, useSocketEvent } from '../lib/store.jsx';
import { P, can } from '../lib/permissions.js';
import { fmtTime, fmtDay, fmtDateTime, fmtBytes } from '../lib/format.js';
import { Markdown } from '../lib/markdown.jsx';
import { Avatar, EmojiPicker, Modal, useMenu, Spinner } from './ui.jsx';
import { UserCard } from './UserCard.jsx';

const GROUP_MS = 7 * 60 * 1000;

export function ReportModal({ target, onClose }) {
  const { toast, toastError } = useUi();
  const [reason, setReason] = useState('spam');
  const [details, setDetails] = useState('');
  const submit = async () => {
    try { await api.post('/reports', { ...target, reason, details }); toast({ type: 'success', title: 'Denúncia enviada. Obrigado por ajudar a manter a comunidade segura.' }); onClose(); }
    catch (err) { toastError(err); }
  };
  return (
    <Modal title="Denunciar" subtitle="A denúncia é enviada à moderação da comunidade e à equipe Dixs." onClose={onClose}
      footer={<><button className="btn subtle" onClick={onClose}>Cancelar</button><button className="btn danger" onClick={submit}>Enviar denúncia</button></>}>
      <div className="field"><label>Motivo</label>
        <select className="select input" value={reason} onChange={(e) => setReason(e.target.value)}>
          {[['spam', 'Spam ou propaganda'], ['harassment', 'Assédio ou bullying'], ['hate', 'Discurso de ódio'], ['violence', 'Violência ou ameaça'], ['nsfw', 'Conteúdo sexual'], ['illegal', 'Conteúdo ilegal'], ['impersonation', 'Falsidade ideológica'], ['other', 'Outro']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <div className="field"><label>Detalhes (opcional)</label><textarea className="textarea" maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} /></div>
    </Modal>
  );
}

function Attachment({ a, onOpenImage }) {
  if (a.mime.startsWith('image/')) return <img className="attachment-img" src={a.url} alt={a.filename} loading="lazy" onClick={() => onOpenImage(a.url)} />;
  if (a.mime.startsWith('video/')) return <video className="attachment-video" src={a.url} controls preload="metadata" />;
  if (a.mime.startsWith('audio/')) return <audio src={a.url} controls preload="metadata" />;
  return (
    <div className="attachment-file">
      <FileText size={28} color="var(--accent-2)" />
      <div className="grow" style={{ minWidth: 0 }}><div className="ellipsis bold">{a.filename}</div><div className="tiny muted">{fmtBytes(a.size)}</div></div>
      <a className="icon-btn" href={a.url} download={a.filename} title="Baixar"><Download size={17} /></a>
    </div>
  );
}

function Message({ m, prev, me, perms, onReply, onEdit, editing, onCancelEdit, onSaveEdit, highlight, onOpenImage, onUserClick, channelId, communityMembers }) {
  const { toastError, confirm, toast } = useUi();
  const [picker, setPicker] = useState(null);
  const [report, setReport] = useState(false);
  const [menu, openMenu] = useMenu();
  const [draft, setDraft] = useState(m.content);
  const isMine = m.author?.id === me.id;
  const cont = prev && !prev.deleted && prev.author?.id === m.author?.id && m.created_at - prev.created_at < GROUP_MS && !m.reply_to && prev.type === m.type && m.type === 'default';
  const mentioned = m.mention_everyone || m.mentions.includes(me.id);
  const member = communityMembers?.get(m.author?.id);
  const name = member?.nickname || m.author?.display_name || 'Usuário removido';
  const roleColor = member?.color;

  useEffect(() => setDraft(m.content), [m.content, editing]);

  if (m.deleted) {
    return <div className="msg system" id={`m-${m.id}`}><div className="gutter" /><div className="body small">Mensagem excluída.</div></div>;
  }

  const react = async (emoji) => {
    const has = m.reactions.find((r) => r.emoji === emoji)?.users.includes(me.id);
    try { await api[has ? 'del' : 'put'](`/channels/${channelId}/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`); } catch (err) { toastError(err); }
  };
  const del = async () => {
    if (!(await confirm({ title: 'Excluir mensagem?', body: 'Esta ação não pode ser desfeita.', confirmLabel: 'Excluir', danger: true }))) return;
    try { await api.del(`/channels/${channelId}/messages/${m.id}`); } catch (err) { toastError(err); }
  };
  const pin = async () => {
    try { await api[m.pinned ? 'del' : 'put'](`/channels/${channelId}/pins/${m.id}`); toast({ type: 'success', title: m.pinned ? 'Mensagem desafixada.' : 'Mensagem fixada.' }); } catch (err) { toastError(err); }
  };
  const canPin = can(perms, P.PIN_MESSAGES) || can(perms, P.MANAGE_MESSAGES);
  const canDelete = isMine || can(perms, P.MANAGE_MESSAGES);
  const canReact = can(perms, P.ADD_REACTIONS);
  const isBot = m.author?.is_bot;

  if (m.type === 'system') {
    return <div className="msg system" id={`m-${m.id}`}><div className="gutter" /><div className="body small">{m.content} <span className="time">{fmtTime(m.created_at)}</span></div></div>;
  }

  return (
    <div id={`m-${m.id}`} className={`msg ${cont ? 'cont' : ''} ${mentioned ? 'mentioned' : ''} ${highlight ? 'highlight' : ''} ${m.pending ? 'pending' : ''}`}>
      <div className="gutter">
        {cont ? <div className="hover-time">{fmtTime(m.created_at)}</div> : (
          <div style={{ cursor: 'pointer' }} onClick={(e) => m.author && !m.author.is_webhook && onUserClick(m.author, e)}>
            {m.type === 'ai' ? <div className="avatar" style={{ width: 40, height: 40, background: 'var(--accent-soft)', color: 'var(--accent-2)' }}><Sparkles size={18} /></div> : <Avatar user={m.author} size={40} />}
          </div>
        )}
      </div>
      <div className="body">
        {m.reply_to && (
          <div className="reply-ref" onClick={() => document.getElementById(`m-${m.reply_to.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
            <Avatar user={m.reply_to.author} size={16} />
            <b style={{ color: 'var(--text-2)' }}>{m.reply_to.author?.display_name}</b>
            <span className="ellipsis">{m.reply_to.deleted ? <i>mensagem excluída</i> : m.reply_to.content || '📎 anexo'}</span>
          </div>
        )}
        {!cont && (
          <div className="head">
            <span className="author" style={{ color: roleColor || undefined }} onClick={(e) => m.author && !m.author.is_webhook && onUserClick(m.author, e)}>{name}</span>
            {isBot && <span className="badge accent"><Bot size={11} />{m.author.is_webhook ? 'WEBHOOK' : 'BOT'}</span>}
            {m.type === 'ai' && <span className="badge accent"><Sparkles size={11} />IA</span>}
            <span className="time" title={fmtDateTime(m.created_at)}>{fmtDay(m.created_at) === 'Hoje' ? `Hoje às ${fmtTime(m.created_at)}` : `${fmtDay(m.created_at)} ${fmtTime(m.created_at)}`}</span>
            {m.pinned && <Pin size={12} color="var(--warning)" />}
          </div>
        )}
        {editing ? (
          <div style={{ marginTop: 4 }}>
            <div className="composer"><div className="bar">
              <textarea autoFocus value={draft} rows={Math.min(8, draft.split('\n').length)} onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') onCancelEdit();
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSaveEdit(m, draft); }
                }} />
            </div></div>
            <div className="tiny muted" style={{ marginTop: 4 }}>Esc para <a href="#" onClick={(e) => { e.preventDefault(); onCancelEdit(); }}>cancelar</a> · Enter para <a href="#" onClick={(e) => { e.preventDefault(); onSaveEdit(m, draft); }}>salvar</a></div>
          </div>
        ) : (
          m.content && <div><Markdown text={m.content} me={me.username} rich={m.type === 'ai'} onMentionClick={(username, e) => {
            const u = [...(communityMembers?.values() || [])].find((x) => x.user.username.toLowerCase() === username.toLowerCase())?.user;
            if (u) onUserClick(u, e);
          }} />{m.edited_at && <span className="edited" title={fmtDateTime(m.edited_at)}> (editada)</span>}</div>
        )}
        {m.attachments.length > 0 && <div className="attachments">{m.attachments.map((a) => <Attachment key={a.id} a={a} onOpenImage={onOpenImage} />)}</div>}
        {m.reactions.length > 0 && (
          <div className="reactions">
            {m.reactions.map((r) => (
              <button key={r.emoji} className={`reaction ${r.users.includes(me.id) ? 'mine' : ''}`} onClick={() => canReact && react(r.emoji)} title={`${r.count} reação(ões)`}>
                <span>{r.emoji}</span><span className="count">{r.count}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {!m.pending && !editing && (
        <div className={`msg-tools ${picker || menu ? 'open' : ''}`}>
          {canReact && <button className="icon-btn sm" title="Reagir" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPicker({ x: r.left - 260, y: r.bottom + 4 }); }}><SmilePlus size={16} /></button>}
          {can(perms, P.SEND_MESSAGES) && <button className="icon-btn sm" title="Responder" onClick={() => onReply(m)}><Reply size={16} /></button>}
          {isMine && m.type === 'default' && <button className="icon-btn sm" title="Editar" onClick={() => onEdit(m)}><Pencil size={15} /></button>}
          <button className="icon-btn sm" title="Mais" onClick={(e) => openMenu(e, [
            can(perms, P.SEND_MESSAGES) && { label: 'Responder', icon: <Reply size={15} />, onClick: () => onReply(m) },
            canPin && { label: m.pinned ? 'Desafixar' : 'Fixar mensagem', icon: <Pin size={15} />, onClick: pin },
            { label: 'Copiar texto', icon: <Copy size={15} />, onClick: () => navigator.clipboard.writeText(m.content) },
            { label: 'Copiar link', icon: <Hash size={15} />, onClick: () => navigator.clipboard.writeText(`${location.origin}${location.pathname}?m=${m.id}`) },
            !isMine && '-',
            !isMine && { label: 'Denunciar mensagem', icon: <Flag size={15} />, danger: true, onClick: () => setReport(true) },
            canDelete && '-',
            canDelete && { label: 'Excluir', icon: <Trash2 size={15} />, danger: true, onClick: del },
          ])}><MoreHorizontal size={16} /></button>
        </div>
      )}
      {picker && <EmojiPicker x={picker.x} y={picker.y} onPick={react} onClose={() => setPicker(null)} />}
      {report && <ReportModal target={{ target_type: 'message', target_id: m.id, channel_id: channelId }} onClose={() => setReport(false)} />}
      {menu}
    </div>
  );
}

// ---------------------------------------------------------------------------
function Composer({ channel, perms, replyTo, onCancelReply, members, placeholder, onSent, onFailed }) {
  const { toastError } = useUi();
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [progress, setProgress] = useState(null);
  const [mention, setMention] = useState(null); // { query, start, index }
  const [picker, setPicker] = useState(null);
  const taRef = useRef(null);
  const fileRef = useRef(null);
  const lastTyping = useRef(0);
  const draftKey = `dixs-draft-${channel.id}`;

  useEffect(() => { setText(localStorage.getItem(draftKey) || ''); setFiles([]); }, [channel.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (replyTo) taRef.current?.focus(); }, [replyTo]);
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (ta) { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, window.innerHeight * 0.4)}px`; }
  }, [text]);

  const canSend = can(perms, P.SEND_MESSAGES);
  const canAttach = can(perms, P.ATTACH_FILES);
  const candidates = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    const list = (members || []).filter((m) => m.username.toLowerCase().startsWith(q) || m.display_name.toLowerCase().startsWith(q)).slice(0, 8);
    if (can(perms, P.MENTION_EVERYONE) && 'todos'.startsWith(q) && channel.community_id) list.push({ id: '__all', username: 'todos', display_name: 'Notificar todos' });
    return list;
  }, [mention, members, perms, channel.community_id]);

  const onChange = (e) => {
    const v = e.target.value;
    setText(v);
    localStorage.setItem(draftKey, v);
    const pos = e.target.selectionStart;
    const m = v.slice(0, pos).match(/(?:^|\s)@([\w.]{0,32})$/);
    setMention(m ? { query: m[1], start: pos - m[1].length - 1, index: 0 } : null);
    if (Date.now() - lastTyping.current > 3000 && v.trim()) { lastTyping.current = Date.now(); getSocket().emit('typing', { channel_id: channel.id }); }
  };

  const insertMention = (u) => {
    const before = text.slice(0, mention.start);
    const after = text.slice(taRef.current.selectionStart);
    const next = `${before}@${u.username} ${after}`;
    setText(next); setMention(null);
    setTimeout(() => { const p = before.length + u.username.length + 2; taRef.current.setSelectionRange(p, p); taRef.current.focus(); });
  };

  const send = async () => {
    const content = text.trim();
    if ((!content && !files.length) || progress !== null) return;
    try {
      if (files.length) {
        const form = new FormData();
        form.append('content', content);
        if (replyTo) form.append('reply_to_id', replyTo.id);
        files.forEach((f) => form.append('files', f));
        setProgress(0);
        await api.upload(`/channels/${channel.id}/messages`, form, setProgress);
      } else {
        setText(''); localStorage.removeItem(draftKey);
        onSent?.({ content, reply_to: replyTo });
        await api.post(`/channels/${channel.id}/messages`, { content, reply_to_id: replyTo?.id || null });
      }
      setText(''); setFiles([]); localStorage.removeItem(draftKey); onCancelReply();
    } catch (err) {
      if (!files.length) { setText(content); onFailed?.(); }
      toastError(err);
    } finally { setProgress(null); }
  };

  const onKeyDown = (e) => {
    if (mention && candidates.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMention({ ...mention, index: (mention.index + 1) % candidates.length }); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMention({ ...mention, index: (mention.index - 1 + candidates.length) % candidates.length }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insertMention(candidates[mention.index]); return; }
      if (e.key === 'Escape') { setMention(null); return; }
    }
    if (e.key === 'Escape' && replyTo) onCancelReply();
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  const addFiles = (list) => {
    if (!canAttach) return;
    setFiles((f) => [...f, ...Array.from(list)].slice(0, 10));
  };

  if (!canSend) {
    return <div className="composer-wrap"><div className="composer disabled"><div className="bar"><div style={{ padding: '8px 6px' }} className="muted">Você não tem permissão para enviar mensagens neste canal.</div></div></div></div>;
  }

  return (
    <div className="composer-wrap" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}>
      <div className="composer" style={{ position: 'relative' }}>
        {mention && candidates.length > 0 && (
          <div className="mention-popup">
            <div className="tiny muted" style={{ padding: '2px 8px 6px' }}>MEMBROS</div>
            {candidates.map((u, i) => (
              <div key={u.id} className={`opt ${i === mention.index ? 'sel' : ''}`} onMouseDown={(e) => { e.preventDefault(); insertMention(u); }}>
                {u.id === '__all' ? <div className="avatar" style={{ width: 24, height: 24, background: 'var(--warning)' }}>@</div> : <Avatar user={u} size={24} />}
                <b>{u.display_name}</b><span className="muted small">@{u.username}</span>
              </div>
            ))}
          </div>
        )}
        {replyTo && (
          <div className="reply-bar">
            <Reply size={14} /> Respondendo a <b>{replyTo.author?.display_name}</b>
            <span className="ellipsis muted grow">{replyTo.content}</span>
            <button className="icon-btn sm" onClick={onCancelReply}><X size={14} /></button>
          </div>
        )}
        {files.length > 0 && (
          <div className="files-bar">
            {files.map((f, i) => (
              <div className="file-chip" key={i}><FileText size={14} /><span className="ellipsis">{f.name}</span><span className="muted tiny">{fmtBytes(f.size)}</span>
                <button className="icon-btn sm" onClick={() => setFiles(files.filter((_, j) => j !== i))}><X size={13} /></button></div>
            ))}
            {progress !== null && <div className="row small muted"><Spinner size={14} /> Enviando {Math.round(progress * 100)}%</div>}
          </div>
        )}
        <div className="bar">
          {canAttach && <>
            <button className="icon-btn" title="Anexar arquivo" onClick={() => fileRef.current.click()}><Paperclip size={18} /></button>
            <input ref={fileRef} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          </>}
          <textarea ref={taRef} rows={1} value={text} placeholder={placeholder} onChange={onChange} onKeyDown={onKeyDown}
            onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }} maxLength={4000} />
          <button className="icon-btn" title="Emoji" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPicker({ x: r.right - 300, y: r.top - 250 }); }}><SmilePlus size={18} /></button>
          <button className="icon-btn" title="Enviar" disabled={!text.trim() && !files.length} onClick={send} style={{ color: text.trim() || files.length ? 'var(--accent-2)' : undefined }}><Send size={18} /></button>
        </div>
      </div>
      {picker && <EmojiPicker x={picker.x} y={picker.y} onPick={(e) => { setText((t) => t + e); taRef.current?.focus(); }} onClose={() => setPicker(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
/**
 * Full chat view for any channel (community text channel, DM, group DM, voice text chat).
 * `members`: array of { user, nickname, color } for mentions and name colors.
 */
export default function Chat({ channel, members = [], intro, placeholder }) {
  const { user: me } = useAuth();
  const { markRead } = useData();
  const { toastError } = useUi();
  const [params, setParams] = useSearchParams();
  const [messages, setMessages] = useState(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [typing, setTyping] = useState({});
  const [highlight, setHighlight] = useState(null);
  const [lightbox, setLightbox] = useState(null);
  const [card, setCard] = useState(null);
  const listRef = useRef(null);
  const stick = useRef(true);
  const perms = channel.perms;

  const memberMap = useMemo(() => new Map(members.map((m) => [m.user.id, m])), [members]);
  const mentionList = useMemo(() => members.map((m) => m.user).filter((u) => u.id !== me.id && !u.is_bot), [members, me.id]);

  // Load history (or a window around ?m=)
  useEffect(() => {
    let alive = true;
    setMessages(null); setHasMore(true); setReplyTo(null); setEditingId(null); setTyping({});
    const around = params.get('m');
    emitAck('channel:subscribe', { channel_id: channel.id });
    api.get(`/channels/${channel.id}/messages?limit=50${around ? `&around=${around}` : ''}`).then((rows) => {
      if (!alive) return;
      setMessages(rows);
      setHasMore(rows.length >= (around ? 25 : 50));
      if (around) {
        setHighlight(around);
        stick.current = false;
        setTimeout(() => document.getElementById(`m-${around}`)?.scrollIntoView({ block: 'center' }), 50);
        params.delete('m'); setParams(params, { replace: true });
      } else stick.current = true;
    }).catch((err) => { if (alive) { toastError(err); setMessages([]); } });
    markRead(channel.id);
    return () => { alive = false; };
  }, [channel.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-subscribe after reconnect
  useSocketEvent('connect', () => emitAck('channel:subscribe', { channel_id: channel.id }), [channel.id]);

  useLayoutEffect(() => {
    if (stick.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages]);

  useSocketEvent('message:new', (m) => {
    if (m.channel_id !== channel.id) return;
    setMessages((list) => {
      if (!list) return list;
      const withoutPending = list.filter((x) => !(x.pending && x.author?.id === m.author?.id && x.content === m.content));
      return withoutPending.some((x) => x.id === m.id) ? withoutPending : [...withoutPending, m];
    });
    setTyping((t) => { const n = { ...t }; delete n[m.author?.id]; return n; });
    if (!document.hidden) markRead(channel.id);
  }, [channel.id]);
  useSocketEvent('message:update', (m) => { if (m.channel_id === channel.id) setMessages((l) => l?.map((x) => (x.id === m.id ? m : x))); }, [channel.id]);
  useSocketEvent('message:delete', ({ id, channel_id }) => { if (channel_id === channel.id) setMessages((l) => l?.map((x) => (x.id === id ? { ...x, deleted: true, content: '', attachments: [], reactions: [] } : x))); }, [channel.id]);
  useSocketEvent('message:reactions', ({ id, channel_id, reactions }) => { if (channel_id === channel.id) setMessages((l) => l?.map((x) => (x.id === id ? { ...x, reactions } : x))); }, [channel.id]);
  useSocketEvent('typing', ({ channel_id, user }) => {
    if (channel_id !== channel.id || user.id === me.id) return;
    setTyping((t) => ({ ...t, [user.id]: { name: user.display_name, until: Date.now() + 5000 } }));
  }, [channel.id]);
  useEffect(() => {
    const t = setInterval(() => setTyping((x) => { const n = Object.fromEntries(Object.entries(x).filter(([, v]) => v.until > Date.now())); return Object.keys(n).length === Object.keys(x).length ? x : n; }), 1500);
    return () => clearInterval(t);
  }, []);

  const loadMore = useCallback(async () => {
    if (!messages?.length || loadingMore || !hasMore) return;
    setLoadingMore(true);
    const el = listRef.current;
    const prevHeight = el.scrollHeight;
    try {
      const older = await api.get(`/channels/${channel.id}/messages?before=${messages[0].created_at}&limit=50`);
      setHasMore(older.length === 50);
      setMessages((l) => [...older, ...l]);
      requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - prevHeight + el.scrollTop; });
    } finally { setLoadingMore(false); }
  }, [messages, loadingMore, hasMore, channel.id]);

  const onScroll = (e) => {
    const el = e.currentTarget;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 200) loadMore();
  };

  const saveEdit = async (m, content) => {
    if (!content.trim() || content === m.content) return setEditingId(null);
    try { await api.patch(`/channels/${channel.id}/messages/${m.id}`, { content }); setEditingId(null); } catch (err) { toastError(err); }
  };

  // Up arrow on empty composer → edit last own message
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'ArrowUp' || e.target.tagName !== 'TEXTAREA' || e.target.value) return;
      const last = [...(messages || [])].reverse().find((x) => x.author?.id === me.id && !x.deleted && x.type === 'default');
      if (last) { e.preventDefault(); setEditingId(last.id); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [messages, me.id]);

  const typingNames = Object.values(typing).map((t) => t.name);

  return (
    <>
      <div className="messages" ref={listRef} onScroll={onScroll}>
        <div className="spacer" />
        {messages === null ? <div className="center-fill"><Spinner size={24} /></div> : (
          <>
            {!hasMore && intro}
            {loadingMore && <div className="center-fill" style={{ padding: 10 }}><Spinner /></div>}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
              return (
                <Fragment key={m.id}>
                  {newDay && <div className="day-sep">{fmtDay(m.created_at)}</div>}
                  <Message m={m} prev={newDay ? null : prev} me={me} perms={perms} channelId={channel.id} communityMembers={memberMap}
                    onReply={setReplyTo} onEdit={(x) => setEditingId(x.id)} editing={editingId === m.id} onCancelEdit={() => setEditingId(null)} onSaveEdit={saveEdit}
                    highlight={highlight === m.id} onOpenImage={setLightbox} onUserClick={(u, e) => setCard({ user: u, x: e.clientX, y: e.clientY })} />
                </Fragment>
              );
            })}
          </>
        )}
      </div>
      <div className="typing">
        {typingNames.length > 0 && <><span className="dots"><span /><span /><span /></span><span><b>{typingNames.slice(0, 3).join(', ')}</b> {typingNames.length > 1 ? 'estão digitando…' : 'está digitando…'}</span></>}
      </div>
      <Composer channel={channel} perms={perms} replyTo={replyTo} onCancelReply={() => setReplyTo(null)} members={mentionList} placeholder={placeholder}
        onFailed={() => setMessages((l) => l?.filter((x) => !x.pending))}
        onSent={({ content, reply_to }) => {
          stick.current = true;
          setMessages((l) => [...(l || []), { id: `pending-${Date.now()}`, pending: true, type: 'default', content, author: me, reply_to: reply_to ? { id: reply_to.id, content: reply_to.content, author: reply_to.author } : null, mentions: [], attachments: [], reactions: [], created_at: Date.now() }]);
        }} />
      {lightbox && <div className="lightbox" onClick={() => setLightbox(null)}><img src={lightbox} alt="" /></div>}
      {card && <UserCard user={card.user} x={card.x} y={card.y} onClose={() => setCard(null)} member={memberMap.get(card.user.id)} />}
    </>
  );
}

// ---------------------------------------------------------------------------
export function PinsPanel({ channel, onJump }) {
  const [pins, setPins] = useState(null);
  const load = useCallback(() => api.get(`/channels/${channel.id}/pins`).then(setPins), [channel.id]);
  useEffect(() => { load(); }, [load]);
  useSocketEvent('message:update', (m) => { if (m.channel_id === channel.id) load(); }, [channel.id]);
  if (!pins) return <div className="center-fill"><Spinner /></div>;
  if (!pins.length) return <div className="empty"><div className="empty-icon"><Pin size={22} /></div><h3>Nenhuma mensagem fixada</h3>Fixe mensagens importantes para encontrá-las facilmente.</div>;
  return pins.map((m) => (
    <div key={m.id} className="card flat" style={{ padding: 12, marginBottom: 8, cursor: 'pointer' }} onClick={() => onJump(m.id)}>
      <div className="row" style={{ gap: 8, marginBottom: 6 }}><Avatar user={m.author} size={22} /><b className="small">{m.author?.display_name}</b><span className="tiny muted">{fmtDateTime(m.created_at)}</span></div>
      <Markdown text={m.content} className="small" />
    </div>
  ));
}

export function SearchPanel({ communityId, channelId, onJump }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const run = async (e) => {
    e?.preventDefault();
    if (q.trim().length < 2) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ q });
      const m = q.match(/(?:^|\s)de:@?([\w.]+)/);
      if (m) { qs.set('author', m[1]); qs.set('q', q.replace(m[0], '').trim() || m[1]); }
      if (communityId) qs.set('community_id', communityId); else if (channelId) qs.set('channel_id', channelId);
      setResults(await api.get(`/search/messages?${qs}`));
    } finally { setLoading(false); }
  };
  return (
    <>
      <form onSubmit={run} style={{ marginBottom: 12 }}>
        <input className="input sm" autoFocus placeholder="Buscar mensagens… (de:@usuario)" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      {loading && <div className="center-fill"><Spinner /></div>}
      {results && !loading && (results.length === 0 ? <div className="muted small">Nenhum resultado para “{q}”.</div> : results.map((m) => (
        <div key={m.id} className="card flat" style={{ padding: 12, marginBottom: 8, cursor: 'pointer' }} onClick={() => onJump(m)}>
          <div className="row" style={{ gap: 8, marginBottom: 6 }}><Avatar user={m.author} size={22} /><b className="small">{m.author?.display_name}</b>{m.channel_name && <span className="tiny muted">#{m.channel_name}</span>}<span className="tiny muted">{fmtDateTime(m.created_at)}</span></div>
          <Markdown text={m.content} className="small" />
        </div>
      )))}
    </>
  );
}
