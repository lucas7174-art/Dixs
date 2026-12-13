import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { User, KeyRound, Lock, Bell, Palette, Code2, Ban, CreditCard, LogOut, Copy, Trash2, Bot, Monitor } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth, useUi } from '../lib/store.jsx';
import { Avatar, Spinner, Switch, Modal } from '../components/ui.jsx';
import { fmtDateTime, fmtRelative } from '../lib/format.js';
import { MobileNavButton } from './AppShell.jsx';

const TABS = [
  ['profile', 'Perfil', User], ['account', 'Conta e segurança', KeyRound], ['privacy', 'Privacidade', Lock], ['notifications', 'Notificações', Bell],
  ['appearance', 'Aparência', Palette], ['blocked', 'Usuários bloqueados', Ban], ['developer', 'Desenvolvedor', Code2],
];

export default function Settings() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'profile';
  const nav = useNavigate();
  const { logout } = useAuth();
  const { confirm } = useUi();
  const Body = { profile: ProfileTab, account: AccountTab, privacy: PrivacyTab, notifications: NotificationsTab, appearance: AppearanceTab, blocked: BlockedTab, developer: DeveloperTab }[tab] || ProfileTab;
  return (
    <div className="settings">
      <nav className="settings-nav">
        <div className="row" style={{ padding: '0 6px' }}><MobileNavButton /></div>
        <div className="group-title">Configurações do usuário</div>
        {TABS.map(([k, l, I]) => <button key={k} className={`nav-item ${tab === k ? 'active' : ''}`} onClick={() => setParams({ tab: k })}><I size={16} />{l}</button>)}
        <div className="group-title">Assinatura</div>
        <button className="nav-item" onClick={() => nav('/app/billing')}><CreditCard size={16} />Planos e assinatura</button>
        <div className="group-title" />
        <button className="nav-item" style={{ color: 'var(--danger)' }} onClick={async () => { if (await confirm({ title: 'Sair da conta?', confirmLabel: 'Sair' })) { await logout(); nav('/login'); } }}><LogOut size={16} />Sair</button>
      </nav>
      <div className="settings-body"><div className="inner"><Body /></div></div>
    </div>
  );
}

function ProfileTab() {
  const { user, setMe } = useAuth();
  const { toast, toastError } = useUi();
  const [f, setF] = useState({ display_name: user.display_name, username: user.username, bio: user.bio || '', custom_status: user.custom_status || '', banner_color: user.banner_color || '#7c6cff' });
  const [busy, setBusy] = useState(false);
  const fileRef = useRef();
  const dirty = f.display_name !== user.display_name || f.username !== user.username || f.bio !== (user.bio || '') || f.custom_status !== (user.custom_status || '') || f.banner_color !== (user.banner_color || '#7c6cff');
  const save = async () => { setBusy(true); try { setMe(await api.patch('/users/me', f)); toast({ type: 'success', title: 'Perfil atualizado' }); } catch (e) { toastError(e); } finally { setBusy(false); } };
  const upload = async (file) => {
    if (!file) return;
    const fd = new FormData(); fd.append('file', file);
    try { setMe(await api.upload('/users/me/avatar', fd)); toast({ type: 'success', title: 'Foto atualizada' }); } catch (e) { toastError(e); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <h1>Perfil</h1>
      <p className="lead">Como as outras pessoas veem você no Dixs.</p>
      <div className="card" style={{ padding: 0, overflow: 'hidden', marginBottom: 24 }}>
        <div style={{ height: 90, background: f.banner_color }} />
        <div className="row" style={{ padding: '0 20px 18px', alignItems: 'flex-end', marginTop: -36, gap: 16 }}>
          <div style={{ border: '5px solid var(--bg-2)', borderRadius: '50%' }}><Avatar user={user} size={78} /></div>
          <div className="grow" style={{ paddingBottom: 6 }}><div className="bold" style={{ fontSize: 18 }}>{f.display_name}</div><div className="small muted">@{f.username}</div></div>
          <div className="row" style={{ paddingBottom: 6 }}>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => upload(e.target.files[0])} />
            <button className="btn sm primary" onClick={() => fileRef.current.click()}>Alterar foto</button>
            {user.avatar_url && <button className="btn sm ghost" onClick={async () => setMe(await api.del('/users/me/avatar'))}>Remover</button>}
          </div>
        </div>
      </div>
      <div className="grid-2">
        <div className="field"><label>Nome de exibição</label><input className="input" maxLength={40} value={f.display_name} onChange={set('display_name')} /></div>
        <div className="field"><label>Nome de usuário</label><input className="input" maxLength={32} value={f.username} onChange={set('username')} /><span className="hint">Único. Letras, números, _ e .</span></div>
      </div>
      <div className="field"><label>Status personalizado</label><input className="input" maxLength={80} value={f.custom_status} onChange={set('custom_status')} placeholder="Ex.: Focado no projeto 🚀" /></div>
      <div className="field"><label>Biografia</label><textarea className="textarea" maxLength={500} value={f.bio} onChange={set('bio')} placeholder="Conte um pouco sobre você" /><span className="hint">{f.bio.length}/500</span></div>
      <div className="field"><label>Cor do banner</label><input type="color" value={f.banner_color} onChange={set('banner_color')} style={{ width: 60, height: 34, border: 0, background: 'none' }} /></div>
      <button className="btn primary" disabled={!dirty || busy} onClick={save}>Salvar alterações</button>
    </>
  );
}

