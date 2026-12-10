'use strict';
/**
 * AFK state, stored per server in `afk.json`.
 *
 * Two states only: AFK and not AFK. A record keeps the reason, the time it started and the nickname
 * to restore. Nickname edits are best effort — losing Manage Nicknames (or being below the member's
 * highest role) never stops the AFK status from working.
 */
const path = require('node:path');
const crypto = require('node:crypto');
const { DATA_DIR } = require('../dashboard/lib/paths');
const { getStore } = require('../dashboard/lib/safe-json');
const { PermissionFlagsBits } = require('discord.js');

const FILE = path.join(DATA_DIR, 'afk.json');
const PREFIX = 'AFK | ';
const NICKNAME_MAX = 32;
const MAX_REASON = 200;
const MAX_HISTORY = 1000;
/** Ignore the member's own messages for a moment after /afk so typing does not undo the command. */
const GRACE_MS = 5000;
const MENTION_COOLDOWN_MS = 60000;
const MENTION_COOLDOWNS_MAX = 500;

const mentionCooldowns = new Map();
let cache = null;

const emptyGuild = () => ({ active: {}, history: [] });
const emptyDoc = () => ({ version: 1, guilds: {} });

function storage() {
  return getStore(FILE, emptyDoc(), { mode: 0o600 });
}

function normaliseGuild(entry) {
  const guild = entry && typeof entry === 'object' ? entry : {};
  const active = guild.active && typeof guild.active === 'object' && !Array.isArray(guild.active) ? guild.active : {};
  const history = Array.isArray(guild.history) ? guild.history.filter(item => item && typeof item === 'object') : [];
  return { active, history };
}

function readDoc() {
  if (cache) return cache;
  const raw = storage().readSync();
  const doc = { version: 1, guilds: {} };
  if (raw && raw.guilds && typeof raw.guilds === 'object') {
    for (const [guildId, entry] of Object.entries(raw.guilds)) doc.guilds[guildId] = normaliseGuild(entry);
  }
  cache = doc;
  return doc;
}

async function mutate(mutator) {
  await storage().update(doc => {
    if (!doc || typeof doc !== 'object') doc = emptyDoc();
    if (!doc.guilds || typeof doc.guilds !== 'object') doc.guilds = {};
    doc.version = 1;
    const guildId = mutator(doc);
    if (guildId && doc.guilds[guildId]) {
      const guild = doc.guilds[guildId];
      if (guild.history.length > MAX_HISTORY) guild.history = guild.history.slice(-MAX_HISTORY);
    }
    return doc;
  });
  cache = null;
}

function cleanReason(value) {
  if (value == null) return '';
  const text = String(value).replace(/[\r\n]+/g, ' ').trim();
  return text.length > MAX_REASON ? null : text;
}

function nicknameFor(member) {
  const current = typeof member?.nickname === 'string' ? member.nickname : '';
  const base = current.replace(/^AFK \| /, '') || member?.user?.username || member?.user?.id || 'Member';
  return `${PREFIX}${base}`.slice(0, NICKNAME_MAX);
}

function displayName(record) {
  return record?.username || record?.userId || 'Member';
}

function pushHistory(guild, entry) {
  guild.history.push({ id: crypto.randomBytes(6).toString('hex'), ...entry });
}

/* ─────────── Discord writes ─────────── */

async function applyNickname(member, nickname) {
  try {
    await member.setNickname(nickname);
    return { ok: true };
  } catch (error) {
    const code = error?.code || error?.message || 'unknown';
    console.warn('[afk] nickname update failed:', code);
    return { ok: false, code: String(code) };
  }
}

async function restoreNickname(member, record) {
  const current = typeof member?.nickname === 'string' ? member.nickname : null;
  // Someone else changed the nickname while the member was AFK: leave their change alone.
  if (current !== record.appliedNickname) return { changed: false, skipped: true };
  try {
    await member.setNickname(record.originalNickname || null);
    return { changed: true };
  } catch (error) {
    console.warn('[afk] nickname restore failed:', error?.code || error?.message);
    return { changed: false, failed: true };
  }
}

