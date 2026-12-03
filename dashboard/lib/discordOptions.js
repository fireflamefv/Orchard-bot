'use strict';
/** dashboard/lib/discordOptions.js — cache-first live channel/category/role lists.
 *  Shared by the settings routes so they all degrade identically (empty lists + manual ID entry). */
const REST_FALLBACK_TIMEOUT_MS = 4000;

function withTimeout(promise, ms, fallback) {
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function cachedValues(manager) {
  try {
    if (manager && manager.cache && typeof manager.cache.values === 'function') return [...manager.cache.values()];
  } catch { /* fall through */ }
  return [];
}

/** Best-effort Discord option lists for the dropdowns.
 *  Cache-first (the bot already holds channels/roles from GUILD_CREATE) — only hits REST as a
 *  timed fallback when the cache is empty. Degrades to manual ID entry, never hangs the page. */
async function discordOptionsImpl(client, guildId) {
  const out = { discord: false, textChannels: [], categories: [], roles: [] };
  try {
    if (!client || typeof client.isReady !== 'function' || !client.isReady()) return out;
    const guildCache = client.guilds && client.guilds.cache;
    let guild = guildCache && typeof guildCache.get === 'function' ? guildCache.get(guildId) : null;
    if (!guild && client.guilds && typeof client.guilds.fetch === 'function') {
      guild = await withTimeout(client.guilds.fetch(guildId).catch(() => null), REST_FALLBACK_TIMEOUT_MS, null);
    }
    if (!guild) return out;

    // Channels — Discord channel types: 0 = text, 5 = announcement, 4 = category
    const channels = guild.channels;
    let channelList = cachedValues(channels);
    if (!channelList.length && channels && typeof channels.fetch === 'function') {
      const fetched = await withTimeout(channels.fetch().catch(() => null), REST_FALLBACK_TIMEOUT_MS, null);
      channelList = fetched ? [...fetched.values()] : [];
    }
    for (const ch of channelList) {
      if (!ch || !ch.id || !ch.name) continue;
      if (ch.type === 4) out.categories.push({ id: ch.id, name: ch.name });
      else if (ch.type === 0 || ch.type === 5) out.textChannels.push({ id: ch.id, name: ch.name });
    }
    out.categories.sort((a, b) => a.name.localeCompare(b.name));
    out.textChannels.sort((a, b) => a.name.localeCompare(b.name));

    // Roles — hide managed (integration) roles and @everyone
    const roles = guild.roles;
    let roleList = cachedValues(roles);
    if (!roleList.length && roles && typeof roles.fetch === 'function') {
      const fetched = await withTimeout(roles.fetch().catch(() => null), REST_FALLBACK_TIMEOUT_MS, null);
      roleList = fetched ? [...fetched.values()] : [];
    }
    out.roles = roleList
      .filter(r => r && r.id && !r.managed && r.name !== '@everyone')
      .map(r => ({ id: r.id, name: r.name }))
      .sort((a, b) => a.name.localeCompare(b.name));

    out.discord = Boolean(out.textChannels.length || out.categories.length || out.roles.length);
    return out;
  } catch (err) {
    console.error('[ticket-settings] discord options failed:', err.message);
    return out;
  }
}

module.exports = { discordOptions: discordOptionsImpl };