function AccountTab() {
  const { user, setMe, logout } = useAuth();
  const { toast, toastError, confirm } = useUi();
  const nav = useNavigate();
  const [pw, setPw] = useState({ current_password: '', new_password: '' });
  const [em, setEm] = useState({ email: '', password: '' });
  const [sessions, setSessions] = useState(null);
  const [del, setDel] = useState(false);
  const loadSessions = () => api.get('/auth/sessions').then(setSessions);
  useEffect(() => { loadSessions(); }, []);
  const changePw = async () => { try { await api.post('/auth/change-password', pw); setPw({ current_password: '', new_password: '' }); toast({ type: 'success', title: 'Senha alterada', body: 'As outras sessões foram encerradas.' }); loadSessions(); } catch (e) { toastError(e); } };
  const changeEmail = async () => { try { setMe(await api.post('/auth/change-email', em)); setEm({ email: '', password: '' }); toast({ type: 'success', title: 'E-mail alterado', body: 'Enviamos um link de confirmação para o novo endereço.' }); } catch (e) { toastError(e); } };
  return (
    <>
      <h1>Conta e segurança</h1>
      <p className="lead">E-mail, senha, sessões ativas e exclusão de conta.</p>
      <div className="card flat" style={{ marginBottom: 20 }}>
        <div className="row between"><div><div className="small muted">E-mail</div><div className="bold">{user.email}</div></div>{user.email_verified ? <span className="badge success">Verificado</span> : !user.must_verify ? <span className="badge">Não verificado</span> : <button className="btn sm ghost" onClick={() => api.post('/auth/resend-verification').then(() => toast({ type: 'success', title: 'Link reenviado' })).catch(toastError)}>Reenviar verificação</button>}</div>
      </div>
      <div className="section-title">Alterar e-mail</div>
      <div className="grid-2">
        <div className="field"><label>Novo e-mail</label><input className="input" type="email" value={em.email} onChange={(e) => setEm({ ...em, email: e.target.value })} /></div>
        <div className="field"><label>Senha atual</label><input className="input" type="password" value={em.password} onChange={(e) => setEm({ ...em, password: e.target.value })} /></div>
      </div>
      <button className="btn" disabled={!em.email || !em.password} onClick={changeEmail}>Alterar e-mail</button>
      <div className="section-title">Alterar senha</div>
      <div className="grid-2">
        <div className="field"><label>Senha atual</label><input className="input" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></div>
        <div className="field"><label>Nova senha</label><input className="input" type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /><span className="hint">Mínimo de 8 caracteres.</span></div>
      </div>
      <button className="btn" disabled={!pw.current_password || pw.new_password.length < 8} onClick={changePw}>Alterar senha</button>
      <div className="section-title row between">Sessões ativas<button className="btn sm ghost" onClick={async () => { if (await confirm({ title: 'Encerrar todas as sessões?', body: 'Você será desconectado de todos os dispositivos, inclusive este.', danger: true, confirmLabel: 'Encerrar todas' })) { await api.post('/auth/logout-all'); await logout(); nav('/login'); } }}>Encerrar todas</button></div>
      {!sessions ? <Spinner /> : <div className="table-wrap"><table className="table"><thead><tr><th>Dispositivo</th><th>IP</th><th>Início</th><th /></tr></thead><tbody>
        {sessions.map((s) => <tr key={s.id}><td><div className="row" style={{ gap: 8 }}><Monitor size={15} className="muted" /><span className="small" title={s.user_agent}>{(s.user_agent || 'Desconhecido').slice(0, 60)}</span>{s.current && <span className="badge success">Esta sessão</span>}</div></td><td className="small muted">{s.ip || '—'}</td><td className="small muted">{fmtRelative(s.created_at)}</td>
          <td>{!s.current && <button className="btn sm danger-ghost" onClick={() => api.del(`/auth/sessions/${s.id}`).then(loadSessions)}>Encerrar</button>}</td></tr>)}
      </tbody></table></div>}
      <div className="section-title" style={{ color: 'var(--danger)' }}>Zona de perigo</div>
      <div className="card flat row between" style={{ borderColor: 'rgba(255,92,92,.3)' }}>
        <div><div className="bold">Excluir conta</div><div className="small muted">Remove permanentemente sua conta e dados pessoais. Transfira ou exclua suas comunidades antes.</div></div>
        <button className="btn danger" onClick={() => setDel(true)}>Excluir conta</button>
      </div>
      {del && <DeleteAccountModal onClose={() => setDel(false)} />}
    </>
  );
}

