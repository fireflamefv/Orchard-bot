'use strict';
/**
 * Trusted host-console Developer Role recovery — mocked Discord API.
 *
 * The recovery command is the only way back in when nobody holds the Developer Role. These tests
 * verify it verifies the replacement role against Discord, refuses unsafe roles, preserves
 * Management Roles, records an attributed audit entry, and never creates an owner/staff bypass.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.ORCHARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-recovery-'));
const roles = require('../src/managementRoles');
const { applyRecovery } = require('../scripts/recover-developer-role');
const discordManagement = require('../src/discordManagement');

const GUILD = '830000000000000001';
const DELETED_DEV = '830000000000000002';
const NEW_DEV = '830000000000000003';
const MANAGER = '830000000000000004';
const MANAGED = '830000000000000005';
const TOKEN = 'recovery-test-bot-token-never-log';

function discordStub({ list = [], status = 200, throws = false, capture } = {}) {
  return async (url, options) => {
    if (capture) capture.push({ url, options });
    if (throws) throw new Error('network down');
    if (status !== 200) return { ok: false, status, json: async () => ({}) };
    return { ok: true, status, json: async () => list };
  };
}

(async () => {
  // Configuration points at a role that no longer exists in Discord ("deleted").
  await roles.change(GUILD, { developerRoleId: DELETED_DEV, managementRoleIds: [MANAGER], expectedRevision: 0, actor: { id: 'owner', name: 'owner' }, action: 'setup' });

  // Unknown replacement role: refused, nothing changes.
  await assert.rejects(
    applyRecovery({ guildId: GUILD, roleId: NEW_DEV, token: TOKEN, fetchImpl: discordStub({ list: [{ id: MANAGER, name: 'Manager' }] }) }),
    /not found/,
  );
  assert.equal(roles.get(GUILD).developerRoleId, DELETED_DEV);
  assert.equal(roles.get(GUILD).revision, 1);

  // Managed (integration-owned) role: refused.
  await assert.rejects(
    applyRecovery({ guildId: GUILD, roleId: MANAGED, token: TOKEN, fetchImpl: discordStub({ list: [{ id: MANAGED, name: 'Bot Role', managed: true }] }) }),
    /managed/,
  );
  assert.equal(roles.get(GUILD).developerRoleId, DELETED_DEV);

  // Discord errors: refused, nothing changes.
  await assert.rejects(applyRecovery({ guildId: GUILD, roleId: NEW_DEV, token: TOKEN, fetchImpl: discordStub({ status: 403 }) }), /cannot see server/);
  await assert.rejects(applyRecovery({ guildId: GUILD, roleId: NEW_DEV, token: TOKEN, fetchImpl: discordStub({ throws: true }) }), /Could not contact Discord/);

  // Invalid IDs and missing token fail before any network call.
  await assert.rejects(applyRecovery({ guildId: GUILD, roleId: GUILD, token: TOKEN, fetchImpl: discordStub({}) }), /Invalid server or role/);
  await assert.rejects(applyRecovery({ guildId: GUILD, roleId: NEW_DEV, token: '', fetchImpl: discordStub({}) }), /DISCORD_TOKEN/);

  // Successful recovery: developer role replaced, management roles preserved, audited.
  const capture = [];
  const result = await applyRecovery({
    guildId: GUILD,
    roleId: NEW_DEV,
    token: TOKEN,
    actorName: 'operator',
    fetchImpl: discordStub({ list: [{ id: NEW_DEV, name: 'Head of Support' }, { id: MANAGER, name: 'Manager' }], capture }),
  });
  assert.equal(result.roleName, 'Head of Support');
  const record = roles.get(GUILD);
  assert.equal(record.developerRoleId, NEW_DEV);
  assert.deepEqual(record.managementRoleIds, [MANAGER], 'Management Roles are preserved');
  assert.equal(record.revision, 2);
  const audit = record.audit[record.audit.length - 1];
  assert.equal(audit.action, 'recovery');
  assert.equal(audit.actor.id, 'host-console');
  assert.equal(audit.actor.name, 'operator');

  // The bot token travels in the Authorization header only — never in a URL or an error.
  assert.equal(capture.length, 1);
  assert.equal(capture[0].url, `https://discord.com/api/v10/guilds/${GUILD}/roles`);
  assert.ok(!capture[0].url.includes(TOKEN));
  assert.equal(capture[0].options.headers.Authorization, `Bot ${TOKEN}`);

  // No bypass is created: only holders of the new Developer Role (or a Management Role) authorize.
  const guild = { id: GUILD };
  const member = cache => ({ guild: { id: GUILD }, roles: { cache: new Set(cache) } });
  assert.equal(roles.level(record, member([NEW_DEV]), guild), 'developer');
  assert.equal(roles.level(record, member([MANAGER]), guild), 'manager');
  assert.equal(roles.level(record, member([DELETED_DEV]), guild), null, 'the deleted role grants nothing');
  assert.equal(roles.level(record, member([]), guild), null);
  assert.equal(await discordManagement.level({ guild, guildId: GUILD, user: { id: '830000000000000010' } }), null, 'no member lookup means no access');

  // Bootstrapping a server that has no Developer Role at all (the common first-deployment case).
  const FRESH = '830000000000000006';
  const FRESH_ROLE = '830000000000000007';
  assert.equal(roles.get(FRESH), null);
  const fresh = await applyRecovery({ guildId: FRESH, roleId: FRESH_ROLE, token: TOKEN, actorName: 'operator', fetchImpl: discordStub({ list: [{ id: FRESH_ROLE, name: 'Developer' }] }) });
  assert.equal(fresh.roleName, 'Developer');
  const freshRecord = roles.get(FRESH);
  assert.equal(freshRecord.developerRoleId, FRESH_ROLE);
  assert.equal(freshRecord.revision, 1, 'first recovery starts a new revision history');
  assert.deepEqual(freshRecord.managementRoleIds, []);
  assert.equal(freshRecord.audit.at(-1).action, 'recovery');
  assert.equal(freshRecord.audit.at(-1).actor.id, 'host-console');

  // The command's usage/confirmation guard is enforced by the CLI itself.
  const { execFileSync } = require('node:child_process');
  const cli = path.resolve(__dirname, '../scripts/recover-developer-role.js');
  const exitCode = args => {
    try { execFileSync(process.execPath, [cli, ...args], { env: { ...process.env, ORCHARD_DATA_DIR: process.env.ORCHARD_DATA_DIR }, stdio: 'pipe' }); return 0; }
    catch (error) { return error.status; }
  };
  assert.equal(exitCode([GUILD, NEW_DEV]), 2, '--confirm is mandatory');
  assert.equal(exitCode(['--status']), 0, 'status with no server prints the data directory');
  assert.equal(exitCode([GUILD, '--status']), 0, 'status for one server is read-only');
  assert.equal(exitCode([GUILD, NEW_DEV, '--confirm', '--status']), 2, 'conflicting flags are refused');
  assert.equal(roles.get(GUILD).revision, 2, 'refusal never writes');

  console.log('Host-console recovery: Discord verification, managed/unknown role refusal, audit attribution, preserved management roles and no bypass passed.');
})().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(process.env.ORCHARD_DATA_DIR, { recursive: true, force: true }));
