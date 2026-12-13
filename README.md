# Dixs — Plataforma de comunicação e comunidades

Dixs é um SaaS de comunidades: canais de texto, conversas privadas e em grupo, salas de voz e vídeo, fórum, eventos, assistente de IA, administração com cargos e permissões, planos pagos e painel administrativo global.

```
dixs/
├── server/   API Node.js (Express 5 + Socket.IO + SQLite)
└── web/      Aplicação React (Vite)
```

## Publicar na internet (acesso pelo celular e pelo computador)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/lucas7174-art/dixs)

1. Clique no botão acima e entre no Render com sua conta do GitHub.
2. Confirme a criação do serviço **dixs** (plano Starter com disco de 1 GB, onde ficam o banco e os arquivos).
3. Aguarde o build (~3 minutos). O Render mostra o endereço do app, algo como `https://dixs-xxxx.onrender.com`.
4. Abra o endereço, crie sua conta — **a primeira conta vira administradora da plataforma**.

No celular, abra o mesmo endereço e use **"Adicionar à tela inicial"** (Android: menu ⋮ do Chrome; iPhone: botão Compartilhar do Safari) para usar o Dixs como aplicativo.

Recursos opcionais são ativados depois em *Render → dixs → Environment*: `SMTP_*` (e-mails e verificação de conta), `STRIPE_*` (cobrança), `ANTHROPIC_API_KEY` (IA), `TURN_*` (chamadas em redes restritivas). Sem serviço de e-mail, a verificação de conta não é exigida.

## Como rodar localmente

Requisitos: Node.js 22+.

```bash
npm run install:all
cp server/.env.example server/.env       # ajuste as variáveis (ver abaixo)

# desenvolvimento (dois terminais)
npm run dev:server                       # API em http://localhost:4000
npm run dev:web                          # app em http://localhost:5173 (proxy para a API)

# produção (um processo serve API + frontend compilado)
npm run build
APP_URL=https://seu-dominio NODE_ENV=production npm start
```

**O primeiro usuário cadastrado vira administrador da plataforma** (painel em `/app/admin`). Outros e-mails podem ser promovidos com `PLATFORM_ADMIN_EMAILS` ou `npm --prefix server run seed:admin -- email@dominio.com`.

Testes de integração da API: `npm test`. Lint do frontend: `npm run lint`.

## Variáveis de ambiente (`server/.env`)

| Variável | Para quê |
|---|---|
| `APP_URL` | URL pública do app (links de e-mail, CORS, retorno do Stripe). |
| `API_URL` | URL pública da API (aparece nas URLs de webhooks de entrada). |
| `DATABASE_PATH`, `UPLOAD_DIR` | Onde ficam o banco SQLite e os arquivos enviados (padrão `server/data/`). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `MAIL_FROM` | Envio de e-mails de verificação e recuperação de senha. **Sem SMTP**, os links são gravados no log do servidor (apenas para desenvolvimento). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Cobrança das assinaturas. Sem a chave, o checkout responde 503 com uma mensagem clara e o administrador ainda pode conceder planos manualmente. |
| `ANTHROPIC_API_KEY` | Assistente de IA (Claude). Sem a chave, os recursos de IA respondem 503. |
| `AI_MODEL` | Modelo da IA (padrão `claude-opus-5-5`). |
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Servidor TURN para voz/vídeo atravessarem NAT restritivo (recomendado em produção). |
| `PLATFORM_ADMIN_EMAILS` | E-mails (separados por vírgula) que viram administradores ao se cadastrar. |

### Stripe

1. Crie uma conta em stripe.com e, com o **modo de teste** ligado, copie a **chave secreta** (`sk_test_...`) em *Desenvolvedores → Chaves de API*. Cole em **Painel global → Pagamentos → Conectar** (a chave é conferida com o Stripe antes de ser salva). Alternativa: `STRIPE_SECRET_KEY` em `server/.env`, que tem prioridade sobre o painel.
2. Os produtos e preços são criados automaticamente a partir dos planos configurados no painel (não é preciso cadastrá-los no Stripe).
3. Ao voltar do pagamento, o Dixs consulta o Stripe e ativa o plano na hora, então no seu computador só a chave já basta para testar. No modo de teste, use o cartão `4242 4242 4242 4242`, qualquer data futura e qualquer CVC.
4. Em produção, crie também um endpoint de webhook apontando para `https://SEU_DOMINIO/api/billing/webhook` com os eventos `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` e `invoice.payment_failed`, e cole o segredo (`whsec_...`) no mesmo painel, ou em `STRIPE_WEBHOOK_SECRET`. É ele que mantém renovações, falhas de pagamento e cancelamentos feitos no Stripe em dia. Para testar no computador: `stripe listen --forward-to localhost:4000/api/billing/webhook`.
5. Ative o Portal do Cliente no Stripe para permitir troca de cartão e download de faturas.

### IA

