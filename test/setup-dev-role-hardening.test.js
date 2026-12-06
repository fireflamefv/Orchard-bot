'use strict';
/**
 * /setupdevrole hardening — mocked Discord interactions.
 *
 * Covers: owner-only bootstrap, developer-only replacement, forged select/confirm from another
 * user or another guild, stale revision after a concurrent configuration change, a role deleted
 * between selection and confirmation, and the rule that selecting a role persists nothing.
 * Discord is mocked; no network is used.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ORCHARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-devrole-hardening-'));

const roles = require('../src/managementRoles');
const setup = require('../src/setupDevRole');

const GUILD = '810000000000000001';
const OTHER_GUILD = '810000000000000002';
const OWNER = '810000000000000010';
const USER = '810000000000000011';
const DEV = '810000000000000012';
const MANAGER = '810000000000000013';
const REPLACEMENT = '810000000000000014';

const members = new Map([[OWNER, new Set()], [USER, new Set()]]);
const liveRoles = new Set([DEV, MANAGER, REPLACEMENT]);
const guilds = {
  [GUILD]: { id: GUILD, ownerId: OWNER },
  [OTHER_GUILD]: { id: OTHER_GUILD, ownerId: OWNER },
};
for (const id of Object.keys(guilds)) {
  guilds[id].members = { fetch: async ({ user }) => ({ id: user, guild: { id }, roles: { cache: members.get(user) || new Set() } }) };
  guilds[id].roles = { fetch: async roleId => (liveRoles.has(roleId) ? { id: roleId, guild: { id } } : null) };
}

function interaction({ uid = OWNER, kind = 'command', customId = '', values = [], guildId = GUILD } = {}) {
  const output = {};
  return {
    guildId,
    guild: guilds[guildId],
    user: { id: uid, username: 'tester' },
    customId,
    values,
    isChatInputCommand: () => kind === 'command',
    commandName: 'setupdevrole',
    isRoleSelectMenu: () => kind === 'select',
    isButton: () => kind === 'button',
    reply: async payload => { output.reply = payload; },
    update: async payload => { output.update = payload; },
    output,
  };
}

(async () => {
  // Nothing is configured: a management-role holder and an unrelated member are both refused.
  members.set(USER, new Set([MANAGER]));
  let i = interaction({ uid: USER });
  await setup.handle(i);
  assert.match(i.output.reply.content, /denied/i, 'management role cannot bootstrap without a Developer Role');
  assert.equal(roles.get(GUILD), null);

  // The owner opens setup and gets a role selector.
  i = interaction();
  await setup.handle(i);
  assert.ok(i.output.reply.components?.[0]?.components?.[0], 'owner receives a role select menu');
  const nonceSelect = i.output.reply.components[0].components[0].data.custom_id;

  // A forged select from another member cannot hijack the pending request.
  let forged = interaction({ uid: USER, kind: 'select', customId: nonceSelect, values: [DEV] });
  await setup.handle(forged);
  assert.match(forged.output.reply.content, /denied/i);

  // A forged select from another guild cannot reuse this guild's nonce.
  forged = interaction({ kind: 'select', customId: nonceSelect, values: [DEV], guildId: OTHER_GUILD });
  await setup.handle(forged);
  assert.match(forged.output.reply.content, /denied/i, 'cross-guild forged select refused');
  assert.equal(roles.get(OTHER_GUILD), null);

  // A forged confirmation cannot be replayed from another guild either.
  let pick = interaction({ kind: 'select', customId: nonceSelect, values: [DEV] });
  await setup.handle(pick);
  const nonceConfirm = pick.output.update.components[0].components[0].data.custom_id;
  forged = interaction({ kind: 'button', customId: nonceConfirm, guildId: OTHER_GUILD });
  await setup.handle(forged);
  assert.match(forged.output.reply.content, /denied/i);
  assert.equal(roles.get(OTHER_GUILD), null);
  assert.equal(roles.get(GUILD), null, 'still nothing persisted');

  // A concurrent configuration change makes the pending confirmation stale.
  await roles.change(GUILD, { developerRoleId: REPLACEMENT, managementRoleIds: [], expectedRevision: 0, actor: { id: 'host', name: 'host' }, action: 'recovery' });
  let confirm = interaction({ kind: 'button', customId: nonceConfirm });
  await setup.handle(confirm);
  assert.match(confirm.output.reply.content, /denied|changed/i);
  assert.equal(roles.get(GUILD).developerRoleId, REPLACEMENT, 'stale confirmation cannot overwrite');
  assert.equal(roles.get(GUILD).revision, 1);

  // Reset to an unconfigured state via the store, then let the owner bootstrap cleanly.
  const file = path.join(process.env.ORCHARD_DATA_DIR, 'management-roles.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, guilds: {} }));
  i = interaction();
  await setup.handle(i);
  const ownerSelect = i.output.reply.components[0].components[0].data.custom_id;
  pick = interaction({ kind: 'select', customId: ownerSelect, values: [DEV] });
  await setup.handle(pick);
  assert.equal(roles.get(GUILD), null, 'selecting a role on its own changes nothing');
  confirm = interaction({ kind: 'button', customId: pick.output.update.components[0].components[0].data.custom_id });
  await setup.handle(confirm);
  assert.equal(roles.get(GUILD).developerRoleId, DEV);
  assert.equal(roles.get(GUILD).revision, 1);
  assert.equal(roles.get(GUILD).audit[0].action, 'setup');
  assert.equal(roles.get(GUILD).audit[0].actor.id, OWNER, 'bootstrap is attributed to the Discord owner');

  // Owner loses bootstrap authority; a management role holder cannot replace the role.
  i = interaction();
  await setup.handle(i);
  assert.match(i.output.reply.content, /denied/i);
  members.set(USER, new Set([MANAGER]));
  i = interaction({ uid: USER });
  await setup.handle(i);
  assert.match(i.output.reply.content, /denied/i, 'management role cannot replace the Developer Role');

  // A current Developer Role holder can replace it, but the role is re-checked at confirmation.
  members.set(USER, new Set([DEV]));
  i = interaction({ uid: USER });
  await setup.handle(i);
  const devSelect = i.output.reply.components[0].components[0].data.custom_id;
  pick = interaction({ uid: USER, kind: 'select', customId: devSelect, values: [REPLACEMENT] });
  await setup.handle(pick);
  const devConfirm = pick.output.update.components[0].components[0].data.custom_id;
  members.set(USER, new Set());
  confirm = interaction({ uid: USER, kind: 'button', customId: devConfirm });
  await setup.handle(confirm);
  assert.match(confirm.output.reply.content, /denied/i, 'authorization re-checked at confirmation');
  assert.equal(roles.get(GUILD).developerRoleId, DEV);

  // Role deleted in Discord between selection and confirmation.
  members.set(USER, new Set([DEV]));
  i = interaction({ uid: USER });
  await setup.handle(i);
  const deletedSelect = i.output.reply.components[0].components[0].data.custom_id;
  pick = interaction({ uid: USER, kind: 'select', customId: deletedSelect, values: [REPLACEMENT] });
  await setup.handle(pick);
  const deletedConfirm = pick.output.update.components[0].components[0].data.custom_id;
  liveRoles.delete(REPLACEMENT);
  confirm = interaction({ uid: USER, kind: 'button', customId: deletedConfirm });
  await setup.handle(confirm);
  assert.match(confirm.output.update.content, /unavailable/i);
  assert.equal(roles.get(GUILD).developerRoleId, DEV);
  liveRoles.add(REPLACEMENT);

  // An unknown/expired nonce is refused rather than creating state.
  const expired = interaction({ kind: 'button', customId: 'devsetup:confirm:deadbeefdeadbeefdeadbeef' });
  await setup.handle(expired);
  assert.match(expired.output.reply.content, /denied/i);

  console.log('Developer-role setup hardening: owner bootstrap, forged interactions, cross-guild reuse, stale revisions and deleted roles passed.');
})().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(process.env.ORCHARD_DATA_DIR, { recursive: true, force: true }));
