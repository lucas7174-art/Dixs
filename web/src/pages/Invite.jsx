import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Users } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/store.jsx';
import { CommunityIcon, Logo, Spinner } from '../components/ui.jsx';

export default function InvitePage() {
  const { code } = useParams();
  const { user, loading } = useAuth();
  const nav = useNavigate();
  const [inv, setInv] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!loading) api.get(`/invites/${encodeURIComponent(code)}`).then(setInv).catch((e) => setErr(e.message)); }, [code, loading]);

  const accept = async () => {
    setBusy(true);
    try { const r = await api.post(`/invites/${encodeURIComponent(code)}/accept`); nav(`/app/c/${r.community_id}`); }
    catch (e) { setErr(e.message); setBusy(false); }
  };
  const next = encodeURIComponent(`/invite/${code}`);
  return (
    <div className="auth-page" style={{ gridTemplateColumns: '1fr' }}>
      <main className="auth-main" style={{ background: 'radial-gradient(700px 400px at 50% 0%, rgba(124,108,255,.22), transparent 70%)' }}>
        <div className="auth-card card" style={{ textAlign: 'center', padding: 32 }}>
          <div style={{ marginBottom: 24 }}><Logo /></div>
          {err ? (<><h1>Convite inválido</h1><p className="sub">{err}</p><Link className="btn ghost block" to={user ? '/app' : '/'}>Voltar</Link></>)
            : !inv ? <Spinner />
            : (
              <>
                <div className="small muted">{inv.inviter ? `${inv.inviter.display_name} convidou você para` : 'Você foi convidado(a) para'}</div>
                <div style={{ display: 'grid', placeItems: 'center', margin: '18px 0 12px' }}><CommunityIcon community={inv.community} size={72} radius={22} /></div>
                <h1 style={{ marginBottom: 6 }}>{inv.community.name}</h1>
                {inv.community.description && <p className="small text-2" style={{ margin: '0 0 10px' }}>{inv.community.description}</p>}
                <div className="row small muted" style={{ justifyContent: 'center', gap: 6, marginBottom: 24 }}><Users size={14} />{inv.community.member_count} membro(s)</div>
                {inv.community.is_member ? <Link className="btn primary lg block" to={`/app/c/${inv.community.id}`}>Abrir comunidade</Link>
                  : user ? (
                    user.email_verified ? <button className="btn primary lg block" disabled={busy} onClick={accept}>{busy ? <Spinner size={16} /> : 'Aceitar convite'}</button>
                      : <div className="alert warning">Confirme seu e-mail para entrar em comunidades. Verifique sua caixa de entrada.</div>
                  ) : (
                    <div className="col"><Link className="btn primary lg block" to={`/register?next=${next}`}>Criar conta e entrar</Link><Link className="btn ghost block" to={`/login?next=${next}`}>Já tenho conta</Link></div>
                  )}
                {inv.expires_at && <div className="tiny muted" style={{ marginTop: 14 }}>Convite válido até {new Date(inv.expires_at).toLocaleString('pt-BR')}</div>}
              </>
            )}
        </div>
      </main>
    </div>
  );
}