const PRUNE_INTERVAL_MS = 60000;
const lastPrune = new Map();

/** true when the member is still in the server; unknown failures keep the record. */
async function memberStillPresent(client, guildId, userId) {
  const guild = client?.guilds?.cache?.get?.(guildId);
  if (!guild) return true;
  if (guild.members?.cache?.get?.(userId)) return true;
  if (typeof guild.members?.fetch !== 'function') return true;
  try {
    return Boolean(await guild.members.fetch(userId));
  } catch (error) {
    const code = error?.code;
    return !(code === 10007 || code === 'UnknownMember');
  }
}

async function resolveMember(client, guildId, userId) {
  const guild = client?.guilds?.cache?.get?.(guildId);
  if (!guild) return null;
  const cached = guild.members?.cache?.get?.(userId);
  if (cached) return cached;
  const pending = guild.members?.fetch?.(userId);
  return pending ? pending.catch(() => null) : null;
}

/* ─────────── Public state ─────────── */

function getGuild(guildId) {
  return readDoc().guilds[guildId] || emptyGuild();
}

function getUser(guildId, userId) {
  const record = getGuild(guildId).active[userId];
  return record || null;
}

function isAfk(guildId, userId) {
  return Boolean(getUser(guildId, userId));
}

function overview(guildId) {
  const guild = getGuild(guildId);
  const now = Date.now();
  const active = Object.values(guild.active)
    .filter(record => record && typeof record.userId === 'string')
    .map(record => ({
      userId: record.userId,
      username: record.username || null,
      reason: record.reason || null,
      since: record.since || null,
      durationMs: Number.isFinite(Date.parse(record.since || '')) ? Math.max(0, now - Date.parse(record.since)) : null,
      nicknameApplied: record.nicknameApplied !== false,
    }))
    .sort((a, b) => String(a.since || '').localeCompare(String(b.since || '')));
  return { active, history: guild.history.slice(-200).reverse() };
}

/**
 * Remove records for members who left while the bot was offline.
 * GuildMemberRemove covers this live when the Server Members intent is enabled; this covers the
 * rest without needing the privileged intent (one member lookup per stale record, throttled).
 */
async function pruneLeft({ client, guildId }) {
  if (!guildId || !client?.guilds?.cache?.get?.(guildId)) return 0;
  const last = lastPrune.get(guildId) || 0;
  if (Date.now() - last < PRUNE_INTERVAL_MS) return 0;
  lastPrune.set(guildId, Date.now());
  const guild = readDoc().guilds[guildId];
  if (!guild) return 0;
  let removed = 0;
  for (const record of Object.values(guild.active || {})) {
    if (!record || typeof record.userId !== 'string') continue;
    if (await memberStillPresent(client, guildId, record.userId)) continue;
    const result = await clearAfk({ client, guildId, userId: record.userId, mode: 'left' });
    if (result.ok) removed += 1;
  }
  return removed;
}

function historyFor(guildId, userId, limit = 100) {
  return getGuild(guildId).history
    .filter(entry => entry.userId === userId)
    .slice(-limit)
    .reverse();
}

/* ─────────── Commands and events ─────────── */

