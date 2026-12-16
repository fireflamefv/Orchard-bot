'use strict';
/**
 * Integration test for the analytics website + analytics hooks.
 *
 * Runs REAL HTTP requests against the REAL Express app with a throwaway data directory and a
 * MOCKED Discord client/OAuth token exchange. Discord itself is never contacted: this is a
 * mocked test, not a live Discord test.
 *
 * Dashboard authorization is Discord OAuth only. The harness signs in through the real
 * /api/management-auth/start | /callback routes and then behaves like a browser (same-origin
 * Origin header, session cookie) for every subsequent request.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const http = require('node:http');

const PORT = 3737;
const BASE = `http://127.0.0.1:${PORT}`;
const GUILD_ID = '800000000000000007';
const OTHER_GUILD = '800000000000000008';
const DEV_ROLE = '800000000000000070';
const MANAGER_ROLE = '800000000000000071';

// MUST be set before any repo module is required (they read env at load time).
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-test-'));
process.env.ORCHARD_DATA_DIR = tmpDir;
process.env.DASHBOARD_NO_OPEN = 'true';
process.env.DISCORD_TOKEN = process.env.DISCORD_TOKEN || 'test-only-not-a-real-token';
process.env.DISCORD_CLIENT_ID = '123456789012345678';
process.env.DISCORD_CLIENT_SECRET = 'integration-client-secret-not-real';
process.env.DISCORD_OAUTH_REDIRECT_URI = `${BASE}/api/management-auth/callback`;

const store = require('../src/store');
const analytics = require('../dashboard/lib/analytics');
const roles = require('../src/managementRoles');
const { archiveTranscript } = require('../src/transcriptArchive');
const { startDashboard, stopDashboard } = require('../dashboard/server');

let failures = 0;
const ok = (name) => console.log(`  ✓ ${name}`);
async function step(name, fn) {
  try { await fn(); ok(name); }
  catch (err) { failures += 1; console.error(`  ✗ ${name}\n    ${err.stack || err}`); }
}

// Raw HTTP GET with a fresh socket (bypasses undici keep-alive pooling, which holds dead
// connections after stopDashboard() and breaks fetch() across a dashboard restart).
function rawGet(pathName, headers = {}, port = PORT) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathName, agent: false, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('rawGet timed out')));
  });
}

// ── Mocked Discord identity ─────────────────────────────────────────────────
const users = {
  developer: { id: '800000000000000090', username: 'manager.one' },
  manager: { id: '800000000000000091', username: 'ordinary.manager' },
};
let currentUser = users.developer;
let memberRoles = new Set([DEV_ROLE]);

const guildObject = {
  id: GUILD_ID,
  name: 'Orchard Test',
  ownerId: '800000000000000099',
  members: {
    // OAuth passes { user }; profile enrichment passes a plain ID. The harness deliberately has
    // no member cache, so live enrichment reports "unavailable" (null) as designed.
    fetch: async arg => {
      if (typeof arg === 'string') return null;
      const { user } = arg;
      return { id: user, guild: { id: GUILD_ID }, roles: { cache: new Map([...memberRoles].map(id => [id, { id, name: id, permissions: { has: () => false } }])) }, permissions: { has: () => true } };
    },
    me: {},
  },
  roles: {
    fetch: async () => new Map([
      [DEV_ROLE, { id: DEV_ROLE, name: 'Developer' }],
      [MANAGER_ROLE, { id: MANAGER_ROLE, name: 'Manager' }],
      ['800000000000000072', { id: '800000000000000072', name: 'Other' }],
    ]),
  },
};
const fakeClient = () => ({
  isReady: () => true,
  user: { tag: 'Orchard#0001', username: 'Orchard' },
  guilds: { cache: new Map([[GUILD_ID, guildObject]]) },
  uptime: 65_000,
});

/** Stands in for discord.com: the real OAuth module validates and uses these responses. */
async function oauthFetch(url) {
  if (url.endsWith('/oauth2/token')) return { ok: true, json: async () => ({ access_token: 'integration-access-token', token_type: 'Bearer' }) };
  if (url.endsWith('/users/@me')) return { ok: true, json: async () => ({ id: currentUser.id, username: currentUser.username }) };
  throw new Error(`Unexpected OAuth fetch: ${url}`);
}

/** Roles each test identity currently holds in the mocked guild. */
function rolesFor(user) { return user === users.developer ? new Set([DEV_ROLE]) : new Set([MANAGER_ROLE]); }
/** Complete the real Discord sign-in flow and return the session cookie pair. */
async function login(user = users.developer, guildId = GUILD_ID, port = PORT) {
  currentUser = user;
  const start = await rawGet(`/api/management-auth/start?guildId=${guildId}`, {}, port);
  assert.equal(start.status, 302, `sign-in start should redirect (got ${start.status})`);
  const location = new URL(start.headers.location);
  assert.equal(location.host, 'discord.com');
  const state = location.searchParams.get('state');
  const stateCookie = String([].concat(start.headers['set-cookie'])[0]).split(';')[0];
  const callback = await rawGet(`/api/management-auth/callback?state=${state}&code=integration-code`, { cookie: stateCookie }, port);
  assert.equal(callback.status, 302, `callback should succeed (got ${callback.status})`);
  const cookies = [].concat(callback.headers['set-cookie'] || []);
  const session = cookies.find(c => c.startsWith('orchard_discord_session='));
  assert.ok(session, 'session cookie issued');
  return session.split(';')[0];
}
/** Sign in as one of the test identities with that identity's current roles. */
async function loginAs(user, port = PORT) {
  memberRoles = rolesFor(user);
  return login(user, GUILD_ID, port);
}

// ── Browser-like authenticated client ──────────────────────────────────────
// Injects the session cookie and, for mutations, the same-origin Origin header that a browser
// sends. Tests that need an anonymous or cross-origin request use anon()/explicit headers.
let authCookie = '';
const realFetch = globalThis.fetch;
const anon = (pathName, init = {}) => realFetch(BASE + pathName, init);
globalThis.fetch = (input, init = {}) => {
  if (typeof input !== 'string' || !input.startsWith(BASE)) return realFetch(input, init);
  const headers = { ...(init.headers || {}) };
  const method = String(init.method || 'GET').toUpperCase();
  if (!headers.cookie && !headers.Cookie && authCookie) headers.cookie = authCookie;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !headers.origin && !headers.Origin && authCookie) headers.origin = BASE;
  return realFetch(input, { ...init, headers });
};

const getJson = async (url) => { const r = await fetch(BASE + url); const body = await r.json().catch(() => null); return { status: r.status, body }; };
const daysAgo = (n, hours = 0) => new Date(Date.now() - n * 86400000 - hours * 3600000).toISOString();

async function seed() {
  // "Two hours ago" must still be today, otherwise this suite fails in the first hours after
  // midnight. Clamp the timestamp into the current UTC day.
  const nowMs = Date.now();
  const startOfUtcDay = new Date(nowMs);
  startOfUtcDay.setUTCHours(0, 0, 0, 0);
  const t1Created = new Date(Math.min(nowMs - 1000, Math.max(startOfUtcDay.getTime() + 60000, nowMs - 7200000))).toISOString();
  const mk = (channelId, extra) => store.saveTicket({
    channelId, guildId: GUILD_ID, ownerId: '800000000000000099', ownerName: 'Owner X', ownerAvatar: null,
    number: 0, type: 'support', panelName: 'Support Panel', status: 'open',
    createdAt: t1Created, lastActiveAt: t1Created, ...extra,
  });

  await mk('1111111111111111111', { number: 1, type: 'support', ownerId: '800000000000000001', ownerName: 'Owner One', createdAt: t1Created, lastActiveAt: t1Created, reasonText: 'how to download the mod',
    totalMessages: 5, staffMessageCount: 2, messagesByStaff: { '800000000000000101': 2 }, staffIds: ['800000000000000101'],
    staffNames: { '800000000000000101': 'Staff One' }, firstResponseAt: new Date(new Date(t1Created).getTime() + 300000).toISOString(), firstResponderId: '800000000000000101', firstResponderName: 'Staff One' });

  const t2Created = daysAgo(3);
  await mk('2222222222222222222', { number: 2, type: 'billing', ownerId: '800000000000000002', ownerName: 'Owner Two', status: 'closed', createdAt: t2Created, closedAt: new Date(new Date(t2Created).getTime() + 7200000).toISOString(), reasonText: 'How to download the mod',
    closedBy: '800000000000000101', closedByName: 'Staff One' });

  const t3Created = daysAgo(10);
  await mk('3333333333333333333', { number: 3, type: 'support', ownerId: '800000000000000003', ownerName: 'Owner Three', status: 'closed', createdAt: t3Created, closedAt: new Date(new Date(t3Created).getTime() + 5400000).toISOString(),
    totalMessages: 9, staffMessageCount: 4, messagesByStaff: { '800000000000000101': 3, '800000000000000102': 1 }, staffIds: ['800000000000000101', '800000000000000102'],
    staffNames: { '800000000000000101': 'Staff One', '800000000000000102': 'Staff Two' }, firstResponseAt: new Date(new Date(t3Created).getTime() + 180000).toISOString(), firstResponderId: '800000000000000101', firstResponderName: 'Staff One' });

  // Legacy record: missing every analytics field — must not crash anything.
  await store.saveTicket({ channelId: '4444444444444444444', guildId: GUILD_ID, ownerId: '800000000000000004', number: 4, type: 'support', panelName: 'Support Panel', status: 'open', createdAt: daysAgo(1) });

  const t5Created = daysAgo(400);
  await mk('5555555555555555555', { number: 5, type: 'billing', ownerId: '800000000000000005', ownerName: 'Owner Five', status: 'closed', createdAt: t5Created, closedAt: new Date(new Date(t5Created).getTime() + 1800000).toISOString(),
    totalMessages: 12, staffMessageCount: 4, messagesByStaff: { '800000000000000102': 4 }, staffIds: ['800000000000000102'],
    staffNames: { '800000000000000102': 'Staff Two' }, closedBy: '800000000000000102', closedByName: 'Staff Two' });

  // Analytics-hook style writes (message counting + close + transcript).
  const t1 = await store.getTicket('1111111111111111111');
  await analytics.recordTicketMessage(t1, { author: { id: '800000000000000101', bot: false, username: 'Staff One' } }, { permissions: { has: () => true } });
  await analytics.recordTicketOpened(t1, { id: '800000000000000001', username: 'Owner One' });
  const t2Closed = await store.getTicket('2222222222222222222');
  await analytics.recordTicketClosed(t2Closed, '800000000000000101', 'Staff One');
  await analytics.recordTicketClosed(t2Closed, '800000000000000101', 'Staff One'); // dedupe check

  const archived = archiveTranscript('transcript-closed-0002-2222222222222222222.html', '<!DOCTYPE html><html><head><title>t2</title></head><body>Ticket #2 transcript</body></html>');
  await analytics.recordTranscriptGenerated(t2Closed, archived.file, '800000000000000101', 'Staff One');

  // Cross-server records that must never appear in this server's dashboard.
  await store.saveTicket({ channelId: '6666666666666666666', guildId: OTHER_GUILD, ownerId: '800000000000000010', ownerName: 'OtherGuildSecret', number: 9, type: 'support', status: 'open', createdAt: t1Created, reasonText: 'OtherGuildSecret reason' });
  await store.saveApplication({ id: 'other-guild-app', guildId: OTHER_GUILD, username: 'OtherGuildSecret', type: 'staff', status: 'pending', createdAt: t1Created, answers: [] });
}

(async () => {
  console.log('Seeding test data in', tmpDir);
  await seed();
  await roles.change(GUILD_ID, { developerRoleId: DEV_ROLE, managementRoleIds: [MANAGER_ROLE], expectedRevision: 0, actor: { id: users.developer.id, name: users.developer.username }, action: 'setup' });

  console.log('\nStarting analytics website…');
  const mainClient = fakeClient();
  const started = await startDashboard({ client: mainClient, port: PORT, oauthFetch });
  assert.equal(started.started, true, `dashboard should start: ${started.error || ''}`);
  ok('dashboard listening on 127.0.0.1 with Discord OAuth');

  console.log('\nRunning checks…');

  await step('Unauthenticated visitors cannot reach pages or APIs', async () => {
    assert.equal((await anon('/api/status')).status, 401);
    assert.equal((await anon('/api/dashboard?range=all')).status, 401);
    assert.equal((await anon('/api/export?type=ticket-history&format=json')).status, 401);
    assert.equal((await anon('/api/staff-profiles')).status, 401);
    assert.equal((await anon('/api/management-roles')).status, 401);
    const page = await rawGet('/');
    assert.equal(page.status, 302);
    assert.equal(page.headers.location, '/login');
    const loginPage = await rawGet('/login');
    assert.equal(loginPage.status, 200);
    const loginHtml = loginPage.body.toString('utf8');
    assert.match(loginHtml, /Sign in with Discord/);
    assert.match(loginHtml, /Tiger Market Dashboard/);
    assert.match(loginHtml, /Open sign-in help/);
    assert.doesNotMatch(loginHtml, /ACCESS TOKEN|Access token|accessToken/, 'no shared-token field');
    assert.doesNotMatch(loginHtml, /name="username"|name="password"/, 'no local account form');
    assert.match(loginHtml, /\/icons\/tiger-192\.png/, 'the real Tiger Market logo is used, not a placeholder');
    // The sign-in flow ends on discord.com. form-action applies to redirect targets too, so a
    // 'self'-only policy silently blocks the whole sign-in — the browser never leaves the page.
    assert.match(String(loginPage.headers['content-security-policy'] || ''), /form-action 'self' https:\/\/discord\.com/);
    assert.match(loginHtml, /action="\/api\/management-auth\/start"/, 'no-JavaScript fallback stays in place');
    const loginJs = await rawGet('/js/login.js?v=3');
    assert.equal(loginJs.status, 200);
    assert.match(String(loginJs.headers['cache-control'] || ''), /no-store/, 'the sign-in script is never cached');
    assert.match(loginJs.body.toString('utf8'), /location\.assign/, 'the build navigates instead of posting the form');
    const logo = await rawGet('/icons/tiger-192.png');
    assert.equal(logo.status, 200, 'the logo asset is served');
    assert.match(String(logo.headers['content-type'] || ''), /image\/png/);
    assert.equal((await rawGet('/index.html')).status, 302);
  });

  await step('Legacy shared-token, individual-account and forged-cookie bypasses are gone', async () => {
    // The removed account login endpoint must not exist in any form.
    for (const method of ['POST', 'GET']) {
      const res = await anon('/api/management-auth/login', { method, headers: { origin: BASE, 'content-type': 'application/json' }, body: method === 'POST' ? '{"username":"manager.one","password":"x"}' : undefined });
      assert.ok([401, 404, 405].includes(res.status), `legacy login must not work (got ${res.status})`);
    }
    // Old shared dashboard token cookie and old management account cookie carry no authority.
    for (const cookie of ['orchard_management=' + 'a'.repeat(64), 'orchard_session=whatever', 'orchard_discord_session=' + 'b'.repeat(64)]) {
      assert.equal((await anon('/api/status', { headers: { cookie } })).status, 401);
      assert.equal((await rawGet('/api/dashboard?range=all', { cookie })).status, 401);
    }
    // Spoofed TLS headers do not create a session either (no trusted proxy configured).
    assert.equal((await anon('/api/status', { headers: { 'x-forwarded-proto': 'https' } })).status, 401);
    // There is no page that offers a token login.
    assert.equal((await rawGet('/auth/login')).status, 404);
  });

  await step('A current guild membership is required at the callback', async () => {
    const originalFetch = guildObject.members.fetch;
    guildObject.members.fetch = async ({ user }) => ({ id: user, guild: { id: OTHER_GUILD }, roles: { cache: new Set([DEV_ROLE]) } });
    const start = await rawGet(`/api/management-auth/start?guildId=${GUILD_ID}`);
    const state = new URL(start.headers.location).searchParams.get('state');
    const stateCookie = String([].concat(start.headers['set-cookie'])[0]).split(';')[0];
    const callback = await rawGet(`/api/management-auth/callback?state=${state}&code=abc`, { cookie: stateCookie });
    assert.equal(callback.status, 403, 'membership of another guild is not membership of this guild');
    guildObject.members.fetch = originalFetch;
  });

  await step('A user without an authorized role is refused at the callback', async () => {
    memberRoles = new Set(['800000000000000072']);
    const start = await rawGet(`/api/management-auth/start?guildId=${GUILD_ID}`);
    const state = new URL(start.headers.location).searchParams.get('state');
    const stateCookie = String([].concat(start.headers['set-cookie'])[0]).split(';')[0];
    const callback = await rawGet(`/api/management-auth/callback?state=${state}&code=abc`, { cookie: stateCookie });
    assert.equal(callback.status, 403);
    assert.ok(!String(callback.headers['set-cookie'] || '').includes('orchard_discord_session='));
    memberRoles = new Set([DEV_ROLE]);
  });

  await step('Sign-in rejects unknown guilds and replayed state', async () => {
    assert.equal((await rawGet('/api/management-auth/start?guildId=800000000000000999')).status, 400);
    const start = await rawGet(`/api/management-auth/start?guildId=${GUILD_ID}`);
    const state = new URL(start.headers.location).searchParams.get('state');
    const stateCookie = String([].concat(start.headers['set-cookie'])[0]).split(';')[0];
    assert.equal((await rawGet(`/api/management-auth/callback?state=${state}&code=abc`)).status, 403, 'state cookie required');
    assert.equal((await rawGet(`/api/management-auth/callback?state=${state}&code=abc`, { cookie: stateCookie })).status, 302);
    assert.equal((await rawGet(`/api/management-auth/callback?state=${state}&code=abc`, { cookie: stateCookie })).status, 403, 'state is single-use');
  });

  await step('Developer Role session gets full management access; cookies are hardened', async () => {
    const start = await rawGet(`/api/management-auth/start?guildId=${GUILD_ID}`);
    const state = new URL(start.headers.location).searchParams.get('state');
    const stateCookie = String([].concat(start.headers['set-cookie'])[0]).split(';')[0];
    const callback = await rawGet(`/api/management-auth/callback?state=${state}&code=abc`, { cookie: stateCookie });
    const raw = [].concat(callback.headers['set-cookie']).find(c => c.startsWith('orchard_discord_session='));
    assert.match(raw, /HttpOnly/i);
    assert.match(raw, /SameSite=Lax/i);
    authCookie = raw.split(';')[0];
    const session = await getJson('/api/management-auth/session');
    assert.equal(session.status, 200);
    assert.equal(session.body.user.username, users.developer.username);
    assert.equal(session.body.user.isDeveloper, true);
    assert.equal(session.body.guild.id, GUILD_ID);
    assert.deepEqual(session.body.guilds.map(g => g.id), [GUILD_ID], 'the session payload lists only the authorized server');
    assert.equal((await getJson('/api/management-auth/admin-check')).status, 200);
    assert.equal((await getJson('/api/dashboard?range=all')).status, 200);
    assert.equal((await getJson('/api/status')).status, 200);
    // CSRF: state-changing requests need a same-origin Origin header.
    const evil = await anon('/api/management-auth/logout', { method: 'POST', headers: { cookie: authCookie, origin: 'https://evil.example' } });
    assert.equal(evil.status, 403);
    const evilPut = await anon('/api/settings', { method: 'PUT', headers: { cookie: authCookie, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(evilPut.status, 403);
    const noOrigin = await anon('/api/settings', { method: 'PUT', headers: { cookie: authCookie, 'content-type': 'application/json' }, body: '{}' });
    assert.equal(noOrigin.status, 403);
  });

  await step('A Management Role holder has full access but cannot change role configuration', async () => {
    const managerCookie = await loginAs(users.manager);
    authCookie = managerCookie;
    const session = await getJson('/api/management-auth/session');
    assert.equal(session.status, 200);
    assert.equal(session.body.user.level, 'manager');
    assert.equal(session.body.user.isDeveloper, false);
    assert.equal((await getJson('/api/dashboard?range=all')).status, 200);
    assert.equal((await getJson('/api/cooldowns')).status, 200);
    const config = await getJson('/api/management-roles');
    assert.equal(config.status, 200);
    assert.equal(config.body.isDeveloper, false);
    const denied = await fetch(BASE + '/api/management-roles', { method: 'PUT', headers: { cookie: managerCookie, origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ guildId: GUILD_ID, revision: config.body.revision, managementRoleIds: [MANAGER_ROLE] }) });
    assert.equal(denied.status, 403, 'management roles may not change role configuration');
    // Manager sees the Discord guild name (server-resolved, never client-supplied).
    assert.equal(session.body.guild.name, 'Orchard Test');
    authCookie = await loginAs(users.developer);
  });

  await step('Revoking a role invalidates the session immediately', async () => {
    const cookie = await loginAs(users.manager);
    authCookie = cookie;
    assert.equal((await getJson('/api/dashboard?range=all')).status, 200);
    memberRoles = new Set(); // role removed in Discord between requests
    const revoked = await anon('/api/dashboard?range=all', { headers: { cookie } });
    assert.equal(revoked.status, 403);
    assert.equal((await anon('/api/management-auth/session', { headers: { cookie } })).status, 401, 'revoked session is destroyed');
    authCookie = await loginAs(users.developer);
  });

  await step('Cross-server data is unreachable by ID, export, submission or transcript', async () => {
    assert.equal((await getJson('/api/history/6666666666666666666')).status, 404);
    assert.equal((await getJson('/api/history/6666666666666666666/transcript')).status, 404);
    assert.equal((await getJson('/api/applications/submissions/other-guild-app')).status, 404);
    assert.equal((await getJson('/api/history?guildId=' + OTHER_GUILD)).status, 403);
    assert.equal((await fetch(BASE + '/api/export?type=ticket-history&format=json&range=all&guildId=' + OTHER_GUILD)).status, 403);
    const history = await (await fetch(BASE + '/api/history?range=all')).text();
    assert.ok(!history.includes('OtherGuildSecret'));
    assert.ok(!(await (await fetch(BASE + '/api/export?type=ticket-history&format=json&range=all')).text()).includes('OtherGuildSecret'));
  });

  await step('Role configuration: developer-only writes, protected Developer Role, stale revisions rejected', async () => {
    let config = (await getJson('/api/management-roles')).body;
    const put = (body, cookie = authCookie) => anon('/api/management-roles', { method: 'PUT', headers: { cookie, origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    authCookie = await loginAs(users.developer);
    assert.equal((await put({ guildId: GUILD_ID, revision: config.revision, managementRoleIds: [config.developerRoleId] })).status, 422, 'Developer Role cannot be selected as a Management Role');
    assert.equal((await put({ guildId: GUILD_ID, revision: config.revision, managementRoleIds: ['800000000000000999'] })).status, 422, 'unknown role rejected');
    assert.equal((await put({ guildId: GUILD_ID, revision: config.revision, managementRoleIds: [MANAGER_ROLE], developerRoleId: '800000000000000072' })).status, 422, 'Developer Role cannot be changed here');
    assert.equal((await put({ guildId: GUILD_ID, revision: config.revision, managementRoleIds: [MANAGER_ROLE] })).status, 200);
    config = (await getJson('/api/management-roles')).body;
    assert.equal(config.revision, 2);
    assert.equal((await put({ guildId: GUILD_ID, revision: 1, managementRoleIds: [MANAGER_ROLE] })).status, 409, 'stale revision rejected');
  });

  await step('Concurrent role updates cannot overwrite each other', async () => {
    const config = (await getJson('/api/management-roles')).body;
    const body = JSON.stringify({ guildId: GUILD_ID, revision: config.revision, managementRoleIds: [MANAGER_ROLE, '800000000000000072'] });
    const send = () => anon('/api/management-roles', { method: 'PUT', headers: { cookie: authCookie, origin: BASE, 'content-type': 'application/json' }, body });
    const results = await Promise.all([send(), send(), send()]);
    const statuses = results.map(r => r.status).sort();
    assert.deepEqual(statuses, [200, 409, 409], `exactly one writer may win (got ${statuses})`);
    const saved = (await getJson('/api/management-roles')).body;
    assert.deepEqual(saved.managementRoleIds, [MANAGER_ROLE, '800000000000000072']);
    assert.equal(saved.revision, config.revision + 1);
    // Restore just the manager role for the remaining checks.
    authCookie = await loginAs(users.developer);
    const restore = await anon('/api/management-roles', { method: 'PUT', headers: { cookie: authCookie, origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ guildId: GUILD_ID, revision: saved.revision, managementRoleIds: [MANAGER_ROLE] }) });
    assert.equal(restore.status, 200);
  });

  await step('Host recovery command refuses to act without explicit confirmation', async () => {
    const { execFileSync } = require('node:child_process');
    const cli = path.resolve(__dirname, '../scripts/recover-developer-role.js');
    const run = args => {
      try { execFileSync(process.execPath, [cli, ...args], { env: { ...process.env, ORCHARD_DATA_DIR: tmpDir }, encoding: 'utf8', stdio: 'pipe' }); return 0; }
      catch (error) { return error.status; }
    };
    assert.equal(run([]), 2, 'usage error without arguments');
    assert.equal(run([GUILD_ID, '800000000000000072']), 2, 'refuses without --confirm');
    const status = execFileSync(process.execPath, [cli, GUILD_ID, '--status'], { env: { ...process.env, ORCHARD_DATA_DIR: tmpDir }, encoding: 'utf8' });
    assert.match(status, new RegExp(`Developer Role: ${DEV_ROLE}`));
    assert.equal(roles.get(GUILD_ID).developerRoleId, DEV_ROLE, 'status mode never writes');
  });

  await step('Cooldown calculation uses real openings, guild scope, both rules and bypass roles', async () => {
    const c = require('../src/cooldowns');
    const now = Date.now(), userId = '800000000000000001';
    const config = { enabled: true, globalSeconds: 60, categorySeconds: { support: 300, billing: 0 }, bypassRoleIds: ['800000000000000777'] };
    const record = { config, cleared: {} };
    const tickets = [{ guildId: GUILD_ID, ownerId: userId, type: 'support', createdAt: new Date(now - 120000).toISOString() }, { guildId: OTHER_GUILD, ownerId: userId, type: 'support', createdAt: new Date(now).toISOString() }];
    assert.equal(c.calculate(record, tickets, GUILD_ID, userId, 'support', now).remainingMs, 180000);
    assert.equal(c.calculate(record, tickets, GUILD_ID, userId, 'billing', now), null);
    const recent = [...tickets, { guildId: GUILD_ID, ownerId: userId, type: 'billing', createdAt: new Date(now - 30000).toISOString() }];
    assert.equal(c.calculate(record, recent, GUILD_ID, userId, 'billing', now).remainingMs, 30000, 'global rule follows any ticket');
    assert.equal(c.calculate({ config: { ...config, enabled: false }, cleared: {} }, recent, GUILD_ID, userId, 'support', now), null);
    assert.match(c.message(c.calculate(record, tickets, GUILD_ID, userId, 'support', now)), /3 minutes/);
    assert.equal(c.calculate({ config, cleared: { [userId]: now } }, tickets, GUILD_ID, userId, 'support', now), null);
    await c.saveConfig(GUILD_ID, config);
    const bypass = await c.check(GUILD_ID, userId, 'support', { roles: ['800000000000000777'] });
    assert.equal(bypass, null);
    assert.equal(c.validateConfig({ ...config, globalSeconds: -1 }).errors.length > 0, true);
  });

  await step('Cooldown dashboard API is management-only and validates, saves, lists and clears', async () => {
    const headers = { cookie: authCookie, origin: BASE, 'content-type': 'application/json' };
    assert.equal((await anon('/api/cooldowns')).status, 401);
    memberRoles = rolesFor(users.manager);
    const managerCookie = await login(users.manager);
    assert.equal((await anon('/api/cooldowns', { headers: { cookie: managerCookie } })).status, 200, 'Management Role holders have full management access');
    memberRoles = rolesFor(users.developer);
    const badOrigin = await anon('/api/cooldowns', { method: 'PUT', headers: { ...headers, origin: 'https://evil.example' }, body: '{}' });
    assert.equal(badOrigin.status, 403);
    const config = { enabled: true, globalSeconds: 14400, categorySeconds: { support: 18000 }, bypassRoleIds: ['800000000000000777'] };
    const save = cfg => fetch(BASE + '/api/cooldowns', { method: 'PUT', headers, body: JSON.stringify({ config: cfg }) });
    assert.equal((await save({ ...config, globalSeconds: -1 })).status, 422);
    assert.equal((await save({ ...config, categorySeconds: { nonexistent: 30 } })).status, 422);
    assert.equal((await save(config)).status, 200);
    const data = await (await fetch(BASE + '/api/cooldowns', { headers })).json();
    assert.equal(data.guildId, GUILD_ID); assert.equal(data.config.globalSeconds, 14400);
    assert.ok(data.active.some(row => row.userId === '800000000000000001'));
    const clear = await fetch(BASE + '/api/cooldowns/clear', { method: 'POST', headers, body: JSON.stringify({ userId: '800000000000000001' }) });
    assert.equal(clear.status, 200);
    const after = await (await fetch(BASE + '/api/cooldowns', { headers })).json();
    assert.ok(!after.active.some(row => row.userId === '800000000000000001'));
    const cooldownFile = path.join(tmpDir, 'ticket-cooldowns.json');
    const intact = fs.readFileSync(cooldownFile, 'utf8');
    fs.writeFileSync(cooldownFile, '{bad');
    assert.throws(() => require('../src/cooldowns').getRecord(GUILD_ID), /unreadable or invalid/);
    fs.writeFileSync(cooldownFile, intact);
    assert.equal((await fetch(BASE + '/api/cooldowns?guildId=' + OTHER_GUILD, { headers })).status, 403);
    const events = require('../dashboard/lib/activity').readActivity();
    assert.ok(events.some(e => e.type === 'ticket_cooldown_cleared' && e.actorName === 'manager.one'));
    await save(config);
    await save(config);
    assert.ok(require('../dashboard/lib/activity').readActivity().filter(e => e.type === 'ticket_cooldowns_updated' && e.actorName === 'manager.one').length >= 3, 'repeated administrative actions are not deduplicated');
  });

  await step('Staff profiles use recorded per-server data and individually attributable timestamps', async () => {
    const headers = { cookie: authCookie };
    assert.equal((await anon('/api/staff-profiles')).status, 401);
    const view = await fetch(BASE + '/api/staff-profiles/800000000000000101', { headers });
    assert.equal(view.status, 200); assert.equal(view.headers.get('cache-control'), 'no-store');
    const { profile: p } = await view.json();
    assert.equal(p.participated, 3); assert.equal(p.handled, 3); assert.equal(p.closed, 1); assert.equal(p.solo, 2);
    assert.equal(p.messages, 6); assert.equal(p.avgFirstResponseMs, 240000); assert.equal(p.avgHandlingMs, 7200000);
    const tracker = (await (await fetch(BASE + '/api/staff-tracker?range=all')).json()).staff.find(x => x.id === p.id);
    assert.equal(p.participated, tracker.participated); assert.equal(p.solo, tracker.solo); assert.equal(p.messages, tracker.messages);
    assert.equal(p.currentStaffRoles, null); assert.ok(p.firstRecordedAt); assert.ok(p.lastActivityAt);
    assert.equal((await fetch(BASE + '/api/staff-profiles/800000000000000101?guildId=' + OTHER_GUILD, { headers })).status, 403);
    assert.equal((await fetch(BASE + '/api/staff-profiles/800000000000000002', { headers })).status, 404, 'ticket owner alone is not classified as staff');
    const model = require('../dashboard/lib/staffProfiles');
    const lone = model.profile([{ guildId: GUILD_ID, staffIds: ['123456789'], createdAt: 'invalid', firstResponderId: '123456789', firstResponseAt: 'invalid' }], [], GUILD_ID, '123456789', 'UTC');
    assert.equal(lone.firstRecordedAt, null); assert.equal(lone.lastActivityAt, null); assert.equal(lone.avgFirstResponseMs, null); assert.equal(lone.messages, null);
    const scoped = model.profile([{ channelId: 'one', guildId: GUILD_ID, staffIds: ['123456789'], createdAt: '2025-01-01T00:00:00Z' }, { channelId: 'two', guildId: GUILD_ID, ownerId: '123456789', createdAt: '2026-01-01T00:00:00Z' }], [{ ticketId: 'two', actorId: '123456789', at: '2026-01-01T00:00:00Z' }], GUILD_ID, '123456789', 'UTC');
    assert.equal(scoped.lastActivityAt, null, 'unrelated ticket activity is not credited to staff');
    const role = { id: '555555', name: 'Support', permissions: { has: () => false } };
    await model.addLiveIdentity(lone, { isReady: () => true, guilds: { cache: new Map([[GUILD_ID, { members: { cache: new Map([['123456789', { user: { username: 'LiveName' }, roles: { cache: new Map([['555555', role]]) } }]]) } }]]) } }, GUILD_ID, { staffRoleId: '555555' });
    assert.equal(lone.username, 'LiveName'); assert.deepEqual(lone.currentStaffRoles.map(r => r.name), ['Support']);
  });

  await step('Private management notes require access, preserve history, attribute edits and stay out of exports', async () => {
    const base = '/api/staff-profiles/800000000000000101/notes';
    const headers = { cookie: authCookie, origin: BASE, 'content-type': 'application/json' };
    assert.equal((await anon(base)).status, 401);
    const invalid = await fetch(BASE + base, { method: 'POST', headers, body: JSON.stringify({ text: 'note', createdBy: { username: 'spoof' } }) });
    assert.equal(invalid.status, 422, 'client cannot supply author');
    const empty = await fetch(BASE + base, { method: 'POST', headers, body: JSON.stringify({ text: '   ' }) });
    assert.equal(empty.status, 422);
    const create = await fetch(BASE + base, { method: 'POST', headers, body: JSON.stringify({ text: 'secret-original-orchard-739', category: 'Review' }) });
    assert.equal(create.status, 201); const note = (await create.json()).note;
    assert.equal(note.createdBy.username, 'manager.one', 'notes are attributed to the authenticated Discord user');
    const bad = await fetch(BASE + base + '/' + note.id, { method: 'PUT', headers: { ...headers, origin: 'https://evil.example' }, body: JSON.stringify({ text: 'attack' }) });
    assert.equal(bad.status, 403);
    // A different authorized manager edits: attribution follows that Discord identity.
    const managerCookie = await loginAs(users.manager);
    const edit = await fetch(BASE + base + '/' + note.id, { method: 'PUT', headers: { cookie: managerCookie, origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'secret-updated-orchard-739', category: 'Follow-up' }) });
    assert.equal(edit.status, 200); const updated = (await edit.json()).note;
    assert.equal(updated.createdBy.username, 'manager.one'); assert.equal(updated.updatedBy.username, 'ordinary.manager');
    assert.equal(updated.history[0].text, 'secret-original-orchard-739');
    authCookie = await loginAs(users.developer);
    const wrongStaff = await fetch(BASE + '/api/staff-profiles/800000000000000102/notes/' + note.id, { method: 'DELETE', headers });
    assert.equal(wrongStaff.status, 404);
    assert.equal((await fetch(BASE + base + '?guildId=' + OTHER_GUILD, { headers })).status, 403, 'notes are guild-scoped');
    const keep = await fetch(BASE + base, { method: 'POST', headers, body: JSON.stringify({ text: 'secret-persistent-orchard-739' }) });
    assert.equal(keep.status, 201);
    const del = await fetch(BASE + base + '/' + note.id, { method: 'DELETE', headers }); assert.equal(del.status, 200);
    const list = await (await fetch(BASE + base, { headers })).json();
    assert.equal(list.notes.length, 1); assert.deepEqual(list.audit.map(e => e.action), ['delete', 'create', 'edit', 'create']);
    assert.equal(list.audit[2].actor.username, 'ordinary.manager');
    const notesFile = path.join(tmpDir, 'management-notes.json');
    assert.equal(fs.statSync(notesFile).mode & 0o077, 0); assert.equal(fs.statSync(notesFile + '.bak').mode & 0o077, 0);
    const concurrent = await Promise.all(['simultaneous one', 'simultaneous two'].map(text => fetch(BASE + base, { method: 'POST', headers, body: JSON.stringify({ text }) })));
    assert.ok(concurrent.every(r => r.status === 201));
    const concurrentNotes = await (await fetch(BASE + base, { headers })).json();
    assert.equal(concurrentNotes.notes.length, 3);
    assert.equal(concurrentNotes.audit.length, 6);
    const intact = fs.readFileSync(notesFile, 'utf8'); fs.writeFileSync(notesFile, '{broken');
    assert.equal((await fetch(BASE + base, { headers })).status, 500, 'corruption fails closed'); fs.writeFileSync(notesFile, intact);
    for (const type of ['ticket-stats', 'staff-stats', 'ticket-history', 'activity-logs', 'category-stats']) {
      const exportResult = await fetch(BASE + '/api/export?type=' + type + '&format=json&range=all');
      assert.ok(!(await exportResult.text()).includes('secret-'), type + ' export leaked note contents');
    }
    assert.ok(!JSON.stringify(require('../dashboard/lib/activity').readActivity()).includes('secret-'));
    for (const type of ['ticket-stats', 'staff-stats', 'ticket-history', 'activity-logs', 'category-stats']) {
      const r = await fetch(BASE + '/api/export?type=' + type + '&format=csv&range=all');
      assert.ok(!(await r.text()).includes('secret-'));
    }
    assert.equal((await fetch(BASE + '/data/management-notes.json')).status, 404);
  });

  await step('Comparisons and weekly reports send only recorded evidence', async () => {
    const managerCookie = await loginAs(users.manager);
    const managerHeaders = { cookie: managerCookie, origin: BASE, 'content-type': 'application/json' };
    assert.equal((await anon('/api/performance/reports')).status, 401);
    const ids = '800000000000000101,800000000000000102';
    const query = '/api/performance/compare?from=2020-01-01&to=2020-01-31&ids=' + ids;
    const compared = await (await fetch(BASE + query, { headers: managerHeaders })).json();
    assert.equal(compared.rows.length, 2); assert.equal(compared.rows[0].messages, null); assert.equal(compared.rows[0].solo, null);
    assert.equal((await fetch(BASE + '/api/performance/compare?from=2020-02-30&to=2020-03-01&ids=' + ids, { headers: managerHeaders })).status, 422);
    const cfg = { enabled: true, channelId: '800000000000009999', day: 1, time: '09:00', timezone: 'Pacific/Auckland', sections: ['statistics', 'changes', 'active', 'inactive'] };
    assert.equal((await fetch(BASE + '/api/performance/reports', { method: 'PUT', headers: managerHeaders, body: JSON.stringify({ config: cfg }) })).status, 200, 'management roles have full access');
    let sent;
    guildObject.members.me = {};
    guildObject.channels = { fetch: async () => ({ guildId: GUILD_ID, isTextBased: () => true, permissionsFor: () => ({ has: () => true }), send: async payload => { sent = payload; } }) };
    const manual = await fetch(BASE + '/api/performance/reports/send', { method: 'POST', headers: managerHeaders, body: '{}' });
    assert.equal(manual.status, 200); assert.ok(sent); assert.ok(!JSON.stringify(sent.embeds[0].toJSON()).includes('secret-persistent-orchard-739'));
    assert.deepEqual(sent.allowedMentions, { parse: [] });
    assert.ok(require('../dashboard/lib/activity').readActivity().some(e => e.type === 'weekly_report_manual' && e.actorName === 'ordinary.manager'));
    assert.equal((await fetch(BASE + '/api/performance/reports?guildId=' + OTHER_GUILD, { headers: managerHeaders })).status, 403);
    authCookie = await loginAs(users.developer);
  });

  await step('Ticket heatmap enforces management access, server isolation and accurate drilldown', async () => {
    assert.equal((await anon('/api/heatmap?range=all')).status, 401);
    assert.equal((await anon('/api/heatmap/details?from=2020-01-01&to=2020-01-01')).status, 401);
    const headers = { cookie: authCookie };
    assert.equal((await fetch(BASE + '/api/heatmap?guildId=' + OTHER_GUILD, { headers })).status, 403);
    assert.equal((await fetch(BASE + '/api/heatmap?range=custom&from=2020-02-30&to=2020-03-01', { headers })).status, 422);
    assert.equal((await fetch(BASE + '/api/heatmap/details?from=2020-01-02&to=2020-01-01', { headers })).status, 422);
    const response = await fetch(BASE + '/api/heatmap?range=custom&from=2020-01-01&to=2020-01-31', { headers });
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json(); assert.equal(result.days.length, 31); assert.equal(result.guildId, GUILD_ID);
    const drill = await fetch(BASE + '/api/heatmap/details?from=2020-01-01&to=2020-01-31&pageSize=1', { headers });
    assert.equal(drill.status, 200); const detail = await drill.json();
    assert.equal(detail.total, result.days.reduce((n, d) => n + d.total, 0)); assert.ok(detail.events.length <= 1);
    assert.ok(!JSON.stringify(detail).includes('secret-persistent-orchard-739'));
  });

  await step('Embed builder enforces management identity, guild scope, CSRF, templates and Discord permissions', async () => {
    assert.equal((await anon('/api/embeds')).status, 401);
    assert.equal((await anon('/api/embeds/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
    const managerCookie = await loginAs(users.manager);
    const headers = { cookie: managerCookie, origin: BASE, 'content-type': 'application/json' };
    assert.equal((await fetch(BASE + '/api/embeds?guildId=' + OTHER_GUILD, { headers })).status, 403);
    const body = { name: 'Test', embed: { title: 'Hello', fields: [{ name: 'Name', value: 'Value', inline: false }] } };
    assert.equal((await fetch(BASE + '/api/embeds/templates', { method: 'POST', headers: { ...headers, origin: 'https://evil.example' }, body: JSON.stringify(body) })).status, 403);
    assert.equal((await fetch(BASE + '/api/embeds/templates', { method: 'POST', headers, body: JSON.stringify({ name: 'Invalid', embed: { title: 'x'.repeat(257) } }) })).status, 422);
    const create = await fetch(BASE + '/api/embeds/templates', { method: 'POST', headers, body: JSON.stringify(body) }); assert.equal(create.status, 201); const t = (await create.json()).template;
    const list = await fetch(BASE + '/api/embeds', { headers }); assert.equal(list.headers.get('cache-control'), 'no-store'); assert.ok((await list.json()).templates.some(x => x.id === t.id));
    assert.equal((await fetch(BASE + '/api/embeds/templates/' + t.id, { method: 'PUT', headers, body: JSON.stringify({ ...body, name: 'Updated' }) })).status, 200);
    let sent;
    guildObject.members.me = {};
    guildObject.channels = { fetch: async () => ({ guildId: GUILD_ID, type: 0, permissionsFor: () => ({ has: () => true }), send: async p => { sent = p; return { id: '123456789012345678' }; } }) };
    const sendBody = { channelId: '800000000000009999', embed: body.embed };
    assert.equal((await fetch(BASE + '/api/embeds/send', { method: 'POST', headers, body: JSON.stringify(sendBody) })).status, 200); assert.deepEqual(sent.allowedMentions, { parse: [] });
    guildObject.channels.fetch = async () => ({ guildId: GUILD_ID, type: 0, permissionsFor: () => ({ has: () => false }), send: async () => { throw Error('must not send'); } });
    assert.equal((await fetch(BASE + '/api/embeds/send', { method: 'POST', headers, body: JSON.stringify(sendBody) })).status, 422);
    const history = (await (await fetch(BASE + '/api/embeds', { headers })).json()).audit; assert.ok(history.some(a => a.action === 'send' && a.status === 'sent' && a.actor.username === 'ordinary.manager'));
    assert.equal((await fetch(BASE + '/api/embeds/templates/' + t.id, { method: 'DELETE', headers, body: '{}' })).status, 200);
    authCookie = await loginAs(users.developer);
  });

  await step('Autoresponder API protects management access, server scope, validation and concurrent edits', async () => {
    const crypto = require('node:crypto');
    assert.equal((await anon('/api/autoresponder')).status, 401);
    const managerCookie = await loginAs(users.manager);
    const manager = { cookie: managerCookie, origin: BASE, 'content-type': 'application/json' };
    assert.equal((await anon('/api/autoresponder', { headers: { cookie: managerCookie } })).status, 200, 'management roles have full access');
    assert.equal((await fetch(BASE + '/api/autoresponder?guildId=' + OTHER_GUILD, { headers: manager })).status, 403);
    const get = await fetch(BASE + '/api/autoresponder', { headers: manager }); assert.equal(get.status, 200); assert.equal(get.headers.get('cache-control'), 'no-store'); const initial = await get.json();
    const rule = { id: crypto.randomUUID(), enabled: true, trigger: 'hello', wildcard: true, type: 'text', text: 'Welcome {username}', embed: null, reactions: [], ignoredChannels: [], ignoredRoles: [], requiredRoles: [], cooldownSeconds: 10 };
    const body = { guildId: initial.guildId, revision: initial.revision, config: { enabled: true, ignoredChannels: ['800000000000000777'], rules: [rule] } };
    const put = (h, b = body) => fetch(BASE + '/api/autoresponder', { method: 'PUT', headers: h, body: JSON.stringify(b) });
    assert.equal((await put({ ...manager, origin: 'https://evil.example' })).status, 403);
    assert.equal((await put(manager, { ...body, config: { ...body.config, ignoredChannels: ['bad'] } })).status, 422);
    const saved = await put(manager); assert.equal(saved.status, 200); assert.equal((await saved.json()).revision, initial.revision + 1);
    assert.equal((await put(manager)).status, 409);
    const after = await (await fetch(BASE + '/api/autoresponder', { headers: manager })).json(); assert.equal(after.config.rules[0].trigger, 'hello'); assert.equal(after.audit[0].actor.username, 'ordinary.manager');
    authCookie = await loginAs(users.developer);
  });

  await step('GET / serves the website only with a session', async () => {
    const r = await fetch(`${BASE}/`);
    const body = await r.text();
    assert.equal(r.status, 200);
    assert.match(body, /Tiger Market/i);
  });

  await step('GET /api/status reports bot + storage', async () => {
    const { status, body } = await getJson('/api/status');
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.bot.connected, true);
    assert.equal(body.bot.tag, 'Orchard#0001');
    assert.ok(body.storage.ticketsCount >= 5);
    assert.ok(body.storage.transcriptsCount >= 1);
    assert.equal(body.dashboard.authProtected, true);
    assert.equal(body.dashboard.authMode, 'discord-oauth');
    assert.equal(body.storage.ticketsCount, 5, 'cross-server tickets are not counted');
  });

  await step('GET /api/dashboard?range=all returns real KPIs', async () => {
    const { status, body } = await getJson('/api/dashboard?range=all');
    assert.equal(status, 200);
    assert.equal(body.totals.created, 5);
    assert.equal(body.totals.closed, 3);
    assert.equal(body.totals.currentlyOpen, 2);
    assert.equal(body.totals.allTimeCreated, 5);
    assert.equal(body.totals.allTimeClosed, 3);
    assert.equal(body.totals.createdToday >= 1, true);
    assert.equal(body.averages.firstResponseMs, 240000);
    assert.equal(body.averages.closeMs, 4800000);
    assert.equal(body.averages.sampleSizeClose, 3);
    assert.equal(body.mostPopularCategory.name, 'Support');
    assert.ok(Array.isArray(body.recentActivity));
    assert.ok(Array.isArray(body.recentStaffActivity));
    assert.ok(body.series && body.series.labels.length >= 1);
  });

  await step('GET /api/dashboard rejects bad custom range with 400', async () => {
    const { status } = await getJson('/api/dashboard?range=custom');
    assert.equal(status, 400);
  });

  await step('GET /api/dashboard accepts valid custom range', async () => {
    const { status, body } = await getJson('/api/dashboard?range=custom&from=2025-01-01&to=2026-12-31');
    assert.equal(status, 200);
    assert.equal(body.totals.created, 5);
  });

  await step('GET /api/dashboard?range=bogus falls back to default, not an error', async () => {
    const { status } = await getJson('/api/dashboard?range=bogus');
    assert.equal(status, 200);
  });

  await step('GET /api/tickets/stats?range=all returns per-day/week/month series + category breakdown', async () => {
    const { status, body } = await getJson('/api/tickets/stats?range=all');
    assert.equal(status, 200);
    assert.equal(body.totals.deleted, null, 'deleted tickets are not tracked — must be null, never invented');
    assert.ok(['month', 'day', 'hour'].includes(body.perDay.granularity));
    assert.equal(body.perDay.labels.length, body.perDay.created.length);
    assert.ok(body.perWeek.labels.length >= 1 && body.perMonth.labels.length >= 1);
    const support = body.byCategory.find(c => c.id === 'support');
    assert.equal(support.total, 3);
    assert.equal(support.open, 2);
    assert.ok(Math.abs(support.percent - 60) < 0.1);
    assert.equal(body.mostPopularCategory.name, 'Support');
  });

  await step('GET /api/staff?range=all aggregates recorded staff involvement', async () => {
    const { status, body } = await getJson('/api/staff?range=all');
    assert.equal(status, 200);
    const s1 = body.staff.find(s => s.id === '800000000000000101');
    const s2 = body.staff.find(s => s.id === '800000000000000102');
    assert.ok(s1 && s2, 'both staff members present');
    assert.equal(s1.handled, 3);
    assert.equal(s1.messages, 6);
    assert.equal(s1.avgFirstResponseMs, 240000);
    assert.equal(s2.handled, 2);
    assert.equal(body.leaderboards.mostHandled[0].handled, 3);
    assert.equal(body.leaderboards.fastestResponse[0].id, '800000000000000101');
  });

  await step('GET /api/staff/800000000000000101 returns detail with related tickets + events', async () => {
    const { status, body } = await getJson('/api/staff/800000000000000101?range=all');
    assert.equal(status, 200);
    assert.equal(body.staff.id, '800000000000000101');
    assert.ok(body.recentTickets.length >= 1);
    assert.ok(Array.isArray(body.recentActivity));
  });

  await step('GET /api/staff rejects malformed IDs', async () => {
    const { status } = await getJson('/api/staff/not-an-id');
    assert.equal(status, 400);
  });

  await step('GET /api/history filters: search by number, status, category, staff', async () => {
    const byNumber = await getJson('/api/history?search=%230002&range=all');
    assert.equal(byNumber.body.items.length, 1);
    assert.equal(byNumber.body.items[0].number, 2);
    const open = await getJson('/api/history?status=open&range=all');
    assert.equal(open.body.total, 2);
    const billing = await getJson('/api/history?category=billing&range=all');
    assert.equal(billing.body.total, 2);
    const staffHit = await getJson('/api/history?staff=800000000000000101&range=all');
    assert.ok(staffHit.body.total >= 2);
  });

  await step('GET /api/history paginates correctly', async () => {
    const page1 = await getJson('/api/history?range=all&page=1&pageSize=2');
    assert.equal(page1.body.items.length, 2);
    assert.equal(page1.body.pages, 3);
    const page3 = await getJson('/api/history?range=all&page=3&pageSize=2');
    assert.equal(page3.body.items.length, 1);
  });

  await step('GET /api/history/:id returns detail with events + transcript flag', async () => {
    const { status, body } = await getJson('/api/history/2222222222222222222');
    assert.equal(status, 200);
    assert.equal(body.ticket.number, 2);
    assert.equal(body.ticket.transcript, true);
    assert.ok(body.events.length >= 1, 'activity events recorded for this ticket');
  });

  await step('GET /api/history/:id/transcript downloads the archived HTML', async () => {
    const r = await fetch(BASE + '/api/history/2222222222222222222/transcript');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition') || '', /attachment/);
    const html = await r.text();
    assert.match(html, /Ticket #2 transcript/);
  });

  await step('Transcript endpoint 404s for tickets without one', async () => {
    const r = await fetch(BASE + '/api/history/1111111111111111111/transcript');
    assert.equal(r.status, 404);
  });

  await step('GET /api/activity returns logged events, deduped', async () => {
    const { status, body } = await getJson('/api/activity?type=ticket_closed&range=all');
    assert.equal(status, 200);
    assert.equal(body.total, 1, 'double logging within the dedupe window is collapsed');
    assert.equal(body.items[0].action, 'Ticket closed');
  });

  await step('GET /api/activity/types lists existing and management event types', async () => {
    const { status, body } = await getJson('/api/activity/types');
    assert.equal(status, 200);
    assert.ok(body.types.some(t => t.type === 'ticket_closed'));
  });

  await step('GET /api/categories returns per-category stats + configured table', async () => {
    const { status, body } = await getJson('/api/categories?range=all');
    assert.equal(status, 200);
    const support = body.categories.find(c => c.id === 'support');
    assert.equal(support.total, 3);
    assert.equal(support.open, 2);
    assert.equal(body.mostPopularCategory.name, 'Support');
    assert.ok(Array.isArray(body.configured));
  });

  await step('CSV exports carry a BOM and real content', async () => {
    for (const type of ['ticket-stats', 'staff-stats', 'ticket-history', 'activity-logs', 'category-stats']) {
      const r = await fetch(`${BASE}/api/export?type=${type}&format=csv&range=all`);
      assert.equal(r.status, 200, type);
      assert.match(r.headers.get('content-type') || '', /text\/csv/);
      assert.match(r.headers.get('content-disposition') || '', /attachment; filename="/);
      const buf = Buffer.from(await r.arrayBuffer());
      assert.deepEqual([buf[0], buf[1], buf[2]], [0xef, 0xbb, 0xbf], `${type} CSV should start with a UTF-8 BOM`);
      assert.ok(buf.length > 40, `${type} CSV should have content`);
    }
  });

  await step('JSON exports are valid and filtered', async () => {
    const ticketStats = await getJson('/api/export?type=ticket-stats&format=json&range=all');
    assert.equal(ticketStats.status, 200);
    assert.equal(ticketStats.body.totals.created, 5);
    const history = await getJson('/api/export?type=ticket-history&format=json&range=all&status=open');
    assert.equal(history.body.count, 2);
    const activity = await getJson('/api/export?type=activity-logs&format=json&range=all');
    assert.ok(activity.body.count >= 1);
    const staff = await getJson('/api/export?type=staff-stats&format=json&range=all');
    assert.ok(staff.body.staff.some(s => s.name === 'Staff One'));
    const cats = await getJson('/api/export?type=category-stats&format=json&range=all');
    assert.equal(cats.body.categories.length, 5);
  });

  await step('Exports validate type and format', async () => {
    assert.equal((await getJson('/api/export?type=nonsense&format=csv')).status, 400);
    assert.equal((await getJson('/api/export?type=ticket-stats&format=xlsx')).status, 400);
  });

  await step('PUT /api/settings validates, saves and persists per server', async () => {
    const bad = await fetch(BASE + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: 'neon' }) });
    assert.equal(bad.status, 400);
    const unknown = await fetch(BASE + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hacker: true }) });
    assert.equal(unknown.status, 400);
    const good = await fetch(BASE + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: 'light', refreshMs: 5000, defaultRange: 'last7', timezone: 'Pacific/Auckland' }) });
    assert.equal(good.status, 200);
    const { body } = await getJson('/api/settings');
    assert.equal(body.settings.theme, 'light');
    assert.equal(body.settings.refreshMs, 5000);
    assert.equal(body.settings.timezone, 'Pacific/Auckland');
    assert.ok(body.info && body.info.bot, 'settings GET includes diagnostics info');
    const back = await fetch(BASE + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: 'dark', refreshMs: 10000, defaultRange: 'last30', timezone: 'UTC' }) });
    assert.equal(back.status, 200);
  });

  await step('GET /api/panels lazily migrates the legacy hardcoded panel', async () => {
    const { status, body } = await getJson('/api/panels');
    assert.equal(status, 200);
    assert.equal(body.guildId, GUILD_ID);
    const panel = body.panel;
    assert.equal(panel.title, 'Tiger Market Client Support');
    assert.equal(panel.color, '#F06D0F');
    assert.equal(panel.footer, 'Please open only one ticket at a time.');
    assert.ok(Array.isArray(panel.types) && panel.types.length === 5);
    assert.deepEqual(panel.types.map(t => t.id), ['support', 'report', 'billing', 'miscellaneous', 'bug_report']);
    const report = panel.types.find(t => t.id === 'report');
    assert.deepEqual(report.questions.map(q => q.id), ['reported_username', 'reported_reason']);
    assert.equal(report.questions[0].inputType, 'short');
    assert.equal(report.questions[1].inputType, 'paragraph');
  });

  await step('PUT /api/panels rejects invalid payloads with detailed errors', async () => {
    const bad = await fetch(BASE + '/api/panels', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '', description: '', color: 'purple', types: [] }) });
    assert.equal(bad.status, 422);
    const badBody = await bad.json();
    assert.ok(Array.isArray(badBody.errors) && badBody.errors.length >= 3, `expected multiple validation errors, got: ${JSON.stringify(badBody)}`);
  });

  await step('PUT /api/panels saves, persists and reports Discord sync honestly', async () => {
    const current = (await getJson('/api/panels')).body.panel;
    current.description = 'Integration test panel body **bold**.';
    current.types[0].label = 'Support (renamed)';
    const res = await fetch(BASE + '/api/panels', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...current, guildId: GUILD_ID }) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.panel.types[0].label, 'Support (renamed)');
    assert.equal(body.panel.description, 'Integration test panel body **bold**.');
    assert.ok(body.sync && typeof body.sync.status === 'string', 'sync status reported');
    assert.ok(['no-channel', 'no-guild', 'no-discord', 'error'].includes(body.sync.status), `unexpected sync status: ${body.sync.status}`);
    const reloaded = (await getJson('/api/panels')).body.panel;
    assert.equal(reloaded.types[0].label, 'Support (renamed)');
    assert.equal(reloaded.description, 'Integration test panel body **bold**.');
  });

  await step('POST /api/panels/repost degrades gracefully without a Discord channel', async () => {
    const res = await fetch(BASE + '/api/panels/repost', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: GUILD_ID }) });
    const body = await res.json();
    assert.ok(body.sync && typeof body.sync.status === 'string');
    assert.ok(['no-channel', 'no-guild', 'no-discord', 'error'].includes(body.sync.status));
  });

  await step('GET /api/ticket-settings returns guild config + Discord option lists', async () => {
    const { status, body } = await getJson('/api/ticket-settings');
    assert.equal(status, 200);
    assert.equal(body.guildId, GUILD_ID);
    assert.ok(body.config && typeof body.config === 'object');
    for (const key of ['support', 'report', 'billing', 'miscellaneous', 'bug_report']) {
      assert.ok(key in body.config.categoryIds, `categoryIds.${key} present`);
    }
    assert.ok(Array.isArray(body.config.highStaffRoleIds));
    assert.ok(body.options && typeof body.options.discord === 'boolean');
    assert.ok(Array.isArray(body.options.textChannels) && Array.isArray(body.options.categories) && Array.isArray(body.options.roles));
  });

  await step('PUT /api/ticket-settings validates IDs and persists to the shared store', async () => {
    const bad = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ panelChannelId: 'not-a-snowflake' }) });
    assert.equal(bad.status, 422);
    const invalidRole = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ highStaffRoleIds: ['not-a-role-id'] }) });
    assert.equal(invalidRole.status, 422);
    const good = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      panelChannelId: '1453587959298265262', transcriptChannelId: '', staffRoleId: '1134025077634125874',
      highStaffRoleIds: ['1538048089502261258'], categoryIds: { support: '200000000000000000' },
    }) });
    assert.equal(good.status, 200);
    const goodBody = await good.json();
    assert.equal(goodBody.ok, true);
    const { body } = await getJson('/api/ticket-settings');
    assert.equal(body.config.panelChannelId, '1453587959298265262');
    assert.equal(body.config.staffRoleId, '1134025077634125874');
    assert.deepEqual(body.config.highStaffRoleIds, ['1538048089502261258']);
    assert.equal(body.config.categoryIds.support, '200000000000000000');
  });

  await step('blacklist helpers: phrase matching, member roles, reason extraction', async () => {
    const blacklist = require('../src/blacklist');
    assert.equal(blacklist.normalizeText('  How\nTo   DOWNLOAD '), 'how to download');
    assert.equal(blacklist.findMatchingPhrase('How To Download the mod please', ['how to download']), 'how to download');
    assert.equal(blacklist.findMatchingPhrase('how to downloading it', ['how to download']), 'how to download');
    assert.equal(blacklist.findMatchingPhrase('download', ['how to download']), null);
    assert.equal(blacklist.findMatchingPhrase('how to download', []), null);
    assert.deepEqual(blacklist.cleanPhraseList([' How TO   Download', 'HOW TO DOWNLOAD', '', 'configs channel']), ['how to download', 'configs channel']);
    assert.equal(blacklist.memberHasRole({ roles: { cache: new Map([['r1', {}]]) } }, 'r1'), true);
    assert.equal(blacklist.memberHasRole({ roles: { cache: new Map() } }, 'r1'), false);
    assert.equal(blacklist.memberHasRole({ roles: ['r1', 'r2'] }, 'r2'), true);
    assert.equal(blacklist.memberHasRole(null, 'r1'), false);
    assert.equal(blacklist.memberHasRole({ roles: { cache: new Map([['r1', {}]]) } }, ''), false);
    const type = { questions: [
      { id: 'a', inputType: 'paragraph' }, { id: 'b', inputType: 'dropdown' }, { id: 'c', inputType: 'short' },
    ] };
    assert.equal(blacklist.joinFreeTextAnswers(type, q => ({ a: 'install help', b: 'opt', c: 'how do I do this' }[q.id] || '')), 'install help\nhow do I do this');
    const reasons = blacklist.countReasons(['how to download the mod', 'How to download the mod', 'install help']);
    assert.equal(reasons[0].reason.toLowerCase(), 'how to download the mod');
    assert.equal(reasons[0].count, 2);
    assert.equal(reasons[1].reason, 'install help');
    assert.equal(reasons[1].count, 1);
  });

  await step('GET /api/ticket-settings includes the blacklist config and reason statistics', async () => {
    const { status, body } = await getJson('/api/ticket-settings');
    assert.equal(status, 200);
    assert.ok(Array.isArray(body.config.blacklistPhrases));
    assert.equal(typeof body.config.ticketBlacklistRoleId, 'string');
    assert.ok(body.reasonStats && typeof body.reasonStats === 'object', 'reasonStats present');
    assert.equal(body.reasonStats.recorded, 2, 'two seeded tickets carry a reason');
    assert.ok(body.reasonStats.unrecorded >= 1 && body.reasonStats.total >= 5);
    assert.equal(body.reasonStats.topReasons[0].reason.toLowerCase(), 'how to download the mod');
    assert.equal(body.reasonStats.topReasons[0].count, 2, 'reasons count case-insensitively');
  });

  await step('PUT /api/ticket-settings validates and persists the blacklist fields', async () => {
    const badType = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blacklistPhrases: 'how to download' }) });
    assert.equal(badType.status, 422);
    const badLen = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blacklistPhrases: ['x'.repeat(101)] }) });
    assert.equal(badLen.status, 422);
    const badRole = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticketBlacklistRoleId: 'not-a-role' }) });
    assert.equal(badRole.status, 422);
    const good = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      panelChannelId: '1453587959298265262', transcriptChannelId: '', staffRoleId: '1134025077634125874',
      highStaffRoleIds: ['1538048089502261258'], categoryIds: { support: '200000000000000000' },
      ticketBlacklistRoleId: '1134025077634125877',
      blacklistPhrases: [' How TO   Download ', 'configs channel', 'how to download', '   ', ''],
    }) });
    assert.equal(good.status, 200);
    const goodBody = await good.json();
    assert.deepEqual(goodBody.config.blacklistPhrases, ['how to download', 'configs channel']);
    assert.equal(goodBody.config.ticketBlacklistRoleId, '1134025077634125877');
    const { body } = await getJson('/api/ticket-settings');
    assert.deepEqual(body.config.blacklistPhrases, ['how to download', 'configs channel']);
    assert.equal(body.config.ticketBlacklistRoleId, '1134025077634125877');
    const keep = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      panelChannelId: '1453587959298265262', transcriptChannelId: '', staffRoleId: '1134025077634125874',
      highStaffRoleIds: ['1538048089502261258'], categoryIds: { support: '200000000000000000' },
    }) });
    assert.equal(keep.status, 200);
    const kept = await getJson('/api/ticket-settings');
    assert.deepEqual(kept.body.config.blacklistPhrases, ['how to download', 'configs channel']);
    assert.equal(kept.body.config.ticketBlacklistRoleId, '1134025077634125877');
    const cleared = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      panelChannelId: '1453587959298265262', transcriptChannelId: '', staffRoleId: '1134025077634125874',
      highStaffRoleIds: ['1538048089502261258'], categoryIds: { support: '200000000000000000' },
      ticketBlacklistRoleId: '', blacklistPhrases: [],
    }) });
    assert.equal(cleared.status, 200);
    const clearedBody = await cleared.json();
    assert.deepEqual(clearedBody.config.blacklistPhrases, []);
    assert.equal(clearedBody.config.ticketBlacklistRoleId, '');
  });

  await step('PUT /api/applications validates and persists the application blacklist role', async () => {
    const full = {
      applicationPanelChannelId: '1453587959298265262', applicationReviewChannelId: '1453587959298265263',
      mediaApplicationReviewChannelId: '1453587959298265264', mediaApplicationRoleId: '1134025077634125874',
      staffRoleId: '1134025077634125875', applicationBlacklistRoleId: '1134025077634125876',
      staffPanelDescription: '', mediaPanelDescription: '',
    };
    const bad = await fetch(BASE + '/api/applications', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...full, applicationBlacklistRoleId: 'not-a-role' }) });
    assert.equal(bad.status, 422);
    const good = await fetch(BASE + '/api/applications', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(full) });
    assert.equal(good.status, 200);
    const goodBody = await good.json();
    assert.equal(goodBody.config.applicationBlacklistRoleId, '1134025077634125876');
    const { body } = await getJson('/api/applications');
    assert.equal(body.config.applicationBlacklistRoleId, '1134025077634125876');
    const cleared = await fetch(BASE + '/api/applications', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...full, applicationBlacklistRoleId: '' }) });
    assert.equal(cleared.status, 200);
    assert.equal((await cleared.json()).config.applicationBlacklistRoleId, '');
  });

  await step('GET /api/panels/live degrades gracefully without Discord access', async () => {
    const { status, body } = await getJson('/api/panels/live');
    assert.equal(status, 200);
    assert.ok(Array.isArray(body.panels));
  });

  await step('POST /api/panels/live/action rejects invalid input safely', async () => {
    const res = await fetch(BASE + '/api/panels/live/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: GUILD_ID, messageId: 'bogus!!', action: 'delete' }) });
    assert.equal(res.status, 422);
    assert.equal((await res.json()).ok, false);
  });

  await step('Unknown API routes return JSON 404, not HTML', async () => {
    const { status, body } = await getJson('/api/definitely-not-a-route');
    assert.equal(status, 404);
    assert.ok(body && body.error);
  });

  await step('Path traversal cannot escape the public directory', async () => {
    const r = await fetch(`${BASE}/../src/store.js`);
    assert.ok([400, 403, 404].includes(r.status), `expected 400/403/404, got ${r.status}`);
    const encoded = await fetch(`${BASE}/%2e%2e%2fsrc%2fstore.js`);
    assert.ok([400, 403, 404].includes(encoded.status), `expected 400/403/404, got ${encoded.status}`);
  });

  await step('Restart does not erase statistics, roles or notes but does end sessions', async () => {
    await stopDashboard();
    const restart = await startDashboard({ client: fakeClient(), port: PORT, oauthFetch });
    assert.equal(restart.started, true);
    assert.equal((await rawGet('/api/management-auth/session', { cookie: authCookie })).status, 401, 'sessions expire across restart');
    assert.equal(roles.get(GUILD_ID).developerRoleId, DEV_ROLE, 'role configuration survives restart');
    const savedCooldown = require('../src/cooldowns').getRecord(GUILD_ID);
    assert.equal(savedCooldown.config.globalSeconds, 14400);
    assert.ok(savedCooldown.cleared['800000000000000001'], 'manual clear survives restart');
    assert.equal(require('../dashboard/lib/managementNotes').list(GUILD_ID, '800000000000000101')[0].text, 'secret-persistent-orchard-739', 'private notes survive restart');
    assert.equal(require('../dashboard/lib/weeklyReports').get(GUILD_ID).config.timezone, 'Pacific/Auckland', 'report settings survive restart');
    const child = require('node:child_process').execFileSync(process.execPath, ['-e', `const c=require('./src/cooldowns').getRecord('${GUILD_ID}'); if(c.config.globalSeconds!==14400 || !c.cleared['800000000000000001']) process.exit(3)`], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, ORCHARD_DATA_DIR: tmpDir } });
    assert.ok(child, 'a fresh process reads persisted cooldown state');
    require('node:child_process').execFileSync(process.execPath, ['-e', `if(require('./dashboard/lib/weeklyReports').get('${GUILD_ID}').config.timezone!=='Pacific/Auckland')process.exit(3)`], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, ORCHARD_DATA_DIR: tmpDir } });
    require('node:child_process').execFileSync(process.execPath, ['-e', `const n=require('./dashboard/lib/managementNotes').list('${GUILD_ID}','800000000000000101'); if(!n.some(x=>x.text==='secret-persistent-orchard-739'))process.exit(3)`], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, ORCHARD_DATA_DIR: tmpDir } });
    // Sign in again after the restart and confirm the data is still served.
    authCookie = await loginAs(users.developer);
    const dash = await getJson('/api/dashboard?range=all');
    assert.equal(dash.status, 200);
    assert.equal(dash.body.totals.created, 5);
    assert.equal(dash.body.totals.allTimeClosed, 3);
    const act = await getJson('/api/activity?type=ticket_opened&range=all');
    assert.ok(act.body.total >= 1, 'activity log survived restart');
  });

  await step('Second startDashboard while running resolves EADDRINUSE gracefully', async () => {
    const second = await startDashboard({ client: fakeClient(), port: PORT, oauthFetch });
    assert.equal(second.started, false);
    assert.match(second.error || '', /in use/i);
  });

  console.log('\nPublic bind / reverse-proxy checks…');
  const rawPub = async (p, opts = {}, port = 3739) => {
    const r = await realFetch(`http://127.0.0.1:${port}` + p, { redirect: 'manual', ...opts });
    return { status: r.status, headers: r.headers, body: Buffer.from(await r.arrayBuffer()) };
  };

  process.env.DASHBOARD_BIND = '0.0.0.0';
  process.env.DISCORD_OAUTH_REDIRECT_URI = 'http://127.0.0.1:3739/api/management-auth/callback';
  const pub = await startDashboard({ client: fakeClient(), port: 3739, oauthFetch });
  assert.equal(pub.started, true, 'public bind starts with OAuth configured');

  await step('Public bind: pages redirect to Discord sign-in and APIs answer 401', async () => {
    const page = await rawPub('/');
    assert.ok([301, 302, 303, 307].includes(page.status));
    assert.equal(page.headers.get('location'), '/login');
    assert.equal((await rawPub('/api/status')).status, 401);
    const loginPage = await rawPub('/login');
    assert.equal(loginPage.status, 200);
    assert.match(loginPage.body.toString('utf8'), /Sign in with Discord/);
    assert.ok([404, 405].includes((await rawPub('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=anything' })).status), 'token login endpoint is gone');
  });

  await step('Public bind: shared-token cookies carry no authority', async () => {
    for (const cookie of ['orchard_session=deadbeef', 'orchard_management=' + 'c'.repeat(64)]) {
      assert.equal((await rawPub('/api/status', { headers: { cookie } })).status, 401);
      const page = await rawPub('/', { headers: { cookie } });
      assert.equal(page.status, 302);
      assert.equal(page.headers.get('location'), '/login');
    }
  });

  await step('Public bind: a real Discord session unlocks the dashboard', async () => {
    const cookie = await loginAs(users.developer, 3739);
    const home = await rawPub('/', { headers: { cookie } });
    assert.equal(home.status, 200);
    assert.match(home.body.toString('utf8'), /Tiger Market/i);
    const api = await rawPub('/api/status', { headers: { cookie } });
    assert.equal(api.status, 200);
    const dash = JSON.parse(api.body.toString('utf8'));
    assert.equal(dash.dashboard.authProtected, true);
    assert.equal(dash.dashboard.authMode, 'discord-oauth');
    const notes = await rawPub('/api/staff-profiles/800000000000000101/notes', { headers: { cookie } });
    assert.equal(notes.status, 200);
    assert.match(notes.body.toString('utf8'), /secret-persistent-orchard-739/);
  });

  await stopDashboard();

  console.log('\nTLS / proxy fail-closed checks…');
  process.env.DISCORD_OAUTH_REDIRECT_URI = 'https://orchardbot.example/api/management-auth/callback';
  delete process.env.DASHBOARD_TRUST_PROXY;
  const tls = await startDashboard({ client: fakeClient(), port: 3740, oauthFetch });
  assert.equal(tls.started, true);

  await step('HTTPS redirect URI over plain HTTP fails closed', async () => {
    assert.equal((await rawPub('/api/management-auth/start?guildId=' + GUILD_ID, {}, 3740)).status, 403);
    assert.ok([401, 403].includes((await rawPub('/api/status', {}, 3740)).status), 'fail closed without TLS');
    // A browser navigation reports the precise cause, so the login page can explain it.
    const refused = await rawPub(`/api/management-auth/start?guildId=${GUILD_ID}`, { headers: { accept: 'text/html' } }, 3740);
    assert.equal(refused.status, 302);
    assert.match(refused.headers.get('location'), /^\/login\?error=403&reason=https$/, 'the reason survives the redirect');
    // Clicking "Sign in with Discord" from the page goes through the same refusal.
    const page = await rawPub('/', {}, 3740);
    assert.equal(page.status, 302);
  });

  await step('Spoofed X-Forwarded-Proto is ignored unless a trusted proxy is configured', async () => {
    assert.equal((await rawPub('/api/management-auth/start?guildId=' + GUILD_ID, { headers: { 'x-forwarded-proto': 'https' } }, 3740)).status, 403);
  });

  await stopDashboard();
  process.env.DASHBOARD_TRUST_PROXY = 'loopback';
  const proxied = await startDashboard({ client: fakeClient(), port: 3741, oauthFetch });
  assert.equal(proxied.started, true);

  await step('Explicit loopback proxy trust accepts forwarded HTTPS and marks cookies Secure', async () => {
    const start = await rawPub('/api/management-auth/start?guildId=' + GUILD_ID, { headers: { 'x-forwarded-proto': 'https' } }, 3741);
    assert.equal(start.status, 302);
    assert.match(start.headers.get('location') || '', /^https:\/\/discord\.com\/oauth2\/authorize/);
    assert.match(String(start.headers.get('set-cookie')), /Secure/i);
    assert.equal((await rawPub('/api/management-auth/start?guildId=' + GUILD_ID, {}, 3741)).status, 403, 'still fails closed without the proxy header');
    assert.equal((await rawPub('/api/status', { headers: { 'x-forwarded-proto': 'https' } }, 3741)).status, 401, 'forwarded headers never grant access');
  });

  await stopDashboard();
  process.env.DASHBOARD_TRUST_PROXY = 'true';
  const spoofable = await startDashboard({ client: fakeClient(), port: 3742, oauthFetch });
  assert.equal(spoofable.started, false, 'blanket proxy trust is refused');
  assert.match(spoofable.error || '', /spoof/i);
  delete process.env.DASHBOARD_TRUST_PROXY;

  await step('OAuth misconfiguration fails closed instead of exposing the dashboard', async () => {
    const secret = process.env.DISCORD_CLIENT_SECRET;
    delete process.env.DISCORD_CLIENT_SECRET;
    const refused = await startDashboard({ client: fakeClient(), port: 3743, oauthFetch });
    assert.equal(refused.started, false);
    assert.match(refused.error || '', /DISCORD_CLIENT_SECRET/);
    process.env.DISCORD_CLIENT_SECRET = secret;
  });

  await step('Missing OAuth redirect configuration fails closed', async () => {
    const redirect = process.env.DISCORD_OAUTH_REDIRECT_URI;
    delete process.env.DISCORD_OAUTH_REDIRECT_URI;
    delete process.env.DASHBOARD_PUBLIC_URL;
    const refused = await startDashboard({ client: fakeClient(), port: 3744, oauthFetch });
    assert.equal(refused.started, false);
    assert.match(refused.error || '', /redirect|PUBLIC_URL/i);
    process.env.DISCORD_OAUTH_REDIRECT_URI = redirect;
  });

  delete process.env.DASHBOARD_BIND;
  delete process.env.DISCORD_OAUTH_REDIRECT_URI;
  delete process.env.DASHBOARD_PUBLIC_URL;
  delete process.env.DASHBOARD_TRUST_PROXY;
  console.log('Public / proxy checks done.');

  await stopDashboard();
  fs.rmSync(tmpDir, { recursive: true, force: true });

  if (failures > 0) {
    console.error(`\n${failures} check(s) FAILED`);
    process.exit(1);
  }
  console.log('\nAll integration checks passed.');
  process.exit(0);
})().catch(err => {
  console.error('\nTest harness crashed:', err);
  process.exit(1);
});
