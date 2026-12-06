'use strict';
/** routes/staff.js — GET /api/staff and GET /api/staff/:id?range=&from=&to= */
const express = require('express');
const tsource = require('../lib/ticketSource');
const scope = require('../lib/guildScope');
const stats = require('../lib/stats');
const activity = require('../lib/activity');
const { asyncHandler, rangeFromQuery, publicEvent } = require('../lib/http');
const { requireManagement } = require('../lib/managementAuth');

function leaderboards(list) {
  const byHandled = [...list].filter(s => s.handled > 0).sort((a, b) => b.handled - a.handled).slice(0, 5);
  const byClosed = [...list].filter(s => s.closed > 0).sort((a, b) => b.closed - a.closed).slice(0, 5);
  const fastest = [...list].filter(s => s.avgFirstResponseMs != null).sort((a, b) => a.avgFirstResponseMs - b.avgFirstResponseMs).slice(0, 5);
  const mostActive = [...list].filter(s => s.messages > 0).sort((a, b) => b.messages - a.messages).slice(0, 5);
  return { mostHandled: byHandled, mostClosed: byClosed, fastestResponse: fastest, mostActive };
}

module.exports = function staffRouter() {
  const router = express.Router();
  router.use(requireManagement());

  router.get('/', asyncHandler(async (req, res) => {
    const range = rangeFromQuery(req);
    const tickets = scope.requestTickets(req, await tsource.listTickets());
    const list = stats.staffBreakdown(tickets, range);
    res.json({ range: { preset: range.preset, label: range.label }, staff: list, leaderboards: leaderboards(list) });
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^\d{5,25}$/.test(id)) return res.status(400).json({ error: 'Invalid staff ID' });
    const range = rangeFromQuery(req);
    const tickets = scope.requestTickets(req, await tsource.listTickets());
    const list = stats.staffBreakdown(tickets, range);
    const base = list.find(s => s.id === id) || {
      id, name: `user-${id}`, avatar: null, handled: 0, closed: 0, messages: 0,
      avgFirstResponseMs: null, avgCloseMs: null, lastActiveAt: null, ticketsHandled: [],
    };

    const related = tickets
      .filter(t => (t.staffIds || []).includes(id) || t.firstResponderId === id || t.closedBy === id)
      .filter(t => stats.createdInRange(t, range.fromMs, range.toMs))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 15)
      .map(t => ({
        channelId: t.channelId, number: t.number, type: t.type, category: t.category,
        status: t.status, createdAt: t.createdAt, closedAt: t.closedAt,
        durationMs: stats.durationOf(t),
        ownerName: t.ownerName || null, ownerId: t.ownerId,
      }));

    const events = [...scope.requestEvents(req, activity.readActivity(), tickets)]
      .filter(e => e.actorId === id)
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, 25)
      .map(publicEvent);

    res.json({ range: { preset: range.preset, label: range.label }, staff: base, recentTickets: related, recentActivity: events });
  }));

  return router;
};
