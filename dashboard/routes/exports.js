'use strict';
/**
 * routes/exports.js — GET /api/export?type=&format=&range=&from=&to=&status=&category=&search=&staff=&ticket=&eventType=
 * Generates REAL downloadable files (CSV or JSON), filtered as requested.
 */
const express = require('express');
const tsource = require('../lib/ticketSource');
const scope = require('../lib/guildScope');
const stats = require('../lib/stats');
const activity = require('../lib/activity');
const settings = require('../lib/settings');
const paths = require('../lib/paths');
const { toCsv, stamp } = require('../lib/csv');
const { asyncHandler, rangeFromQuery, publicEvent } = require('../lib/http');
const { filterTickets } = require('../lib/historyQuery');
const { requireManagement } = require('../lib/managementAuth');

const TYPES = ['ticket-stats', 'staff-stats', 'ticket-history', 'activity-logs', 'category-stats'];
const MAX_ROWS = 50000;
const BOM = '\uFEFF';

function send(res, { filename, contentType, body }) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.send(body);
}
const jsonFile = (res, name, obj) => send(res, { filename: `${name}-${stamp()}.json`, contentType: 'application/json; charset=utf-8', body: JSON.stringify(obj, null, 2) });
const csvFile = (res, name, text) => send(res, { filename: `${name}-${stamp()}.csv`, contentType: 'text/csv; charset=utf-8', body: BOM + text });

