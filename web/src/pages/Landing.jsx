import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Hash, Volume2, MessagesSquare, Video, Sparkles, ShieldCheck, CalendarDays, Bot, Bell, Lock, Users, Building2, Gamepad2, GraduationCap, Code2, Megaphone, Landmark, Zap, Globe, BarChart3, ArrowRight } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/store.jsx';
import { Logo } from '../components/ui.jsx';
import PlanCards, { IntervalToggle } from '../components/PlanCards.jsx';

const FEATURES = [
  [MessagesSquare, 'Mensagens em tempo real', 'Canais de texto, conversas privadas e em grupo com respostas, menções, reações, arquivos, edição, fixação e busca em todo o histórico.'],
  [Video, 'Voz, vídeo e tela', 'Salas de voz sempre abertas, videochamadas e compartilhamento de tela via WebRTC, com controles de moderação para cada participante.'],
  [ShieldCheck, 'Permissões de verdade', 'Cargos hierárquicos, permissões por canal, canais privados, silenciamento, expulsão e banimento — tudo registrado em auditoria.'],
  [Sparkles, 'Assistente de IA', 'Resuma conversas, encontre mensagens importantes, gere atas de reuniões e pergunte sobre o conteúdo da comunidade — só o que você pode ver.'],
  [CalendarDays, 'Eventos', 'Agende encontros com data, horário, vagas e inscrições. Os participantes recebem lembretes automáticos.'],
  [Hash, 'Fórum', 'Discussões organizadas por categoria, com comentários, curtidas e tópicos fixados que não se perdem no chat.'],
  [Bot, 'Bots, webhooks e API', 'Conecte serviços externos com webhooks de entrada e saída, crie bots e automatize com a API REST e tokens pessoais.'],
  [Bell, 'Notificações inteligentes', 'Menções, mensagens privadas, convites e eventos em tempo real — com controle fino por comunidade e por tipo.'],
  [BarChart3, 'Estatísticas', 'Acompanhe crescimento, atividade por canal e membros mais engajados, com exportação para relatórios.'],
];
const AUDIENCE = [
  [Users, 'Comunidades digitais', 'Fãs, coletivos e grupos de interesse.'], [Building2, 'Empresas e equipes', 'Comunicação interna e reuniões.'],
  [Megaphone, 'Criadores de conteúdo', 'Um espaço próprio para o seu público.'], [GraduationCap, 'Grupos de estudo', 'Aulas, materiais e monitorias.'],
  [Code2, 'Desenvolvedores', 'Suporte, changelogs e integrações.'], [Gamepad2, 'Gamers', 'Voz de baixa latência e eventos.'],
  [Landmark, 'Organizações', 'ONGs, associações e instituições.'], [Globe, 'Comunidades públicas', 'Descoberta e entrada aberta.'],
];
const BENEFITS = [
  [Zap, 'Tudo em um só lugar', 'Chat, voz, fórum, eventos e IA sem colar cinco ferramentas diferentes.'],
  [Lock, 'Privacidade em primeiro lugar', 'Dados separados por comunidade, controles de privacidade por usuário e exclusão de conta quando quiser.'],
  [ShieldCheck, 'Moderação que escala', 'Cargos, auditoria, denúncias e varredura de moderação assistida por IA.'],
  [Sparkles, 'Ninguém fica para trás', 'Chegou atrasado? Peça um resumo da conversa ou da reunião em segundos.'],
];
const FAQ = [
  ['O Dixs é gratuito?', 'Sim. O plano Free é gratuito para sempre e inclui uma comunidade, mensagens, voz e recursos básicos de administração. Os planos Pro e Business liberam mais comunidades, armazenamento, estatísticas, integrações e IA.'],
  ['Preciso de cartão de crédito para começar?', 'Não. Você cria sua conta com e-mail e senha e começa no plano Free. O cartão só é pedido ao assinar um plano pago, em um checkout seguro.'],
  ['Posso cancelar quando quiser?', 'Sim. O cancelamento é feito pela página de assinatura e vale ao fim do período já pago. Você mantém os recursos até lá.'],
  ['Existe desconto no plano anual?', 'Sim. A cobrança anual tem desconto sobre o valor mensal — o percentual aparece na tabela de preços acima.'],
  ['Como a IA trata os dados da minha comunidade?', 'A IA só lê mensagens de canais que você tem permissão para ver, é acionada sob demanda e pode ser desativada. O Dixs não usa o conteúdo das comunidades para treinar modelos.'],
  ['Minhas conversas privadas ficam visíveis para administradores de comunidades?', 'Não. Conversas privadas pertencem apenas aos participantes. Cada comunidade tem seu ambiente isolado de dados e permissões.'],
  ['Posso integrar o Dixs com outras ferramentas?', 'Sim. Há webhooks de entrada (publicar mensagens), webhooks de saída (receber eventos assinados), bots e uma API REST com tokens pessoais.'],
];

