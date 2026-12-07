'use strict';
/**
 * HTTPS detection behind a reverse proxy — mocked Discord, real HTTP.
 *
 * The dashboard refuses OAuth sign-in unless the request looks secure. Container platforms often
 * terminate TLS on a proxy that reaches the app over a private network, so `loopback` is not
 * enough; `private` covers the private ranges, and `DASHBOARD_ASSUME_HTTPS` is the documented last
 * resort when the proxy cannot send X-Forwarded-Proto at all. These tests pin those decisions.
 */
const assert = require('node:assert/strict');
const express = require('express');

const { createDiscordOAuth, resolveProxyTrust, resolveOAuthConfig, OAuthConfigurationError } = require('../dashboard/lib/discordOAuth');

const GUILD = '860000000000000001';
const client = { isReady: () => true, guilds: { cache: new Map([[GUILD, { id: GUILD, name: 'Server' }]]) } };

/** Build an app whose redirect URI is HTTPS, so every request must prove it is secure. */
async function buildApp({ trustProxy = false, assumeHttps = false, env = {} } = {}) {
  const app = express();
  app.use(express.json());
  if (trustProxy) app.set('trust proxy', trustProxy);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const oauth = createDiscordOAuth({
    client,
    clientId: '12345',
    clientSecret: 'test-only',
    redirectUri: 'https://orchardbot.example.test/api/management-auth/callback',
    fetchImpl: async () => { throw new Error('no Discord calls expected'); },
    trustProxy, assumeHttps,
  });
  app.use('/api/management-auth', oauth.router);
  return { base, server, close: () => new Promise(resolve => server.close(resolve)) };
}

const start = (base, headers = {}) => fetch(`${base}/api/management-auth/start?guildId=${GUILD}`, {
  redirect: 'manual', headers: { accept: 'text/html', ...headers },
});

(async () => {
  // ── Value parsing ─────────────────────────────────────────────────────────
  const parse = value => resolveProxyTrust({ DASHBOARD_TRUST_PROXY: value });
  assert.equal(parse(undefined), false);
  assert.equal(parse('false'), false);
  assert.equal(parse('loopback'), 'loopback');
  assert.deepEqual(parse('private'), ['loopback', 'uniquelocal'], 'private covers container bridges');
  assert.equal(parse('uniquelocal'), 'uniquelocal');
  assert.equal(parse('linklocal'), 'linklocal');
  assert.deepEqual(parse('10.0.0.0/8, 172.16.0.0/12'), ['10.0.0.0/8', '172.16.0.0/12']);
  assert.deepEqual(parse('loopback, 192.168.0.0/16'), ['loopback', '192.168.0.0/16']);
  assert.deepEqual(parse('private, 167.235.13.16'), ['loopback', 'uniquelocal', '167.235.13.16'], 'private expands inside a list');
  assert.throws(() => parse('true'), OAuthConfigurationError, 'a blanket trust is still refused');
  assert.throws(() => parse('nonsense'), OAuthConfigurationError);

  // ── Assume-HTTPS opt-in is parsed, not inferred ──────────────────────────
  const baseEnv = { DISCORD_CLIENT_ID: '1234567890', DISCORD_CLIENT_SECRET: 's', DASHBOARD_PUBLIC_URL: 'https://orchardbot.example.test' };
  assert.equal(resolveOAuthConfig({ env: baseEnv }).assumeHttps, false);
  assert.equal(resolveOAuthConfig({ env: { ...baseEnv, DASHBOARD_ASSUME_HTTPS: 'true' } }).assumeHttps, true);

  // ── Default: a plain HTTP request is refused with a reason ───────────────
  const strict = await buildApp();
  try {
    const refused = await start(strict.base);
    assert.equal(refused.status, 302);
    assert.equal(refused.headers.get('location'), '/login?error=403&reason=https');
    const health = await (await fetch(`${strict.base}/api/management-auth/health`)).json();
    assert.equal(health.httpsDetected, false);
    assert.equal(health.assumeHttps, false);
    assert.equal(health.trustProxy, false);
    assert.equal(health.forwardedProto, null);
    assert.match(String(health.peer), /127\.0\.0\.1/, 'the raw peer address is reported for CIDR diagnosis');
    assert.equal(health.expectedOrigin, 'https://orchardbot.example.test');

    // A spoofed header from an untrusted peer changes nothing.
    const spoofed = await start(strict.base, { 'x-forwarded-proto': 'https' });
    assert.equal(spoofed.status, 302);
    assert.equal(spoofed.headers.get('location'), '/login?error=403&reason=https');
  } finally { await strict.close(); }

  // ── Trusting the proxy makes the forwarded header count ──────────────────
  for (const trust of ['loopback', ['loopback', 'uniquelocal']]) {
    const trusted = await buildApp({ trustProxy: trust });
    try {
      const allowed = await start(trusted.base, { 'x-forwarded-proto': 'https' });
      assert.equal(allowed.status, 302);
      assert.match(allowed.headers.get('location'), /^https:\/\/discord\.com\/oauth2\/authorize\?/);
      const health = await (await fetch(`${trusted.base}/api/management-auth/health`, { headers: { 'x-forwarded-proto': 'https' } })).json();
      assert.equal(health.httpsDetected, true);
      assert.equal(health.forwardedProto, 'https');
      assert.equal(health.clientIp, '127.0.0.1', 'the forwarded client address is trusted from a trusted proxy');
    } finally { await trusted.close(); }
  }

  // ── Last resort: explicit assume-HTTPS, still no header trust ────────────
  const assumed = await buildApp({ assumeHttps: true });
  try {
    const allowed = await start(assumed.base);
    assert.equal(allowed.status, 302);
    assert.match(allowed.headers.get('location'), /^https:\/\/discord\.com\/oauth2\/authorize\?/);
    const health = await (await fetch(`${assumed.base}/api/management-auth/health`)).json();
    assert.equal(health.assumeHttps, true);
    assert.equal(health.httpsDetected, true);
    assert.equal(health.forwardedProto, null, 'no header was needed');
  } finally { await assumed.close(); }

  console.log('Proxy trust: loopback/private/CIDR parsing, header spoofing refusal, forwarded-proto trust and explicit assume-HTTPS passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
