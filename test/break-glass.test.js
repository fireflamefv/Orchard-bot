'use strict';
/**
 * Operator break-glass code (DASHBOARD_DEV_ACCESS_CODE) — mocked Discord, real HTTP.
 *
 * The code is the single deliberate exception to role-only sign-in: opt-in, off unless the
 * operator sets a long code, rate-limited, audited, and unable to change role configuration.
 * Mocked: no Discord connection is made.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

process.env.ORCHARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-break-glass-'));
const { createDiscordOAuth, createFromEnvironment, resolveOAuthConfig } = require('../dashboard/lib/discordOAuth');
const { requireManagement } = require('../dashboard/lib/managementAuth');

const GUILD = '850000000000000001';
const OTHER = '850000000000000002';
const CODE = 'break-glass-code-for-tests-0123456789abcdef';

const client = {
  isReady: () => true,
  guilds: { cache: new Map([[GUILD, { id: GUILD, name: 'Server' }], [OTHER, { id: OTHER, name: 'Other' }]]) },
};

async function buildApp({ devAccessCode } = {}) {
  const app = express();
  app.use(express.json());
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const oauth = createDiscordOAuth({
    client, clientId: '12345', clientSecret: 'test-only',
    redirectUri: base + '/api/management-auth/callback',
    fetchImpl: async () => { throw new Error('Discord must not be contacted by the access code path'); },
    ...(devAccessCode === undefined ? {} : { devAccessCode }),
  });
  app.use('/api/management-auth', oauth.router);
  app.use('/api/protected', oauth.authenticate, requireManagement(), (req, res) => res.json({ ok: true, user: req.managementUser }));
  app.put('/api/role-config', oauth.authenticate, oauth.developer, (req, res) => res.json({ ok: true }));
  app.use((err, req, res, next) => res.status(err.statusCode || err.status || 500).json({ error: err.message }));
  return { base, server, oauth, close: () => new Promise(resolve => server.close(resolve)) };
}

const post = (base, body) => fetch(base + '/api/management-auth/break-glass', {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: base },
  body: JSON.stringify(body),
});

const sessionCookieOf = response => {
  const raw = (response.headers.getSetCookie ? response.headers.getSetCookie() : [])
    .find(c => c.startsWith('orchard_discord_session='));
  return raw ? raw.split(';')[0] : null;
};

(async () => {
  // ── Configuration: short or absent codes ──────────────────────────────────
  const env = { DISCORD_CLIENT_ID: '1234567890', DISCORD_CLIENT_SECRET: 's', DASHBOARD_PUBLIC_URL: 'https://example.test' };
  assert.equal(resolveOAuthConfig({ env }).devAccessCode, null, 'unset by default');
  assert.throws(() => resolveOAuthConfig({ env: { ...env, DASHBOARD_DEV_ACCESS_CODE: 'too-short' } }), /at least 32 characters/);
  assert.equal(resolveOAuthConfig({ env: { ...env, DASHBOARD_DEV_ACCESS_CODE: CODE } }).devAccessCode, CODE);
  const fromEnv = createFromEnvironment({ client, env: { ...env, DASHBOARD_DEV_ACCESS_CODE: CODE } });
  assert.equal(fromEnv.config.devAccessCode, CODE);

  // ── Disabled by default: identical failure for anything supplied ──────────
  const off = await buildApp();
  try {
    const unconfigured = await post(off.base, { code: CODE });
    assert.equal(unconfigured.status, 503, 'no code configured means no entry');
    assert.match((await unconfigured.json()).error, /No developer access code is configured/);
    assert.equal(sessionCookieOf(unconfigured), null);
    assert.equal((await post(off.base, { code: '' })).status, 503);
    assert.equal((await fetch(off.base + '/api/protected')).status, 401);
    const health = await (await fetch(off.base + '/api/management-auth/health')).json();
    assert.equal(health.breakGlassConfigured, false);
  } finally { await off.close(); }

  const app = await buildApp({ devAccessCode: CODE });
  try {
    // ── Wrong / malformed input: refused, no session ────────────────────────
    const wrong = await post(app.base, { code: 'definitely-not-the-code-and-long-enough' });
    assert.equal(wrong.status, 403);
    assert.equal(sessionCookieOf(wrong), null);
    assert.equal((await post(app.base, { code: 42 })).status, 403);
    // Same-origin requirement: a form post from another site cannot use the code.
    const bare = await fetch(app.base + '/api/management-auth/break-glass', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: CODE }),
    });
    assert.equal(bare.status, 403);
    // Unknown guild is refused before any session is issued.
    assert.equal((await post(app.base, { code: CODE, guildId: '850000000000000099' })).status, 400);

    // ── Correct code: a management session, attributed, not a Discord user ──
    const health = await (await fetch(app.base + '/api/management-auth/health')).json();
    assert.equal(health.ok, true);
    assert.equal(health.breakGlassConfigured, true);
    assert.equal(health.httpsDetected, true, 'the test client is trusted as secure over loopback');
    assert.equal(health.guilds, 2);
    assert.ok(!JSON.stringify(health).includes(CODE), 'health never exposes the code');

    const ok = await post(app.base, { code: CODE, guildId: GUILD });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.ok, true);
    assert.ok(!JSON.stringify(body).includes(CODE), 'the code is never echoed');
    const cookie = sessionCookieOf(ok);
    assert.ok(cookie, 'a session cookie is issued');
    assert.equal((await fetch(app.base + '/api/management-auth/break-glass')).status, 404, 'GET is not a sign-in');

    const session = await (await fetch(app.base + '/api/management-auth/session', { headers: { cookie } })).json();
    assert.equal(session.user.username, 'Developer access code');
    assert.equal(session.user.isBreakGlass, true);
    assert.equal(session.user.isDeveloper, false, 'a code session is not a Developer Role session');
    assert.equal(session.guild.id, GUILD);

    // Full management access for ordinary endpoints, guild-pinned like any other session.
    const protectedRes = await fetch(app.base + '/api/protected', { headers: { cookie } });
    assert.equal(protectedRes.status, 200);
    const protectedBody = await protectedRes.json();
    assert.equal(protectedBody.user.isBreakGlass, true);
    assert.equal((await fetch(app.base + '/api/protected?guildId=' + OTHER, { headers: { cookie } })).status, 403);

    // …but never the ability to change role configuration.
    const roleWrite = await fetch(app.base + '/api/role-config', {
      method: 'PUT', headers: { cookie, origin: app.base, 'content-type': 'application/json' },
      body: JSON.stringify({ guildId: GUILD, managementRoleIds: [], revision: 0 }),
    });
    assert.equal(roleWrite.status, 403);
    assert.match((await roleWrite.json()).error, /host-console|Developer Role/);

    // Signing out ends the code session.
    assert.equal((await fetch(app.base + '/api/management-auth/logout', { method: 'POST', headers: { cookie, origin: app.base } })).status, 200);
    assert.equal((await fetch(app.base + '/api/protected', { headers: { cookie } })).status, 401);

    // ── The use is recorded in the activity log ─────────────────────────────
    const activity = require('../dashboard/lib/activity');
    const events = activity.readActivity().filter(e => e.type === 'break_glass_signin');
    assert.equal(events.length, 1, 'one audited sign-in');
    assert.equal(events[0].actorId, 'break-glass');
    assert.equal(events[0].guildId, GUILD);
    assert.ok(!JSON.stringify(events[0]).includes(CODE), 'the code is never written to the activity log');
  } finally { await app.close(); }

  // ── Brute force is throttled (fresh instance => fresh throttle state) ──────
  const limited = await buildApp({ devAccessCode: CODE });
  try {
    const codes = [];
    for (let i = 0; i < 6; i += 1) codes.push((await post(limited.base, { code: 'wrong-' + i + '-'.repeat(30) + i })).status);
    assert.deepEqual(codes.slice(0, 5), [403, 403, 403, 403, 403]);
    assert.equal(codes[5], 429, 'the sixth attempt is rate-limited');
  } finally { await limited.close(); }

  console.log('Developer access code: opt-in, rate-limited, audited, guild-pinned, no role changes, never echoed.');
})().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { try { fs.rmSync(process.env.ORCHARD_DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ } });
