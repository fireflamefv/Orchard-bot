'use strict';
/** routes/categories.js — GET /api/categories?range=&from=&to= (per-category statistics). */
const express = require('express');
const tsource = require('../lib/ticketSource');
const scope = require('../lib/guildScope');
const stats = require('../lib/stats');
const store = require('../../src/store');
const { asyncHandler, rangeFromQuery } = require('../lib/http');
const { requireManagement } = require('../lib/managementAuth');

module.exports = function categoriesRouter() {
  const router = express.Router();
  router.use(requireManagement());

  router.get('/', asyncHandler(async (req, res) => {
    const range = rangeFromQuery(req);
    const tickets = scope.requestTickets(req, await tsource.listTickets());
    const cats = stats.categoryBreakdown(tickets, range);
    const popular = stats.mostPopular(cats);

    // Surface the saved channel categories (informational; the five ticket
    // types are always available). Never fail the page if guild config is missing.
    let configured = null;
    try {
      const data = await store.readData();
      const allGuilds = data && data.guilds ? data.guilds : {};
      const guilds = req.managementGuildId ? scope.configsFor(allGuilds, req.managementGuildId) : allGuilds;
      configured = Object.entries(guilds).map(([guildId, g]) => ({
        guildId,
        channels: {
          support: g?.categoryIds?.support || g?.categoryId || null,
          report: g?.categoryIds?.report || null,
          billing: g?.categoryIds?.billing || null,
          miscellaneous: g?.categoryIds?.miscellaneous || null,
          bug_report: g?.categoryIds?.bug_report || null,
        },
        panelChannelId: g?.panelChannelId || null,
        transcriptChannelId: g?.transcriptChannelId || null,
      }));
    } catch (err) {
      console.error('[categories] could not read guild configs:', err.message);
    }

    res.json({ range: { preset: range.preset, label: range.label }, categories: cats, mostPopularCategory: popular, configured });
  }));

  return router;
};
