'use strict';
/**
 * Sign-in notification webhook — mocked Discord, real HTTP.
 *
 * DASHBOARD_LOGIN_WEBHOOK_URL posts an embed (username, display name, avatar, role) when somebody
 * signs in. It must never block or break sign-in, never include secrets, and be inert when unset.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

process.env.ORCHARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-login-webhook-'));

const roles = require('../src/managementRoles');
const { createDiscordOAuth, resolveOAuthConfig } = require('../dashboard/lib/discordOAuth');

const GUILD = '870000000000000001';
const DEV = '870000000000000002';
const USER = '870000000000000003';
const HOOK = 'https://discord.com/api/webhooks/123456789012345678/test-webhook-token';
const CODE = 'webhook-test-code-0123456789abcdefgh';

const member = { id: USER, guild: { id: GUILD }, roles: { cache: new Set([DEV]) } };
const guild = { id: GUILD, name: 'Orchard Test', members: { fetch: async () => member } };
const client = { isReady: () => true, guilds: { cache: new Map([[GUILD, guild]]) } };

async function buildApp({ webhookUrl = HOOK, hookImpl } = {}) {
  const app = express();
  app.use(express.json());
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const discord = async url => (String(url).endsWith('/token')
    ? { ok: true, json: async () => ({ access_token: 'mock-token', token_type: 'Bearer' }) }
    : { ok: true, json: async () => ({ id: USER, username: 'alice', global_name: 'Alice A', avatar: 'abc123hash' }) });
  const oauth = createDiscordOAuth({
    client, clientId: '12345', clientSecret: 'webhook-test-secret',
    redirectUri: base + '/api/management-auth/callback',
    fetchImpl: discord,
    loginWebhookUrl: webhookUrl,
    loginWebhookFetch: hookImpl || (async () => ({ ok: true, status: 204 })),
    devAccessCode: CODE,
  });
  app.use('/api/management-auth', oauth.router);
  return { base, server, close: () => new Promise(resolve => server.close(resolve)) };
}

async function signIn(base) {
  const start = await fetch(`${base}/api/management-auth/start?guildId=${GUILD}`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const cookie = start.headers.getSetCookie().find(c => c.startsWith('orchard_oauth_state=')).split(';')[0];
  return fetch(`${base}/api/management-auth/callback?state=${state}&code=abc`, { redirect: 'manual', headers: { cookie } });
}

const tick = () => new Promise(resolve => setTimeout(resolve, 60));

function recorder(behaviour = async () => ({ ok: true, status: 204 })) {
  const calls = [];
  const impl = async (url, options) => { calls.push({ url, options }); return behaviour(); };
  return { calls, impl };
}

(async () => {
  await roles.change(GUILD, { developerRoleId: DEV, managementRoleIds: [], expectedRevision: 0, actor: { id: 'owner', name: 'owner' }, action: 'setup' });

  // ── Configuration ────────────────────────────────────────────────────────
  const env = { DISCORD_CLIENT_ID: '1234567890', DISCORD_CLIENT_SECRET: 's', DASHBOARD_PUBLIC_URL: 'https://orchardbot.example.test' };
  assert.equal(resolveOAuthConfig({ env }).loginWebhookUrl, null, 'unset by default');
  assert.equal(resolveOAuthConfig({ env: { ...env, DASHBOARD_LOGIN_WEBHOOK_URL: HOOK } }).loginWebhookUrl, HOOK);
  const rejected = resolveOAuthConfig({ env: { ...env, DASHBOARD_LOGIN_WEBHOOK_URL: 'https://example.com/api/webhooks/1/x' } });
  assert.equal(rejected.loginWebhookUrl, null, 'non-Discord URLs are ignored');
  assert.equal(rejected.loginWebhookRejected, true, 'and reported to the operator');
  const badUrl = resolveOAuthConfig({ env: { ...env, DASHBOARD_LOGIN_WEBHOOK_URL: 'nonsense' } });
  assert.equal(badUrl.loginWebhookRejected, true, 'garbage is reported, not fatal');

  // ── Not configured: no outbound call at all ──────────────────────────────
  {
    const rec = recorder();
    const app = await buildApp({ webhookUrl: null, hookImpl: rec.impl });
    try {
      assert.equal((await signIn(app.base)).status, 302);
      await tick();
      assert.equal(rec.calls.length, 0, 'no webhook configured means no request');
    } finally { await app.close(); }
  }

  // ── Configured: one embed with username, display name, avatar and role ───
  {
    const rec = recorder();
    const app = await buildApp({ hookImpl: rec.impl });
    try {
      const callback = await signIn(app.base);
      assert.equal(callback.status, 302);
      assert.equal(callback.headers.get('location'), '/');
      await tick();
      assert.equal(rec.calls.length, 1, 'exactly one notification');
      const [call] = rec.calls;
      assert.equal(call.url, HOOK);
      assert.equal(call.options.method, 'POST');
      const payload = JSON.parse(call.options.body);
      const embed = payload.embeds[0];
      const field = name => (embed.fields.find(entry => entry.name === name) || {}).value;
      assert.equal(embed.title, 'Dashboard sign-in');
      assert.match(embed.description, /Alice A/, 'the embed names the person who signed in');
      assert.equal(field('Username'), '@alice', 'username');
      assert.equal(field('Display name'), 'Alice A', 'display name');
      assert.equal(field('Role'), 'Developer');
      assert.equal(field('Server'), 'Orchard Test');
      assert.match(embed.thumbnail.url, /avatars\/870000000000000003\/abc123hash\.png/, 'profile picture');
      assert.equal(embed.author.name, 'Alice A', 'the author line carries the display name');
      assert.equal(embed.author.icon_url, embed.thumbnail.url, 'and the same profile picture');
      assert.deepEqual(payload.allowed_mentions, { parse: [] }, 'never pings');
      assert.ok(!call.options.body.includes('webhook-test-secret'), 'no client secret');
      assert.ok(!call.options.body.includes('mock-token'), 'no access token');
    } finally { await app.close(); }
  }

  // ── Webhook failure must not break or slow sign-in ───────────────────────
  {
    const failing = recorder(async () => { throw new Error('webhook down'); });
    const app = await buildApp({ hookImpl: failing.impl });
    try {
      assert.equal((await signIn(app.base)).status, 302, 'sign-in still succeeds');
      await tick();
      assert.equal(failing.calls.length, 1);
    } finally { await app.close(); }
  }

  // ── The emergency access code notifies too, distinct title, no avatar ────
  {
    const rec = recorder();
    const app = await buildApp({ hookImpl: rec.impl });
    try {
      const response = await fetch(app.base + '/api/management-auth/break-glass', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: app.base },
        body: JSON.stringify({ code: CODE, guildId: GUILD }),
      });
      assert.equal(response.status, 200);
      await tick();
      assert.equal(rec.calls.length, 1);
      const embed = JSON.parse(rec.calls[0].options.body).embeds[0];
      assert.equal(embed.title, 'Dashboard sign-in (access code)');
      assert.equal(embed.fields.find(entry => entry.name === 'Role').value, 'Developer access code');
      assert.equal(embed.fields.some(entry => entry.name === 'Username'), false, 'a code session has no Discord account');
      assert.equal(embed.thumbnail, undefined, 'no Discord avatar for a code session');
      assert.equal(embed.author, undefined, 'no author line either');
      assert.ok(!rec.calls[0].options.body.includes(CODE), 'the code is never sent to Discord');
    } finally { await app.close(); }
  }

  console.log('Login webhook: username, display name and profile picture in every sign-in embed, code sign-ins, secret-free and failure-tolerant.');
})().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { try { fs.rmSync(process.env.ORCHARD_DATA_DIR, { recursive: true, force: true }); } catch { /* ignore */ } });
