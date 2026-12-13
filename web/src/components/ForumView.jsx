import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Heart, MessageSquare, Plus, Pin, Lock, ArrowLeft, Trash2, Sparkles, Flag, Search } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth, useUi, useSocketEvent } from '../lib/store.jsx';
import { P, can } from '../lib/permissions.js';
import { Avatar, Modal, Spinner, Empty, useMenu } from './ui.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { fmtRelative, fmtDateTime } from '../lib/format.js';
import { ReportModal } from './Chat.jsx';

export default function ForumView({ channel, openPost }) {
  const [params, setParams] = useSearchParams();
  const [posts, setPosts] = useState(null);
  const [sort, setSort] = useState('active');
  const [tag, setTag] = useState('');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const perms = channel.perms;
  const load = useCallback(() => {
    const qs = new URLSearchParams({ sort }); if (tag) qs.set('tag', tag); if (q) qs.set('q', q);
    api.get(`/channels/${channel.id}/posts?${qs}`).then(setPosts);
  }, [channel.id, sort, tag, q]);
  useEffect(() => { load(); }, [load]);
  useSocketEvent('forum:update', (e) => e.channel_id === channel.id && load(), [load]);

  const openId = openPost;
  const setOpen = (id) => { if (id) params.set('post', id); else params.delete('post'); setParams(params); };

  if (openId) return <PostDetail postId={openId} channel={channel} onBack={() => setOpen(null)} />;

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
      <div className="row between wrap" style={{ marginBottom: 16, gap: 10 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <div className="seg">{[['active', 'Ativos'], ['new', 'Recentes'], ['top', 'Mais curtidos']].map(([k, l]) => <button key={k} className={sort === k ? 'active' : ''} onClick={() => setSort(k)}>{l}</button>)}</div>
          {channel.forum_tags.length > 0 && <select className="input sm select" style={{ width: 'auto' }} value={tag} onChange={(e) => setTag(e.target.value)}><option value="">Todas as categorias</option>{channel.forum_tags.map((t) => <option key={t}>{t}</option>)}</select>}
          <div className="row" style={{ gap: 4 }}><Search size={15} className="muted" /><input className="input sm" style={{ width: 180 }} placeholder="Buscar publicações" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
        {can(perms, P.CREATE_POSTS) && can(perms, P.SEND_MESSAGES) && <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} />Nova publicação</button>}
      </div>
      {!posts ? <div className="center-fill"><Spinner /></div> : posts.length === 0 ? <Empty icon={<MessageSquare size={24} />} title="Nenhuma publicação ainda">Inicie a primeira discussão deste fórum.</Empty> : posts.map((p) => (
        <a key={p.id} className="post-card" onClick={() => setOpen(p.id)}>
          <div className="row" style={{ gap: 8, marginBottom: 4 }}>
            {p.pinned && <Pin size={14} color="var(--warning)" />}{p.locked && <Lock size={14} className="muted" />}
            {p.tag && <span className="badge accent">{p.tag}</span>}
          </div>
          <h3>{p.title}</h3>
          <div className="small text-2" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.content}</div>
          <div className="post-meta">
            <span className="row" style={{ gap: 6 }}><Avatar user={p.author} size={18} />{p.author?.display_name}</span>
            <span className="row" style={{ gap: 4, color: p.liked ? 'var(--danger)' : undefined }}><Heart size={14} fill={p.liked ? 'currentColor' : 'none'} />{p.likes}</span>
            <span className="row" style={{ gap: 4 }}><MessageSquare size={14} />{p.comment_count}</span>
            <span>{fmtRelative(p.last_activity_at)}</span>
          </div>
        </a>
      ))}
      {creating && <NewPostModal channel={channel} onClose={() => setCreating(false)} onCreated={(p) => { setCreating(false); setOpen(p.id); }} />}
    </div>
  );
}

function NewPostModal({ channel, onClose, onCreated }) {
  const { toastError } = useUi();
  const [form, setForm] = useState({ title: '', content: '', tag: channel.forum_tags[0] || null });
  const save = async () => { try { onCreated(await api.post(`/channels/${channel.id}/posts`, form)); } catch (err) { toastError(err); } };
  return (
    <Modal title="Nova publicação" size="wide" onClose={onClose} footer={<><button className="btn subtle" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={form.title.trim().length < 3 || !form.content.trim()} onClick={save}>Publicar</button></>}>
      <div className="field"><label>Título</label><input className="input" autoFocus maxLength={150} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
      {channel.forum_tags.length > 0 && <div className="field"><label>Categoria</label><div className="row wrap" style={{ gap: 6 }}>{channel.forum_tags.map((t) => <button key={t} className={`btn sm ${form.tag === t ? 'primary' : 'ghost'}`} onClick={() => setForm({ ...form, tag: t })}>{t}</button>)}</div></div>}
      <div className="field"><label>Conteúdo</label><textarea className="textarea" rows={8} maxLength={10000} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder="Descreva sua ideia, dúvida ou discussão. Suporta **negrito**, *itálico*, `código` e listas." /></div>
    </Modal>
  );
}

