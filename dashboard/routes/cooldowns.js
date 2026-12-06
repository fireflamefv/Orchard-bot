'use strict';
const express = require('express');
const cooldowns = require('../../src/cooldowns');
const panels = require('../../src/ticketPanels');
const { requireManagement } = require('../lib/managementAuth');
const { resolveGuildId } = require('../lib/panelResync');
const { discordOptions } = require('../lib/discordOptions');
const { logActivity } = require('../lib/activity');
const { asyncHandler } = require('../lib/http');

module.exports = function cooldownRouter(ctx = {}) {
  const router = express.Router();
  router.use(requireManagement('admin'));
  function guild(req, res) {
    const result = resolveGuildId((req.body && req.body.guildId) || req.query.guildId, ctx.client, req.managementGuildId);
    if (result.error) { res.status(400).json({ error: result.error }); return null; }
    const cache = ctx.client && ctx.client.guilds && ctx.client.guilds.cache;
    if (!cache || typeof cache.has !== 'function' || !cache.has(result.guildId)) { res.status(403).json({ error: 'Guild is not available to this bot.' }); return null; }
    return result.guildId;
  }
  router.get('/', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const panel = await panels.getTicketPanel(id);
    const types = panel.types.map(t => ({ id: t.id, label: t.label, enabled: t.enabled !== false }));
    const [options, active] = await Promise.all([discordOptions(ctx.client, id), cooldowns.active(id, types)]);
    res.json({ guildId: id, config: cooldowns.getRecord(id).config, types, roles: options.roles || [], active });
  }));
  router.put('/', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const panel = await panels.getTicketPanel(id);
    const checked = cooldowns.validateConfig(req.body && req.body.config);
    if (checked.errors.length) return res.status(422).json({ error: 'Settings failed validation.', errors: checked.errors });
    const validTypes = new Set(panel.types.map(t => t.id));
    if (Object.keys(checked.value.categorySeconds).some(type => !validTypes.has(type))) return res.status(422).json({ error: 'A cooldown refers to an unknown ticket type.' });
    const config = await cooldowns.saveConfig(id, checked.value);
    await logActivity('ticket_cooldowns_updated', { guildId: id, actorId: req.managementUser.id, actorName: req.managementUser.username, details: `Guild ${id}: ticket cooldown settings updated`, dedupe: false });
    res.json({ ok: true, config });
  }));
  router.post('/clear', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const userId = req.body && req.body.userId;
    await cooldowns.clearMember(id, userId);
    await logActivity('ticket_cooldown_cleared', { guildId: id, actorId: req.managementUser.id, actorName: req.managementUser.username, targetId: userId, details: `Guild ${id}: member ticket cooldown cleared`, dedupe: false });
    res.json({ ok: true });
  }));
  return router;
};
