'use strict';
/** routes/dashboard.js — GET /api/dashboard?range=&from=&to= */
const express = require('express');
const tsource = require('../lib/ticketSource');
const scope = require('../lib/guildScope');
const stats = require('../lib/stats');
const activity = require('../lib/activity');
const settings = require('../lib/settings');
const { asyncHandler, rangeFromQuery, publicEvent } = require('../lib/http');
const { requireManagement } = require('../lib/managementAuth');

const STAFF_TYPES = new Set([
  'ticket_closed', 'close_request_accepted', 'close_request_denied',
  'staff_added', 'staff_removed', 'ticket_transcript_generated',
  'ticket_panel_created', 'ticket_settings_changed', 'faq_settings_changed',
]);

module.exports = function dashboardRouter() {
  const router = express.Router();
  router.use(requireManagement());

  router.get('/', asyncHandler(async (req, res) => {
    const range = rangeFromQuery(req);
    const timezone = settings.getSettingsSync(req.managementGuildId).timezone;
    const tickets = scope.requestTickets(req, await tsource.listTickets());
    const k = stats.kpis(tickets, range, timezone);
    const series = stats.buildSeries(tickets, range, timezone);
    const ops = stats.operations(tickets, range, timezone);
    const cats = stats.categoryBreakdown(tickets, range);
    const popular = stats.mostPopular(cats);
    const events = [...scope.requestEvents(req, activity.readActivity(), tickets)].sort((a, b) => new Date(b.at) - new Date(a.at));
    const recentActivity = events.slice(0, 10).map(publicEvent);
    const recentStaffActivity = events.filter(e => e.actorId && STAFF_TYPES.has(e.type)).slice(0, 8).map(publicEvent);

    res.json({
      range: k.range,
      totals: k.totals,
      averages: k.averages,
      series,
      weekSeries: k.weekSeries,
      monthSeries: k.monthSeries,
      byCategory: cats,
      mostPopularCategory: popular,
      recentActivity,
      recentStaffActivity,
      operations: ops,
    });
  }));

  return router;
};
