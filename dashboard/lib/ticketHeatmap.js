'use strict';
// Bucket persisted creation/closure timestamps by local calendar day; no interpolated events.
const { dayKey } = require('./tz');
const DAY = 86400000;
const MAX_DAYS = 5 * 366;
const pad = n => String(n).padStart(2, '0');
function parseDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const at = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === s ? at : null;
}
function dateFromMs(n) { const iso = new Date(n).toISOString(); if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) throw bad('Date is outside the supported range.'); return iso.slice(0, 10); }
function addDays(s, n) { return dateFromMs(parseDate(s) + n * DAY); }
function bad(message) { return Object.assign(new Error(message), { statusCode: 422 }); }
function checkRange(from, to) {
  const a = parseDate(from), b = parseDate(to);
  if (a == null || b == null || b < a) throw bad('Choose valid dates with From on or before To.');
  if ((b - a) / DAY + 1 > MAX_DAYS) throw bad('Choose a range of at most five years.');
  return { from, to };
}
function validTime(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!m || parseDate(m[1]) == null) return null;
  const n = Date.parse(value); return Number.isFinite(n) ? n : null;
}
function localKeyFormatter(timezone) {
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return at => { const parts = {}; for (const p of formatter.formatToParts(new Date(at))) if (p.type !== 'literal') parts[p.type] = p.value; return `${parts.year}-${parts.month}-${parts.day}`; };
}
function collect(tickets, guildId, timezone) {
  const events = [], localKey = localKeyFormatter(timezone); let total = 0, missingCreated = 0, missingClosed = 0;
  for (const t of tickets) {
    if (!t || t.guildId !== guildId) continue;
    total++;
    const created = validTime(t.createdAt), closed = validTime(t.closedAt);
    if (created == null) missingCreated++;
    if (t.status === 'closed' && closed == null) missingClosed++;
    for (const [kind, at] of [['created', created], ['closed', closed]]) {
      if (at == null) continue;
      events.push({ kind, at: new Date(at).toISOString(), day: localKey(at), ticket: { channelId: t.channelId || null, number: Number.isInteger(t.number) ? t.number : null, type: t.type || null, ownerId: t.ownerId || null, ownerName: t.ownerName || null, status: t.status || null } });
    }
  }
  return { events, coverage: { tickets: total, missingCreated, missingClosed } };
}
function resolveRange(query, timezone, events, now = new Date()) {
  const today = dayKey(now, timezone), preset = typeof query.range === 'string' ? query.range : 'last30';
  let from, to = today;
  switch (preset) {
    case 'today': from = today; break;
    case 'yesterday': from = to = addDays(today, -1); break;
    case 'last7': from = addDays(today, -6); break;
    case 'last30': from = addDays(today, -29); break;
    case 'last90': from = addDays(today, -89); break;
    case 'year': from = `${today.slice(0, 4)}-01-01`; break;
    case 'custom': from = query.from; to = query.to; break;
    case 'all': {
      if (!events.length) return { preset, from: null, to: null };
      const dates = events.map(e => e.day).sort(); from = dates[0]; to = dates[dates.length - 1] > today ? dates[dates.length - 1] : today; break;
    }
    default: throw bad('Invalid date range preset.');
  }
  return { preset, ...checkRange(from, to) };
}
function aggregate(events, range, timezone) {
  if (!range.from || !range.to) return [];
  const days = new Map(), localKey = localKeyFormatter(timezone), eventDates = new Set(events.map(e => e.day));
  for (let date = range.from; date <= range.to; date = addDays(date, 1)) {
    const utc = parseDate(date), exists = eventDates.has(date) || [utc, utc + 12 * 3600000, utc + DAY].some(t => localKey(t) === date);
    days.set(date, { date, created: exists ? 0 : null, closed: exists ? 0 : null, total: exists ? 0 : null, exists });
    if (date === range.to) break;
  }
  for (const e of events) {
    const d = days.get(e.day); if (!d || !d.exists) continue;
    d[e.kind]++; d.total++;
  }
  return [...days.values()];
}
function details(events, from, to, offset = 0, limit = 50) {
  checkRange(from, to);
  const filtered = events.filter(e => e.day >= from && e.day <= to).sort((a, b) => b.at.localeCompare(a.at) || String(a.ticket.channelId).localeCompare(String(b.ticket.channelId)) || a.kind.localeCompare(b.kind));
  return { total: filtered.length, events: filtered.slice(offset, offset + limit) };
}
module.exports = { collect, resolveRange, aggregate, details, checkRange, addDays, MAX_DAYS };
