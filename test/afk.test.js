'use strict';
/**
 * AFK core — mocked Discord, real store.
 *
 * Covers the two states only (AFK / not AFK), nickname prefixing and restoration, reason updates,
 * automatic removal on the member's own message, mention notices, member cleanup and persistence.
 * No Discord connection is made.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-afk-'));
process.env.ORCHARD_DATA_DIR = dataDir;

const afk = require('../src/afk');
const { getStore } = require('../dashboard/lib/safe-json');

const GUILD = '860000000000000001';
const OTHER_GUILD = '860000000000000002';
let USER = '860000000000000010';
let userSeq = 0;
const nextUser = () => { userSeq += 1; return `8600000000000000${String(10 + userSeq).padStart(2, '0')}`; };

const sent = [];
let setNicknameFails = false;

function member(nickname = 'Dragon King', id = USER) {
  const member = {
    id,
    nickname,
    user: { id, username: 'dragon.king', bot: false },
    guild: { id: GUILD },
    setNickname: async value => {
      if (setNicknameFails) throw Object.assign(new Error('Missing Permissions'), { code: 50013 });
      member.nickname = value;
    },
  };
  return member;
}

let currentMember = member();
const guild = {
  id: GUILD,
  members: { cache: new Map([[USER, currentMember]]), fetch: async id => (id === USER ? currentMember : null) },
};
const client = { guilds: { cache: new Map([[GUILD, guild]]) } };

function message(overrides = {}) {
  return {
    guildId: GUILD,
    channelId: '860000000000000020',
    webhookId: null,
    author: { id: currentMember.id, bot: false },
    member: currentMember,
    mentions: { users: new Map() },
    channel: { send: async payload => { sent.push(payload); return { id: 'msg' }; } },
    client,
    ...overrides,
  };
}

/** Backdate an active record so the grace period has passed, then drop the in-memory cache. */
async function backdate(userId = USER, ms = 60000) {
  const store = getStore(path.join(dataDir, 'afk.json'), { version: 1, guilds: {} });
  await store.update(doc => {
    const record = doc.guilds?.[GUILD]?.active?.[userId];
    if (record) record.since = new Date(Date.now() - ms).toISOString();
    return doc;
  });
  afk._resetCache();
}

const run = fn => Promise.resolve().then(fn).then(() => { afk._resetCache(); });

