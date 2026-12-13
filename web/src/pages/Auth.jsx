import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MessagesSquare, ShieldCheck, Sparkles, Video, CheckCircle2, MailCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/store.jsx';
import { Logo, Spinner } from '../components/ui.jsx';

const safeNext = (n) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/app');

function AuthLayout({ children }) {
  return (
    <div className="auth-page">
      <aside className="auth-side">
        <Logo />
        <div>
          <h2>Sua comunidade, do seu jeito.</h2>
          <p style={{ color: '#a8a8b3', maxWidth: 420, lineHeight: 1.6 }}>Canais, voz, vídeo, fórum, eventos e um assistente de IA — tudo em um só lugar, com permissões de verdade.</p>
          <div className="col" style={{ marginTop: 28, gap: 14, color: '#c7c7d1' }}>
            <div className="row"><MessagesSquare size={18} color="#a99eff" />Mensagens em tempo real e conversas privadas</div>
            <div className="row"><Video size={18} color="#a99eff" />Salas de voz, vídeo e compartilhamento de tela</div>
            <div className="row"><Sparkles size={18} color="#a99eff" />Resumos e respostas com IA, respeitando permissões</div>
            <div className="row"><ShieldCheck size={18} color="#a99eff" />Cargos, moderação e privacidade por padrão</div>
          </div>
        </div>
        <div className="small" style={{ color: '#6c6c78' }}>© {new Date().getFullYear()} Dixs</div>
      </aside>
      <main className="auth-main"><div className="auth-card">{children}</div></main>
    </div>
  );
}

export function Login() {
  const { setMe } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [f, setF] = useState({ login: '', password: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api.post('/auth/login', f); setMe(r); nav(safeNext(params.get('next')), { replace: true }); }
    catch (ex) { setErr(ex.message); setBusy(false); }
  };
  return (
    <AuthLayout>
      <div className="mobile-only" style={{ marginBottom: 24 }}><Logo /></div>
      <h1>Bem-vindo(a) de volta</h1>
      <p className="sub">Entre na sua conta para continuar.</p>
      {err && <div className="alert error">{err}</div>}
      <form onSubmit={submit}>
        <div className="field"><label>E-mail ou nome de usuário</label><input className="input" autoFocus autoComplete="username" value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} /></div>
        <div className="field"><label className="row between">Senha<Link to="/forgot-password" className="small" style={{ textTransform: 'none', letterSpacing: 0 }}>Esqueceu a senha?</Link></label><input className="input" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></div>
        <button className="btn primary lg block" disabled={busy || !f.login || !f.password}>{busy ? <Spinner size={16} /> : 'Entrar'}</button>
      </form>
      <p className="small muted" style={{ marginTop: 20 }}>Ainda não tem conta? <Link to={`/register${params.get('next') ? `?next=${encodeURIComponent(params.get('next'))}` : ''}`}>Cadastre-se grátis</Link></p>
    </AuthLayout>
  );
}

export function Register() {
  const { setMe } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [f, setF] = useState({ email: '', username: '', display_name: '', password: '' });
  const [accept, setAccept] = useState(false);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);
  useEffect(() => { api.get('/config').then((c) => setOpen(c.registration_open !== false)).catch(() => {}); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api.post('/auth/register', { ...f, display_name: f.display_name || undefined }); setMe(r); nav(safeNext(params.get('next')), { replace: true }); }
    catch (ex) { setErr(ex.data?.details ? `${ex.message} ${Object.values(ex.data.details).join(' ')}` : ex.message); setBusy(false); }
  };
  const userOk = /^[a-zA-Z0-9_.]{3,32}$/.test(f.username);
  return (
    <AuthLayout>
      <div className="mobile-only" style={{ marginBottom: 24 }}><Logo /></div>
      <h1>Crie sua conta</h1>
      <p className="sub">Grátis para sempre no plano Free. Sem cartão de crédito.</p>
      {!open && <div className="alert warning">Novos cadastros estão temporariamente fechados.</div>}
      {err && <div className="alert error">{err}</div>}
      <form onSubmit={submit}>
        <div className="field"><label>E-mail</label><input className="input" type="email" autoFocus autoComplete="email" value={f.email} onChange={set('email')} /></div>
        <div className="grid-2">
          <div className="field"><label>Nome de usuário</label><input className="input" autoComplete="username" value={f.username} onChange={set('username')} placeholder="ex.: ana.silva" />{f.username && !userOk && <span className="hint error-text">3–32 caracteres: letras, números, _ e .</span>}</div>
          <div className="field"><label>Nome de exibição</label><input className="input" value={f.display_name} onChange={set('display_name')} placeholder="Opcional" /></div>
        </div>
        <div className="field"><label>Senha</label><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={set('password')} /><PasswordMeter value={f.password} /></div>
        <label className="row small text-2" style={{ marginBottom: 16, alignItems: 'flex-start', cursor: 'pointer' }}>
          <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} style={{ marginTop: 2 }} />
          <span>Concordo em usar o Dixs de forma responsável e com a política de privacidade: meus dados não são vendidos e posso excluir minha conta a qualquer momento.</span>
        </label>
        <button className="btn primary lg block" disabled={busy || !open || !accept || !f.email || !userOk || f.password.length < 8}>{busy ? <Spinner size={16} /> : 'Criar conta'}</button>
      </form>
      <p className="small muted" style={{ marginTop: 20 }}>Já tem conta? <Link to={`/login${params.get('next') ? `?next=${encodeURIComponent(params.get('next'))}` : ''}`}>Entrar</Link></p>
    </AuthLayout>
  );
}

