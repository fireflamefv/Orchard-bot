'use strict';
/**
 * Integration test for the analytics website + analytics hooks.
 * Uses a throwaway data directory (ORCHARD_DATA_DIR), a mocked Discord client and real HTTP
 * requests against the real Express app. Run: npm test
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const http = require('node:http');

// MUST be set before any repo module is required (they read env at load time).
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-test-'));
process.env.ORCHARD_DATA_DIR = tmpDir;
process.env.DASHBOARD_NO_OPEN = 'true';
process.env.DISCORD_TOKEN = process.env.DISCORD_TOKEN || 'test-only-not-a-real-token';

const PORT = 3737;
const BASE = `http://127.0.0.1:${PORT}`;

const store = require('../src/store');
const tsource = require('../dashboard/lib/ticketSource');
const analytics = require('../dashboard/lib/analytics');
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
function rawGet(pathName, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: pathName, agent: false, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('rawGet timed out')));
  });
}

const getJson = async (url) => { const r = await fetch(BASE + url); const body = await r.json().catch(() => null); return { status: r.status, body }; };
const daysAgo = (n, hours = 0) => new Date(Date.now() - n * 86400000 - hours * 3600000).toISOString();

const fakeClient = () => ({
  isReady: () => true,
  user: { tag: 'Orchard#0001', username: 'Orchard' },
  guilds: { cache: new Map([['guild-test', {}]]) },
  uptime: 65_000,
});

async function seed() {
  const t1Created = new Date(Date.now() - 7200000).toISOString();
  const mk = (channelId, extra) => store.saveTicket({
    channelId, guildId: 'guild-test', ownerId: '800000000000000099', ownerName: 'Owner X', ownerAvatar: null,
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
  await store.saveTicket({ channelId: '4444444444444444444', guildId: 'guild-test', ownerId: '800000000000000004', number: 4, type: 'support', panelName: 'Support Panel', status: 'open', createdAt: daysAgo(1) });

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
}

(async () => {
  console.log('Seeding test data in', tmpDir);
  await seed();

  console.log('\nStarting analytics website…');
  const mainClient = fakeClient();
  const started = await startDashboard({ client: mainClient, port: PORT });
  assert.equal(started.started, true, `dashboard should start: ${started.error || ''}`);
  ok('dashboard listening on 127.0.0.1');

  console.log('\nRunning checks…');

  let managementCookie;
  await step('Management accounts: hashing, authorization, CSRF and revocation', async () => {
    const accounts = require('../dashboard/lib/managementAccounts');
    const secret = 'test-password-long-and-unique';
    await accounts.putAccount('manager.one', secret, 'manager');
    const raw = fs.readFileSync(path.join(tmpDir, 'management-accounts.json'), 'utf8');
    assert.ok(!raw.includes(secret), 'plaintext must not be stored');
    assert.equal(fs.statSync(path.join(tmpDir, 'management-accounts.json')).mode & 0o077, 0);
    assert.equal((await fetch(BASE + '/api/management-auth/session')).status, 401);
    const login = async (origin, password) => fetch(BASE + '/api/management-auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'manager.one', password }) });
    assert.equal((await login('https://evil.example', secret)).status, 403);
    assert.equal((await login(BASE, 'incorrect-password')).status, 401);
    const good = await login(BASE, secret);
    assert.equal(good.status, 200);
    const setCookie = good.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/i); assert.match(setCookie, /SameSite=Strict/i);
    managementCookie = setCookie.split(';')[0];
    const get = p => fetch(BASE + p, { headers: { cookie: managementCookie } });
    assert.equal((await get('/api/management-auth/session')).status, 200);
    assert.equal((await get('/api/management-auth/admin-check')).status, 403);
    assert.equal((await fetch(BASE + '/api/management-auth/logout', { method: 'POST', headers: { cookie: managementCookie, origin: 'https://evil.example' } })).status, 403);
    await accounts.putAccount('manager.one', secret, 'admin');
    assert.equal((await get('/api/management-auth/session')).status, 401, 'role/password change invalidates session');
    const admin = await login(BASE, secret);
    managementCookie = admin.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(BASE + '/api/management-auth/admin-check', { headers: { cookie: managementCookie } })).status, 200);
    accounts.disableAccount('manager.one');
    assert.equal((await fetch(BASE + '/api/management-auth/session', { headers: { cookie: managementCookie } })).status, 401);
    await accounts.putAccount('manager.one', secret, 'admin');
    const file = path.join(tmpDir, 'management-accounts.json');
    const saved = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, '{broken');
    assert.equal((await login(BASE, secret)).status, 503, 'corruption must fail closed, not silently restore stale accounts');
    fs.writeFileSync(file, saved);
    assert.ok(fs.existsSync(file + '.bak'));
    fs.unlinkSync(file);
    assert.equal((await login(BASE, secret)).status, 503, 'missing primary with backup must not be treated as a fresh install');
    await assert.rejects(accounts.putAccount('new.user', secret, 'admin'), /storage is missing/);
    assert.ok(!fs.existsSync(file), 'provisioning must not replace a missing primary when backup exists');
    fs.writeFileSync(file, saved);
    const relogin = await login(BASE, secret);
    managementCookie = relogin.headers.get('set-cookie').split(';')[0];
  });

  await step('Host provisioning CLI creates, lists and disables accounts with an audit event', async () => {
    const { execFileSync } = require('node:child_process');
    const cli = path.resolve(__dirname, '../scripts/management-account.js');
    const options = { env: { ...process.env, ORCHARD_DATA_DIR: tmpDir }, encoding: 'utf8' };
    execFileSync(process.execPath, [cli, 'set', 'cli.manager', 'manager'], { ...options, input: 'another-unique-test-password\n' });
    assert.match(execFileSync(process.execPath, [cli, 'list'], options), /cli\.manager\s+manager\s+enabled/);
    execFileSync(process.execPath, [cli, 'disable', 'cli.manager'], options);
    assert.match(execFileSync(process.execPath, [cli, 'list'], options), /cli\.manager\s+manager\s+disabled/);
    const events = require('../dashboard/lib/activity').readActivity();
    assert.ok(events.some(e => e.type === 'management_account_updated' && e.targetName === 'cli.manager' && e.actorName));
    assert.ok(events.some(e => e.type === 'management_account_disabled' && e.targetName === 'cli.manager' && e.actorName));
    assert.ok(!JSON.stringify(events).includes('another-unique-test-password'));
  });

  await step('Cooldown calculation uses real openings, guild scope, both rules and bypass roles', async () => {
    const c = require('../src/cooldowns');
    const now = Date.now(), userId = '800000000000000001';
    const config = { enabled: true, globalSeconds: 60, categorySeconds: { support: 300, billing: 0 }, bypassRoleIds: ['800000000000000777'] };
    const record = { config, cleared: {} };
    const tickets = [{ guildId: 'guild-test', ownerId: userId, type: 'support', createdAt: new Date(now - 120000).toISOString() }, { guildId: 'other-guild', ownerId: userId, type: 'support', createdAt: new Date(now).toISOString() }];
    assert.equal(c.calculate(record, tickets, 'guild-test', userId, 'support', now).remainingMs, 180000);
    assert.equal(c.calculate(record, tickets, 'guild-test', userId, 'billing', now), null);
    const recent = [...tickets, { guildId: 'guild-test', ownerId: userId, type: 'billing', createdAt: new Date(now - 30000).toISOString() }];
    assert.equal(c.calculate(record, recent, 'guild-test', userId, 'billing', now).remainingMs, 30000, 'global rule follows any ticket');
    assert.equal(c.calculate({ config: { ...config, enabled: false }, cleared: {} }, recent, 'guild-test', userId, 'support', now), null);
    assert.match(c.message(c.calculate(record, tickets, 'guild-test', userId, 'support', now)), /3 minutes/);
    assert.equal(c.calculate({ config, cleared: { [userId]: now } }, tickets, 'guild-test', userId, 'support', now), null);
    await c.saveConfig('guild-test', config);
    const bypass = await c.check('guild-test', userId, 'support', { roles: ['800000000000000777'] });
    assert.equal(bypass, null);
    assert.equal(c.validateConfig({ ...config, globalSeconds: -1 }).errors.length > 0, true);
  });

  await step('Cooldown dashboard API requires administrator and validates, saves, lists and clears', async () => {
    const headers = { cookie: managementCookie, origin: BASE, 'content-type': 'application/json' };
    assert.equal((await fetch(BASE + '/api/cooldowns')).status, 401);
    await require('../dashboard/lib/managementAccounts').putAccount('ordinary.manager', 'ordinary-manager-password', 'manager');
    const managerLogin = await fetch(BASE + '/api/management-auth/login', { method: 'POST', headers: { origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ordinary.manager', password: 'ordinary-manager-password' }) });
    const managerCookie = managerLogin.headers.get('set-cookie').split(';')[0];
    assert.equal((await fetch(BASE + '/api/cooldowns', { headers: { cookie: managerCookie } })).status, 403);
    const badOrigin = await fetch(BASE + '/api/cooldowns', { method: 'PUT', headers: { ...headers, origin: 'https://evil.example' }, body: '{}' });
    assert.equal(badOrigin.status, 403);
    const config = { enabled: true, globalSeconds: 14400, categorySeconds: { support: 18000 }, bypassRoleIds: ['800000000000000777'] };
    const save = async cfg => fetch(BASE + '/api/cooldowns', { method: 'PUT', headers, body: JSON.stringify({ config: cfg }) });
    assert.equal((await save({ ...config, globalSeconds: -1 })).status, 422);
    assert.equal((await save({ ...config, categorySeconds: { nonexistent: 30 } })).status, 422);
    assert.equal((await save(config)).status, 200);
    const view = await fetch(BASE + '/api/cooldowns', { headers });
    assert.equal(view.status, 200); const data = await view.json();
    assert.equal(data.guildId, 'guild-test'); assert.equal(data.config.globalSeconds, 14400);
    assert.ok(data.active.some(row => row.userId === '800000000000000001'));
    const clear = await fetch(BASE + '/api/cooldowns/clear', { method: 'POST', headers, body: JSON.stringify({ userId: '800000000000000001' }) });
    assert.equal(clear.status, 200);
    const after = await (await fetch(BASE + '/api/cooldowns', { headers })).json();
    assert.ok(!after.active.some(row => row.userId === '800000000000000001'));
    const cooldownFile = path.join(tmpDir, 'ticket-cooldowns.json');
    const intact = fs.readFileSync(cooldownFile, 'utf8');
    fs.writeFileSync(cooldownFile, '{bad');
    assert.throws(() => require('../src/cooldowns').getRecord('guild-test'), /unreadable or invalid/);
    fs.writeFileSync(cooldownFile, intact);
    const wrongGuild = await fetch(BASE + '/api/cooldowns?guildId=other-guild', { headers }); assert.equal(wrongGuild.status, 403);
    const events = require('../dashboard/lib/activity').readActivity();
    assert.ok(events.some(e => e.type === 'ticket_cooldown_cleared' && e.actorName === 'manager.one'));
    await save(config);
    await save(config);
    assert.ok(require('../dashboard/lib/activity').readActivity().filter(e => e.type === 'ticket_cooldowns_updated' && e.actorName === 'manager.one').length >= 3, 'repeated administrative actions are not deduplicated');
  });

  await step('Staff profiles use recorded per-server data and individually attributable timestamps', async () => {
    const headers = { cookie: managementCookie };
    assert.equal((await fetch(BASE + '/api/staff-profiles')).status, 401);
    const view = await fetch(BASE + '/api/staff-profiles/800000000000000101', { headers });
    assert.equal(view.status, 200); assert.equal(view.headers.get('cache-control'), 'no-store');
    const { profile: p } = await view.json();
    assert.equal(p.participated, 3); assert.equal(p.handled, 3); assert.equal(p.closed, 1); assert.equal(p.solo, 2);
    assert.equal(p.messages, 6); assert.equal(p.avgFirstResponseMs, 240000); assert.equal(p.avgHandlingMs, 7200000);
    const tracker = (await (await fetch(BASE + '/api/staff-tracker?range=all')).json()).staff.find(x => x.id === p.id);
    assert.equal(p.participated, tracker.participated); assert.equal(p.solo, tracker.solo); assert.equal(p.messages, tracker.messages);
    assert.equal(p.currentStaffRoles, null); assert.ok(p.firstRecordedAt); assert.ok(p.lastActivityAt);
    assert.equal((await fetch(BASE + '/api/staff-profiles/800000000000000101?guildId=other-guild', { headers })).status, 403);
    assert.equal((await fetch(BASE + '/api/staff-profiles/800000000000000002', { headers })).status, 404, 'ticket owner alone is not classified as staff');
    const model = require('../dashboard/lib/staffProfiles');
    const lone = model.profile([{ guildId: 'guild-test', staffIds: ['123456789'], createdAt: 'invalid', firstResponderId: '123456789', firstResponseAt: 'invalid' }], [], 'guild-test', '123456789', 'UTC');
    assert.equal(lone.firstRecordedAt, null); assert.equal(lone.lastActivityAt, null); assert.equal(lone.avgFirstResponseMs, null); assert.equal(lone.messages, null);
    const scoped = model.profile([{ channelId: 'one', guildId: 'guild-test', staffIds: ['123456789'], createdAt: '2025-01-01T00:00:00Z' }, { channelId: 'two', guildId: 'guild-test', ownerId: '123456789', createdAt: '2026-01-01T00:00:00Z' }], [{ ticketId: 'two', actorId: '123456789', at: '2026-01-01T00:00:00Z' }], 'guild-test', '123456789', 'UTC');
    assert.equal(scoped.lastActivityAt, null, 'unrelated ticket activity is not credited to staff');
    const role = { id: '555555', name: 'Support', permissions: { has: () => false } };
    await model.addLiveIdentity(lone, { isReady: () => true, guilds: { cache: new Map([['guild-test', { members: { cache: new Map([['123456789', { user: { username: 'LiveName' }, roles: { cache: new Map([['555555', role]]) } }]]) } }]]) } }, 'guild-test', { staffRoleId: '555555' });
    assert.equal(lone.username, 'LiveName'); assert.deepEqual(lone.currentStaffRoles.map(r => r.name), ['Support']);
  });

  await step('Private management notes enforce access, preserve history, audit each action and stay out of exports', async () => {
    const base = '/api/staff-profiles/800000000000000101/notes';
    const headers = { cookie: managementCookie, origin: BASE, 'content-type': 'application/json' };
    assert.equal((await fetch(BASE + base)).status, 401);
    const login = await fetch(BASE + '/api/management-auth/login', { method: 'POST', headers: { origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ordinary.manager', password: 'ordinary-manager-password' }) });
    const manager = login.headers.get('set-cookie').split(';')[0];
    const invalid = await fetch(BASE + base, { method: 'POST', headers, body: JSON.stringify({ text: 'note', createdBy: { username: 'spoof' } }) });
    assert.equal(invalid.status, 422, 'client cannot supply author');
    const empty = await fetch(BASE + base, { method: 'POST', headers, body: JSON.stringify({ text: '   ' }) });
    assert.equal(empty.status, 422);
    const create = await fetch(BASE + base, { method: 'POST', headers, body: JSON.stringify({ text: 'secret-original-orchard-739', category: 'Review' }) });
    assert.equal(create.status, 201); const note = (await create.json()).note;
    const bad = await fetch(BASE + base + '/' + note.id, { method: 'PUT', headers: { ...headers, origin: 'https://evil.example' }, body: JSON.stringify({ text: 'attack' }) });
    assert.equal(bad.status, 403);
    const edit = await fetch(BASE + base + '/' + note.id, { method: 'PUT', headers: { ...headers, cookie: manager }, body: JSON.stringify({ text: 'secret-updated-orchard-739', category: 'Follow-up' }) });
    assert.equal(edit.status, 200); const updated = (await edit.json()).note;
    assert.equal(updated.createdBy.username, 'manager.one'); assert.equal(updated.updatedBy.username, 'ordinary.manager');
    assert.equal(updated.history[0].text, 'secret-original-orchard-739');
    const wrongStaff = await fetch(BASE + '/api/staff-profiles/800000000000000102/notes/' + note.id, { method: 'DELETE', headers });
    assert.equal(wrongStaff.status, 404);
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

  await step('Comparisons and weekly reports enforce roles and send only recorded evidence', async () => {
    const origin = BASE, authHeaders = { cookie: managementCookie, origin, 'content-type': 'application/json' };
    const managerLogin = await fetch(BASE + '/api/management-auth/login', { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ username: 'ordinary.manager', password: 'ordinary-manager-password' }) });
    const managerCookie = managerLogin.headers.get('set-cookie').split(';')[0];
    const managerHeaders = { ...authHeaders, cookie: managerCookie };
    assert.equal((await fetch(BASE + '/api/performance/reports')).status, 401);
    const ids = '800000000000000101,800000000000000102';
    const query = '/api/performance/compare?from=2020-01-01&to=2020-01-31&ids=' + ids;
    const comparison = await fetch(BASE + query, { headers: managerHeaders }); assert.equal(comparison.status, 200);
    const compared = await comparison.json(); assert.equal(compared.rows.length, 2); assert.equal(compared.rows[0].messages, null); assert.equal(compared.rows[0].solo, null);
    assert.equal((await fetch(BASE + '/api/performance/compare?from=2020-02-30&to=2020-03-01&ids=' + ids, { headers: managerHeaders })).status, 422);
    const cfg = { enabled: true, channelId: '800000000000009999', day: 1, time: '09:00', timezone: 'Pacific/Auckland', sections: ['statistics', 'changes', 'active', 'inactive'] };
    const configReq = h => fetch(BASE + '/api/performance/reports', { method: 'PUT', headers: h, body: JSON.stringify({ config: cfg }) });
    assert.equal((await configReq(managerHeaders)).status, 403); assert.equal((await configReq(authHeaders)).status, 200);
    let sent;
    const guild = mainClient.guilds.cache.get('guild-test');
    guild.members = { me: {} };
    guild.channels = { fetch: async () => ({ guildId: 'guild-test', isTextBased: () => true, permissionsFor: () => ({ has: () => true }), send: async payload => { sent = payload; } }) };
    const manual = await fetch(BASE + '/api/performance/reports/send', { method: 'POST', headers: managerHeaders, body: '{}' });
    assert.equal(manual.status, 200); assert.ok(sent); assert.ok(!JSON.stringify(sent.embeds[0].toJSON()).includes('secret-persistent-orchard-739'));
    assert.deepEqual(sent.allowedMentions, { parse: [] });
    assert.ok(require('../dashboard/lib/activity').readActivity().some(e => e.type === 'weekly_report_manual' && e.actorName === 'ordinary.manager'));
    assert.equal((await fetch(BASE + '/api/performance/reports?guildId=other-guild', { headers: managerHeaders })).status, 403);
  });

  await step('Ticket heatmap enforces management access, server isolation and accurate drilldown', async () => {
    assert.equal((await fetch(BASE + '/api/heatmap?range=all')).status, 401);
    assert.equal((await fetch(BASE + '/api/heatmap/details?from=2020-01-01&to=2020-01-01')).status, 401);
    const login = await fetch(BASE + '/api/management-auth/login', { method:'POST', headers:{ origin:BASE, 'content-type':'application/json' }, body:JSON.stringify({username:'ordinary.manager',password:'ordinary-manager-password'}) });
    const headers = { cookie: login.headers.get('set-cookie').split(';')[0] };
    assert.equal((await fetch(BASE + '/api/heatmap?guildId=other-guild', {headers})).status, 403);
    assert.equal((await fetch(BASE + '/api/heatmap?range=custom&from=2020-02-30&to=2020-03-01', {headers})).status, 422);
    assert.equal((await fetch(BASE + '/api/heatmap/details?from=2020-01-02&to=2020-01-01', {headers})).status, 422);
    const response = await fetch(BASE + '/api/heatmap?range=custom&from=2020-01-01&to=2020-01-31', {headers});
    assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json(); assert.equal(result.days.length, 31); assert.equal(result.guildId, 'guild-test');
    const drill = await fetch(BASE + '/api/heatmap/details?from=2020-01-01&to=2020-01-31&pageSize=1', {headers});
    assert.equal(drill.status, 200); const detail = await drill.json();
    assert.equal(detail.total, result.days.reduce((n,d) => n+d.total,0)); assert.ok(detail.events.length <= 1);
    assert.ok(!JSON.stringify(detail).includes('secret-persistent-orchard-739'));
  });

  await step('Embed builder enforces management identity, guild scope, CSRF, templates and Discord permissions', async () => {
    assert.equal((await fetch(BASE + '/api/embeds')).status, 401);
    assert.equal((await fetch(BASE + '/api/embeds/send', {method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status, 401);
    const login = await fetch(BASE + '/api/management-auth/login', {method:'POST',headers:{origin:BASE,'content-type':'application/json'},body:JSON.stringify({username:'ordinary.manager',password:'ordinary-manager-password'})});
    const cookie=login.headers.get('set-cookie').split(';')[0], headers={cookie,origin:BASE,'content-type':'application/json'};
    assert.equal((await fetch(BASE + '/api/embeds?guildId=other-guild',{headers})).status,403);
    const body={name:'Test',embed:{title:'Hello',fields:[{name:'Name',value:'Value',inline:false}]}};
    assert.equal((await fetch(BASE + '/api/embeds/templates',{method:'POST',headers:{...headers,origin:'https://evil.example'},body:JSON.stringify(body)})).status,403);
    assert.equal((await fetch(BASE + '/api/embeds/templates',{method:'POST',headers,body:JSON.stringify({name:'Invalid',embed:{title:'x'.repeat(257)}})})).status,422);
    const create=await fetch(BASE + '/api/embeds/templates',{method:'POST',headers,body:JSON.stringify(body)});assert.equal(create.status,201);const t=(await create.json()).template;
    const list=await fetch(BASE + '/api/embeds',{headers});assert.equal(list.headers.get('cache-control'),'no-store');assert.ok((await list.json()).templates.some(x=>x.id===t.id));
    const update=await fetch(BASE + '/api/embeds/templates/'+t.id,{method:'PUT',headers,body:JSON.stringify({...body,name:'Updated'})});assert.equal(update.status,200);
    const guild=mainClient.guilds.cache.get('guild-test');let sent;guild.members={me:{}};guild.channels={fetch:async()=>({guildId:'guild-test',type:0,permissionsFor:()=>({has:()=>true}),send:async p=>{sent=p;return{id:'123456789012345678'};}})};
    const sendBody={channelId:'800000000000009999',embed:body.embed};
    assert.equal((await fetch(BASE + '/api/embeds/send',{method:'POST',headers,body:JSON.stringify(sendBody)})).status,200);assert.deepEqual(sent.allowedMentions,{parse:[]});
    guild.channels.fetch=async()=>({guildId:'guild-test',type:0,permissionsFor:()=>({has:()=>false}),send:async()=>{throw Error('must not send');}});
    assert.equal((await fetch(BASE + '/api/embeds/send',{method:'POST',headers,body:JSON.stringify(sendBody)})).status,422);
    const history=(await (await fetch(BASE + '/api/embeds',{headers})).json()).audit;assert.ok(history.some(a=>a.action==='send'&&a.status==='sent'&&a.actor.username==='ordinary.manager'));
    assert.equal((await fetch(BASE + '/api/embeds/templates/'+t.id,{method:'DELETE',headers,body:'{}'})).status,200);
  });

  await step('Autoresponder API protects admin access, server scope, validation and concurrent edits', async () => {
    const crypto = require('node:crypto');
    const managerLogin=await fetch(BASE+'/api/management-auth/login',{method:'POST',headers:{origin:BASE,'content-type':'application/json'},body:JSON.stringify({username:'ordinary.manager',password:'ordinary-manager-password'})});
    const manager={cookie:managerLogin.headers.get('set-cookie').split(';')[0]},admin={cookie:managementCookie,origin:BASE,'content-type':'application/json'};
    assert.equal((await fetch(BASE+'/api/autoresponder')).status,401);assert.equal((await fetch(BASE+'/api/autoresponder',{headers:manager})).status,403);
    assert.equal((await fetch(BASE+'/api/autoresponder?guildId=other-guild',{headers:admin})).status,403);
    const get=await fetch(BASE+'/api/autoresponder',{headers:admin});assert.equal(get.status,200);assert.equal(get.headers.get('cache-control'),'no-store');const initial=await get.json();
    const rule={id:crypto.randomUUID(),enabled:true,trigger:'hello',wildcard:true,type:'text',text:'Welcome {username}',embed:null,reactions:[],ignoredChannels:[],ignoredRoles:[],requiredRoles:[],cooldownSeconds:10};
    const body={guildId:initial.guildId,revision:initial.revision,config:{enabled:true,ignoredChannels:['800000000000000777'],rules:[rule]}};
    const put=(h,b=body)=>fetch(BASE+'/api/autoresponder',{method:'PUT',headers:h,body:JSON.stringify(b)});
    assert.equal((await put({...admin,origin:'https://evil.example'})).status,403);
    assert.equal((await put(admin,{...body,config:{...body.config,ignoredChannels:['bad']}})).status,422);
    const saved=await put(admin);assert.equal(saved.status,200);assert.equal((await saved.json()).revision,initial.revision+1);
    assert.equal((await put(admin)).status,409);
    const after=await (await fetch(BASE+'/api/autoresponder',{headers:admin})).json();assert.equal(after.config.rules[0].trigger,'hello');assert.equal(after.audit[0].actor.username,'manager.one');
  });

  await step('GET / serves the website', async () => {
    const r = await fetch(`${BASE}/`);
    const body = await r.text();
    assert.equal(r.status, 200);
    assert.match(body, /Orchard/i);
  });

  await step('GET /api/status reports bot + storage', async () => {
    const { status, body } = await getJson('/api/status');
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.bot.connected, true);
    assert.equal(body.bot.tag, 'Orchard#0001');
    assert.ok(body.storage.ticketsCount >= 5);
    assert.ok(body.storage.transcriptsCount >= 1);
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
    // Seeded: T1 5min, T3 3min first response (T2 closed later via hook adds none)
    assert.equal(body.averages.firstResponseMs, 240000);
    // Seeded: T2 2h, T3 1.5h, T5 30min durations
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
    assert.equal(support.open, 2); // T1 and legacy T4 still open
    assert.ok(Math.abs(support.percent - 60) < 0.1);
    assert.equal(body.mostPopularCategory.name, 'Support');
  });

  await step('GET /api/staff?range=all aggregates recorded staff involvement', async () => {
    const { status, body } = await getJson('/api/staff?range=all');
    assert.equal(status, 200);
    const s1 = body.staff.find(s => s.id === '800000000000000101');
    const s2 = body.staff.find(s => s.id === '800000000000000102');
    assert.ok(s1 && s2, 'both staff members present');
    assert.equal(s1.handled, 3); // T1 + T3 + closed T2 (closer is tracked)
    assert.equal(s1.messages, 6); // 3 (T1: 2 seeded + 1 analytics hook) + 3 (T3) — bot messages never counted
    assert.equal(s1.avgFirstResponseMs, 240000); // (300000 + 180000) / 2
    assert.equal(s2.handled, 2); // T3 + T5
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
    assert.ok(body.types.some(t => t.type === 'management_account_updated'));
    assert.ok(body.types.some(t => t.type === 'management_account_disabled'));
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

  await step('PUT /api/settings validates, saves and persists', async () => {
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
    // restore
    const back = await fetch(BASE + '/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: 'dark', refreshMs: 10000, defaultRange: 'last30', timezone: 'UTC' }) });
    assert.equal(back.status, 200);
  });

  await step('GET /api/panels lazily migrates the legacy hardcoded panel', async () => {
    const { status, body } = await getJson('/api/panels');
    assert.equal(status, 200);
    assert.equal(body.guildId, 'guild-test');
    const panel = body.panel;
    assert.equal(panel.title, 'Orchard Client Support');
    assert.equal(panel.color, '#A435FF');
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
    const res = await fetch(BASE + '/api/panels', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...current, guildId: 'guild-test' }) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.panel.types[0].label, 'Support (renamed)');
    assert.equal(body.panel.description, 'Integration test panel body **bold**.');
    assert.ok(body.sync && typeof body.sync.status === 'string', 'sync status reported');
    // The fake client has an empty guild cache entry with no channels — resync must
    // degrade gracefully (never edit/crash) but still report what happened.
    assert.ok(['no-channel', 'no-guild', 'no-discord', 'error'].includes(body.sync.status), `unexpected sync status: ${body.sync.status}`);
    const reloaded = (await getJson('/api/panels')).body.panel;
    assert.equal(reloaded.types[0].label, 'Support (renamed)');
    assert.equal(reloaded.description, 'Integration test panel body **bold**.');
  });

  await step('POST /api/panels/repost degrades gracefully without a Discord channel', async () => {
    const res = await fetch(BASE + '/api/panels/repost', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: 'guild-test' }) });
    const body = await res.json();
    assert.ok(body.sync && typeof body.sync.status === 'string');
    assert.ok(['no-channel', 'no-guild', 'no-discord', 'error'].includes(body.sync.status));
  });

  await step('GET /api/ticket-settings returns guild config + Discord option lists', async () => {
    const { status, body } = await getJson('/api/ticket-settings');
    assert.equal(status, 200);
    assert.equal(body.guildId, 'guild-test');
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
    assert.equal(blacklist.findMatchingPhrase('how to downloading it', ['how to download']), 'how to download'); // contiguous substring, documented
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
    // Preserve-if-absent: a payload WITHOUT the blacklist keys must not wipe them.
    const keep = await fetch(BASE + '/api/ticket-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      panelChannelId: '1453587959298265262', transcriptChannelId: '', staffRoleId: '1134025077634125874',
      highStaffRoleIds: ['1538048089502261258'], categoryIds: { support: '200000000000000000' },
    }) });
    assert.equal(keep.status, 200);
    const kept = await getJson('/api/ticket-settings');
    assert.deepEqual(kept.body.config.blacklistPhrases, ['how to download', 'configs channel']);
    assert.equal(kept.body.config.ticketBlacklistRoleId, '1134025077634125877');
    // Clear explicitly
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
    const clearedBody = await cleared.json();
    assert.equal(clearedBody.config.applicationBlacklistRoleId, '');
  });

  await step('GET /api/panels/live degrades gracefully without Discord access', async () => {
    const { status, body } = await getJson('/api/panels/live');
    assert.equal(status, 200);
    assert.ok(Array.isArray(body.panels));
  });

  await step('POST /api/panels/live/action rejects invalid input safely', async () => {
    const res = await fetch(BASE + '/api/panels/live/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: 'guild-test', messageId: 'bogus!!', action: 'delete' }) });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.ok, false);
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

  await step('Restart does not erase statistics', async () => {
    await stopDashboard();
    const restart = await startDashboard({ client: fakeClient(), port: PORT });
    assert.equal(restart.started, true);
    assert.equal((await rawGet('/api/management-auth/session', { cookie: managementCookie })).status, 401, 'sessions expire across restart');
    assert.ok(require('../dashboard/lib/managementAccounts').readAccounts().some(a => a.username === 'manager.one'), 'accounts survive restart');
    const savedCooldown = require('../src/cooldowns').getRecord('guild-test');
    assert.equal(savedCooldown.config.globalSeconds, 14400);
    assert.ok(savedCooldown.cleared['800000000000000001'], 'manual clear survives restart');
    assert.equal(require('../dashboard/lib/managementNotes').list('guild-test', '800000000000000101')[0].text, 'secret-persistent-orchard-739', 'private notes survive restart');
    assert.equal(require('../dashboard/lib/weeklyReports').get('guild-test').config.timezone, 'Pacific/Auckland', 'report settings survive restart');
    const child = require('node:child_process').execFileSync(process.execPath, ['-e', "const c=require('./src/cooldowns').getRecord('guild-test'); if(c.config.globalSeconds!==14400 || !c.cleared['800000000000000001']) process.exit(3)"], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, ORCHARD_DATA_DIR: tmpDir } });
    assert.ok(child, 'a fresh process reads persisted cooldown state');
    require('node:child_process').execFileSync(process.execPath, ['-e', "if(require('./dashboard/lib/weeklyReports').get('guild-test').config.timezone!=='Pacific/Auckland')process.exit(3)"], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, ORCHARD_DATA_DIR: tmpDir } });
    require('node:child_process').execFileSync(process.execPath, ['-e', "const n=require('./dashboard/lib/managementNotes').list('guild-test','800000000000000101'); if(!n.some(x=>x.text==='secret-persistent-orchard-739'))process.exit(3)"], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, ORCHARD_DATA_DIR: tmpDir } });
    const dash = await rawGet('/api/dashboard?range=all');
    const body = JSON.parse(dash.body.toString('utf8'));
    assert.equal(dash.status, 200);
    assert.equal(body.totals.created, 5);
    assert.equal(body.totals.allTimeClosed, 3);
    const act = await rawGet('/api/activity?type=ticket_opened&range=all');
    assert.ok(JSON.parse(act.body.toString('utf8')).total >= 1, 'activity log survived restart');
  });

  await step('Second startDashboard while running resolves EADDRINUSE gracefully', async () => {
    const second = await startDashboard({ client: fakeClient(), port: PORT });
    assert.equal(second.started, false);
    assert.match(second.error || '', /in use/i);
  });

  console.log('\nPublic (shared-hosting) mode checks…');
  const { startDashboard: startPub, stopDashboard: stopPub } = require('../dashboard/server');
  process.env.DASHBOARD_BIND = '0.0.0.0';
  delete process.env.DASHBOARD_ACCESS_TOKEN;
  await step('Public bind WITHOUT a token is refused', async () => {
    const refused = await startPub({ client: fakeClient(), port: 3738 });
    assert.equal(refused.started, false);
    assert.match(refused.error || '', /token/i);
  });
  process.env.DASHBOARD_ACCESS_TOKEN = 'integration-test-token-0123456789abcdef';
  process.env.MANAGEMENT_TRUST_LOOPBACK_PROXY = 'true';
  const pub = await startPub({ client: fakeClient(), port: 3739 });
  assert.equal(pub.started, true, 'public mode with strong token starts');
  const PUB = 'http://127.0.0.1:3739';
  const rawPub = async (p, opts = {}) => {
    const r = await fetch(PUB + p, { redirect: 'manual', ...opts });
    return { status: r.status, headers: r.headers, body: Buffer.from(await r.arrayBuffer()) };
  };
  await step('Public mode: pages redirect to /login, API answers 401', async () => {
    const page = await rawPub('/');
    assert.ok([301, 302, 303, 307].includes(page.status));
    assert.match(page.headers.get('location') || '', /^\/login/);
    const api = await rawPub('/api/status');
    assert.equal(api.status, 401);
  });
  await step('Public mode: /login renders and wrong token is rejected', async () => {
    const login = await rawPub('/login');
    assert.equal(login.status, 200);
    assert.match(login.body.toString('utf8'), /access token/i);
    const bad = await rawPub('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=wrong&next=/' });
    assert.equal(bad.status, 401);
  });
  await step('Public mode: correct token sets session and grants access', async () => {
    const good = await rawPub('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=integration-test-token-0123456789abcdef&next=/' });
    assert.ok([301, 302, 303].includes(good.status));
    assert.equal(good.headers.get('location'), '/');
    const cookie = (good.headers.getSetCookie ? good.headers.getSetCookie() : [good.headers.get('set-cookie')])[0].split(';')[0];
    const home = await rawPub('/', { headers: { cookie } });
    assert.equal(home.status, 200);
    assert.match(home.body.toString('utf8'), /Orchard/i);
    const api = await rawPub('/api/status', { headers: { cookie } });
    assert.equal(api.status, 200);
    const dash = JSON.parse(api.body.toString('utf8'));
    assert.equal(dash.dashboard.authProtected, true);
  });
  await step('Public management login refuses insecure HTTP even with the shared token', async () => {
    const auth = await rawPub('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=integration-test-token-0123456789abcdef' });
    const cookie = auth.headers.get('set-cookie').split(';')[0];
    const result = await rawPub('/api/management-auth/login', { method: 'POST', headers: { cookie, origin: PUB, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'manager.one', password: 'test-password-long-and-unique' }) });
    assert.equal(result.status, 403);
  });
  await step('Trusted loopback HTTPS proxy permits a separate secure management session', async () => {
    const auth = await rawPub('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https' }, body: 'token=integration-test-token-0123456789abcdef' });
    assert.match(auth.headers.get('set-cookie'), /Secure/i);
    const shared = auth.headers.get('set-cookie').split(';')[0];
    const headers = { cookie: shared, origin: 'https://127.0.0.1:3739', 'x-forwarded-proto': 'https', 'Content-Type': 'application/json' };
    const logged = await rawPub('/api/management-auth/login', { method: 'POST', headers, body: JSON.stringify({ username: 'manager.one', password: 'test-password-long-and-unique' }) });
    assert.equal(logged.status, 200); assert.match(logged.headers.get('set-cookie'), /Secure/i);
    const individual = logged.headers.get('set-cookie').split(';')[0];
    const status = await rawPub('/api/management-auth/session', { headers: { cookie: shared + '; ' + individual, 'x-forwarded-proto': 'https' } });
    assert.equal(status.status, 200);
    const noHttps = await rawPub('/api/management-auth/session', { headers: { cookie: shared + '; ' + individual } });
    assert.equal(noHttps.status, 403);
  });
  await step('Management login rate limits repeated failures', async () => {
    const auth = await rawPub('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=integration-test-token-0123456789abcdef' });
    const cookie = auth.headers.get('set-cookie').split(';')[0];
    let last;
    for (let i = 0; i < 10; i++) last = await rawPub('/api/management-auth/login', { method: 'POST', headers: { cookie, origin: 'https://127.0.0.1:3739', 'x-forwarded-proto': 'https', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'manager.one', password: 'wrong' }) });
    assert.equal(last.status, 429);
  });
  await step('Public shared token alone cannot access private management notes', async () => {
    const auth = await rawPub('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=integration-test-token-0123456789abcdef' });
    const cookie = auth.headers.get('set-cookie').split(';')[0];
    const result = await rawPub('/api/staff-profiles/800000000000000101/notes', { headers: { cookie, 'x-forwarded-proto': 'https' } });
    assert.equal(result.status, 401);
    assert.ok(!result.body.toString('utf8').includes('secret-persistent-orchard-739'));
  });
  await step('Public mode: open redirect is blocked and logout clears the session', async () => {
    const evil = await rawPub('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'token=integration-test-token-0123456789abcdef&next=https://evil.example.com/' });
    assert.equal(evil.headers.get('location'), '/');
    const out = await rawPub('/auth/logout');
    assert.match((out.headers.getSetCookie ? out.headers.getSetCookie() : [out.headers.get('set-cookie')])[0], /Max-Age=0/);
  });
  await stopPub();
  delete process.env.MANAGEMENT_TRUST_LOOPBACK_PROXY;
  delete process.env.DASHBOARD_BIND;
  delete process.env.DASHBOARD_ACCESS_TOKEN;
  console.log('Public mode checks done.');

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

// ──────────────────────────────────────────────────────────────────────────
// Token-gated public mode (shared hosting) — appended so the main flow above
// still runs against the default localhost-only behaviour.
// ──────────────────────────────────────────────────────────────────────────