Crie uma chave em console.anthropic.com e defina `ANTHROPIC_API_KEY`. A IA usa o modelo `claude-opus-5-5` com saída estruturada e *fallback* do lado do servidor habilitado (se o modelo principal recusar uma solicitação, a API tenta automaticamente um modelo alternativo). O uso é contado por comunidade e limitado pelo plano (`ai_requests_month`).

## Funcionalidades

- **Contas**: cadastro, login/logout, verificação de e-mail, recuperação de senha, sessões ativas, troca de e-mail/senha, exclusão de conta, perfil (foto, nome de usuário único, bio, status personalizado, cor), status online/ausente/ocupado/invisível, privacidade (quem envia DM e pedidos de amizade, ocultar presença), amigos e bloqueios, tema escuro/claro.
- **Comunidades**: criação com modelos, nome/descrição/ícone/banner/cor, pública ou privada, entrada aberta/por solicitação/por convite, limite de membros, links de convite (validade e usos), convite direto, solicitações de entrada, descoberta pública, categorias, canais de texto, voz, fórum e anúncios, canais privados, permissões por cargo e por membro (sobrescritas por canal), modo lento, nível de notificação por comunidade.
- **Mensagens em tempo real**: respostas, menções (@usuário, @todos), reações, imagens e arquivos com cota de armazenamento, edição, exclusão, indicador de digitação, histórico paginado, busca de texto completo, fixação, rascunhos, não lidas, denúncias.
- **Conversas privadas e em grupo**, com chamadas de voz/vídeo e convite de participantes.
- **Voz e vídeo (WebRTC)**: entrar/sair, microfone, ensurdecer, câmera, compartilhamento de tela, indicação de quem fala, moderação (silenciar/desconectar), convites para chamadas, legendas ao vivo e transcrição para gerar **atas de reunião com IA**.
- **Administração da comunidade**: cargos predefinidos (Proprietário, Administrador, Moderador, Membro, Visitante) e personalizados com hierarquia, permissões detalhadas, membros, expulsar, banir, silenciar (timeout), canais e permissões, convites, solicitações, banimentos, denúncias, registro de auditoria, estatísticas (com exportação CSV no Business), regras, transferência de propriedade, exclusão.
- **Eventos**: data/horário, canal ou local, vagas, inscrições, lista de participantes, lembretes automáticos, cancelamento com notificação.
- **Fórum**: publicações por categoria, comentários, curtidas, fixar/trancar, busca, resumo com IA.
- **Integrações**: webhooks de entrada (`POST /api/webhooks/:id/:token`), webhooks de saída assinados (HMAC-SHA256), bots (`Authorization: Bot …` + Socket.IO), API REST com tokens pessoais (`Authorization: Bearer dxp_…`).
- **Notificações**: tempo real, menções, DMs, convites, eventos, amizades, solicitações; preferências por categoria, som e notificações da área de trabalho.
- **IA**: resumo de canais e conversas, mensagens importantes, perguntas sobre o conteúdo da comunidade (com citações), resumo de discussões do fórum, atas de reuniões, resumo semanal e varredura de moderação — sempre restrita aos canais que o usuário pode ver.
- **Planos**: Free, Pro (R$ 29,90/mês) e Business (R$ 99,90/mês), cobrança mensal ou anual com desconto configurável; limites e benefícios editáveis no painel global.
- **Painel global**: usuários, novos cadastros, comunidades, assinaturas ativas, MRR/ARR, receita, cancelamentos e churn, distribuição por plano, gestão de usuários (suspender, promover, conceder plano), assinaturas, pagamentos, planos, comunidades, denúncias e configurações globais (cadastros, verificação obrigatória, IA, aviso de manutenção).

## Arquitetura

- **API**: Express 5, validação com zod, sessões em cookie `httpOnly` (token aleatório, apenas o hash é salvo), senhas com bcrypt, `helmet` (CSP), limitação de requisições, logs estruturados em JSON, tratamento centralizado de erros.
- **Permissões**: bitmask por cargo com hierarquia por posição e sobrescritas por canal; toda rota e todo evento de tempo real verificam a permissão no servidor. Os dados de cada comunidade são isolados por `community_id` e as salas de Socket.IO só recebem quem tem acesso.
- **Banco**: SQLite (WAL) com migrações versionadas e busca FTS5.
- **Tempo real**: Socket.IO (mensagens, digitação, presença, notificações, sinalização WebRTC).
- **Arquivos**: disco local; imagens públicas em `/media`, anexos servidos por rota autenticada que verifica acesso ao canal.

### Escalando

O código isola cada dependência de infraestrutura para facilitar a troca:

| Hoje | Para escalar |
|---|---|
| SQLite (`server/src/db.js`) | PostgreSQL (o SQL é padrão; trocar o driver e a busca FTS5 por `tsvector`). |
| Presença e salas em memória | Redis + `@socket.io/redis-adapter` para múltiplas instâncias. |
| WebRTC em malha (ideal até ~6 pessoas por sala) | SFU (LiveKit, mediasoup) para salas grandes. |
| Armazenamento local (`server/src/lib/storage.js`) | S3/R2 com URLs assinadas. |
| Lembretes em `setInterval` | Fila de jobs (BullMQ). |
