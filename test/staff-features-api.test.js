'use strict';
/**
 * Dashboard API for the three staff features — real routers, mocked Discord, real stores.
 *
 * Covers /api/afk (list, own status, manual clear, scoping), /api/search (tickets, staff,
 * applications, pages, permission filtering) and the staff timeline endpoint (categories, ranges,
 * pagination, AFK merge). No Discord connection is made.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-staff-features-'));
process.env.ORCHARD_DATA_DIR = dataDir;

const express = require('express');
const store = require('../src/store');
const activity = require('../dashboard/lib/activity');
const afk = require('../src/afk');

const GUILD = '870000000000000001';
const OTHER_GUILD = '870000000000000002';
const STAFF = '870000000000000010';
const OTHER_STAFF = '870000000000000011';
const MANAGER = '870000000000000090';
const GONE = '870000000000000013';
const PORT = 3832;

const nicknameWrites = [];
const member = (id, nickname, username) => ({
  id, nickname, user: { id, username },
  setNickname: async value => { nicknameWrites.push([id, value]); },
});
const guildMembers = new Map([[STAFF, member(STAFF, 'Dana Staff', 'dana')]]);
const unknownMember = () => { const error = new Error('Unknown Member'); error.code = 10007; return error; };
const guild = {
  id: GUILD,
  members: {
    cache: guildMembers,
    fetch: async id => {
      if (id === GONE) throw unknownMember();
      return guildMembers.get(id) || null;
    },
  },
  roles: { cache: new Map() },
};
const client = { guilds: { cache: new Map([[GUILD, guild], [OTHER_GUILD, { id: OTHER_GUILD, members: { cache: new Map() } }]]) } };

function buildApp(withSession) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (withSession) {
      req.discordRoleAuth = true;
      req.managementGuildId = GUILD;
      req.managementUser = { id: MANAGER, username: 'manager.one' };
    }
    next();
  });
  app.use('/api/afk', require('../dashboard/routes/afk')({ client }));
  app.use('/api/search', require('../dashboard/routes/search')({ client }));
  app.use('/api/staff-profiles', require('../dashboard/routes/staffProfiles')({ client }));
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message })); // eslint-disable-line no-unused-vars
  return app;
}

(async () => {
  await store.setGuild(GUILD, { staffRoleId: '870000000000000020' });
  await store.setGuild(OTHER_GUILD, {});

  const now = Date.now();
  const ticketA = {
    channelId: '870000000000000101', guildId: GUILD, ownerId: '870000000000000201', ownerName: 'Alice Opener',
    number: 1024, type: 'support', panelName: 'Support Panel', status: 'closed', createdAt: new Date(now - 3600000).toISOString(),
    closedAt: new Date(now - 600000).toISOString(), closedBy: STAFF, closedByName: 'dana',
    staffIds: [STAFF], staffNames: { [STAFF]: 'dana' }, messagesByStaff: { [STAFF]: 4 },
  };
  const ticketB = {
    channelId: '870000000000000102', guildId: OTHER_GUILD, ownerId: '870000000000000202', ownerName: 'OtherGuildSecret',
    number: 5, type: 'billing', status: 'open', createdAt: new Date(now - 7200000).toISOString(), staffIds: [], messagesByStaff: {},
  };
  await store.saveTicket(ticketA);
  await store.saveTicket(ticketB);
  await store.saveApplication({ id: 'APP-1', guildId: GUILD, userId: '870000000000000301', username: 'appplicant.jo', type: 'staff', status: 'pending', createdAt: new Date(now - 7200000).toISOString(), completedAt: new Date(now - 7000000).toISOString(), answers: [] });
  await store.saveApplication({ id: 'APP-OTHER', guildId: OTHER_GUILD, userId: '870000000000000302', username: 'OtherGuildApplicant', type: 'media', status: 'accepted', createdAt: new Date(now - 7200000).toISOString(), answers: [] });

  // Activity: two events for STAFF, one for OTHER_STAFF, one in the other guild, one old event.
  await activity.logActivity('ticket_closed', { ticket: ticketA, actorId: STAFF, actorName: 'dana', details: 'Ticket closed', dedupe: false });
  await activity.logActivity('application_reviewed', { guildId: GUILD, applicationId: 'APP-1', actorId: STAFF, actorName: 'dana', targetId: '870000000000000301', details: 'Support Staff application accepted for appplicant.jo (dashboard)', dedupe: false });
  await activity.logActivity('ticket_opened', { ticket: ticketA, actorId: OTHER_STAFF, actorName: 'other', details: 'Ticket opened', dedupe: false });
  await activity.logActivity('ticket_closed', { ticket: ticketB, actorId: STAFF, actorName: 'dana', details: 'OtherGuildSecret ticket', dedupe: false });
  // Backdate one event so range filtering has something to exclude.
  const activityFile = path.join(dataDir, 'ticket-activity.json');
  const activityDoc = JSON.parse(fs.readFileSync(activityFile, 'utf8'));
  const oldEvent = activityDoc.events.find(event => event.type === 'application_reviewed');
  oldEvent.at = new Date(now - 40 * 86400000).toISOString();
  fs.writeFileSync(activityFile, JSON.stringify(activityDoc, null, 2));

  await afk.setAfk({ client, guildId: GUILD, member: guildMembers.get(STAFF), reason: 'Lunch break' });
  // Left the server while the bot was offline: pruned on the next dashboard look.
  await afk.setAfk({ client, guildId: GUILD, member: member(GONE, 'Departed Staff', 'gone'), reason: 'Gone' });

  const server = await new Promise(resolve => { const s = buildApp(true).listen(PORT, '127.0.0.1', () => resolve(s)); });
  const open = await new Promise(resolve => { const s = buildApp(false).listen(PORT + 1, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${PORT}`;
  const anon = `http://127.0.0.1:${PORT + 1}`;
  const get = async (url, root = base) => {
    const res = await fetch(root + url);
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  try {
    // ── AFK API ────────────────────────────────────────────────────────────
    assert.equal((await get('/api/afk', anon)).status, 401, 'AFK requires a dashboard session');

    const list = await get('/api/afk');
    assert.equal(list.status, 200);
    assert.equal(list.body.guildId, GUILD);
    assert.equal(list.body.active.length, 1);
    assert.equal(list.body.active[0].userId, STAFF);
    assert.equal(list.body.active[0].reason, 'Lunch break');
    assert.equal(list.body.me.afk, false, 'the signed-in manager sees their own (non-)AFK state');
    assert.ok(list.body.history.some(entry => entry.action === 'afk'));
    assert.ok(!list.body.active.some(person => person.userId === GONE), 'members who left are pruned');
    assert.ok(list.body.history.some(entry => entry.userId === GONE && entry.action === 'left'), 'the departure is recorded in history');

    const cleared = await fetch(`${base}/api/afk/${STAFF}/clear`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(cleared.status, 200);
    const clearedBody = await cleared.json();
    assert.equal(clearedBody.active.length, 0, 'the cleared member leaves the active list');
    assert.ok(nicknameWrites.some(([id]) => id === STAFF), 'the nickname is restored');
    assert.ok(clearedBody.history.some(entry => entry.action === 'cleared' && entry.by.name === 'manager.one'));
    assert.ok(activity.readActivity().some(event => event.type === 'afk_cleared' && event.targetId === STAFF), 'manual clears are logged');

    assert.equal((await fetch(`${base}/api/afk/${STAFF}/clear`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404, 'a second clear is refused');
    assert.equal((await fetch(`${base}/api/afk/abc/clear`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 400, 'invalid ids are refused');
    assert.equal((await fetch(`${anon}/api/afk/${STAFF}/clear`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);

    await afk.setAfk({ client, guildId: OTHER_GUILD, member: member('870000000000000012', 'Other Staff', 'other'), reason: 'Elsewhere' });
    const scoped = await get('/api/afk');
    assert.ok(!scoped.body.active.some(person => person.userId === '870000000000000012'), 'AFK records from another server are not listed');

    // ── Global search ──────────────────────────────────────────────────────
    assert.equal((await get('/api/search?q=ticket', anon)).status, 401, 'search requires a dashboard session');
    assert.deepEqual((await get('/api/search?q=')).body.totals, { tickets: 0, staff: 0, applications: 0, pages: 0 });

    const byNumber = await get('/api/search?q=1024');
    assert.equal(byNumber.status, 200);
    assert.equal(byNumber.body.groups.tickets[0].id, ticketA.channelId);
    assert.match(byNumber.body.groups.tickets[0].title, /#1024/);
    assert.ok(!JSON.stringify(byNumber.body).includes('OtherGuildSecret'), 'tickets from another server never appear');

    const byOwner = await get('/api/search?q=alice');
    assert.equal(byOwner.body.groups.tickets[0].id, ticketA.channelId);

    const byStaff = await get('/api/search?q=dana');
    assert.ok(byStaff.body.groups.staff.some(person => person.id === STAFF), 'staff are searchable by name');

    const afkSearch = await get('/api/search?q=870000000000000010');
    assert.equal(afkSearch.body.groups.staff[0].id, STAFF);
    assert.equal(afkSearch.body.groups.staff[0].status, null, 'a non-AFK staff member shows no AFK chip');

    const byApplication = await get('/api/search?q=appplicant');
    assert.equal(byApplication.body.groups.applications[0].id, 'APP-1');
    assert.equal(byApplication.body.groups.applications[0].status, 'pending');
    assert.ok(!JSON.stringify(byApplication.body).includes('OtherGuildApplicant'), 'applications from another server never appear');

    const pages = await get('/api/search?q=settings');
    assert.ok(pages.body.groups.pages.some(page => page.id === 'settings'));
    const afkPage = await get('/api/search?q=afk');
    assert.ok(afkPage.body.groups.pages.some(page => page.id === 'staff-afk'), 'the new AFK page is searchable');
    assert.ok(!JSON.stringify(pages.body).includes('management-notes'), 'private notes are not part of the index');

    // ── Staff timeline ─────────────────────────────────────────────────────
    assert.equal((await get(`/api/staff-profiles/${STAFF}/timeline`, anon)).status, 401, 'timeline requires a dashboard session');

    const all = await get(`/api/staff-profiles/${STAFF}/timeline?range=all`);
    assert.equal(all.status, 200);
    const types = all.body.items.map(item => item.type);
    assert.ok(types.includes('ticket_closed'), 'ticket actions appear');
    assert.ok(types.includes('application_reviewed'), 'application reviews appear');
    assert.ok(types.some(type => type.startsWith('afk_')), 'AFK events appear');
    assert.ok(!all.body.items.some(item => item.description && item.description.includes('OtherGuildSecret')), 'other servers stay out');
    assert.ok(!all.body.items.some(item => item.type === 'ticket_opened'), 'other staff members stay out');
    assert.ok(all.body.items.every(item => item.at && item.title && item.category), 'every item has a timestamp, title and category');
    assert.equal(all.body.items.find(item => item.type === 'application_reviewed').applicationId, 'APP-1', 'application events link to the application');
    assert.equal(all.body.items.find(item => item.type === 'ticket_closed').ticketId, ticketA.channelId, 'ticket events link to the ticket');
    assert.deepEqual(all.body.items.map(item => Date.parse(item.at)), [...all.body.items.map(item => Date.parse(item.at))].sort((a, b) => b - a), 'newest first');

    const ticketsOnly = await get(`/api/staff-profiles/${STAFF}/timeline?category=tickets&range=all`);
    assert.ok(ticketsOnly.body.items.every(item => item.category === 'tickets'));
    assert.equal(ticketsOnly.body.counts.afk >= 2, true, 'filter counts still describe the whole range');
    assert.equal(ticketsOnly.body.counts.all, all.body.total, 'the unfiltered total is unchanged by a filter');
    const afkOnly = await get(`/api/staff-profiles/${STAFF}/timeline?category=afk&range=all`);
    assert.ok(afkOnly.body.items.length >= 2, 'went AFK and cleared are both recorded');
    assert.ok(afkOnly.body.items.every(item => item.category === 'afk'));

    const thirtyDays = await get(`/api/staff-profiles/${STAFF}/timeline?range=30d`);
    assert.ok(!thirtyDays.body.items.some(item => item.type === 'application_reviewed'), 'the 40-day-old review is outside 30 days');
    const today = await get(`/api/staff-profiles/${STAFF}/timeline?range=today`);
    assert.ok(today.body.items.length >= 1, 'today covers events recorded today');
    assert.ok(!today.body.items.some(item => item.type === 'application_reviewed'), 'the 40-day-old review is outside today');
    const lastSeven = await get(`/api/staff-profiles/${STAFF}/timeline?range=7d`);
    assert.ok(lastSeven.body.items.length > 0 && lastSeven.body.items.length <= thirtyDays.body.items.length);

    const paged = await get(`/api/staff-profiles/${STAFF}/timeline?range=all&page=1&pageSize=2`);
    assert.equal(paged.body.items.length, 2);
    assert.equal(paged.body.hasMore, true);
    const page2 = await get(`/api/staff-profiles/${STAFF}/timeline?range=all&page=2&pageSize=2`);
    assert.ok(page2.body.items.length >= 1);
    assert.notEqual(page2.body.items[0].id, paged.body.items[0].id, 'pages do not repeat results');

    assert.equal((await get('/api/staff-profiles/not-an-id/timeline')).status, 400, 'invalid ids are refused');

    console.log('Staff feature APIs: AFK list/own status/clear/scoping, global search groups and filters, and the paginated staff timeline passed.');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => open.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