function filterActivity(events, query, guildId) {
  let out = events;
  const q = String(query.search || '').trim().toLowerCase();
  if (q) {
    out = out.filter(e =>
      (e.action || '').toLowerCase().includes(q) ||
      (e.actorName || '').toLowerCase().includes(q) ||
      (e.actorId || '').includes(q) ||
      (e.targetName || '').toLowerCase().includes(q) ||
      (e.details || '').toLowerCase().includes(q) ||
      (e.ticketNumber != null && String(e.ticketNumber).includes(q.replace(/^#/, ''))));
  }
  // NOTE: `type` selects the export type; `eventType` filters activity event types.
  const eventType = String(query.eventType || '').trim();
  if (eventType && eventType !== 'all') out = out.filter(e => e.type === eventType);
  const ticketNumber = Number.parseInt(String(query.ticket || '').replace(/^#/, ''), 10);
  if (Number.isInteger(ticketNumber)) out = out.filter(e => e.ticketNumber === ticketNumber);
  const fromQ = String(query.from || '').trim();
  const toQ = String(query.to || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(fromQ) || /^\d{4}-\d{2}-\d{2}$/.test(toQ)) {
    const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(fromQ) ? new Date(`${fromQ}T00:00:00Z`).getTime() : -Infinity;
    const toMs = /^\d{4}-\d{2}-\d{2}$/.test(toQ) ? new Date(`${toQ}T00:00:00Z`).getTime() + 86400000 : Infinity;
    out = out.filter(e => { const ts = new Date(e.at).getTime(); return ts >= fromMs && ts < toMs; });
  } else if (query.range) {
    try {
      const range = rangeFromQuery({ query, managementGuildId: guildId });
      out = out.filter(e => {
        const ts = new Date(e.at).getTime();
        if (range.fromMs != null && ts < range.fromMs) return false;
        if (range.toMs != null && ts >= range.toMs) return false;
        return true;
      });
    } catch { /* fall through with unfiltered set */ }
  }
  return out;
}

module.exports = function exportsRouter() {
  const router = express.Router();
  router.use(requireManagement());

  router.get('/', asyncHandler(async (req, res) => {
    const type = String(req.query.type || '').trim();
    if (!TYPES.includes(type)) return res.status(400).json({ error: `type must be one of ${TYPES.join(', ')}` });
    const format = String(req.query.format || 'csv').trim().toLowerCase();
    if (!['csv', 'json'].includes(format)) return res.status(400).json({ error: 'format must be "csv" or "json"' });

    const timezone = settings.getSettingsSync(req.managementGuildId).timezone;
    const tickets = scope.requestTickets(req, await tsource.listTickets());
    const stampName = type;

    if (type === 'ticket-stats' || type === 'category-stats') {
      const range = rangeFromQuery(req);
      const k = stats.kpis(tickets, range, timezone);
      const cats = stats.categoryBreakdown(tickets, range);
      if (type === 'category-stats') {
        const rows = cats.map(c => ({
          category: c.name,
          total_created_in_range: c.total,
          open_now: c.open,
          closed_in_range: c.closed,
          closed_all_time: c.closedTotalAllTime,
          avg_closing_ms: c.avgClosingMs ?? '',
          percent_of_total: c.percent,
        }));
        if (format === 'json') return jsonFile(res, stampName, { exportedAt: new Date().toISOString(), range: k.range, categories: rows });
        return csvFile(res, stampName, toCsv(rows.slice(0, MAX_ROWS), [
          { key: 'category', label: 'Category' },
          { key: 'total_created_in_range', label: 'Total Created (range)' },
          { key: 'open_now', label: 'Open (current)' },
          { key: 'closed_in_range', label: 'Closed (range)' },
          { key: 'closed_all_time', label: 'Closed (all time)' },
          { key: 'avg_closing_ms', label: 'Avg Closing Time (ms)' },
          { key: 'percent_of_total', label: 'Percent of Total (%)' },
        ]));
      }
      // ticket-stats
      const summaryRows = [
        { section: 'summary', category: '', metric: 'tickets_created', value: k.totals.created },
        { section: 'summary', category: '', metric: 'tickets_closed', value: k.totals.closed },
        { section: 'summary', category: '', metric: 'currently_open', value: k.totals.currentlyOpen },
        { section: 'summary', category: '', metric: 'created_today', value: k.totals.createdToday },
        { section: 'summary', category: '', metric: 'created_this_week', value: k.totals.createdThisWeek },
        { section: 'summary', category: '', metric: 'created_this_month', value: k.totals.createdThisMonth },
        { section: 'summary', category: '', metric: 'all_time_created', value: k.totals.allTimeCreated },
        { section: 'summary', category: '', metric: 'all_time_closed', value: k.totals.allTimeClosed },
        { section: 'averages', category: '', metric: 'avg_first_response_ms', value: k.averages.firstResponseMs ?? 'unavailable' },
        { section: 'averages', category: '', metric: 'avg_close_time_ms', value: k.averages.closeMs ?? 'unavailable' },
        { section: 'averages', category: '', metric: 'sample_size_first_response', value: k.averages.sampleSizeFirstResponse },
        { section: 'averages', category: '', metric: 'sample_size_close', value: k.averages.sampleSizeClose },
        ...cats.flatMap(c => [
          { section: 'by_category', category: c.name, metric: 'total', value: c.total },
          { section: 'by_category', category: c.name, metric: 'open_now', value: c.open },
          { section: 'by_category', category: c.name, metric: 'closed_in_range', value: c.closed },
          { section: 'by_category', category: c.name, metric: 'avg_closing_ms', value: c.avgClosingMs ?? 'unavailable' },
          { section: 'by_category', category: c.name, metric: 'percent_of_total', value: c.percent },
        ]),
      ];
      if (format === 'json') {
        return jsonFile(res, stampName, {
          exportedAt: new Date().toISOString(), range: k.range, totals: k.totals, averages: k.averages,
          weekSeries: k.weekSeries, monthSeries: k.monthSeries, byCategory: cats,
        });
      }
      return csvFile(res, stampName, toCsv(summaryRows.slice(0, MAX_ROWS), [
        { key: 'section', label: 'Section' },
        { key: 'category', label: 'Category' },
        { key: 'metric', label: 'Metric' },
        { key: 'value', label: 'Value' },
      ]));
    }

    if (type === 'staff-stats') {
      const range = rangeFromQuery(req);
      const list = stats.staffBreakdown(tickets, range);
      const rows = list.map(s => ({
        id: s.id, name: s.name, handled: s.handled, closed: s.closed, messages: s.messages,
        avg_first_response_ms: s.avgFirstResponseMs ?? '', avg_close_ms: s.avgCloseMs ?? '',
        last_active_at: s.lastActiveAt || '',
      }));
      if (format === 'json') return jsonFile(res, stampName, { exportedAt: new Date().toISOString(), range: { preset: range.preset, label: range.label }, staff: rows });
      return csvFile(res, stampName, toCsv(rows.slice(0, MAX_ROWS), [
        { key: 'id', label: 'Discord User ID' },
        { key: 'name', label: 'Username (last seen)' },
        { key: 'handled', label: 'Tickets Handled' },
        { key: 'closed', label: 'Tickets Closed' },
        { key: 'messages', label: 'Messages Sent' },
        { key: 'avg_first_response_ms', label: 'Avg First Response (ms)' },
        { key: 'avg_close_ms', label: 'Avg Close Time (ms)' },
        { key: 'last_active_at', label: 'Last Active (ISO)' },
      ]));
    }

    if (type === 'ticket-history') {
      const filtered = filterTickets(tickets, req.query, q => rangeFromQuery({ query: q, managementGuildId: req.managementGuildId }))
        .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0))
        .slice(0, MAX_ROWS);
      const rows = filtered.map(t => ({
        number: t.number,
        owner_id: t.ownerId || '',
        owner_name: t.ownerName || '',
        type: t.type || '',
        category: t.category || '',
        panel_name: t.panelName || '',
        status: t.status,
        created_at: t.createdAt || '',
        closed_at: t.closedAt || '',
        duration_ms: stats.durationOf(t) ?? '',
        total_messages: t.totalMessages || 0,
        staff_ids: (t.staffIds || []).join(' '),
        staff_names: (t.staffIds || []).map(id => (t.staffNames && t.staffNames[id]) || id).join(' | '),
        transcript: t.transcript && t.transcript.generated ? 'yes' : 'no',
      }));
      if (format === 'json') return jsonFile(res, stampName, { exportedAt: new Date().toISOString(), count: rows.length, tickets: filtered.map(t => ({ number: t.number, ownerId: t.ownerId, ownerName: t.ownerName, type: t.type, category: t.category, panelName: t.panelName, status: t.status, createdAt: t.createdAt, closedAt: t.closedAt, durationMs: stats.durationOf(t), totalMessages: t.totalMessages, staffIds: t.staffIds, messagesByStaff: t.messagesByStaff, transcript: t.transcript || null })) });
      return csvFile(res, stampName, toCsv(rows, [
        { key: 'number', label: 'Ticket #' },
        { key: 'owner_id', label: 'Owner ID' },
        { key: 'owner_name', label: 'Owner Name' },
        { key: 'type', label: 'Type' },
        { key: 'category', label: 'Category' },
        { key: 'panel_name', label: 'Panel' },
        { key: 'status', label: 'Status' },
        { key: 'created_at', label: 'Created At (ISO)' },
        { key: 'closed_at', label: 'Closed At (ISO)' },
        { key: 'duration_ms', label: 'Duration (ms)' },
        { key: 'total_messages', label: 'Messages' },
        { key: 'staff_ids', label: 'Staff IDs (space separated)' },
        { key: 'staff_names', label: 'Staff Names' },
        { key: 'transcript', label: 'Transcript Archived' },
      ]));
    }

    if (type === 'activity-logs') {
      const events = filterActivity(scope.requestEvents(req, activity.readActivity(), tickets), req.query, req.managementGuildId)
        .sort((a, b) => new Date(a.at) - new Date(b.at))
        .slice(0, MAX_ROWS);
      const rows = events.map(e => ({
        timestamp: e.at, action: e.action, type: e.type,
        ticket_number: e.ticketNumber ?? '',
        actor_id: e.actorId || '', actor_name: e.actorName || '',
        target_id: e.targetId || '', target_name: e.targetName || '',
        category: e.category || '', details: e.details || '',
      }));
      if (format === 'json') return jsonFile(res, stampName, { exportedAt: new Date().toISOString(), count: events.length, events: events.map(publicEvent) });
      return csvFile(res, stampName, toCsv(rows, [
        { key: 'timestamp', label: 'Date & Time (ISO)' },
        { key: 'action', label: 'Action' },
        { key: 'type', label: 'Type' },
        { key: 'ticket_number', label: 'Ticket #' },
        { key: 'actor_id', label: 'Actor ID' },
        { key: 'actor_name', label: 'Actor Name' },
        { key: 'target_id', label: 'Target ID' },
        { key: 'target_name', label: 'Target Name' },
        { key: 'category', label: 'Category' },
        { key: 'details', label: 'Details' },
      ]));
    }

    return res.status(400).json({ error: 'Unhandled export type' });
  }));

  return router;
};
