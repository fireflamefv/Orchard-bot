'use strict';
/**
 * Bot interaction authorization — mocked Discord interactions, real role store.
 *
 * Application review buttons are a privileged action reachable by anyone who can see the review
 * message, so they re-check authorization on every click. These tests cover ordinary staff flows,
 * the new Developer/Management role path, cross-guild button reuse and revocation between render
 * and click. No Discord connection is made.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.ORCHARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-interaction-auth-'));

const store = require('../src/store');
const roles = require('../src/managementRoles');
const discordManagement = require('../src/discordManagement');
const { canReviewApplication, mayReviewApplication, handleApplicationInteraction } = require('../src/applications');

const GUILD = '840000000000000001';
const OTHER_GUILD = '840000000000000002';
const DEV = '840000000000000003';
const MANAGER = '840000000000000004';
const STAFF = '840000000000000005';
const REVIEWER = '840000000000000010';

let memberRoles = new Set();
const guild = {
  id: GUILD,
  members: { fetch: async ({ user }) => ({ id: user, guild: { id: GUILD }, roles: { cache: memberRoles } }) },
};

function interaction({ guildId = GUILD, memberRoles: cache = new Set(), permissions = { has: () => false } } = {}) {
  const calls = { reply: [], showModal: [], defer: [] };
  return {
    guildId,
    guild: guildId === GUILD ? guild : { id: OTHER_GUILD },
    member: { permissions, roles: { cache } },
    user: { id: REVIEWER, username: 'reviewer' },
    customId: 'application:accept_reason:APP-1',
    isButton: () => true,
    isModalSubmit: () => false,
    isStringSelectMenu: () => false,
    deferred: false,
    replied: false,
    reply: async payload => { calls.reply.push(payload); },
    showModal: async modal => { calls.showModal.push(modal); },
    deferReply: async () => { calls.defer.push(true); },
    deferUpdate: async () => { calls.defer.push(true); },
    editReply: async () => {},
    update: async () => {},
    calls,
  };
}

(async () => {
  await store.setGuild(GUILD, { staffRoleId: STAFF, applicationReviewChannelId: '840000000000000020', mediaApplicationReviewChannelId: '840000000000000021', applicationPanelChannelId: '840000000000000022' });
  await store.saveApplication({ id: 'APP-1', guildId: GUILD, userId: '840000000000000030', username: 'applicant', type: 'staff', status: 'pending', createdAt: new Date().toISOString(), answers: [] });
  await store.saveApplication({ id: 'APP-OTHER', guildId: OTHER_GUILD, userId: '840000000000000031', username: 'other', type: 'staff', status: 'pending', createdAt: new Date().toISOString(), answers: [] });
  await roles.change(GUILD, { developerRoleId: DEV, managementRoleIds: [MANAGER], expectedRevision: 0, actor: { id: 'owner', name: 'owner' }, action: 'setup' });

  const config = await store.getGuild(GUILD);

  // ── Synchronous staff checks are unchanged (ordinary flows preserved) ──────
  assert.equal(canReviewApplication({ permissions: { has: () => true }, roles: { cache: new Set() } }, config), true, 'Manage Channels still reviews');
  assert.equal(canReviewApplication({ permissions: { has: () => false }, roles: { cache: new Set([STAFF]) } }, config), true, 'staff role still reviews');
  assert.equal(canReviewApplication({ permissions: { has: () => false }, roles: { cache: new Set() } }, config), false);

  // ── Management-role holders can review without a staff role ───────────────
  memberRoles = new Set();
  assert.equal(await mayReviewApplication(interaction(), config), false, 'unrelated member is refused');
  let i = interaction();
  assert.equal(await handleApplicationInteraction(i), true);
  assert.match(i.calls.reply[0].content, /do not have permission/i);
  assert.equal(i.calls.showModal.length, 0);

  memberRoles = new Set([MANAGER]);
  assert.equal(await mayReviewApplication(interaction(), config), true, 'Management Role holder may review');
  i = interaction();
  assert.equal(await handleApplicationInteraction(i), true);
  assert.equal(i.calls.showModal.length, 1, 'authorized review opens the decision modal');

  memberRoles = new Set([DEV]);
  assert.equal(await mayReviewApplication(interaction(), config), true, 'Developer Role holder may review');

  // Traditional staff path still opens the modal without any management role.
  memberRoles = new Set();
  i = interaction({ memberRoles: new Set([STAFF]) });
  assert.equal(await handleApplicationInteraction(i), true);
  assert.equal(i.calls.showModal.length, 1, 'staff-role review flow is preserved');

  // ── Revocation between rendering and clicking ─────────────────────────────
  memberRoles = new Set([MANAGER]);
  assert.equal(await mayReviewApplication(interaction(), config), true);
  memberRoles = new Set(); // role removed in Discord
  i = interaction();
  assert.equal(await handleApplicationInteraction(i), true);
  assert.match(i.calls.reply[0].content, /do not have permission/i);
  assert.equal(i.calls.showModal.length, 0, 'revoked role cannot review');

  // ── Forged button reuse across guilds ─────────────────────────────────────
  memberRoles = new Set([MANAGER]);
  i = interaction({ guildId: OTHER_GUILD });
  i.customId = 'application:accept_reason:APP-1'; // this guild's application
  assert.equal(await handleApplicationInteraction(i), true);
  assert.match(i.calls.reply[0].content, /do not have permission|could not be found/i, 'role authority is guild-scoped');
  assert.equal(i.calls.showModal.length, 0);

  // Authorized here, but the button names an application from another guild.
  i = interaction();
  i.customId = 'application:accept_reason:APP-OTHER';
  assert.equal(await handleApplicationInteraction(i), true);
  assert.match(i.calls.reply[0].content, /could not be found/i, 'an application from another guild is unreachable');
  assert.equal(i.calls.showModal.length, 0);

  // ── Management role lookups fail closed on guild/member mismatches ────────
  assert.equal(await discordManagement.isManagement(interaction()), true);
  assert.equal(await discordManagement.isManagement({ ...interaction(), guildId: OTHER_GUILD }), false);
  assert.equal(await discordManagement.isManagement({ guildId: GUILD, guild: { id: GUILD }, user: { id: REVIEWER } }), false, 'no member API means no access');
  memberRoles = new Set();

  // ── Ordinary applicant flow: only the applicant's own application is usable ─
  const applicant = interaction({ memberRoles: new Set() });
  applicant.user = { id: '840000000000000030', username: 'applicant' };
  applicant.customId = 'application:choice:APP-1:0';
  applicant.values = ['yes'];
  applicant.isButton = () => false;
  applicant.isStringSelectMenu = () => true;
  assert.equal(await handleApplicationInteraction(applicant), true);
  assert.match(applicant.calls.reply[0].content, /already|current application question|no longer/i, 'applicant flow still validated');

  console.log('Interaction authorization: staff flows preserved, management roles authorized, revocation and cross-guild button reuse refused, fail-closed lookups passed.');
})().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(process.env.ORCHARD_DATA_DIR, { recursive: true, force: true }));
