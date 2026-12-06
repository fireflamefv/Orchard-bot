'use strict';
/** dashboard/lib/panelResync.js — push the saved ticket panel config to Discord (best effort) + enumerate live panel messages. */
const panels = require('../../src/ticketPanels');

const SNOWFLAKE_RE = /^\d{5,25}$/;
const PANEL_MARKER = 'ticket:create';

async function resolveGuild(client, guildId) {
  if (!client) return null;
  const cache = client.guilds && client.guilds.cache;
  const cached = cache && typeof cache.get === 'function' ? cache.get(guildId) : null;
  if (cached) return cached;
  if (client.guilds && typeof client.guilds.fetch === 'function') {
    return client.guilds.fetch(guildId).catch(() => null);
  }
  return null;
}

async function guildConfig(guildId) {
  try {
    const store = require('../../src/store');
    return await store.getGuild(guildId);
  } catch (err) {
    console.error('[panels] could not read guild config:', err.message);
    return null;
  }
}

/** Resolve the configured panel channel for (client, guildId, panel). Never throws. */
async function resolvePanelChannel(client, guildId, panel) {
  if (!client || typeof client.isReady !== 'function' || !client.isReady()) {
    return { error: 'Bot client is not ready.' };
  }
  const guild = await resolveGuild(client, guildId);
  if (!guild) return { error: `Guild ${guildId} is not visible to the bot client.` };
  const cfg = await guildConfig(guildId);
  const channelId = (panel && panel.panelChannelId) || (cfg && cfg.panelChannelId) || null;
  if (!channelId) return { error: 'No panel channel is configured yet (use /ticket panel once).' };
  const channels = guild.channels;
  const channel = channels && typeof channels.fetch === 'function' ? await channels.fetch(channelId).catch(() => null) : null;
  if (!channel || typeof channel.isTextBased !== 'function' || !channel.isTextBased()) {
    return { error: 'The configured panel channel could not be found or is not a text channel.' };
  }
  return { guild, channel, channelId };
}

function isBotAuthored(client, message) {
  const myId = client && client.user && client.user.id;
  if (myId) return Boolean(message && message.author && message.author.id === myId);
  return Boolean(message && message.author && message.author.bot);
}

function messageContainsPanel(message) {
  try { return JSON.stringify((message && message.components) || []).includes(PANEL_MARKER); }
  catch { return false; }
}

/**
 * Edit the live panel message with the current config; if it cannot be edited (missing/deleted,
 * no channel, client not ready), post a fresh panel message and record its id instead.
 * Never throws — returns { status, channelId?, messageId?, message? }.
 * status ∈ 'edited' | 'reposted' | 'no-discord' | 'no-guild' | 'no-channel' | 'error'
 */
async function resyncPanel(client, guildId, panel) {
  try {
    const resolved = await resolvePanelChannel(client, guildId, panel);
    if (resolved.error) {
      const status = /not ready/.test(resolved.error) ? 'no-discord' : /Guild/.test(resolved.error) ? 'no-guild' : 'no-channel';
      return { status, message: `Panel saved; Discord panel not updated (${resolved.error})` };
    }
    const { channel } = resolved;
    const payload = panels.buildPanelPayload(panel);
    if (panel.panelMessageId && channel.messages && typeof channel.messages.fetch === 'function') {
      const existing = await channel.messages.fetch(panel.panelMessageId).catch(() => null);
      if (existing && typeof existing.edit === 'function') {
        await existing.edit(payload);
        return { status: 'edited', channelId: channel.id, messageId: existing.id, message: 'Panel message updated.' };
      }
    }
    if (typeof channel.send !== 'function') {
      return { status: 'error', message: 'Panel channel does not support sending messages. Panel saved; Discord panel not updated.' };
    }
    const sent = await channel.send(payload);
    if (sent && sent.id) await panels.recordPanelMessage(guildId, channel.id, sent.id);
    return { status: 'reposted', channelId: channel.id, messageId: sent && sent.id, message: panel.panelMessageId ? 'Previous panel message was missing; posted a fresh panel.' : 'Panel message posted.' };
  } catch (err) {
    console.error('[panels] resync failed:', err);
    return { status: 'error', message: `Could not update the Discord panel: ${err.message}` };
  }
}

/** Delete the stored panel message (if possible) and post a fresh one. Destructive by design — used by the explicit “Repost panel” action. */
async function repostPanel(client, guildId, panel) {
  try {
    const resolved = await resolvePanelChannel(client, guildId, panel);
    if (resolved.error) {
      const status = /not ready/.test(resolved.error) ? 'no-discord' : /Guild/.test(resolved.error) ? 'no-guild' : 'no-channel';
      return { status, message: `Panel not reposted (${resolved.error})` };
    }
    const { channel } = resolved;
    const payload = panels.buildPanelPayload(panel);
    let removedOld = false;
    if (panel.panelMessageId && channel.messages && typeof channel.messages.fetch === 'function') {
      const existing = await channel.messages.fetch(panel.panelMessageId).catch(() => null);
      if (existing && typeof existing.delete === 'function') {
        removedOld = await existing.delete().then(() => true).catch(() => false);
      }
    }
    const sent = await channel.send(payload);
    if (sent && sent.id) await panels.recordPanelMessage(guildId, channel.id, sent.id);
    return { status: 'reposted', channelId: channel.id, messageId: sent && sent.id, removedOld, message: removedOld ? 'Old panel deleted; fresh panel posted.' : 'Fresh panel posted (old message could not be deleted — remove it manually if it is stale).' };
  } catch (err) {
    console.error('[panels] repost failed:', err);
    return { status: 'error', message: `Could not repost the panel: ${err.message}` };
  }
}