function DeleteAccountModal({ onClose }) {
  const { refresh } = useAuth();
  const { toastError } = useUi();
  const [pw, setPw] = useState('');
  const go = async () => { try { await api.del('/users/me', { password: pw }); await refresh(); window.location.href = '/'; } catch (e) { toastError(e); } };
  return (
    <Modal title="Excluir conta" subtitle="Esta ação não pode ser desfeita." onClose={onClose} footer={<><button className="btn subtle" onClick={onClose}>Cancelar</button><button className="btn danger" disabled={!pw} onClick={go}>Excluir permanentemente</button></>}>
      <div className="field"><label>Confirme sua senha</label><input className="input" type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} /></div>
    </Modal>
  );
}

function usePatchMe() {
  const { setMe } = useAuth();
  const { toastError } = useUi();
  return (body) => api.patch('/users/me', body).then(setMe).catch(toastError);
}

function PrivacyTab() {
  const { user } = useAuth();
  const patch = usePatchMe();
  return (
    <>
      <h1>Privacidade</h1>
      <p className="lead">Controle quem pode falar com você e o que os outros veem.</p>
      <div className="check-row"><div><div className="t">Quem pode enviar mensagens privadas</div><div className="d">Membros de comunidades em comum e amigos, conforme sua escolha.</div></div>
        <select className="input select" style={{ width: 200 }} value={user.privacy.dms} onChange={(e) => patch({ privacy: { dms: e.target.value } })}><option value="everyone">Todos</option><option value="friends">Apenas amigos</option><option value="none">Ninguém</option></select></div>
      <div className="check-row"><div><div className="t">Quem pode enviar pedidos de amizade</div></div>
        <select className="input select" style={{ width: 200 }} value={user.privacy.friend_requests} onChange={(e) => patch({ privacy: { friend_requests: e.target.value } })}><option value="everyone">Todos</option><option value="none">Ninguém</option></select></div>
      <div className="check-row"><div><div className="t">Mostrar quando estou online</div><div className="d">Quando desativado, você aparece como offline para os outros.</div></div><Switch checked={user.privacy.show_online} onChange={(v) => patch({ privacy: { show_online: v } })} /></div>
      <div className="check-row"><div><div className="t">Status</div><div className="d">Seu status de presença atual.</div></div>
        <select className="input select" style={{ width: 200 }} value={user.chosen_status} onChange={(e) => patch({ status: e.target.value })}><option value="online">Online</option><option value="idle">Ausente</option><option value="dnd">Ocupado (não perturbe)</option><option value="invisible">Invisível</option></select></div>
      <div className="alert info" style={{ marginTop: 20 }}>A IA do Dixs só acessa mensagens de canais que você tem permissão de ver, e somente quando alguém aciona o assistente. Conversas privadas nunca são lidas por administradores de comunidades.</div>
    </>
  );
}

