'use strict';
/** dashboard/lib/discordOptions.js — cache-first live channel/category/role lists.
 *  Shared by the settings routes so they all degrade identically (empty lists + manual ID entry).
 *  Results are memoized per guild for OPTIONS_TTL_MS so repeat page loads are instant;
 *  channel + role fetches run in parallel with a generous timeout. */
const REST_FALLBACK_TIMEOUT_MS = 10000;
const OPTIONS_TTL_MS = 60000;
const optionsCache = new Map();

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

function clearOptionsCache(guildId) {
  if (guildId) optionsCache.delete(guildId); else optionsCache.clear();
}

/** Best-effort Discord option lists for the dropdowns.
 *  Cache-first (the bot already holds channels/roles from GUILD_CREATE). When the cache is empty
 *  it falls back to a full REST fetch (channels + roles in parallel) so the dropdowns list
 *  EVERYTHING in the server. Degrades to manual ID entry — never throws. */
async function discordOptionsImpl(client, guildId) {
  const empty = { discord: false, textChannels: [], categories: [], roles: [] };
  try {
    const hit = optionsCache.get(guildId);
    if (hit && Date.now() - hit.at < OPTIONS_TTL_MS) return { ...hit.out, textChannels: [...hit.out.textChannels], categories: [...hit.out.categories], roles: [...hit.out.roles] };
    const out = await buildOptions(client, guildId);
    // Don't memoize total failure — a transient miss shouldn't stick for a minute.
    if (out.discord) optionsCache.set(guildId, { at: Date.now(), out });
    return out;
  } catch (err) {
    console.error('[discordOptions] failed:', err.message);
    return empty;
  }
}

async function buildOptions(client, guildId) {
  const out = { discord: false, textChannels: [], categories: [], roles: [] };
  if (!client || typeof client.isReady !== 'function' || !client.isReady()) return out;
  const guildCache = client.guilds && client.guilds.cache;
  let guild = guildCache && typeof guildCache.get === 'function' ? guildCache.get(guildId) : null;
  if (!guild && client.guilds && typeof client.guilds.fetch === 'function') {
    guild = await withTimeout(client.guilds.fetch(guildId).catch(() => null), REST_FALLBACK_TIMEOUT_MS, null);
  }
  if (!guild) return out;

  const channels = guild.channels;
  const roles = guild.roles;
  const channelFetch = cachedValues(channels).length || !channels || typeof channels.fetch !== 'function'
    ? Promise.resolve(null) // cache hit (or no fetch) — no REST call needed
    : withTimeout(channels.fetch().catch(() => null), REST_FALLBACK_TIMEOUT_MS, null);
  const roleFetch = cachedValues(roles).length || !roles || typeof roles.fetch !== 'function'
    ? Promise.resolve(null)
    : withTimeout(roles.fetch().catch(() => null), REST_FALLBACK_TIMEOUT_MS, null);
  const [fetchedChannels, fetchedRoles] = await Promise.all([channelFetch, roleFetch]);

  const channelList = cachedValues(channels).length ? cachedValues(channels) : (fetchedChannels ? [...fetchedChannels.values()] : []);
  if (!channelList.length && !cachedValues(channels).length && fetchedChannels === null && channels && typeof channels.fetch === 'function') {
    console.warn('[discordOptions] channel list is empty (cache empty, REST fetch failed or timed out)');
  }
  for (const ch of channelList) {
    if (!ch || !ch.id || !ch.name) continue;
    if (ch.type === 4) out.categories.push({ id: ch.id, name: ch.name });
    else if (ch.type === 0 || ch.type === 5) out.textChannels.push({ id: ch.id, name: ch.name }); // text + announcement
  }
  out.categories.sort((a, b) => a.name.localeCompare(b.name));
  out.textChannels.sort((a, b) => a.name.localeCompare(b.name));

  // Roles — every role the bot can list, except managed (integration) roles and @everyone,
  // which the bot cannot assign to members.
  const roleList = cachedValues(roles).length ? cachedValues(roles) : (fetchedRoles ? [...fetchedRoles.values()] : []);
  if (!roleList.length && !cachedValues(roles).length && fetchedRoles === null && roles && typeof roles.fetch === 'function') {
    console.warn('[discordOptions] role list is empty (cache empty, REST fetch failed or timed out)');
  }
  out.roles = roleList
    .filter(r => r && r.id && !r.managed && r.name !== '@everyone')
    .map(r => ({ id: r.id, name: r.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  out.discord = Boolean(out.textChannels.length || out.categories.length || out.roles.length);
  return out;
}

module.exports = { discordOptions: discordOptionsImpl, clearOptionsCache };
