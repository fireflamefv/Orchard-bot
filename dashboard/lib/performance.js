'use strict';
// Period metrics use only individually attributable, timestamped evidence. Older
// aggregate message counts / undated staff IDs cannot be assigned to a time window.
const { midnightUtc, dayKey, partsInTz } = require('./tz');
const { avg } = require('./stats');
const DATE = /^\d{4}-\d{2}-\d{2}$/;
function parseDate(s) {
  if (typeof s !== 'string' || !DATE.test(s)) return null;
  const t = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s ? t : null;
}
function shiftDate(s, days) { return new Date(parseDate(s) + days * 86400000).toISOString().slice(0, 10); }
function boundary(s, tz) {
  const [y, m, d] = s.split('-').map(Number), time = midnightUtc(y, m, d, tz);
  const p = partsInTz(new Date(time), tz);
  if (p.year !== y || p.month !== m || p.day !== d || p.hour !== 0 || p.minute !== 0) { const e = new Error(`Local midnight for ${s} does not exist in ${tz}; choose another date.`); e.statusCode = 422; throw e; }
  return time;
}
function range(from, to, timezone) {
  const a = parseDate(from), b = parseDate(to);
  if (a == null || b == null || b < a || (b - a) / 86400000 > 365) { const e = new Error('Choose a valid date range of at most 366 calendar days.'); e.statusCode = 422; throw e; }
  const days = (b - a) / 86400000 + 1, endDate = shiftDate(to, 1), previousFrom = shiftDate(from, -days);
  return { from, to, timezone, fromMs: boundary(from, timezone), toMs: boundary(endDate, timezone), previousFrom, previousTo: shiftDate(from, -1), previousFromMs: boundary(previousFrom, timezone), previousToMs: boundary(from, timezone) };
}
function previousWeek(now, timezone) {
  const today = dayKey(now, timezone);
  return range(shiftDate(today, -7), shiftDate(today, -1), timezone);
}
function timestamp(value) { const n = Date.parse(value || ''); return Number.isFinite(n) ? n : null; }
function compute(tickets, events, guildId, ids, fromMs, toMs) {
  const selected = new Set(ids), rows = new Map(ids.map(id => [id, { id, name: null, participated: new Set(), handled: new Set(), closed: new Set(), solo: new Set(), messages: 0, first: [], handling: [], activity: 0 }]));
  const within = at => at != null && at >= fromMs && at < toMs;
  const related = new Map(tickets.filter(t => t && t.guildId === guildId && t.channelId).map(t => [t.channelId, t]));
  const evidence = (id, ticket, kind, at) => {
    if (!selected.has(id) || !within(at)) return;
    const row = rows.get(id), ticketId = ticket.channelId;
    row.activity++;
    row.handled.add(ticketId);
    if (kind === 'participation' || kind === 'message' || kind === 'response') {
      row.participated.add(ticketId);
      // The current participant list may omit staff who were removed earlier.
      // Without a complete timed membership history, true solo handling is unknown.
    }
    if (kind === 'message') row.messages++;
  };
  for (const t of related.values()) {
    const named = new Set([...Object.keys(t.staffNames && typeof t.staffNames === 'object' ? t.staffNames : {}), t.firstResponderId, t.closedBy]);
    for (const id of named) {
      if (!selected.has(id)) continue;
      const row = rows.get(id);
      if (t.staffNames?.[id]) row.name = t.staffNames[id];
      else if (t.firstResponderId === id && t.firstResponderName) row.name = t.firstResponderName;
      else if (t.closedBy === id && t.closedByName) row.name = t.closedByName;
    }
    const responseAt = timestamp(t.firstResponseAt);
    if (selected.has(t.firstResponderId) && within(responseAt)) {
      evidence(t.firstResponderId, t, 'response', responseAt);
      const created = timestamp(t.createdAt); if (created != null && responseAt >= created) rows.get(t.firstResponderId).first.push(responseAt - created);
    }
    const closeAt = timestamp(t.closedAt);
    if (selected.has(t.closedBy) && within(closeAt)) {
      evidence(t.closedBy, t, 'close', closeAt);
      const row = rows.get(t.closedBy); row.closed.add(t.channelId);
      const created = timestamp(t.createdAt); if (created != null && closeAt >= created) row.handling.push(closeAt - created);
    }
    for (const m of Array.isArray(t.staffMessageEvents) ? t.staffMessageEvents : []) if (m && typeof m.userId === 'string') evidence(m.userId, t, 'message', timestamp(m.at));
  }
  for (const e of events) if (e && e.type === 'staff_added' && e.targetId && related.has(e.ticketId)) evidence(e.targetId, related.get(e.ticketId), 'participation', timestamp(e.at));
  return [...rows.values()].map(r => ({ id: r.id, name: r.name, participated: r.participated.size || null, handled: r.handled.size || null, closed: r.closed.size || null, solo: r.solo.size || null, messages: r.messages || null, avgFirstResponseMs: avg(r.first), responseSamples: r.first.length, avgHandlingMs: avg(r.handling), handlingSamples: r.handling.length, recordedActivity: r.activity || null }));
}
function compare(tickets, events, guild, ids, period) {
  const current = compute(tickets, events, guild, ids, period.fromMs, period.toMs);
  const prev = compute(tickets, events, guild, ids, period.previousFromMs, period.previousToMs);
  return current.map((row, i) => ({ ...row, previous: prev[i] }));
}
module.exports = { range, previousWeek, shiftDate, boundary, compute, compare };
