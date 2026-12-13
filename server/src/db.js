import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

export const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

/**
 * Migrations are append-only. Each entry runs once, in order, inside a transaction.
 * To evolve the schema, add a new entry at the end — never edit an applied one.
 */
const migrations = [
  // 1 — core schema
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT,
    avatar_url TEXT,
    banner_color TEXT,
    bio TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online','idle','dnd','invisible')),
    custom_status TEXT NOT NULL DEFAULT '',
    email_verified_at INTEGER,
    is_platform_admin INTEGER NOT NULL DEFAULT 0,
    is_bot INTEGER NOT NULL DEFAULT 0,
    bot_owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    bot_token_hash TEXT,
    privacy_dms TEXT NOT NULL DEFAULT 'everyone' CHECK (privacy_dms IN ('everyone','friends','none')),
    privacy_friend_requests TEXT NOT NULL DEFAULT 'everyone' CHECK (privacy_friend_requests IN ('everyone','none')),
    privacy_show_online INTEGER NOT NULL DEFAULT 1,
    notify_prefs TEXT NOT NULL DEFAULT '{}',
    theme TEXT NOT NULL DEFAULT 'dark',
    disabled_at INTEGER,
    last_seen_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    user_agent TEXT,
    ip TEXT,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);

  CREATE TABLE email_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('verify','reset')),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE friendships (
    id TEXT PRIMARY KEY,
    requester_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    addressee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending','accepted')),
    created_at INTEGER NOT NULL,
    UNIQUE (requester_id, addressee_id)
  );

  CREATE TABLE blocks (
    blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id)
  );

  CREATE TABLE communities (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    icon_url TEXT,
    banner_url TEXT,
    accent_color TEXT,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
    join_mode TEXT NOT NULL DEFAULT 'invite' CHECK (join_mode IN ('open','request','invite')),
    member_limit INTEGER,
    rules TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '',
    default_role_id TEXT,
    storage_used INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE roles (
    id TEXT PRIMARY KEY,
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    key TEXT,
    name TEXT NOT NULL,
    color TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    permissions INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_roles_community ON roles(community_id);

  CREATE TABLE members (
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nickname TEXT,
    muted_until INTEGER,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (community_id, user_id)
  );
  CREATE INDEX idx_members_user ON members(user_id);

  CREATE TABLE member_roles (
    community_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    PRIMARY KEY (community_id, user_id, role_id),
    FOREIGN KEY (community_id, user_id) REFERENCES members(community_id, user_id) ON DELETE CASCADE
  );

  CREATE TABLE bans (
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT,
    banned_by TEXT REFERENCES users(id),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (community_id, user_id)
  );

  CREATE TABLE join_requests (
    id TEXT PRIMARY KEY,
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    reviewed_by TEXT REFERENCES users(id),
    created_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX idx_join_pending ON join_requests(community_id, user_id) WHERE status = 'pending';

  CREATE TABLE invites (
    code TEXT PRIMARY KEY,
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    revoked_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE categories (
    id TEXT PRIMARY KEY,
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  -- Channels cover community channels AND direct/group conversations (community_id NULL).
  CREATE TABLE channels (
    id TEXT PRIMARY KEY,
    community_id TEXT REFERENCES communities(id) ON DELETE CASCADE,
    category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
    type TEXT NOT NULL CHECK (type IN ('text','voice','forum','announcement','dm','group_dm')),
    name TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    is_private INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    slowmode_seconds INTEGER NOT NULL DEFAULT 0,
    forum_tags TEXT NOT NULL DEFAULT '[]',
    owner_id TEXT REFERENCES users(id),
    icon_url TEXT,
    last_message_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_channels_community ON channels(community_id);

  -- Permission overwrites per channel: target is a role or a member.
  CREATE TABLE channel_overwrites (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('role','member')),
    target_id TEXT NOT NULL,
    allow INTEGER NOT NULL DEFAULT 0,
    deny INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (channel_id, target_type, target_id)
  );

  -- Participants of DM / group DM channels.
  CREATE TABLE channel_participants (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (channel_id, user_id)
  );
  CREATE INDEX idx_participants_user ON channel_participants(user_id);

  CREATE TABLE read_states (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_at INTEGER NOT NULL,
    PRIMARY KEY (channel_id, user_id)
  );

  CREATE TABLE webhooks (
    id TEXT PRIMARY KEY,
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    avatar_url TEXT,
    token_hash TEXT NOT NULL,
    created_by TEXT REFERENCES users(id),
    created_at INTEGER NOT NULL
  );

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    webhook_id TEXT REFERENCES webhooks(id) ON DELETE SET NULL,
    webhook_name TEXT,
    type TEXT NOT NULL DEFAULT 'default' CHECK (type IN ('default','system','transcript','ai')),
    content TEXT NOT NULL DEFAULT '',
    reply_to_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
    mention_everyone INTEGER NOT NULL DEFAULT 0,
    edited_at INTEGER,
    deleted_at INTEGER,
    pinned_at INTEGER,
    pinned_by TEXT REFERENCES users(id),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_messages_channel ON messages(channel_id, created_at);

  CREATE VIRTUAL TABLE messages_fts USING fts5(content, content='messages', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER messages_ai AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
  END;
  CREATE TRIGGER messages_ad AFTER DELETE ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  END;
  CREATE TRIGGER messages_au AFTER UPDATE OF content ON messages BEGIN
    INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
    INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
  END;

  CREATE TABLE message_mentions (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (message_id, user_id)
  );

  CREATE TABLE attachments (
    id TEXT PRIMARY KEY,
    message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
    uploader_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    community_id TEXT REFERENCES communities(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    storage_key TEXT NOT NULL,
    width INTEGER,
    height INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_attachments_message ON attachments(message_id);

  CREATE TABLE reactions (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
  );

  CREATE TABLE events (
    id TEXT PRIMARY KEY,
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    creator_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    channel_id TEXT REFERENCES channels(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    starts_at INTEGER NOT NULL,
    ends_at INTEGER,
    capacity INTEGER,
    reminder_minutes INTEGER NOT NULL DEFAULT 15,
    reminder_sent_at INTEGER,
    canceled_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_events_community ON events(community_id, starts_at);

  CREATE TABLE event_rsvps (
    event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (event_id, user_id)
  );

  CREATE TABLE forum_posts (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    tag TEXT,
    pinned INTEGER NOT NULL DEFAULT 0,
    locked INTEGER NOT NULL DEFAULT 0,
    edited_at INTEGER,
    last_activity_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_forum_posts_channel ON forum_posts(channel_id, last_activity_at);

  CREATE TABLE forum_comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
    author_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE forum_likes (
    post_id TEXT NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (post_id, user_id)
  );

  CREATE TABLE notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    link TEXT,
    data TEXT NOT NULL DEFAULT '{}',
    read_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_notifications_user ON notifications(user_id, created_at);

  CREATE TABLE community_notify_settings (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    level TEXT NOT NULL CHECK (level IN ('all','mentions','none')),
    PRIMARY KEY (user_id, community_id)
  );

  CREATE TABLE audit_logs (
    id TEXT PRIMARY KEY,
    community_id TEXT REFERENCES communities(id) ON DELETE CASCADE,
    actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    data TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_audit_community ON audit_logs(community_id, created_at);

  CREATE TABLE reports (
    id TEXT PRIMARY KEY,
    reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    community_id TEXT REFERENCES communities(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('message','user','community','forum_post')),
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    snapshot TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
    resolution TEXT,
    resolved_by TEXT REFERENCES users(id),
    resolved_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE outgoing_hooks (
    id TEXT PRIMARY KEY,
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    events TEXT NOT NULL,
    secret TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    last_status INTEGER,
    last_delivery_at INTEGER,
    created_by TEXT REFERENCES users(id),
    created_at INTEGER NOT NULL
  );

  CREATE TABLE community_bots (
    community_id TEXT NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
    bot_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_by TEXT REFERENCES users(id),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (community_id, bot_id)
  );

  CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    last_used_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE voice_transcripts (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    session_key TEXT NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_transcripts_channel ON voice_transcripts(channel_id, created_at);

  CREATE TABLE voice_sessions (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    summary TEXT
  );

  CREATE TABLE plans (
    key TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price_monthly_cents INTEGER NOT NULL,
    annual_discount_percent INTEGER NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'brl',
    limits TEXT NOT NULL,
    features TEXT NOT NULL,
    highlights TEXT NOT NULL DEFAULT '[]',
    position INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_key TEXT NOT NULL REFERENCES plans(key),
    billing_interval TEXT NOT NULL CHECK (billing_interval IN ('month','year')),
    status TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    provider TEXT NOT NULL,
    provider_customer_id TEXT,
    provider_subscription_id TEXT UNIQUE,
    current_period_end INTEGER,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    canceled_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_subscriptions_user ON subscriptions(user_id);

  CREATE TABLE payments (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
    amount_cents INTEGER NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL,
    provider TEXT NOT NULL,
    provider_ref TEXT UNIQUE,
    description TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE billing_customers (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    customer_id TEXT NOT NULL
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE ai_usage (
    id TEXT PRIMARY KEY,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    community_id TEXT REFERENCES communities(id) ON DELETE CASCADE,
    feature TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  `,
  // 2 — Stripe product per plan (created lazily on first checkout)
  `ALTER TABLE plans ADD COLUMN stripe_product_id TEXT;`,
  // 3 — highlights carry only qualitative items; limits/features are listed from the plan itself
  `
  UPDATE plans SET highlights = '["Mensagens, voz, vídeo e tela","Fórum e eventos","Administração básica"]' WHERE key = 'free' AND highlights = '["1 comunidade","500 MB de armazenamento","Mensagens, voz e vídeo","Cargos e permissões básicos"]';
  UPDATE plans SET highlights = '["Tudo do Free"]' WHERE key = 'pro' AND highlights = '["Até 5 comunidades","10 GB de armazenamento","Personalização avançada","Estatísticas e registro de atividades","Webhooks e bots"]';
  UPDATE plans SET highlights = '["Tudo do Pro","Gestão avançada de membros e equipes"]' WHERE key = 'business' AND highlights = '["Até 25 comunidades","100 GB de armazenamento","Assistente de IA","Relatórios avançados","Automação com webhooks de saída","Suporte prioritário"]';
  `,
];

db.exec('CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
const applied = new Set(db.prepare('SELECT version FROM _migrations').all().map((r) => r.version));
migrations.forEach((sql, i) => {
  const version = i + 1;
  if (applied.has(version)) return;
  db.transaction(() => {
    db.exec(sql);
    db.prepare('INSERT INTO _migrations (version, applied_at) VALUES (?, ?)').run(version, Date.now());
  })();
});

export const tx = (fn) => db.transaction(fn);
