'use strict';
/** routes/activity.js — GET /api/activity (search/filter/paginate) · GET /api/activity/types */
const express = require('express');
const activity = require('../lib/activity');
const tsource = require('../lib/ticketSource');
const scope = require('../lib/guildScope');
const { asyncHandler, rangeFromQuery, parsePage, publicEvent } = require('../lib/http');
const { requireManagement } = require('../lib/managementAuth');

module.exports = function activityRouter() {
  const router = express.Router();
  router.use(requireManagement());

  router.get('/types', asyncHandler(async (req, res) => {
    res.json({ types: [...activity.KNOWN_TYPES].map(t => ({ type: t, label: activity.prettyType(t) })) });
  }));

  router.get('/', asyncHandler(async (req, res) => {
    let events = scope.requestEvents(req, activity.readActivity(), req.managementGuildId ? await tsource.listTickets() : []);

    const q = String(req.query.search || '').trim().toLowerCase();
    if (q) {
      events = events.filter(e =>
        (e.action || '').toLowerCase().includes(q) ||
        (e.actorName || '').toLowerCase().includes(q) ||
        (e.actorId || '').includes(q) ||
        (e.targetName || '').toLowerCase().includes(q) ||
        (e.targetId || '').includes(q) ||
        (e.details || '').toLowerCase().includes(q) ||
        (e.ticketNumber != null && String(e.ticketNumber).includes(q.replace(/^#/, '')))
      );
    }
    const type = String(req.query.type || '').trim();
    if (type && type !== 'all') events = events.filter(e => e.type === type);

    const ticketNumber = Number.parseInt(String(req.query.ticket || '').replace(/^#/, ''), 10);
    if (Number.isInteger(ticketNumber)) events = events.filter(e => e.ticketNumber === ticketNumber);

    const fromQ = String(req.query.from || '').trim();
    const toQ = String(req.query.to || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(fromQ) || /^\d{4}-\d{2}-\d{2}$/.test(toQ)) {
      const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(fromQ) ? new Date(`${fromQ}T00:00:00Z`).getTime() : -Infinity;
      const toMs = /^\d{4}-\d{2}-\d{2}$/.test(toQ) ? new Date(`${toQ}T00:00:00Z`).getTime() + 86400000 : Infinity;
      events = events.filter(e => { const ts = new Date(e.at).getTime(); return ts >= fromMs && ts < toMs; });
    } else if (req.query.range) {
      const range = rangeFromQuery(req);
      events = events.filter(e => {
        const ts = new Date(e.at).getTime();
        if (range.fromMs != null && ts < range.fromMs) return false;
        if (range.toMs != null && ts >= range.toMs) return false;
        return true;
      });
    }

    events = [...events].sort((a, b) => new Date(b.at) - new Date(a.at));
    const { page, pageSize, offset } = parsePage(req, { defaultSize: 25, maxSize: 100 });
    const items = events.slice(offset, offset + pageSize).map(publicEvent);
    res.json({ total: events.length, page, pageSize, pages: Math.max(1, Math.ceil(events.length / pageSize)), items });
  }));

  return router;
};