/** Mark a member AFK, or update the reason if they already are. */
async function setAfk({ client, guildId, member, user, reason = null }) {
  const userId = member?.id || user?.id;
  if (!guildId || !userId) return { ok: false, error: 'AFK is only available in a server.' };
  const note = cleanReason(reason);
  if (note === null) return { ok: false, error: `The reason must be ${MAX_REASON} characters or fewer.` };

  const username = member?.user?.username || user?.username || null;
  const now = new Date().toISOString();
  const existing = getUser(guildId, userId);

  // Already AFK: only the reason changes. The stored original nickname is never overwritten.
  if (existing) {
    await mutate(doc => {
      const guild = doc.guilds[guildId] || (doc.guilds[guildId] = emptyGuild());
      const record = guild.active[userId];
      if (!record) return guildId;
      record.username = username || record.username;
      record.reason = note || null;
      pushHistory(guild, { userId, username: record.username, action: 'reason_updated', reason: note || null, at: now, durationMs: null, by: null });
      return guildId;
    });
    return { ok: true, updated: true, nicknameApplied: existing.nicknameApplied !== false, nicknameError: null, reason: note || null };
  }

  const resolved = member || await resolveMember(client, guildId, userId);
  let appliedNickname = null;
  let originalNickname = null;
  let nicknameApplied = false;
  let nicknameError = null;

  if (resolved) {
    appliedNickname = nicknameFor(resolved);
    originalNickname = typeof resolved.nickname === 'string' ? resolved.nickname.replace(/^AFK \| /, '') : null;
    const result = await applyNickname(resolved, appliedNickname);
    nicknameApplied = result.ok;
    nicknameError = result.ok ? null : result.code;
  } else {
    nicknameError = 'member_unavailable';
  }

  await mutate(doc => {
    const guild = doc.guilds[guildId] || (doc.guilds[guildId] = emptyGuild());
    guild.active[userId] = {
      userId,
      username,
      reason: note || null,
      since: now,
      originalNickname,
      appliedNickname,
      nicknameApplied,
    };
    pushHistory(guild, { userId, username, action: 'afk', reason: note || null, at: now, durationMs: null, by: null });
    if (nicknameError) pushHistory(guild, { userId, username, action: 'nickname_failed', reason: null, at: now, durationMs: null, by: null, detail: nicknameError });
    return guildId;
  });

  return { ok: true, updated: false, nicknameApplied, nicknameError, reason: note || null };
}

/**
 * Remove AFK state and restore the nickname.
 * mode: 'returned' (they spoke) | 'manual' (management) | 'left' (member left the server).
 */
async function clearAfk({ client, guildId, userId, mode = 'manual', actor = null }) {
  const existing = getUser(guildId, userId);
  if (!existing) return { ok: false, error: 'That member is not AFK.' };

  const now = new Date().toISOString();
  const durationMs = Number.isFinite(Date.parse(existing.since || '')) ? Math.max(0, Date.now() - Date.parse(existing.since)) : null;
  let nickname = { changed: false };

  if (mode !== 'left') {
    const member = await resolveMember(client, guildId, userId);
    if (member) nickname = await restoreNickname(member, existing);
  }

  await mutate(doc => {
    const guild = doc.guilds[guildId] || (doc.guilds[guildId] = emptyGuild());
    delete guild.active[userId];
    const action = mode === 'manual' ? 'cleared' : mode === 'left' ? 'left' : 'returned';
    pushHistory(guild, {
      userId,
      username: existing.username || null,
      action,
      reason: existing.reason || null,
      at: now,
      durationMs,
      by: actor ? { id: actor.id || null, name: actor.name || null } : null,
    });
    if (nickname.failed) pushHistory(guild, { userId, username: existing.username || null, action: 'nickname_restore_failed', reason: null, at: now, durationMs: null, by: null });
    if (nickname.skipped) pushHistory(guild, { userId, username: existing.username || null, action: 'nickname_restore_skipped', reason: null, at: now, durationMs: null, by: null });
    return guildId;
  });

  return { ok: true, record: existing, durationMs, nickname };
}

async function handleCommand(interaction) {
  if (!interaction.inGuild?.()) {
    await interaction.reply({ content: 'Use /afk in a server.', ephemeral: true });
    return true;
  }
  const reasonInput = interaction.options?.getString?.('reason') ?? null;
  const reason = cleanReason(reasonInput);
  if (reason === null) {
    await interaction.reply({ content: `The reason must be ${MAX_REASON} characters or fewer.`, ephemeral: true });
    return true;
  }

  if (!interaction.deferred && !interaction.replied) await interaction.deferReply({ ephemeral: true });
  const member = interaction.member || await resolveMember(interaction.client, interaction.guildId, interaction.user.id);
  const result = await setAfk({ client: interaction.client, guildId: interaction.guildId, member, user: interaction.user, reason });

  if (!result.ok) {
    await interaction.editReply({ content: result.error });
    return true;
  }
  const lines = [];
  if (result.updated) lines.push(`Your AFK reason is updated${result.reason ? `: ${result.reason}` : '.'}`);
  else lines.push(`You are now AFK${result.reason ? `: ${result.reason}` : '.'}`);
  lines.push("I'll remove it as soon as you send a message in this server.");
  if (!result.nicknameApplied) lines.push("I couldn't update your nickname (Manage Nicknames or role hierarchy), but your AFK status is saved.");
  await interaction.editReply({ content: lines.join('\n') });
  return true;
}

