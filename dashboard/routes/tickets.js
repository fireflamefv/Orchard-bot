'use strict';
/** routes/tickets.js — GET /api/tickets/stats?range=&from=&to= */
const express = require('express');
const tsource = require('../lib/ticketSource');
const scope = require('../lib/guildScope');
const stats = require('../lib/stats');
const settings = require('../lib/settings');
const { asyncHandler, rangeFromQuery } = require('../lib/http');
const { requireManagement } = require('../lib/managementAuth');

module.exports = function ticketsRouter() {
  const router = express.Router();
  router.use(requireManagement());

  router.get('/stats', asyncHandler(async (req, res) => {
    const range = rangeFromQuery(req);
    const timezone = settings.getSettingsSync(req.managementGuildId).timezone;
    const tickets = scope.requestTickets(req, await tsource.listTickets());

    const createdInR = tickets.filter(t => stats.createdInRange(t, range.fromMs, range.toMs));
    const closedInR = tickets.filter(t => stats.closedInRange(t, range.fromMs, range.toMs));
    const openNow = tickets.filter(t => t.status !== 'closed');
    const durations = closedInR.map(stats.durationOf).filter(v => v != null);
    const responseTimes = createdInR.map(stats.responseTimeOf).filter(v => v != null);
    const cats = stats.categoryBreakdown(tickets, range);
    const popular = stats.mostPopular(cats);

    res.json({
      range: { preset: range.preset, label: range.label, fromMs: range.fromMs, toMs: range.toMs },
      totals: {
        created: createdInR.length,
        closed: closedInR.length,
        currentlyOpen: openNow.length,
        // deleted tickets are not tracked separately in this bot — closed tickets are kept, so this is null (unavailable), never invented
        deleted: null,
        allTimeCreated: tickets.length,
        allTimeClosed: tickets.filter(t => t.closedAt).length,
      },
      averages: {
        durationMs: stats.avg(durations),
        firstResponseMs: stats.avg(responseTimes),
        sampleSizeDuration: durations.length,
        sampleSizeFirstResponse: responseTimes.length,
      },
      perDay: stats.buildSeries(tickets, range, timezone),
      perWeek: stats.buildWeeklySeries(tickets, timezone),
      perMonth: stats.buildMonthlySeries(tickets, timezone),
      byCategory: cats,
      openByCategory: cats.map(c => ({ id: c.id, name: c.name, emoji: c.emoji, open: c.open })),
      closedByCategory: cats.map(c => ({ id: c.id, name: c.name, emoji: c.emoji, closed: c.closed })),
      mostPopularCategory: popular,
    });
  }));

  return router;
};