function PostDetail({ postId, channel, onBack }) {
  const { user } = useAuth();
  const { toastError, confirm } = useUi();
  const [post, setPost] = useState(null);
  const [comment, setComment] = useState('');
  const [summary, setSummary] = useState(null);
  const [report, setReport] = useState(false);
  const [menu, openMenu] = useMenu();
  const perms = channel.perms;
  const load = useCallback(() => api.get(`/posts/${postId}`).then(setPost).catch((e) => { toastError(e); onBack(); }), [postId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useSocketEvent('forum:comment', (e) => e.post_id === postId && load(), [postId]);
  if (!post) return <div className="center-fill"><Spinner /></div>;
  const mod = can(perms, P.MANAGE_MESSAGES);

  const like = async () => { try { const r = await api[post.liked ? 'del' : 'put'](`/posts/${post.id}/like`); setPost({ ...post, liked: r.liked, likes: r.likes }); } catch (err) { toastError(err); } };
  const send = async () => { if (!comment.trim()) return; try { await api.post(`/posts/${post.id}/comments`, { content: comment }); setComment(''); load(); } catch (err) { toastError(err); } };
  const patch = async (b) => { try { await api.patch(`/posts/${post.id}`, b); load(); } catch (err) { toastError(err); } };
  const summarize = async () => { setSummary({ loading: true }); try { setSummary(await api.post(`/ai/posts/${post.id}/summarize`)); } catch (err) { setSummary({ error: err }); } };

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '16px 24px 40px' }}>
      <button className="btn subtle sm" onClick={onBack}><ArrowLeft size={15} />Voltar ao fórum</button>
      <div style={{ maxWidth: 820, marginTop: 14 }}>
        <div className="row" style={{ gap: 8, marginBottom: 8 }}>{post.pinned && <span className="badge warning"><Pin size={11} />Fixado</span>}{post.locked && <span className="badge"><Lock size={11} />Trancado</span>}{post.tag && <span className="badge accent">{post.tag}</span>}</div>
        <h1 style={{ margin: '0 0 10px', fontSize: 26, letterSpacing: '-.02em' }}>{post.title}</h1>
        <div className="row" style={{ gap: 10, marginBottom: 16 }}>
          <Avatar user={post.author} size={32} />
          <div><div className="bold small">{post.author?.display_name}</div><div className="tiny muted">{fmtDateTime(post.created_at)}{post.edited_at && ' · editado'}</div></div>
          <div className="grow" />
          <button className="btn ghost sm" onClick={like} style={{ color: post.liked ? 'var(--danger)' : undefined }}><Heart size={15} fill={post.liked ? 'currentColor' : 'none'} />{post.likes}</button>
          {can(perms, P.USE_AI) && <button className="btn ghost sm" onClick={summarize}><Sparkles size={15} />Resumir</button>}
          <button className="btn ghost sm" onClick={(e) => openMenu(e, [
            mod && { label: post.pinned ? 'Desafixar' : 'Fixar', onClick: () => patch({ pinned: !post.pinned }) },
            mod && { label: post.locked ? 'Destrancar' : 'Trancar discussão', onClick: () => patch({ locked: !post.locked }) },
            post.author?.id !== user.id && { label: 'Denunciar', icon: <Flag size={15} />, danger: true, onClick: () => setReport(true) },
            (mod || post.author?.id === user.id) && { label: 'Excluir publicação', icon: <Trash2 size={15} />, danger: true, onClick: async () => { if (await confirm({ title: 'Excluir publicação?', danger: true, confirmLabel: 'Excluir' })) { await api.del(`/posts/${post.id}`); onBack(); } } },
          ])}>•••</button>
        </div>
        {summary && <div className="card flat" style={{ marginBottom: 16, borderColor: 'var(--accent)' }}>
          <div className="row" style={{ gap: 6, marginBottom: 6 }}><Sparkles size={15} color="var(--accent-2)" /><b className="small">Resumo da discussão (IA)</b></div>
          {summary.loading ? <Spinner /> : summary.error ? <div className="small error-text">{summary.error.message}</div> : <Markdown text={summary.summary} rich className="small" />}
        </div>}
        <div className="card flat"><Markdown text={post.content} /></div>
        <h3 style={{ margin: '28px 0 10px', fontSize: 15 }}>{post.comments.length} comentário(s)</h3>
        {post.comments.map((c) => (
          <div key={c.id} className="row" style={{ alignItems: 'flex-start', gap: 12, padding: '12px 0', borderBottom: '1px solid var(--border)' }}>
            <Avatar user={c.author} size={32} />
            <div className="grow"><div className="row" style={{ gap: 8 }}><b className="small">{c.author?.display_name}</b><span className="tiny muted">{fmtRelative(c.created_at)}</span></div><Markdown text={c.content} /></div>
            {(mod || c.author?.id === user.id) && <button className="icon-btn sm" title="Excluir" onClick={async () => { await api.del(`/posts/${post.id}/comments/${c.id}`); load(); }}><Trash2 size={14} /></button>}
          </div>
        ))}
        {(!post.locked || mod) && can(perms, P.SEND_MESSAGES) ? (
          <div className="composer" style={{ marginTop: 16 }}><div className="bar">
            <textarea rows={2} placeholder="Escreva um comentário…" value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }} />
            <button className="btn primary sm" disabled={!comment.trim()} onClick={send}>Comentar</button>
          </div></div>
        ) : <div className="small muted" style={{ marginTop: 16 }}>{post.locked ? 'Esta discussão está trancada.' : 'Você não pode comentar aqui.'}</div>}
      </div>
      {menu}
      {report && <ReportModal target={{ target_type: 'forum_post', target_id: post.id }} onClose={() => setReport(false)} />}
    </div>
  );
}
