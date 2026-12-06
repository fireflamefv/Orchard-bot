'use strict';
/**
 * Management Roles API concurrency and authorization — mocked Discord, real role store.
 *
 * Verifies that Settings saves use optimistic concurrency (a stale tab cannot overwrite a newer
 * change), that parallel writers produce exactly one winner, that a role revoked while a request
 * is in flight cannot still write, and that only the Developer Role can change configuration.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

process.env.ORCHARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-role-concurrency-'));
const roles = require('../src/managementRoles');
const makeRouter = require('../dashboard/routes/managementRoles');

const GUILD = '820000000000000001';
const DEV = '820000000000000002';
const MANAGER = '820000000000000003';
const EXTRA = '820000000000000004';
const USER = '820000000000000010';

let memberRoles = new Set([DEV]);
let revokedDuringLookup = false;
let bumpOnLookup = null; // optional function invoked once inside roles.fetch

const roleList = new Map([
  [DEV, { id: DEV, name: 'Developer' }],
  [MANAGER, { id: MANAGER, name: 'Manager' }],
  [EXTRA, { id: EXTRA, name: 'Extra' }],
]);
const guild = {
  id: GUILD,
  members: { fetch: async ({ user }) => ({ id: user, guild: { id: GUILD }, roles: { cache: memberRoles } }) },
  roles: {
    fetch: async () => {
      if (revokedDuringLookup) memberRoles = new Set();
      if (bumpOnLookup) { const fn = bumpOnLookup; bumpOnLookup = null; await fn(); }
      return roleList;
    },
  },
};
const client = { guilds: { cache: new Map([[GUILD, guild]]) } };

/** Mirrors the OAuth verifier: live membership + role check on every request. */
const authenticate = (req, res, next) => {
  if (!req.get('x-user')) return res.status(401).json({ error: 'Sign in with Discord.' });
  if (req.body && req.body.guildId !== undefined && String(req.body.guildId) !== GUILD) return res.status(403).json({ error: 'Permission denied.' });
  const record = roles.get(GUILD);
  const level = record && roles.level(record, { guild: { id: GUILD }, roles: { cache: memberRoles } }, guild);
  if (!level) return res.status(403).json({ error: 'Permission denied.' });
  req.discordRoleAuth = true;
  req.managementGuildId = GUILD;
  req.managementUser = { id: USER, username: 'tester', role: 'admin', level, isDeveloper: level === 'developer' };
  next();
};
const developer = (req, res, next) => (req.managementUser.isDeveloper ? next() : res.status(403).json({ error: 'Developer only.' }));

(async () => {
  await roles.change(GUILD, { developerRoleId: DEV, managementRoleIds: [MANAGER], expectedRevision: 0, actor: { id: USER, name: 'tester' }, action: 'setup' });

  const app = express();
  app.use(express.json());
  app.use('/api/management-roles', makeRouter({ client, authenticate, developer }));
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/management-roles`;
  const put = body => fetch(base, { method: 'PUT', headers: { 'x-user': 'yes', 'content-type': 'application/json' }, body: JSON.stringify(body) });

  try {
    const current = () => roles.get(GUILD);

    // Read access for both levels.
    memberRoles = new Set([MANAGER]);
    const managerView = await fetch(base, { headers: { 'x-user': 'yes' } });
    assert.equal(managerView.status, 200);
    assert.equal((await managerView.json()).isDeveloper, false);
    // Manager may not change configuration.
    assert.equal((await put({ guildId: GUILD, revision: current().revision, managementRoleIds: [MANAGER, EXTRA] })).status, 403);
    assert.deepEqual(current().managementRoleIds, [MANAGER]);

    memberRoles = new Set([DEV]);

    // Concurrent writers with the same revision: exactly one wins.
    const revision = current().revision;
    const results = await Promise.all(Array.from({ length: 6 }, () => put({ guildId: GUILD, revision, managementRoleIds: [MANAGER, EXTRA] })));
    const statuses = results.map(r => r.status).sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409, 409, 409, 409, 409], `exactly one writer wins (got ${statuses})`);
    assert.equal(current().revision, revision + 1);
    assert.deepEqual(current().managementRoleIds, [MANAGER, EXTRA]);
    assert.equal(current().audit.length, 2, 'one setup + one successful roles audit entry');

    // A revision that advances after validation but before persistence is rejected, not lost.
    const stale = current().revision;
    bumpOnLookup = async () => {
      await roles.change(GUILD, { developerRoleId: DEV, managementRoleIds: [MANAGER], expectedRevision: stale, actor: { id: 'other', name: 'other-tab' }, action: 'roles' });
    };
    const raced = await put({ guildId: GUILD, revision: stale, managementRoleIds: [EXTRA] });
    assert.equal(raced.status, 409, 'late conflict is rejected');
    assert.deepEqual(current().managementRoleIds, [MANAGER], 'the newer change is preserved');
    assert.equal(bumpOnLookup, null);

    // Role revoked while the request is in flight: authorization is re-checked and nothing writes.
    memberRoles = new Set([DEV]);
    const before = current().revision;
    revokedDuringLookup = true;
    const revoked = await put({ guildId: GUILD, revision: before, managementRoleIds: [MANAGER, EXTRA] });
    assert.equal(revoked.status, 403);
    assert.equal(current().revision, before, 'no write after revocation');
    revokedDuringLookup = false;
    memberRoles = new Set([DEV]);

    // The Developer Role cannot be smuggled in as a Management Role, and unknown roles are refused.
    assert.equal((await put({ guildId: GUILD, revision: current().revision, managementRoleIds: [DEV] })).status, 422);
    assert.equal((await put({ guildId: GUILD, revision: current().revision, managementRoleIds: ['820000000000000099'] })).status, 422);
    assert.equal((await put({ guildId: GUILD, revision: current().revision, managementRoleIds: [MANAGER], developerRoleId: EXTRA })).status, 422);

    // Cross-guild body is rejected before any role work happens.
    assert.equal((await put({ guildId: '820000000000000099', revision: current().revision, managementRoleIds: [MANAGER] })).status, 403);

    // Corruption fails closed: reads refuse rather than restoring an older authorization snapshot.
    const file = path.join(process.env.ORCHARD_DATA_DIR, 'management-roles.json');
    const intact = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, '{broken');
    assert.equal((await fetch(base, { headers: { 'x-user': 'yes' } })).status, 500);
    assert.equal((await put({ guildId: GUILD, revision: 1, managementRoleIds: [MANAGER] })).status, 500);
    fs.writeFileSync(file, intact);

    console.log('Management roles concurrency: developer-only writes, one-winner saves, late-conflict rejection and revocation re-checks passed.');
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(process.env.ORCHARD_DATA_DIR, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
