'use strict';
/** routes/ticketSettings.js — the Discord Control Panel’s ticket settings on the web.
 *  GET/PUT /api/ticket-settings — panel channel, transcript channel, staff role, high staff
 *  roles, default + per-type category channels. Reads/writes the same guild config store the
 *  bot’s /controlepannel uses, so changes apply immediately and both UIs stay in sync. */
const express = require('express');
const store = require('../../src/store');
const { asyncHandler } = require('../lib/http');
const { resolveGuildId } = require('../lib/panelResync');
const analytics = require('../lib/analytics');

const SNOWFLAKE_RE = /^\d{5,25}$/;
const CATEGORY_KEYS = ['support', 'report', 'billing', 'miscellaneous', 'bug_report'];

function cleanSnowflake(value, label, errors) {
  const v = String(value ?? '').trim();
  if (!v) return ''; // empty clears the setting
  if (!SNOWFLAKE_RE.test(v)) { errors.push(`${label} must be a Discord channel/role ID (5–25 digits) — or empty to clear it.`); return null; }
  return v;
}

/** Best-effort Discord option lists for the dropdowns. Degrades to manual ID entry. */
async function discordOptions(client, guildId) {
  const out = { discord: false, textChannels: [], categories: [], roles: [] };
  try {
    if (!client || typeof client.isReady !== 'function' || !client.isReady()) return out;
    const cache = client.guilds && client.guilds.cache;
    let guild = cache && typeof cache.get === 'function' ? cache.get(guildId) : null;
    if (!guild && client.guilds && typeof client.guilds.fetch === 'function') {
      guild = await client.guilds.fetch(guildId).catch(() => null);
    }
    if (!guild) return out;

    // Channels — Discord channel types: 0 = text, 5 = announcement, 4 = category
    const channels = guild.channels;
    let channelList = [];
    if (channels && typeof channels.fetch === 'function') {
      const fetched = await channels.fetch().catch(() => null);
      channelList = fetched ? [...fetched.values()] : [];
    } else if (channels && channels.cache && typeof channels.cache.values === 'function') {
      channelList = [...channels.cache.values()];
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
    let roleList = [];
    if (roles && typeof roles.fetch === 'function') {
      const fetched = await roles.fetch().catch(() => null);
      roleList = fetched ? [...fetched.values()] : [];
    } else if (roles && roles.cache && typeof roles.cache.values === 'function') {
      roleList = [...roles.cache.values()];
    }
    out.roles = roleList
      .filter(r => r && r.id && !r.managed && r.name !== '@everyone')
      .map(r => ({ id: r.id, name: r.name }))
      .sort((a, b) => a.name.localeCompare(b.name));

    out.discord = Boolean(out.textChannels.length || out.categories.length || out.roles.length || channels || roles);
    return out;
  } catch (err) {
    console.error('[ticket-settings] discord options failed:', err.message);
    return out;
  }
}

function publicConfig(cfg) {
  const c = cfg || {};
  const categoryIds = { support: '', report: '', billing: '', miscellaneous: '', bug_report: '' };
  if (c.categoryIds && typeof c.categoryIds === 'object') {
    for (const key of CATEGORY_KEYS) categoryIds[key] = c.categoryIds[key] || '';
  }
  return {
    panelChannelId: c.panelChannelId || '',
    transcriptChannelId: c.transcriptChannelId || '',
    staffRoleId: c.staffRoleId || '',
    highStaffRoleIds: Array.isArray(c.highStaffRoleIds) ? c.highStaffRoleIds.filter(x => typeof x === 'string') : (c.highStaffRoleId ? [c.highStaffRoleId] : []),
    defaultCategoryId: c.categoryId || '',
    categoryIds,
  };
}

module.exports = function ticketSettingsRouter(ctx = {}) {
  const router = express.Router();

  router.get('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    let cfg = null;
    try { cfg = await store.getGuild(guildId); } catch (err) { console.error('[ticket-settings] read failed:', err.message); }
    const options = await discordOptions(ctx.client, guildId);
    res.json({ guildId, config: publicConfig(cfg), options });
  }));

  router.put('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Body must be a JSON object' });
    }
    const errors = [];
    const patch = {};
    patch.panelChannelId = cleanSnowflake(body.panelChannelId, 'Ticket panel channel', errors);
    patch.transcriptChannelId = cleanSnowflake(body.transcriptChannelId, 'Transcript channel', errors);
    patch.staffRoleId = cleanSnowflake(body.staffRoleId, 'Staff role', errors);
    patch.defaultCategoryId = cleanSnowflake(body.defaultCategoryId, 'Default category', errors);

    const highStaffRaw = Array.isArray(body.highStaffRoleIds) ? body.highStaffRoleIds : [];
    const highStaffRoleIds = [];
    for (const item of highStaffRaw) {
      const v = String(item ?? '').trim();
      if (!v) continue;
      if (!SNOWFLAKE_RE.test(v)) { errors.push('High staff role IDs must be Discord role IDs (5–25 digits).'); continue; }
      if (!highStaffRoleIds.includes(v)) highStaffRoleIds.push(v);
    }
    patch.highStaffRoleIds = highStaffRoleIds;

    const catIn = body.categoryIds && typeof body.categoryIds === 'object' && !Array.isArray(body.categoryIds) ? body.categoryIds : {};
    const categoryIds = {};
    for (const key of CATEGORY_KEYS) {
      categoryIds[key] = cleanSnowflake(catIn[key], `"${key}" category`, errors);
    }
    patch.categoryIds = categoryIds;

    if (errors.length) return res.status(422).json({ error: 'Settings failed validation.', errors });

    let existing = {};
    try { existing = (await store.getGuild(guildId)) || {}; } catch (err) { console.error('[ticket-settings] read before save failed:', err.message); }
    const merged = {
      ...existing,
      panelChannelId: patch.panelChannelId,
      transcriptChannelId: patch.transcriptChannelId,
      staffRoleId: patch.staffRoleId,
      highStaffRoleIds: patch.highStaffRoleIds,
      categoryIds: patch.categoryIds,
      categoryId: patch.defaultCategoryId,
    };
    // The web editor is authoritative for high staff roles — a cleared list must win over the legacy single role.
    delete merged.highStaffRoleId;
    try {
      await store.setGuild(guildId, merged);
    } catch (err) {
      console.error('[ticket-settings] save failed:', err);
      return res.status(500).json({ error: 'Could not save settings.' });
    }
    try { analytics.clearConfigCache(guildId); } catch { /* cache is best-effort */ }
    res.json({ ok: true, guildId, config: publicConfig(merged) });
  }));

  return router;
};
