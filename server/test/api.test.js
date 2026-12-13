// Integration tests: boots the real server on a temp database and drives it over HTTP + Socket.IO.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { io as ioc } from 'socket.io-client';

// Ask the OS for a free port so parallel runs and local servers never collide.
const PORT = await new Promise((resolve) => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const BASE = `http://localhost:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dixs-test-'));
let proc;
const logs = [];

before(async () => {
  proc = spawn(process.execPath, ['src/index.js'], {
    env: { ...process.env, PORT: String(PORT), DATABASE_PATH: path.join(tmp, 'db.sqlite'), UPLOAD_DIR: path.join(tmp, 'up'), APP_URL: 'http://localhost:5173', API_URL: BASE, LOG_LEVEL: 'info', ANTHROPIC_API_KEY: '', STRIPE_SECRET_KEY: '', SMTP_HOST: '', REQUIRE_EMAIL_VERIFICATION: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (d) => logs.push(d.toString()));
  proc.stderr.on('data', (d) => logs.push(d.toString()));
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start\n' + logs.join(''));
});
after(() => { proc?.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const res = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
  return { call, get cookie() { return cookie; } };
}

/** Pulls the verification token from the server log (dev mode without SMTP). */
async function verify(c, email) {
  await new Promise((r) => setTimeout(r, 50));
  const line = logs.join('').split('\n').reverse().find((l) => l.includes('verify-email?token=') && l.includes(email));
  const token = line.match(/token=([\w-]+)/)[1];
  const r = await c.call('POST', '/api/auth/verify-email', { token });
  assert.equal(r.status, 200);
}

const alice = client(), bob = client(), carol = client();
let community, general;

test('register, verify and login', async () => {
  let r = await alice.call('POST', '/api/auth/register', { email: 'alice@test.dev', username: 'alice', password: 'senha-segura-1' });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.is_platform_admin, true, 'first user becomes platform admin');
  r = await alice.call('POST', '/api/auth/register', { email: 'alice@test.dev', username: 'alice2', password: 'senha-segura-1' });
  assert.equal(r.status, 409);
  r = await alice.call('POST', '/api/communities', { name: 'Antes de verificar' });
  assert.equal(r.status, 403, 'unverified users cannot create communities');
  await verify(alice, 'alice@test.dev');
  for (const [c, name] of [[bob, 'bob'], [carol, 'carol']]) {
    r = await c.call('POST', '/api/auth/register', { email: `${name}@test.dev`, username: name, password: 'senha-segura-1' });
    assert.equal(r.status, 201);
    assert.equal(r.data.user.is_platform_admin, false);
    await verify(c, `${name}@test.dev`);
  }
  const fresh = client();
  r = await fresh.call('POST', '/api/auth/login', { login: 'bob', password: 'errada' });
  assert.equal(r.status, 401);
  r = await fresh.call('POST', '/api/auth/login', { login: 'bob@test.dev', password: 'senha-segura-1' });
  assert.equal(r.status, 200);
});

test('password reset flow', async () => {
  const c = client();
  await c.call('POST', '/api/auth/forgot-password', { email: 'carol@test.dev' });
  await new Promise((r) => setTimeout(r, 50));
  const line = logs.join('').split('\n').reverse().find((l) => l.includes('reset-password?token='));
  const token = line.match(/token=([\w-]+)/)[1];
  let r = await c.call('POST', '/api/auth/reset-password', { token, password: 'nova-senha-123' });
  assert.equal(r.status, 200);
  r = await c.call('POST', '/api/auth/reset-password', { token, password: 'outra-senha-123' });
  assert.equal(r.status, 400, 'token is single-use');
  r = await carol.call('POST', '/api/auth/login', { login: 'carol', password: 'nova-senha-123' });
  assert.equal(r.status, 200);
});

test('create community with default roles and channels; plan limit enforced', async () => {
  let r = await alice.call('POST', '/api/communities', { name: 'Dev Brasil', visibility: 'public' });
  assert.equal(r.status, 201);
  community = r.data;
  assert.deepEqual(community.roles.map((x) => x.key).filter(Boolean), ['owner', 'admin', 'moderator', 'member', 'visitor']);
  assert.deepEqual(community.categories.map((c) => c.name), ['Canais de texto', 'Canais de voz']);
  const catName = (id) => community.categories.find((c) => c.id === id)?.name;
  assert.deepEqual(community.channels.map((c) => [c.name, c.type, catName(c.category_id)]), [['geral', 'text', 'Canais de texto'], ['Sala geral', 'voice', 'Canais de voz']]);
  general = community.channels.find((c) => c.name === 'geral');
  r = await alice.call('POST', '/api/communities', { name: 'Segunda' });
  assert.equal(r.status, 402, 'free plan allows one community');
});

test('join public community, send message, mention notification and realtime delivery', async () => {
  let r = await bob.call('POST', `/api/communities/${community.id}/join`, {});
  assert.equal(r.data.status, 'joined');
  const sock = ioc(BASE, { extraHeaders: { cookie: alice.cookie }, transports: ['websocket'] });
  await new Promise((res, rej) => { sock.on('connect', res); sock.on('connect_error', rej); });
  const sub = await sock.emitWithAck('channel:subscribe', { channel_id: general.id });
  assert.equal(sub.ok, true);
  const got = new Promise((res) => sock.on('message:new', res));
  const notif = new Promise((res) => sock.on('notification', res));
  r = await bob.call('POST', `/api/channels/${general.id}/messages`, { content: 'Olá @alice, tudo bem?' });
  assert.equal(r.status, 201);
  const msg = await got;
  assert.equal(msg.content, 'Olá @alice, tudo bem?');
  assert.equal((await notif).type, 'mention');
  // edit + reaction + pin permission
  r = await bob.call('PATCH', `/api/channels/${general.id}/messages/${msg.id}`, { content: 'editada' });
  assert.equal(r.data.content, 'editada');
  r = await alice.call('PATCH', `/api/channels/${general.id}/messages/${msg.id}`, { content: 'hack' });
  assert.equal(r.status, 403, 'cannot edit others messages');
  r = await alice.call('PUT', `/api/channels/${general.id}/messages/${msg.id}/reactions/${encodeURIComponent('👍')}`);
  assert.equal(r.status, 200);
  r = await bob.call('PUT', `/api/channels/${general.id}/pins/${msg.id}`);
  assert.equal(r.status, 403, 'members cannot pin');
  r = await alice.call('PUT', `/api/channels/${general.id}/pins/${msg.id}`);
  assert.equal(r.status, 200);
  r = await bob.call('GET', `/api/search/messages?q=editada&community_id=${community.id}`);
  assert.equal(r.data.length, 1);
  // report reaches the community moderation queue
  r = await alice.call('POST', '/api/reports', { target_type: 'message', target_id: msg.id, channel_id: general.id, reason: 'spam' });
  assert.equal(r.status, 201);
  r = await alice.call('GET', `/api/communities/${community.id}/reports`);
  assert.equal(r.status, 200);
  assert.equal(r.data.length, 1);
  r = await alice.call('POST', `/api/communities/${community.id}/reports/${r.data[0].id}`, { status: 'dismissed' });
  assert.equal(r.status, 200);
  r = await alice.call('GET', `/api/communities/${community.id}/reports?status=closed`);
  assert.equal(r.data.length, 1);
  r = await bob.call('GET', `/api/communities/${community.id}/reports`);
  assert.equal(r.status, 403, 'members cannot see the moderation queue');
  sock.close();
});

test('private channel is invisible to non-allowed members', async () => {
  let r = await alice.call('POST', `/api/communities/${community.id}/channels`, { name: 'staff', type: 'text', is_private: true });
  assert.equal(r.status, 201);
  const staffId = r.data.id;
  r = await bob.call('GET', `/api/communities/${community.id}`);
  assert.ok(!r.data.channels.find((c) => c.id === staffId));
  r = await bob.call('GET', `/api/channels/${staffId}/messages`);
  assert.equal(r.status, 404);
  r = await bob.call('POST', `/api/channels/${staffId}/messages`, { content: 'oi' });
  assert.equal(r.status, 404);
  r = await bob.call('GET', `/api/search/messages?q=oi&channel_id=${staffId}`);
  assert.equal(r.status, 404);
});

test('moderation: timeout, kick, ban and role hierarchy', async () => {
  const mod = community.roles.find((x) => x.key === 'moderator');
  const member = community.roles.find((x) => x.key === 'member');
  let r = await bob.call('POST', `/api/communities/${community.id}/members/${community.owner_id}/kick`, {});
  assert.equal(r.status, 403);
  const bobId = (await bob.call('GET', '/api/auth/me')).data.user.id;
  r = await alice.call('POST', `/api/communities/${community.id}/members/${bobId}/timeout`, { minutes: 10 });
  assert.equal(r.status, 200);
  r = await bob.call('POST', `/api/channels/${general.id}/messages`, { content: 'posso falar?' });
  assert.equal(r.status, 403);
  await alice.call('POST', `/api/communities/${community.id}/members/${bobId}/timeout`, { minutes: 0 });
  r = await alice.call('PATCH', `/api/communities/${community.id}/members/${bobId}`, { role_ids: [member.id, mod.id] });
  assert.equal(r.status, 200);
  r = await carol.call('POST', `/api/communities/${community.id}/join`, {});
  const carolId = (await carol.call('GET', '/api/auth/me')).data.user.id;
  r = await bob.call('POST', `/api/communities/${community.id}/members/${carolId}/kick`, { reason: 'teste' });
  assert.equal(r.status, 200, 'moderator can kick member');
  r = await bob.call('POST', `/api/communities/${community.id}/members/${carolId}/ban`, {});
  assert.equal(r.status, 403, 'moderator cannot ban by default');
  r = await alice.call('POST', `/api/communities/${community.id}/members/${carolId}/ban`, { reason: 'spam' });
  assert.equal(r.status, 200);
  r = await carol.call('POST', `/api/communities/${community.id}/join`, {});
  assert.equal(r.status, 403, 'banned user cannot rejoin');
  r = await alice.call('GET', `/api/communities/${community.id}/audit-log`);
  assert.equal(r.status, 402, 'audit log requires Pro');
});

test('invites, DMs, friends and blocks', async () => {
  let r = await alice.call('POST', `/api/communities/${community.id}/invites`, { max_uses: 1 });
  const code = r.data.code;
  r = await carol.call('POST', `/api/invites/${code}/accept`);
  assert.equal(r.status, 403, 'ban blocks invite use');
  r = await bob.call('POST', '/api/users/me/friends', { username: 'alice' });
  assert.equal(r.data.status, 'pending');
  r = await alice.call('GET', '/api/users/me/relationships');
  await alice.call('POST', `/api/users/me/friends/${r.data.incoming[0].id}/accept`);
  const aliceId = (await alice.call('GET', '/api/auth/me')).data.user.id;
  r = await bob.call('POST', '/api/dms', { user_id: aliceId });
  assert.ok(r.status === 201 || r.status === 200);
  const dm = r.data;
  r = await bob.call('POST', `/api/channels/${dm.id}/messages`, { content: 'oi alice' });
  assert.equal(r.status, 201);
  r = await carol.call('GET', `/api/channels/${dm.id}/messages`);
  assert.equal(r.status, 404, 'outsiders cannot read DMs');
  const bobId = (await bob.call('GET', '/api/auth/me')).data.user.id;
  await alice.call('POST', `/api/users/me/blocks/${bobId}`);
  r = await bob.call('POST', `/api/channels/${dm.id}/messages`, { content: 'ainda aí?' });
  assert.equal(r.status, 403, 'blocked users cannot DM');
});

test('events and forum', async () => {
  let r = await alice.call('POST', `/api/communities/${community.id}/events`, { title: 'Live de lançamento', starts_at: Date.now() + 3600e3 });
  assert.equal(r.status, 201);
  r = await bob.call('PUT', `/api/events/${r.data.id}/rsvp`);
  assert.equal(r.data.going, true);
  r = await alice.call('POST', `/api/communities/${community.id}/channels`, { name: 'discussões', type: 'forum' });
  assert.equal(r.status, 201);
  const forum = r.data;
  r = await bob.call('POST', `/api/channels/${forum.id}/posts`, { title: 'Dúvida sobre Node', content: 'Qual versão usar?' });
  assert.equal(r.status, 201);
  const post = r.data;
  r = await alice.call('POST', `/api/posts/${post.id}/comments`, { content: 'Use a LTS.' });
  assert.equal(r.status, 201);
  r = await alice.call('PUT', `/api/posts/${post.id}/like`);
  assert.equal(r.data.likes, 1);
});

test('AI and billing report honest configuration errors', async () => {
  let r = await alice.call('POST', `/api/ai/channels/${general.id}/summarize`, {});
  assert.equal(r.status, 402, 'AI requires Business plan');
  r = await alice.call('POST', '/api/billing/checkout', { plan: 'pro', interval: 'year' });
  assert.equal(r.status, 503);
  assert.match(r.data.error, /STRIPE_SECRET_KEY/);
  r = await alice.call('POST', '/api/billing/sync', { session_id: 'cs_test_123' });
  assert.equal(r.status, 503);
});

test('platform admin: overview, manual plan grant, plan editing', async () => {
  let r = await bob.call('GET', '/api/admin/overview');
  assert.equal(r.status, 403);
  r = await alice.call('GET', '/api/admin/overview');
  assert.equal(r.status, 200);
  assert.equal(r.data.users_total, 3);
  const aliceId = (await alice.call('GET', '/api/auth/me')).data.user.id;
  r = await alice.call('POST', `/api/admin/users/${aliceId}/plan`, { plan: 'business' });
  assert.equal(r.status, 200);
  r = await alice.call('GET', `/api/communities/${community.id}/audit-log`);
  assert.equal(r.status, 200, 'business plan unlocks audit log');
  assert.ok(r.data.some((a) => a.action === 'member.ban'));
  r = await alice.call('POST', '/api/communities', { name: 'Segunda comunidade' });
  assert.equal(r.status, 201);
  const plans = (await alice.call('GET', '/api/admin/plans')).data;
  const free = plans.find((p) => p.key === 'free');
  r = await alice.call('PUT', '/api/admin/plans/free', { ...free, limits: { ...free.limits, max_communities: 3 } });
  assert.equal(r.data.limits.max_communities, 3);
  r = await alice.call('GET', '/api/billing/plans');
  assert.equal(r.data.plans.find((p) => p.key === 'pro').price_yearly_cents, Math.round(2990 * 12 * 0.8));
});

test('platform admin: Stripe connection from the panel', async () => {
  let r = await bob.call('GET', '/api/admin/stripe');
  assert.equal(r.status, 403);
  r = await alice.call('GET', '/api/admin/stripe');
  assert.equal(r.status, 200);
  assert.equal(r.data.configured, false);
  assert.match(r.data.webhook_url, /\/api\/billing\/webhook$/);
  r = await alice.call('PUT', '/api/admin/stripe', { secret_key: 'pk_test_abc' });
  assert.equal(r.status, 400, 'publishable key rejected');
  r = await alice.call('PUT', '/api/admin/stripe', { webhook_secret: 'whsec_abc123' });
  assert.equal(r.status, 200);
  assert.equal(r.data.webhook_configured, true);
  assert.equal(JSON.stringify(r.data).includes('whsec_abc123'), false, 'secret never returned');
  r = await alice.call('GET', '/api/admin/settings');
  assert.equal(JSON.stringify(r.data).includes('whsec_'), false, 'secrets not in public settings');
  r = await alice.call('DELETE', '/api/admin/stripe');
  assert.equal(r.data.webhook_configured, false);
});

test('webhook posts into channel', async () => {
  let r = await alice.call('POST', `/api/communities/${community.id}/webhooks`, { name: 'CI', channel_id: general.id });
  assert.equal(r.status, 201);
  const res = await fetch(r.data.url.replace(/^http:\/\/localhost:\d+/, BASE), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: 'Build passou ✅' }) });
  assert.equal(res.status, 201);
  r = await alice.call('GET', `/api/channels/${general.id}/messages`);
  assert.equal(r.data.at(-1).author.username, 'CI');
});
