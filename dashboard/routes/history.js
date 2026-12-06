'use strict';
/**
 * routes/history.js — GET /api/history (search/filter/paginate), GET /api/history/:id,
 * GET /api/history/:id/transcript (downloads the stored HTML transcript).
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const tsource = require('../lib/ticketSource');
const scope = require('../lib/guildScope');
const activity = require('../lib/activity');
const paths = require('../lib/paths');
const { ticketSummary, filterTickets } = require('../lib/historyQuery');
const { asyncHandler, rangeFromQuery, parsePage, publicEvent } = require('../lib/http');
const { requireManagement } = require('../lib/managementAuth');

module.exports = function historyRouter() {
  const router = express.Router();
  router.use(requireManagement());

  router.get('/', asyncHandler(async (req, res) => {
    const tickets = scope.requestTickets(req, await tsource.listTickets());
    const filtered = filterTickets(tickets, req.query, () => rangeFromQuery(req))
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    const { page, pageSize, offset } = parsePage(req, { defaultSize: 20, maxSize: 50 });
    const items = filtered.slice(offset, offset + pageSize).map(ticketSummary);
    res.json({ total: filtered.length, page, pageSize, pages: Math.max(1, Math.ceil(filtered.length / pageSize)), items });
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^\d{5,25}$/.test(id)) return res.status(400).json({ error: 'Invalid ticket ID' });
    const t = scope.requestTicket(req, await tsource.getTicketNormalized(id));
    if (!t) return res.status(404).json({ error: 'Ticket not found' });
    const events = scope.requestEvents(req, activity.readActivity(), [t])
      .filter(e => e.ticketId === id)
      .sort((a, b) => new Date(a.at) - new Date(b.at))
      .map(publicEvent);
    res.json({
      ticket: { ...ticketSummary(t), closedBy: t.closedBy, closedByName: t.closedByName, transcriptDetail: t.transcript, messagesByStaff: t.messagesByStaff },
      events,
    });
  }));

  router.get('/:id/transcript', asyncHandler(async (req, res) => {
    const id = String(req.params.id || '');
    if (!/^\d{5,25}$/.test(id)) return res.status(400).json({ error: 'Invalid ticket ID' });
    const t = scope.requestTicket(req, await tsource.getTicketNormalized(id));
    if (!t || !t.transcript || !t.transcript.generated || !t.transcript.file) {
      return res.status(404).json({ error: 'No transcript is archived for this ticket' });
    }
    const base = path.basename(String(t.transcript.file)); // path traversal guard
    const full = path.join(paths.transcriptsDir(), base);
    if (!path.resolve(full).startsWith(path.resolve(paths.transcriptsDir())) || !fs.existsSync(full)) {
      return res.status(404).json({ error: 'Transcript file is missing on disk' });
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ticket-${String(t.number || 0).padStart(4, '0')}-transcript.html"`);
    return fs.createReadStream(full).pipe(res);
  }));

  return router;
};
