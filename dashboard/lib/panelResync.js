'use strict';
/** dashboard/lib/panelResync.js — push the saved ticket panel config to Discord (best effort). */
const panels = require('../../src/ticketPanels');

/**
 * Edit the live panel message with the current config; if it cannot be edited (missing/deleted,
 * no channel, client not ready), post a fresh panel message and record its id instead.
 * Never throws — returns { status, channelId?, messageId?, message? }.
 * status ∈ 'edited' | 'reposted' | 'no-discord' | 'no-guild' | 'no-channel' | 'error'
 */
async function resyncPanel(client, guildId, panel) {
  try {
    if (!client || typeof client.isReady !== 'function' || !client.isReady()) {
      return { status: 'no-discord', message: 'Bot client is not ready. Panel saved; the Discord panel was not updated.' };
    }
    const cache = client.guilds && client.guilds.cache;
    let guild = cache && typeof cache.get === 'function' ? cache.get(guildId) : null;
    if (!guild && client.guilds && typeof client.guilds.fetch === 'function') {
      guild = await client.guilds.fetch(guildId).catch(() => null);
    }
    if (!guild) return { status: 'no-guild', message: `Guild ${guildId} is not visible to the bot client. Panel saved; Discord panel not updated.` };

    const store = require('../../src/store');
    const cfg = await store.getGuild(guildId).catch(() => null);
    const channelId = panel.panelChannelId || (cfg && cfg.panelChannelId) || null;
    if (!channelId) return { status: 'no-channel', message: 'No panel channel is configured yet (use /ticket panel once). Panel saved; Discord panel not updated.' };

    const channels = guild.channels;
    const channel = channels && typeof channels.fetch === 'function' ? await channels.fetch(channelId).catch(() => null) : null;
    if (!channel || typeof channel.isTextBased !== 'function' || !channel.isTextBased()) {
      return { status: 'no-channel', message: 'The configured panel channel could not be found or is not a text channel. Panel saved; Discord panel not updated.' };
    }

    const payload = panels.buildPanelPayload(panel);
    if (panel.panelMessageId) {
      const messages = channel.messages;
      const existing = messages && typeof messages.fetch === 'function' ? await messages.fetch(panel.panelMessageId).catch(() => null) : null;
      if (existing && typeof existing.edit === 'function') {
        await existing.edit(payload);
        return { status: 'edited', channelId, messageId: existing.id, message: 'Panel message updated.' };
      }
    }
    if (typeof channel.send !== 'function') {
      return { status: 'error', message: 'Panel channel does not support sending messages. Panel saved; Discord panel not updated.' };
    }
    const sent = await channel.send(payload);
    if (sent && sent.id) await panels.recordPanelMessage(guildId, channel.id, sent.id);
    return { status: 'reposted', channelId, messageId: sent && sent.id, message: panel.panelMessageId ? 'Previous panel message was missing; posted a fresh panel.' : 'Panel message posted.' };
  } catch (err) {
    console.error('[panels] resync failed:', err);
    return { status: 'error', message: `Could not update the Discord panel: ${err.message}` };
  }
}

/** Delete the stored panel message (if possible) and post a fresh one. Destructive by design — used by the explicit “Repost panel” action. */
async function repostPanel(client, guildId, panel) {
  try {
    if (!client || typeof client.isReady !== 'function' || !client.isReady()) {
      return { status: 'no-discord', message: 'Bot client is not ready. Panel not reposted.' };
    }
    const cache = client.guilds && client.guilds.cache;
    let guild = cache && typeof cache.get === 'function' ? cache.get(guildId) : null;
    if (!guild && client.guilds && typeof client.guilds.fetch === 'function') {
      guild = await client.guilds.fetch(guildId).catch(() => null);
    }
    if (!guild) return { status: 'no-guild', message: `Guild ${guildId} is not visible to the bot client.` };

    const store = require('../../src/store');
    const cfg = await store.getGuild(guildId).catch(() => null);
    const channelId = panel.panelChannelId || (cfg && cfg.panelChannelId) || null;
    if (!channelId) return { status: 'no-channel', message: 'No panel channel is configured yet (use /ticket panel once first).' };
    const channels = guild.channels;
    const channel = channels && typeof channels.fetch === 'function' ? await channels.fetch(channelId).catch(() => null) : null;
    if (!channel || typeof channel.isTextBased !== 'function' || !channel.isTextBased()) {
      return { status: 'no-channel', message: 'The configured panel channel could not be found or is not a text channel.' };
    }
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
    return { status: 'reposted', channelId, messageId: sent && sent.id, removedOld, message: removedOld ? 'Old panel deleted; fresh panel posted.' : 'Fresh panel posted (old message could not be deleted — remove it manually if it is stale).' };
  } catch (err) {
    console.error('[panels] repost failed:', err);
    return { status: 'error', message: `Could not repost the panel: ${err.message}` };
  }
}

/** Resolve which guild the dashboard should edit: explicit ?guildId=, or the only cached guild. */
function resolveGuildId(explicit, client) {
  const fromQuery = typeof explicit === 'string' ? explicit.trim() : '';
  if (fromQuery) return { guildId: fromQuery };
  const cache = client && client.guilds && client.guilds.cache;
  if (cache && typeof cache.keys === 'function') {
    const keys = [...cache.keys()];
    if (keys.length === 1) return { guildId: keys[0] };
    if (keys.length > 1) return { error: `Multiple guilds cached (${keys.join(', ')}). Pass ?guildId=<id>.` };
  }
  return { error: 'Could not determine the guild. Pass ?guildId=<id>.' };
}

module.exports = { resyncPanel, repostPanel, resolveGuildId };
