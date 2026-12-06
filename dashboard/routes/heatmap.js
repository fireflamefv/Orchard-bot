'use strict';
const express = require('express');
const { requireManagement } = require('../lib/managementAuth');
const { resolveGuildId } = require('../lib/panelResync');
const { asyncHandler, parsePage } = require('../lib/http');
const settings = require('../lib/settings');
const store = require('../../src/store');
const heatmap = require('../lib/ticketHeatmap');
module.exports = function heatmapRouter(ctx = {}) {
  const router = express.Router();
  router.use(requireManagement());
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  function guild(req, res) {
    const result = resolveGuildId(req.query.guildId, ctx.client, req.managementGuildId);
    if (result.error) { res.status(400).json({ error: result.error }); return null; }
    if (!ctx.client?.guilds?.cache?.has(result.guildId)) { res.status(403).json({ error: 'Server is not available to this bot.' }); return null; }
    return result.guildId;
  }
  async function dataFor(id, scoped) {
    const timezone = settings.getSettingsSync(scoped ? id : undefined).timezone, data = await store.readData();
    return { timezone, ...heatmap.collect(Object.values(data.tickets || {}), id, timezone) };
  }
  router.get('/', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const { timezone, events, coverage } = await dataFor(id, Boolean(req.managementGuildId));
    const range = heatmap.resolveRange(req.query, timezone, events);
    res.json({ guildId: id, timezone, range, coverage, available: events.length > 0, days: heatmap.aggregate(events, range, timezone) });
  }));
  router.get('/details', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const { timezone, events } = await dataFor(id, Boolean(req.managementGuildId)), { page, pageSize, offset } = parsePage(req, { defaultSize: 25, maxSize: 50 });
    const result = heatmap.details(events, req.query.from, req.query.to, offset, pageSize);
    res.json({ guildId: id, timezone, from: req.query.from, to: req.query.to, page, pageSize, pages: Math.max(1, Math.ceil(result.total / pageSize)), ...result });
  }));
  return router;
};