/** List every bot-authored panel message found in the configured panel channel (last 50 messages). Never throws. */
async function listPanelMessages(client, guildId, panel) {
  const out = { discord: false, channelId: null, trackedMessageId: (panel && panel.panelMessageId) || null, panels: [], error: null };
  try {
    const resolved = await resolvePanelChannel(client, guildId, panel);
    if (resolved.error) { out.error = resolved.error; return out; }
    const { channel } = resolved;
    out.discord = true;
    out.channelId = channel.id;
    if (!channel.messages || typeof channel.messages.fetch !== 'function') { out.error = 'Cannot read channel history.'; return out; }
    const fetched = await channel.messages.fetch({ limit: 50 }).catch(() => null);
    if (!fetched) { out.error = 'Could not fetch channel history (check Read Message History permission).'; return out; }
    const arr = typeof fetched.values === 'function' ? [...fetched.values()] : Object.values(fetched);
    for (const message of arr) {
      if (!isBotAuthored(client, message)) continue;
      if (!messageContainsPanel(message)) continue;
      const created = message.createdAt || (message.createdTimestamp ? new Date(message.createdTimestamp) : null);
      out.panels.push({
        id: message.id,
        createdAt: created ? created.toISOString() : null,
        url: `https://discord.com/channels/${guildId}/${channel.id}/${message.id}`,
        active: message.id === out.trackedMessageId,
      });
    }
    out.panels.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    return out;
  } catch (err) {
    console.error('[panels] live scan failed:', err);
    out.error = err.message;
    return out;
  }
}

/** Make a found panel message the tracked one, or delete it. Verifies bot authorship + panel marker first. */
async function actOnPanelMessage(client, guildId, panel, messageId, action) {
  if (!SNOWFLAKE_RE.test(String(messageId || ''))) return { ok: false, error: 'Invalid message id.' };
  if (action !== 'make-active' && action !== 'delete') return { ok: false, error: 'Unknown action.' };
  try {
    const resolved = await resolvePanelChannel(client, guildId, panel);
    if (resolved.error) return { ok: false, error: resolved.error };
    const { channel } = resolved;
    const message = channel.messages && typeof channel.messages.fetch === 'function'
      ? await channel.messages.fetch(messageId).catch(() => null)
      : null;
    if (!message) return { ok: false, error: 'That message could not be found in the panel channel.' };
    if (!isBotAuthored(client, message) || !messageContainsPanel(message)) {
      return { ok: false, error: 'That message is not a ticket panel posted by this bot — refusing to touch it.' };
    }
    if (action === 'make-active') {
      await panels.recordPanelMessage(guildId, channel.id, messageId);
      return { ok: true, action, messageId, message: 'That panel is now the tracked panel (web edits will target it).' };
    }
    await message.delete();
    const wasTracked = panel && panel.panelMessageId === messageId;
    if (wasTracked) await panels.recordPanelMessage(guildId, channel.id, null);
    return { ok: true, action, messageId, message: wasTracked ? 'Panel deleted. It was the tracked message — edits will post a fresh panel instead.' : 'Panel message deleted.' };
  } catch (err) {
    console.error('[panels] live action failed:', err);
    return { ok: false, error: err.message };
  }
}

/** Resolve which guild the dashboard should edit: explicit ?guildId=, or the only cached guild. */
/**
 * Resolve the guild for a management request.
 *
 * When an authorized guild is supplied (the Discord OAuth session's verified guild), it is the
 * only acceptable answer: an explicit guildId that differs is rejected instead of ignored.
 * The cache-based fallback exists only for direct internal/test calls without a session.
 */
function resolveGuildId(explicit, client, authorizedGuildId) {
  const fromQuery = typeof explicit === 'string' ? explicit.trim() : '';
  if (authorizedGuildId != null) {
    if (typeof authorizedGuildId !== 'string' || !/^\d{5,25}$/.test(authorizedGuildId)) return { error: 'Invalid authorized server.' };
    if (fromQuery && fromQuery !== authorizedGuildId) return { error: 'That server is not authorized for this session.' };
    return { guildId: authorizedGuildId };
  }
  if (fromQuery) return { guildId: fromQuery };
  const cache = client && client.guilds && client.guilds.cache;
  if (cache && typeof cache.keys === 'function') {
    const keys = [...cache.keys()];
    if (keys.length === 1) return { guildId: keys[0] };
    if (keys.length > 1) return { error: `Multiple guilds cached (${keys.join(', ')}). Pass ?guildId=<id>.` };
  }
  return { error: 'Could not determine the guild. Pass ?guildId=<id>.' };
}

module.exports = { resyncPanel, repostPanel, resolveGuildId, listPanelMessages, actOnPanelMessage };