function mentionCooldownKey(guildId, channelId, userId) {
  return `${guildId}:${channelId}:${userId}`;
}

function mentionAllowed(guildId, channelId, userId, now) {
  const key = mentionCooldownKey(guildId, channelId, userId);
  const until = mentionCooldowns.get(key) || 0;
  if (until > now) return false;
  if (mentionCooldowns.size >= MENTION_COOLDOWNS_MAX) {
    for (const [otherKey, expires] of mentionCooldowns) if (expires <= now) mentionCooldowns.delete(otherKey);
    if (mentionCooldowns.size >= MENTION_COOLDOWNS_MAX) return false;
  }
  mentionCooldowns.set(key, now + MENTION_COOLDOWN_MS);
  return true;
}

async function notifyMentions(message) {
  const mentioned = message.mentions?.users;
  if (!mentioned || typeof mentioned.values !== 'function') return;
  const now = Date.now();
  const lines = [];
  const seen = new Set();
  for (const user of mentioned.values()) {
    if (!user || user.bot || user.id === message.author.id || seen.has(user.id)) continue;
    seen.add(user.id);
    const record = getUser(message.guildId, user.id);
    if (!record) continue;
    if (!mentionAllowed(message.guildId, message.channelId, user.id, now)) continue;
    lines.push(`<@${user.id}> is currently AFK${record.reason ? `. Reason: ${record.reason}` : ''}.`);
  }
  if (!lines.length) return;
  await message.channel.send({ content: lines.join('\n'), allowedMentions: { parse: [] } }).catch(error => {
    console.warn('[afk] mention notice failed:', error?.message || 'unknown');
  });
}

/** A member's own message clears their AFK; bot and webhook messages never do. */
async function handleMessage(message) {
  if (!message?.guildId || !message.author || message.author.bot || message.webhookId) return;
  const record = getUser(message.guildId, message.author.id);
  if (record) {
    const since = Date.parse(record.since || '');
    if (!Number.isFinite(since) || Date.now() - since >= GRACE_MS) {
      const result = await clearAfk({ client: message.client, guildId: message.guildId, userId: message.author.id, mode: 'returned' });
      if (result.ok) {
        await message.channel.send({ content: 'Welcome back! Your AFK status has been removed.', allowedMentions: { parse: [] } })
          .catch(() => { /* the status is cleared even when the channel refuses the notice */ });
      }
    }
  }
  await notifyMentions(message);
}

/** Drop active records for members who left the server. */
async function handleMemberRemove(member) {
  if (!member?.guild?.id || !member?.id) return;
  if (!isAfk(member.guild.id, member.id)) return;
  await clearAfk({ client: member.client, guildId: member.guild.id, userId: member.id, mode: 'left' });
}

/** Optional permission check used by setup hints in the dashboard. */
function canManageNicknames(guild) {
  const me = guild?.members?.me;
  return Boolean(me?.permissions?.has?.(PermissionFlagsBits.ManageNicknames));
}

module.exports = {
  PREFIX,
  MAX_REASON,
  cleanReason,
  getUser,
  isAfk,
  overview,
  pruneLeft,
  historyFor,
  setAfk,
  clearAfk,
  handleCommand,
  handleMessage,
  handleMemberRemove,
  canManageNicknames,
  _resetCache: () => { cache = null; lastPrune.clear(); },
};
