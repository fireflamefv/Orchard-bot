'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  express = require('express');
process.env.ORCHARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-scope-routes-'));
const store = require('../src/store'),
  activity = require('../dashboard/lib/activity');
const a = '800000000000000001',
  b = '800000000000000002',
  ca = '800000000000000003',
  cb = '800000000000000004';
(async () => {
  await store.setGuild(a, { categoryId: '800000000000000011' });
  await store.setGuild(b, { categoryId: '800000000000000012' });
  const t1 = {
    channelId: ca,
    guildId: a,
    ownerId: '800000000000000020',
    ownerName: 'Owner A',
    number: 1,
    type: 'support',
    status: 'open',
    createdAt: new Date().toISOString(),
    reasonText: 'Alpha reason'
  };
  const t2 = {
    channelId: cb,
    guildId: b,
    ownerId: '800000000000000021',
    ownerName: 'OtherSecret',
    number: 2,
    type: 'support',
    status: 'open',
    createdAt: new Date().toISOString(),
    reasonText: 'OtherSecret reason'
  };
  await store.saveTicket(t1);
  await store.saveTicket(t2);
  await store.saveApplication({
    id: 'other-app',
    guildId: b,
    username: 'OtherSecret',
    type: 'staff',
    status: 'pending'
  });
  await store.saveApplication({ id: 'my-app', guildId: a, username: 'Visible', type: 'staff', status: 'pending' });
  await activity.logActivity('ticket_opened', { ticket: t1, details: 'Alpha activity', dedupe: false });
  await activity.logActivity('ticket_cooldowns_updated', { guildId: a, details: 'Own settings', dedupe: false });
  await activity.logActivity('ticket_cooldowns_updated', {
    guildId: b,
    details: 'OtherSecret settings',
    dedupe: false
  });
  await activity.logActivity('ticket_opened', { ticket: t2, details: 'OtherSecret activity', dedupe: false });
  const ctx = {
      client: {
        guilds: {
          cache: new Map([
            [a, {}],
            [b, {}]
          ])
        }
      }
    },
    app = express();
  app.use(express.json());
  // Mirrors exactly what the Discord OAuth verifier sets after re-checking membership + roles for
  // this request. Nothing else in a request may influence the authorized guild.
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api/')) return next();
    req.discordRoleAuth = true;
    req.managementGuildId = a;
    req.managementUser = { id: '800000000000000090', username: 'manager', role: 'admin', isDeveloper: false };
    req.query.guildId = a;
    next();
  });
  for (const name of [
    'dashboard',
    'tickets',
    'staff',
    'history',
    'categories',
    'activity',
    'exports',
    'staffTracker',
    'ticketSettings',
    'applications',
    'status',
    'settings'
  ]) {
    const route = name === 'staffTracker' ? 'staff-tracker' : name === 'ticketSettings' ? 'ticket-settings' : name;
    app.use('/api/' + route, require('../dashboard/routes/' + name)(ctx));
  }
  // Same routers mounted without the verifier marker: every one must refuse with 401.
  for (const name of ['dashboard', 'history', 'exports', 'staffProfiles']) {
    const route = name === 'staffProfiles' ? 'staff-profiles' : name === 'exports' ? 'export' : name;
    app.use('/open/' + route, require('../dashboard/routes/' + name)(ctx));
  }
  app.use((e, req, res, next) => res.status(e.statusCode || 500).json({ error: e.message }));
  const server = await new Promise((resolve) => {
    const s = app.listen(3830, '127.0.0.1', () => resolve(s));
  });
  try {
    for (const url of [
      '/open/dashboard?range=all',
      '/open/history?range=all',
      '/open/export?type=ticket-history&format=json',
      '/open/staff-profiles'
    ])
      assert.equal((await fetch('http://127.0.0.1:3830' + url)).status, 401, `unauthenticated ${url} must be refused`);
    for (const url of [
      '/api/dashboard?range=all',
      '/api/tickets/stats?range=all',
      '/api/staff?range=all',
      '/api/history?range=all',
      '/api/categories?range=all',
      '/api/activity?range=all',
      '/api/exports?type=ticket-history&format=json&range=all',
      '/api/exports?type=activity-logs&format=json&range=all',
      '/api/staff-tracker?range=all',
      '/api/ticket-settings',
      '/api/applications/submissions',
      '/api/status'
    ]) {
      const res = await fetch('http://127.0.0.1:3830' + url),
        text = await res.text();
      assert.equal(res.status, 200, `${url}: ${text}`);
      assert.ok(!text.includes('OtherSecret'), `cross-server data in ${url}`);
    }
    assert.equal((await fetch(`http://127.0.0.1:3830/api/history/${cb}`)).status, 404);
    assert.equal((await fetch('http://127.0.0.1:3830/api/applications/submissions/other-app')).status, 404);
    const settings = require('../dashboard/lib/settings');
    await settings.saveSettings({ timezone: 'America/New_York' }, b);
    const changed = await fetch('http://127.0.0.1:3830/api/settings', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ timezone: 'Europe/London' })
    });
    assert.equal(changed.status, 200);
    assert.equal(settings.getSettingsSync(a).timezone, 'Europe/London');
    assert.equal(settings.getSettingsSync(b).timezone, 'America/New_York');
    const h = await (await fetch('http://127.0.0.1:3830/api/history?range=all')).json();
    assert.equal(h.total, 1);
    const counts = await (await fetch('http://127.0.0.1:3830/api/status')).json();
    assert.equal(counts.storage.ticketsCount, 1);
    assert.equal(counts.storage.activityCount, 2);
    console.log(
      'Staged legacy dashboard routes exclude cross-guild tickets, history, events, applications, exports and counts.'
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(process.env.ORCHARD_DATA_DIR, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