const NOTIFY_ITEMS = [
  ['mentions', 'Menções', 'Quando alguém menciona você ou responde à sua mensagem.'], ['dms', 'Mensagens privadas e chamadas', 'Novas mensagens diretas e convites para chamadas.'],
  ['invites', 'Convites', 'Convites para comunidades.'], ['events', 'Eventos', 'Novos eventos e lembretes antes de começar.'], ['friends', 'Amizades', 'Pedidos e aceites de amizade.'],
  ['community', 'Comunidade', 'Solicitações de entrada, aprovações e denúncias (para moderadores).'], ['sound', 'Som', 'Tocar um som ao receber notificações.'],
];

function NotificationsTab() {
  const { user } = useAuth();
  const patch = usePatchMe();
  const prefs = { mentions: true, dms: true, invites: true, events: true, friends: true, community: true, sound: true, desktop: false, ...user.notify_prefs };
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const toggleDesktop = async (v) => {
    if (v && perm !== 'granted' && typeof Notification !== 'undefined') { const p = await Notification.requestPermission(); setPerm(p); if (p !== 'granted') return; }
    patch({ notify_prefs: { desktop: v } });
  };
  return (
    <>
      <h1>Notificações</h1>
      <p className="lead">Escolha o que merece sua atenção. O nível por comunidade é ajustado no menu de cada comunidade.</p>
      {NOTIFY_ITEMS.map(([k, t, d]) => <div key={k} className="check-row"><div><div className="t">{t}</div><div className="d">{d}</div></div><Switch checked={prefs[k]} onChange={(v) => patch({ notify_prefs: { [k]: v } })} /></div>)}
      <div className="check-row"><div><div className="t">Notificações na área de trabalho</div><div className="d">{perm === 'unsupported' ? 'Não suportado neste navegador.' : perm === 'denied' ? 'Bloqueadas pelo navegador — libere nas configurações do site.' : 'Mostra alertas do sistema quando o Dixs está em segundo plano.'}</div></div><Switch checked={prefs.desktop && perm === 'granted'} disabled={perm === 'unsupported' || perm === 'denied'} onChange={toggleDesktop} /></div>
    </>
  );
}

function AppearanceTab() {
  const { user } = useAuth();
  const patch = usePatchMe();
  const setTheme = (t) => { localStorage.setItem('dixs-theme', t); patch({ theme: t }); };
  return (
    <>
      <h1>Aparência</h1>
      <p className="lead">Escolha o tema da interface.</p>
      <div className="grid-2">
        {[['dark', 'Escuro', '#0e0e11', '#1a1a1f'], ['light', 'Claro', '#f4f4f7', '#ffffff']].map(([k, l, a, b]) => (
          <button key={k} className="card" onClick={() => setTheme(k)} style={{ cursor: 'pointer', textAlign: 'left', borderColor: user.theme === k ? 'var(--accent)' : undefined, boxShadow: user.theme === k ? '0 0 0 1px var(--accent)' : undefined }}>
            <div style={{ height: 90, borderRadius: 10, background: a, display: 'flex', gap: 6, padding: 8, border: '1px solid var(--border)' }}><div style={{ width: 18, background: b, borderRadius: 6 }} /><div style={{ width: 50, background: b, borderRadius: 6 }} /><div style={{ flex: 1, background: b, borderRadius: 6 }} /></div>
            <div className="bold" style={{ marginTop: 10 }}>{l}</div>
          </button>
        ))}
      </div>
    </>
  );
}

function BlockedTab() {
  const [list, setList] = useState(null);
  const load = () => api.get('/users/me/relationships').then((r) => setList(r.blocked));
  useEffect(() => { load(); }, []);
  return (
    <>
      <h1>Usuários bloqueados</h1>
      <p className="lead">Pessoas bloqueadas não podem enviar mensagens privadas nem pedidos de amizade para você.</p>
      {!list ? <Spinner /> : list.length === 0 ? <div className="muted">Você não bloqueou ninguém.</div> : list.map((u) => (
        <div key={u.id} className="friend-row"><Avatar user={u} size={34} /><div className="grow"><div className="bold">{u.display_name}</div><div className="small muted">@{u.username}</div></div><button className="btn sm ghost" onClick={() => api.del(`/users/me/blocks/${u.id}`).then(load)}>Desbloquear</button></div>
      ))}
    </>
  );
}

function SecretReveal({ label, value, onClose }) {
  const { toast } = useUi();
  return (
    <Modal title={label} subtitle="Copie agora — por segurança, ele não será exibido novamente." onClose={onClose} footer={<button className="btn primary" onClick={onClose}>Concluído</button>}>
      <code className="code">{value}</code>
      <button className="btn sm ghost" style={{ marginTop: 10 }} onClick={() => { navigator.clipboard.writeText(value); toast({ title: 'Copiado' }); }}><Copy size={14} />Copiar</button>
    </Modal>
  );
}