(async () => {
  // ── /afk with a reason ──────────────────────────────────────────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member();
    const result = await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Taking a break' });
    assert.equal(result.ok, true);
    assert.equal(result.updated, false);
    assert.equal(currentMember.nickname, 'AFK | Dragon King', 'the prefix is added to the current nickname');
    const record = afk.getUser(GUILD, USER);
    assert.equal(record.reason, 'Taking a break');
    assert.ok(record.since, 'the start time is stored');
    assert.equal(record.originalNickname, 'Dragon King', 'the original nickname is preserved');
    assert.equal(afk.isAfk(GUILD, USER), true);
    assert.equal(afk.isAfk(OTHER_GUILD, USER), false, 'AFK state is server-specific');
  });

  // ── /afk without a reason and with no custom nickname ───────────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member(null);
    guild.members.cache.set(USER, currentMember);
    const result = await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: null });
    assert.equal(result.ok, true);
    assert.equal(currentMember.nickname, 'AFK | dragon.king', 'falls back to the username');
    assert.equal(afk.getUser(GUILD, USER).originalNickname, null, 'no custom nickname means nothing to restore');
    assert.equal(afk.getUser(GUILD, USER).reason, null);
  });

  // ── Updating the reason keeps the stored original nickname ──────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member('Dragon King');
    guild.members.cache.set(USER, currentMember);
    await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Taking a break' });
    const result = await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Going to sleep' });
    assert.equal(result.updated, true);
    const record = afk.getUser(GUILD, USER);
    assert.equal(record.reason, 'Going to sleep');
    assert.equal(record.originalNickname, 'Dragon King', 'the prefixed nickname is never stored as the original');
    assert.equal(currentMember.nickname, 'AFK | Dragon King', 'no double prefix');
    const history = afk.historyFor(GUILD, USER, 10).map(entry => entry.action);
    assert.ok(history.includes('reason_updated'));
  });

  // ── Nickname failures never block AFK ───────────────────────────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member('Big Boss');
    guild.members.cache.set(USER, currentMember);
    setNicknameFails = true;
    const result = await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Back soon' });
    setNicknameFails = false;
    assert.equal(result.ok, true, 'AFK still works without Manage Nicknames');
    assert.equal(result.nicknameApplied, false);
    assert.equal(afk.isAfk(GUILD, USER), true);
    assert.equal(afk.getUser(GUILD, USER).nicknameApplied, false);
    assert.ok(afk.historyFor(GUILD, USER, 20).some(entry => entry.action === 'nickname_failed'));
  });

  // ── The member's own message clears AFK ─────────────────────────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member('Dragon King');
    guild.members.cache.set(USER, currentMember);
    await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Lunch' });
    await backdate();
    sent.length = 0;
    await afk.handleMessage(message());
    assert.equal(afk.isAfk(GUILD, USER), false, 'speaking removes AFK');
    assert.equal(currentMember.nickname, 'Dragon King', 'the original nickname is restored');
    assert.match(sent[0].content, /Welcome back/i);
    const returned = afk.historyFor(GUILD, USER, 10).find(entry => entry.action === 'returned');
    assert.ok(returned && returned.durationMs >= 59000, 'the return time and duration are recorded');
  });

  // ── The grace period, bots and webhooks ─────────────────────────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member('Dragon King');
    guild.members.cache.set(USER, currentMember);
    await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Just now' });
    await afk.handleMessage(message());
    assert.equal(afk.isAfk(GUILD, USER), true, 'a message inside the grace period keeps AFK');
    await afk.handleMessage(message({ author: { id: USER, bot: true } }));
    await afk.handleMessage(message({ webhookId: 'wh1' }));
    await afk.handleMessage(message({ guildId: null }));
    assert.equal(afk.isAfk(GUILD, USER), true, 'bot, webhook and DM messages never clear AFK');
    await backdate();
    await afk.handleMessage(message());
    assert.equal(afk.isAfk(GUILD, USER), false);
  });

  // ── Mention notices ─────────────────────────────────────────────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member('Dragon King');
    guild.members.cache.set(USER, currentMember);
    await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Taking a break' });
    const other = '860000000000000011';
    await afk.setAfk({ client, guildId: GUILD, member: member('Second Person', other), reason: null });
    sent.length = 0;
    const mentions = new Map([[USER, { id: USER, bot: false }], [other, { id: other, bot: false }], [USER, { id: USER, bot: false }]]);
    await afk.handleMessage(message({ author: { id: '860000000000000099', bot: false }, mentions: { users: mentions } }));
    assert.equal(sent.length, 1, 'one notice per message');
    assert.match(sent[0].content, /currently AFK\. Reason: Taking a break\./);
    assert.match(sent[0].content, new RegExp(`<@${USER}>`), 'the AFK member is named by mention');
    assert.match(sent[0].content, new RegExp(`<@${other}>`), 'a second AFK member gets their own line');
    assert.equal(sent[0].content.split('\n').length, 2, 'each AFK member gets one line');
    const lines = sent[0].content.split('\n');
    assert.equal(new Set(lines).size, 2, 'no duplicate line for a repeated mention');
    assert.deepEqual(sent[0].allowedMentions, { parse: [] }, 'notices never ping');

    // Cooldown: an immediate second mention in the same channel stays quiet.
    sent.length = 0;
    await afk.handleMessage(message({ author: { id: '860000000000000099', bot: false }, mentions: { users: new Map([[USER, { id: USER, bot: false }]]) } }));
    assert.equal(sent.length, 0, 'repeat notices are rate limited');
    assert.equal(afk.isAfk(GUILD, USER), true, 'being mentioned does not clear AFK');
  });

  // ── A nickname changed by someone else is not overwritten ───────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member('Dragon King');
    guild.members.cache.set(USER, currentMember);
    await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Away' });
    currentMember.nickname = 'Renamed By Admin';
    await backdate();
    sent.length = 0;
    await afk.handleMessage(message());
    assert.equal(afk.isAfk(GUILD, USER), false, 'AFK is still cleared');
    assert.equal(currentMember.nickname, 'Renamed By Admin', 'the other rename is left alone');
    assert.ok(afk.historyFor(GUILD, USER, 10).some(entry => entry.action === 'nickname_restore_skipped'));
  });

  // ── Long nicknames stay inside Discord's 32-character limit ──────────────
  await run(async () => {
    USER = nextUser();
    const longName = 'Commander of the Night Watch';
    currentMember = member(longName);
    guild.members.cache.set(USER, currentMember);
    const result = await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Away' });
    assert.equal(result.nicknameApplied, true);
    assert.equal(currentMember.nickname.length, 32, 'the prefix never produces an invalid nickname');
    assert.ok(currentMember.nickname.startsWith('AFK | '));
    await afk.clearAfk({ client, guildId: GUILD, userId: USER, mode: 'manual' });
    assert.equal(currentMember.nickname, longName, 'the full original nickname comes back');
  });

  // ── Leaving the server cleans up the record ─────────────────────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member('Dragon King');
    guild.members.cache.set(USER, currentMember);
    await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Away' });
    await afk.handleMemberRemove({ id: USER, client, guild: { id: GUILD } });
    assert.equal(afk.isAfk(GUILD, USER), false);
    assert.ok(afk.historyFor(GUILD, USER, 10).some(entry => entry.action === 'left'));
  });

  // ── Manual clear records who did it ─────────────────────────────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member('Dragon King');
    guild.members.cache.set(USER, currentMember);
    await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Away' });
    const result = await afk.clearAfk({ client, guildId: GUILD, userId: USER, mode: 'manual', actor: { id: '860000000000000090', name: 'manager.one' } });
    assert.equal(result.ok, true);
    assert.equal(currentMember.nickname, 'Dragon King');
    const cleared = afk.historyFor(GUILD, USER, 10).find(entry => entry.action === 'cleared');
    assert.equal(cleared.by.name, 'manager.one');
    const again = await afk.clearAfk({ client, guildId: GUILD, userId: USER, mode: 'manual' });
    assert.equal(again.ok, false, 'clearing a member who is not AFK is refused');
  });

  // ── Persistence across a restart and no duplicate records ───────────────
  await run(async () => {
    USER = nextUser();
    currentMember = member('Dragon King');
    guild.members.cache.set(USER, currentMember);
    await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Persisted' });
    await afk.setAfk({ client, guildId: GUILD, member: currentMember, reason: 'Persisted again' });
    afk._resetCache();
    const record = afk.getUser(GUILD, USER);
    assert.equal(record.reason, 'Persisted again');
    const mine = afk.overview(GUILD).active.filter(entry => entry.userId === USER);
    assert.equal(mine.length, 1, 'one record per member');
    const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'afk.json'), 'utf8'));
    assert.ok(onDisk.guilds[GUILD].active[USER], 'the record is written to disk');
  });

  // ── Overview shape used by the dashboard ────────────────────────────────
  await run(async () => {
    const overview = afk.overview(GUILD);
    const row = overview.active.find(entry => entry.userId === USER);
    assert.equal(row.userId, USER);
    assert.equal(typeof row.durationMs, 'number');
    assert.ok(overview.history.length > 0);
    assert.ok(overview.history.every(entry => entry.id && entry.at && entry.action));
  });

  console.log('AFK: two states, nickname prefix/restore/limit, reason updates, grace period, mentions, cleanup, manual clear and persistence passed.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