function PasswordMeter({ value }) {
  if (!value) return <span className="hint">Mínimo de 8 caracteres.</span>;
  let s = 0;
  if (value.length >= 8) s++; if (value.length >= 12) s++; if (/[A-Z]/.test(value) && /[a-z]/.test(value)) s++; if (/\d/.test(value)) s++; if (/[^A-Za-z0-9]/.test(value)) s++;
  const labels = ['Muito fraca', 'Fraca', 'Razoável', 'Boa', 'Forte', 'Excelente'];
  const colors = ['var(--danger)', 'var(--danger)', 'var(--warning)', 'var(--warning)', 'var(--success)', 'var(--success)'];
  return (
    <div className="row" style={{ gap: 8 }}>
      <div className="hbar grow"><div style={{ width: `${(s / 5) * 100}%`, background: colors[s] }} /></div>
      <span className="tiny" style={{ color: colors[s] }}>{value.length < 8 ? 'Mínimo 8 caracteres' : labels[s]}</span>
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api.post('/auth/forgot-password', { email }); setSent(true); } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <AuthLayout>
      <h1>Recuperar senha</h1>
      {sent ? (
        <>
          <div className="alert success row"><MailCheck size={18} />Se existir uma conta com esse e-mail, enviamos um link para redefinir a senha. O link expira em 1 hora.</div>
          <Link to="/login" className="btn ghost block">Voltar ao login</Link>
        </>
      ) : (
        <>
          <p className="sub">Informe o e-mail da sua conta e enviaremos um link de redefinição.</p>
          {err && <div className="alert error">{err}</div>}
          <form onSubmit={submit}>
            <div className="field"><label>E-mail</label><input className="input" type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <button className="btn primary lg block" disabled={busy || !email}>{busy ? <Spinner size={16} /> : 'Enviar link'}</button>
          </form>
          <p className="small muted" style={{ marginTop: 20 }}><Link to="/login">Voltar ao login</Link></p>
        </>
      )}
    </AuthLayout>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api.post('/auth/reset-password', { token, password: pw }); setDone(true); } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <AuthLayout>
      <h1>Definir nova senha</h1>
      {!token ? <div className="alert error">Link inválido. Solicite um novo em <Link to="/forgot-password">Recuperar senha</Link>.</div>
        : done ? (<><div className="alert success row"><CheckCircle2 size={18} />Senha alterada. Todas as outras sessões foram encerradas por segurança.</div><Link to="/login" className="btn primary block">Entrar</Link></>)
        : (
          <>
            <p className="sub">Escolha uma senha forte que você não use em outros sites.</p>
            {err && <div className="alert error">{err}</div>}
            <form onSubmit={submit}>
              <div className="field"><label>Nova senha</label><input className="input" type="password" autoFocus autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /><PasswordMeter value={pw} /></div>
              <div className="field"><label>Confirmar senha</label><input className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />{pw2 && pw !== pw2 && <span className="hint error-text">As senhas não coincidem.</span>}</div>
              <button className="btn primary lg block" disabled={busy || pw.length < 8 || pw !== pw2}>{busy ? <Spinner size={16} /> : 'Salvar nova senha'}</button>
            </form>
          </>
        )}
    </AuthLayout>
  );
}

export function VerifyEmail() {
  const [params] = useSearchParams();
  const { user, refresh } = useAuth();
  const [state, setState] = useState('loading');
  const [err, setErr] = useState(null);
  useEffect(() => {
    const token = params.get('token');
    if (!token) { setState('error'); setErr('Link de verificação inválido.'); return; }
    api.post('/auth/verify-email', { token }).then(() => { setState('ok'); refresh(); }).catch((ex) => { setState('error'); setErr(ex.message); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AuthLayout>
      <h1>Verificação de e-mail</h1>
      {state === 'loading' && <Spinner />}
      {state === 'ok' && <><div className="alert success row"><CheckCircle2 size={18} />E-mail confirmado com sucesso!</div><Link className="btn primary block" to={user ? '/app' : '/login'}>{user ? 'Abrir o Dixs' : 'Entrar'}</Link></>}
      {state === 'error' && <><div className="alert error">{err}</div>{user ? <p className="small muted">Você pode reenviar o link pelo aviso no topo do aplicativo.</p> : null}<Link className="btn ghost block" to={user ? '/app' : '/login'}>Continuar</Link></>}
    </AuthLayout>
  );
}