function DeveloperTab() {
  const { toastError, confirm } = useUi();
  const [tokens, setTokens] = useState(null);
  const [bots, setBots] = useState(null);
  const [name, setName] = useState('');
  const [bot, setBot] = useState({ name: '', username: '' });
  const [secret, setSecret] = useState(null);
  const load = () => { api.get('/users/me/api-tokens').then(setTokens); api.get('/users/me/bots').then(setBots); };
  useEffect(() => { load(); }, []);
  const origin = window.location.origin;
  return (
    <>
      <h1>Desenvolvedor</h1>
      <p className="lead">Use a API REST do Dixs com tokens pessoais, ou crie bots que participam das suas comunidades.</p>
      <div className="card flat small" style={{ marginBottom: 20 }}>
        <div className="bold" style={{ marginBottom: 6 }}>Como autenticar</div>
        <code className="code">curl -H "Authorization: Bearer dxp_…" {origin}/api/auth/me</code>
        <div className="muted" style={{ marginTop: 8 }}>Bots usam <code>Authorization: Bot dxb_…</code> e podem se conectar ao tempo real via Socket.IO com <code>auth: {'{ token }'}</code>. Adicione bots às comunidades em Administração → Integrações.</div>
      </div>
      <div className="section-title">Tokens de API pessoais</div>
      <div className="row" style={{ marginBottom: 12 }}><input className="input" placeholder="Nome do token (ex.: script de backup)" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn primary" disabled={!name.trim()} onClick={async () => { try { const r = await api.post('/users/me/api-tokens', { name }); setName(''); setSecret({ label: 'Token criado', value: r.token }); load(); } catch (e) { toastError(e); } }}>Criar</button></div>
      {tokens?.map((t) => <div key={t.id} className="friend-row"><KeyRound size={16} className="muted" /><div className="grow"><div className="bold">{t.name}</div><div className="tiny muted">Criado {fmtDateTime(t.created_at)} · {t.last_used_at ? `usado ${fmtRelative(t.last_used_at)}` : 'nunca usado'}</div></div><button className="icon-btn danger" title="Revogar" onClick={async () => { if (await confirm({ title: 'Revogar token?', danger: true, confirmLabel: 'Revogar' })) api.del(`/users/me/api-tokens/${t.id}`).then(load); }}><Trash2 size={16} /></button></div>)}
      <div className="section-title">Bots</div>
      <div className="row" style={{ marginBottom: 12 }}>
        <input className="input" placeholder="Nome do bot" value={bot.name} onChange={(e) => setBot({ ...bot, name: e.target.value })} />
        <input className="input" placeholder="usuario_do_bot" value={bot.username} onChange={(e) => setBot({ ...bot, username: e.target.value })} />
        <button className="btn primary" disabled={bot.name.length < 2 || bot.username.length < 3} onClick={async () => { try { const r = await api.post('/users/me/bots', bot); setBot({ name: '', username: '' }); setSecret({ label: `Token do bot ${r.bot.display_name}`, value: r.token }); load(); } catch (e) { toastError(e); } }}>Criar bot</button>
      </div>
      {bots?.map((b) => <div key={b.id} className="friend-row"><Avatar user={b} size={32} /><div className="grow"><div className="bold row" style={{ gap: 6 }}>{b.display_name}<span className="badge accent"><Bot size={11} />BOT</span></div><div className="tiny muted">@{b.username} · ID {b.id}</div></div>
        <button className="btn sm ghost" onClick={async () => { if (await confirm({ title: 'Gerar novo token?', body: 'O token atual deixará de funcionar.', confirmLabel: 'Gerar' })) { const r = await api.post(`/users/me/bots/${b.id}/token`); setSecret({ label: 'Novo token do bot', value: r.token }); } }}>Novo token</button>
        <button className="icon-btn danger" title="Excluir bot" onClick={async () => { if (await confirm({ title: `Excluir ${b.display_name}?`, danger: true, confirmLabel: 'Excluir' })) api.del(`/users/me/bots/${b.id}`).then(load).catch(toastError); }}><Trash2 size={16} /></button></div>)}
      {secret && <SecretReveal {...secret} onClose={() => setSecret(null)} />}
    </>
  );
}
