'use strict';
/** dashboard/lib/discordOptions.js — startup-primed live channel/category/role lists.
 *  Shared by the settings routes so they all degrade identically (empty lists + manual ID entry).
 *
 *  The bot readies BEFORE this cache is used, and the lists (channels, categories, roles) are
 *  already in discord.js's in-memory cache from the guild-create packet — so building them is a
 *  synchronous, millisecond-fast operation. The lists are built ONCE at bot startup
 *  (warmOptionsCache) and then served out of memory forever after. They are only rebuilt when:
 *    • the dashboard process restarts (bot start → warm), or
 *    • the user clicks “Reload from Discord” (GET with ?refresh=1 → force rebuild).
 *  The 10-second auto-refresh of the page NEVER triggers a Discord rebuild. */
const REST_FALLBACK_TIMEOUT_MS = 10000;
const optionsCache = new Map(); // guildId -> { at, out }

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

function cloneOut(out) {
  return {
    discord: out.discord,
    textChannels: [...out.textChannels],
    categories: [...out.categories],
    roles: [...out.roles],
  };
}

function clearOptionsCache(guildId) {
  if (guildId) optionsCache.delete(guildId); else optionsCache.clear();
}

/** Best-effort Discord option lists for the dropdowns.
 *  Served from memory (built at startup or on the last explicit refresh). When nothing is cached
 *  yet, it is built now — cache-first (the bot already holds channels/roles from GUILD_CREATE),
 *  with a one-shot REST fallback (channels + roles in parallel, generous timeout) for cold caches.
 *  Pass force=true to rebuild unconditionally. Degrades to manual ID entry — never throws. */
async function discordOptions(client, guildId, { force = false } = {}) {
  const empty = { discord: false, textChannels: [], categories: [], roles: [] };
  try {
    if (!force) {
      const hit = optionsCache.get(guildId);
      if (hit) return cloneOut(hit.out);
    }
    const out = await buildOptions(client, guildId);
    // Memoize even failure — the page stays usable with manual IDs, and the next real
    // opportunity to rebuild is the bot restart or the user's explicit Reload click.
    optionsCache.set(guildId, { at: Date.now(), out });
    return cloneOut(out);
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

/** Build and memoize the option lists for every guild currently cached by the client.
 *  Fire-and-forget from the bot's ready handler — never throws. */
async function warmOptionsCache(client) {
  try {
    if (!client || typeof client.isReady !== 'function' || !client.isReady()) return;
    const guildCache = client.guilds && client.guilds.cache;
    const guildIds = guildCache && typeof guildCache.keys === 'function' ? [...guildCache.keys()] : [];
    for (const guildId of guildIds) {
      const out = await discordOptions(client, guildId, { force: true });
      console.log(`[discordOptions] cached guild ${guildId}: ${out.textChannels.length} channels, ${out.categories.length} categories, ${out.roles.length} roles`);
    }
    if (!guildIds.length) console.warn('[discordOptions] no cached guilds at startup — option lists will be built on first dashboard request');
  } catch (err) {
    console.error('[discordOptions] warm failed:', err.message);
  }
}

module.exports = { discordOptions, clearOptionsCache, warmOptionsCache };