export default function Landing() {
  const { user } = useAuth();
  const [pricing, setPricing] = useState(null);
  const [interval, setInterval] = useState('month');
  useEffect(() => { api.get('/billing/plans').then(setPricing).catch(() => {}); }, []);
  const ctaTo = user ? '/app' : '/register';
  const discount = pricing?.plans?.find((p) => p.price_monthly_cents > 0)?.annual_discount_percent;

  return (
    <div className="landing" data-theme="dark">
      <header className="l-nav">
        <div className="l-wrap">
          <Logo />
          <nav><a href="#recursos">Recursos</a><a href="#para-quem">Para quem</a><a href="#precos">Preços</a><a href="#faq">Perguntas</a></nav>
          <div className="grow" />
          {user ? <Link to="/app" className="btn primary">Abrir o Dixs</Link> : <><Link to="/login" className="btn subtle" style={{ color: '#ececf1' }}>Entrar</Link><Link to="/register" className="btn primary">Criar conta grátis</Link></>}
        </div>
      </header>

      <section className="hero">
        <div className="l-wrap">
          <div className="eyebrow"><Sparkles size={14} color="#a99eff" />Comunicação, comunidade e IA em um só lugar</div>
          <h1>Onde sua comunidade <span className="grad">conversa, se encontra e cresce</span>.</h1>
          <p className="lead">O Dixs reúne chat em tempo real, salas de voz e vídeo, fórum, eventos e um assistente de IA — com permissões de verdade e privacidade por padrão.</p>
          <div className="cta">
            <Link to={ctaTo} className="btn primary lg">{user ? 'Abrir o Dixs' : 'Começar grátis'}<ArrowRight size={16} /></Link>
            <a href="#precos" className="btn ghost lg">Ver planos</a>
          </div>
          <Mock />
        </div>
      </section>

      <section className="l-section" id="recursos">
        <div className="l-wrap">
          <div className="kicker">Recursos</div>
          <h2>Tudo o que uma comunidade precisa — sem gambiarras.</h2>
          <p className="sub">Construído para conversas rápidas e para conhecimento que dura.</p>
          <div className="feature-grid">{FEATURES.map(([I, t, d]) => <div key={t} className="feature"><div className="fi"><I size={20} /></div><h3>{t}</h3><p>{d}</p></div>)}</div>
        </div>
      </section>

      <section className="l-section" style={{ paddingTop: 0 }}>
        <div className="l-wrap">
          <div className="kicker">Benefícios</div>
          <h2>Menos ferramentas. Mais comunidade.</h2>
          <p className="sub">Foco no que importa: pessoas conversando e colaborando.</p>
          <div className="benefits">{BENEFITS.map(([I, t, d]) => <div key={t} className="benefit"><div className="feature" style={{ padding: 0, background: 'none' }}><div className="fi" style={{ marginBottom: 0 }}><I size={20} /></div></div><div><b style={{ fontSize: 16 }}>{t}</b><p style={{ color: '#8f8f9b', margin: '6px 0 0', lineHeight: 1.6 }}>{d}</p></div></div>)}</div>
        </div>
      </section>

      <section className="l-section" id="para-quem" style={{ paddingTop: 0 }}>
        <div className="l-wrap">
          <div className="kicker">Para quem</div>
          <h2>Feito para todo tipo de grupo.</h2>
          <p className="sub">Comece com um modelo pronto — comunidade, estudos, equipe ou gamer — e personalize.</p>
          <div className="audience">{AUDIENCE.map(([I, t, d]) => <div key={t}><I size={20} color="#a99eff" /><b>{t}</b><span>{d}</span></div>)}</div>
        </div>
      </section>

      <section className="l-section l-pricing" id="precos" style={{ paddingTop: 0 }}>
        <div className="l-wrap">
          <div className="row between wrap" style={{ alignItems: 'flex-end', marginBottom: 32 }}>
            <div><div className="kicker">Preços</div><h2 style={{ marginBottom: 0 }}>Comece grátis. Cresça quando quiser.</h2></div>
            <IntervalToggle interval={interval} setInterval={setInterval} discount={discount} />
          </div>
          {pricing ? <PlanCards plans={pricing.plans} interval={interval} ctaFor={(p) => <Link to={user ? '/app/billing' : `/register?next=${encodeURIComponent('/app/billing')}`} className={`btn lg block ${p.key === 'pro' ? 'primary' : 'ghost'}`}>{p.price_monthly_cents === 0 ? 'Criar conta grátis' : `Assinar ${p.name}`}</Link>} />
            : <div className="muted">Carregando planos…</div>}
          <p className="small" style={{ color: '#6c6c78', marginTop: 16 }}>Preços em reais (BRL). Pagamento seguro com cartão. Cancele quando quiser.</p>
        </div>
      </section>

      <section className="l-section faq" id="faq" style={{ paddingTop: 0 }}>
        <div className="l-wrap" style={{ maxWidth: 860 }}>
          <div className="kicker">Perguntas frequentes</div>
          <h2>Dúvidas comuns</h2>
          {FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
        </div>
      </section>

      <section className="l-section" style={{ paddingTop: 0 }}>
        <div className="l-wrap">
          <div className="final-cta">
            <h2 style={{ margin: '0 auto 12px', maxWidth: 640 }}>Sua comunidade merece um lugar próprio.</h2>
            <p className="sub" style={{ margin: '0 auto 28px' }}>Crie sua conta em menos de um minuto. Grátis para sempre no plano Free.</p>
            <Link to={ctaTo} className="btn primary lg">{user ? 'Abrir o Dixs' : 'Criar conta grátis'}<ArrowRight size={16} /></Link>
          </div>
        </div>
      </section>

      <footer className="l-footer">
        <div className="l-wrap row between wrap">
          <span>© {new Date().getFullYear()} Dixs — Plataforma de comunicação e comunidades.</span>
          <span className="row" style={{ gap: 18 }}><Link to="/pricing">Preços</Link><Link to="/login">Entrar</Link><Link to="/register">Cadastro</Link></span>
        </div>
      </footer>
    </div>
  );
}

/** Product illustration of the app layout (static illustration, labelled as such). */
function Mock() {
  return (
    <div className="mock" aria-label="Ilustração da interface do Dixs" role="img">
      <div className="chrome"><i /><i /><i /></div>
      <div className="screen">
        <div className="m-rail"><div className="on">D</div><div>EQ</div><div>JS</div><div>+</div></div>
        <div className="m-side">
          <div className="h">Sua comunidade</div>
          <div className="cat">INFORMAÇÕES</div>
          <div className="c"><Megaphone size={14} />anúncios</div><div className="c"><CalendarDays size={14} />eventos</div>
          <div className="cat">CONVERSAS</div>
          <div className="c on"><Hash size={14} />geral</div><div className="c"><Hash size={14} />ajuda</div><div className="c"><MessagesSquare size={14} />fórum</div>
          <div className="cat">VOZ</div>
          <div className="c"><Volume2 size={14} />Sala de reunião</div>
        </div>
        <div className="m-main">
          <div className="m-msg"><div className="av" style={{ background: '#7c6cff' }} /><div><b>Membro</b><small>hoje às 10:02</small><p>Alguém pode me ajudar a configurar os cargos do servidor?</p></div></div>
          <div className="m-msg"><div className="av" style={{ background: '#3ecf8e' }} /><div><b>Moderação</b><small>hoje às 10:04</small><p>Claro! Em Administração → Cargos você define permissões por cargo e por canal. 👍</p></div></div>
          <div className="m-ai"><div className="row" style={{ gap: 6, marginBottom: 6 }}><Sparkles size={14} color="#a99eff" /><b style={{ color: '#ececf1' }}>Resumo da IA</b></div>Discussão sobre configuração de cargos; a moderação indicou o painel de Administração. Nenhuma pendência aberta.</div>
        </div>
        <div className="m-members">
          <div className="cat" style={{ fontSize: 10.5, fontWeight: 700, color: '#6c6c78', letterSpacing: '.06em', padding: '0 4px 8px' }}>ONLINE</div>
          {['#7c6cff', '#3ecf8e', '#f5b942', '#ff7a90'].map((c, i) => <div key={c} className="u"><i style={{ background: c }} />{['Proprietário', 'Moderador', 'Membro', 'Visitante'][i]}</div>)}
        </div>
      </div>
    </div>
  );
}
