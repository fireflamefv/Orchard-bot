'use strict';
/**
 * dashboard/lib/stats.js — pure, range-aware analytics queries.
 * Routes call listTickets() once, then pass tickets + resolved range into these helpers.
 * Everything is computed from persisted records: no side effects, no duplicated counters.
 */
const tsource = require('./ticketSource');
const tz = require('./tz');

const PRESETS = ['today', 'yesterday', 'last7', 'last30', 'last90', 'year', 'all', 'custom'];
const DEFAULT_RANGE = 'last30';
const DAY_MS = 86400000;

/** Resolve & validate a range preset (+ optional custom from/to). Throws {statusCode:400} on bad input. */
function resolveRange(query, timezone, now = new Date()) {
  const presetRaw = String((query && query.range) || DEFAULT_RANGE);
  const preset = PRESETS.includes(presetRaw) ? presetRaw : DEFAULT_RANGE;
  const nowMs = now.getTime();
  const startToday = tz.startOfTodayUtc(timezone, now);

  if (preset === 'today') return { preset, fromMs: startToday, toMs: nowMs + 1, label: 'Today' };
  if (preset === 'yesterday') return { preset, fromMs: startToday - DAY_MS, toMs: startToday, label: 'Yesterday' };
  if (preset === 'last7') return { preset, fromMs: startToday - 6 * DAY_MS, toMs: nowMs + 1, label: 'Last 7 days' };
  if (preset === 'last30') return { preset, fromMs: startToday - 29 * DAY_MS, toMs: nowMs + 1, label: 'Last 30 days' };
  if (preset === 'last90') return { preset, fromMs: startToday - 89 * DAY_MS, toMs: nowMs + 1, label: 'Last 90 days' };
  if (preset === 'year') {
    const p = tz.partsInTz(now, timezone);
    return { preset, fromMs: tz.midnightUtc(p.year, 1, 1, timezone), toMs: nowMs + 1, label: 'This year' };
  }
  if (preset === 'all') return { preset, fromMs: null, toMs: null, label: 'All time' };

  const from = /^\d{4}-\d{2}-\d{2}$/.test(String((query && query.from) || '')) ? String(query.from) : null;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String((query && query.to) || '')) ? String(query.to) : null;
  if (!from || !to) {
    const err = new Error('Custom range requires both "from" and "to" as YYYY-MM-DD');
    err.statusCode = 400;
    throw err;
  }
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  const fromMs = tz.midnightUtc(fy, fm, fd, timezone);
  const toMs = tz.midnightUtc(ty, tm, td, timezone) + DAY_MS;
  if (Number.isNaN(fromMs) || Number.isNaN(toMs) || fromMs > toMs) {
    const err = new Error('Invalid custom range: "from" must be on or before "to"');
    err.statusCode = 400;
    throw err;
  }
  if (toMs - fromMs > 5 * 366 * DAY_MS) {
    const err = new Error('Custom range too large (max 5 years)');
    err.statusCode = 400;
    throw err;
  }
  return { preset, fromMs, toMs, label: `${from} → ${to}` };
}

function createdInRange(t, fromMs, toMs) {
  if (fromMs == null) return Boolean(t.createdAt);
  if (!t.createdAt) return false;
  const ts = new Date(t.createdAt).getTime();
  return ts >= fromMs && ts < toMs;
}
function closedInRange(t, fromMs, toMs) {
  if (!t.closedAt) return false;
  if (fromMs == null) return true;
  const ts = new Date(t.closedAt).getTime();
  return ts >= fromMs && ts < toMs;
}
function avg(values) { if (!values.length) return null; return Math.round(values.reduce((a, b) => a + b, 0) / values.length); }
const validTs = s => { const t = new Date(s).getTime(); return Number.isNaN(t) ? null : t; };
function responseTimeOf(t) {
  if (!t.firstResponseAt || !t.createdAt) return null;
  const d = validTs(t.firstResponseAt) - validTs(t.createdAt);
  return Number.isFinite(d) && d >= 0 ? d : null;
}
function durationOf(t) {
  if (!t.closedAt || !t.createdAt) return null;
  const d = validTs(t.closedAt) - validTs(t.createdAt);
  return Number.isFinite(d) && d >= 0 ? d : null;
}

function granularityFor(range) {
  if (range.fromMs == null || range.toMs == null) return 'month';
  const spanDays = (range.toMs - range.fromMs) / DAY_MS;
  if (spanDays <= 2) return 'hour';
  if (spanDays <= 92) return 'day';
  return 'month';
}

function hourOfUtc(ms) { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours()); }

function bucketLabels(range, timezone) {
  const gran = granularityFor(range);
  const labels = [];
  if (gran === 'hour') {
    for (let at = range.fromMs; at < range.toMs; at += 3600000) labels.push(tz.hourKey(new Date(at), timezone));
    return { gran, labels };
  }
  if (gran === 'day') {
    for (let at = range.fromMs; at < range.toMs; at += DAY_MS) labels.push(tz.dayKey(new Date(at), timezone));
    return { gran, labels };
  }
  if (range.fromMs == null) return { gran, labels: null }; // sparse months from data
  const s = tz.partsInTz(new Date(range.fromMs), timezone);
  const e = tz.partsInTz(new Date(range.toMs - 1), timezone);
  let y = s.year, m = s.month;
  while (y < e.year || (y === e.year && m <= e.month)) {
    labels.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return { gran, labels };
}

function buildSeries(tickets, range, timezone) {
  const { gran, labels } = bucketLabels(range, timezone);
  const keyFn = gran === 'hour' ? tz.hourKey : gran === 'day' ? tz.dayKey : tz.monthKey;
  const created = new Map(), closed = new Map();
  for (const t of tickets) {
    if (t.createdAt && createdInRange(t, range.fromMs, range.toMs)) {
      const k = keyFn(new Date(t.createdAt), timezone); created.set(k, (created.get(k) || 0) + 1);
    }
    if (t.closedAt && closedInRange(t, range.fromMs, range.toMs)) {
      const k = keyFn(new Date(t.closedAt), timezone); closed.set(k, (closed.get(k) || 0) + 1);
    }
  }
  let finalLabels = labels;
  if (!finalLabels) { finalLabels = [...new Set([...created.keys(), ...closed.keys()])].sort(); }
  return { granularity: gran, labels: finalLabels, created: finalLabels.map(l => created.get(l) || 0), closed: finalLabels.map(l => closed.get(l) || 0) };
}

function buildWeeklySeries(tickets, timezone) {
  const byWeek = new Map();
  for (const t of tickets) {
    if (!t.createdAt) continue;
    const k = tz.isoWeekKey(new Date(t.createdAt), timezone); byWeek.set(k, (byWeek.get(k) || 0) + 1);
  }
  const labels = [...byWeek.keys()].sort();
  return { labels, counts: labels.map(l => byWeek.get(l)) };
}

function buildMonthlySeries(tickets, timezone) {
  const byMonth = new Map();
  for (const t of tickets) {
    if (!t.createdAt) continue;
    const k = tz.monthKey(new Date(t.createdAt), timezone); byMonth.set(k, (byMonth.get(k) || 0) + 1);
  }
  const labels = [...byMonth.keys()].sort();
  return { labels, counts: labels.map(l => byMonth.get(l)) };
}

/** Per-category aggregates. Percentages are share of tickets created in range; open = current state. */
function categoryBreakdown(tickets, range) {
  const rows = tsource.TICKET_CATEGORIES.map(c => {
    const matching = tickets.filter(t => t.type === c.id);
    const createdInR = matching.filter(t => createdInRange(t, range.fromMs, range.toMs));
    const closedInR = matching.filter(t => closedInRange(t, range.fromMs, range.toMs));
    const durations = createdInR.map(durationOf).filter(v => v != null);
    return {
      id: c.id, name: c.name, emoji: c.emoji,
      total: createdInR.length,
      open: matching.filter(t => t.status !== 'closed').length,
      closed: closedInR.length,
      closedTotalAllTime: matching.filter(t => t.status === 'closed').length,
      avgClosingMs: avg(durations),
      percent: 0,
    };
  });
  const totalCreated = rows.reduce((s, r) => s + r.total, 0);
  for (const r of rows) r.percent = totalCreated > 0 ? Math.round((r.total / totalCreated) * 1000) / 10 : 0;
  return rows;
}

function mostPopular(rows) {
  if (!rows.length) return null;
  const top = rows.reduce((a, b) => (b.total > a.total ? b : a));
  return top.total > 0 ? top : null;
}

/** Staff aggregates over tickets CREATED in range. Only recorded involvement is counted. */
function staffBreakdown(tickets, range) {
  const staff = new Map();
  const ensure = (id, name, avatar) => {
    if (!staff.has(id)) staff.set(id, { id, name: name || `user-${id}`, avatar: avatar || null, handled: 0, closed: 0, messages: 0, _resp: [], _close: [], lastActiveAt: null, ticketsHandled: [] });
    const s = staff.get(id);
    if (name) s.name = name;
    if (avatar) s.avatar = avatar;
    return s;
  };
  for (const t of tickets) {
    if (!createdInRange(t, range.fromMs, range.toMs)) continue;
    const seen = new Set(t.staffIds || []);
    if (t.firstResponderId) seen.add(t.firstResponderId);
    if (t.closedBy) seen.add(t.closedBy);
    for (const id of seen) {
      const name = (t.staffNames && t.staffNames[id]) || (t.firstResponderId === id ? t.firstResponderName : null) || (t.closedBy === id ? t.closedByName : null);
      const avatar = t.staffAvatars && t.staffAvatars[id];
      const s = ensure(id, name, avatar);
      s.handled += 1;
      s.messages += (t.messagesByStaff && t.messagesByStaff[id]) || 0;
      if (t.closedBy === id) { s.closed += 1; const d = durationOf(t); if (d != null) s._close.push(d); }
      if (t.firstResponderId === id) { const r = responseTimeOf(t); if (r != null) s._resp.push(r); }
      const la = [t.lastActiveAt, t.closedAt, t.firstResponseAt].filter(Boolean).map(v => new Date(v).getTime()).filter(v => !Number.isNaN(v));
      const localMax = la.length ? Math.max(...la) : 0;
      if (localMax && (!s.lastActiveAt || localMax > new Date(s.lastActiveAt).getTime())) s.lastActiveAt = new Date(localMax).toISOString();
      s.ticketsHandled.push(t.number);
    }
  }
  return [...staff.values()].map(s => ({
    id: s.id, name: s.name, avatar: s.avatar,
    handled: s.handled, closed: s.closed, messages: s.messages,
    avgFirstResponseMs: avg(s._resp),
    avgCloseMs: avg(s._close),
    lastActiveAt: s.lastActiveAt,
    ticketsHandled: s.ticketsHandled.filter(Boolean).slice(-20),
  })).sort((a, b) => b.handled - a.handled);
}

/** KPI bundle for the resolved range. */
function kpis(allTickets, range, timezone) {
  const createdL = allTickets.filter(t => createdInRange(t, range.fromMs, range.toMs));
  const closedL = allTickets.filter(t => closedInRange(t, range.fromMs, range.toMs));
  const openAll = allTickets.filter(t => t.status !== 'closed');
  const responseValues = createdL.map(responseTimeOf).filter(v => v != null);
  const closeDurations = closedL.map(durationOf).filter(v => v != null);

  const startToday = tz.startOfTodayUtc(timezone);
  const todayCount = allTickets.filter(t => t.createdAt && new Date(t.createdAt).getTime() >= startToday).length;
  const weekStart = startToday - 6 * DAY_MS;
  const weekCount = allTickets.filter(t => t.createdAt && new Date(t.createdAt).getTime() >= weekStart).length;
  const closedTodayCount = allTickets.filter(t => t.closedAt && new Date(t.closedAt).getTime() >= startToday).length;
  const closedWeekCount = allTickets.filter(t => t.closedAt && new Date(t.closedAt).getTime() >= weekStart).length;
  const p = tz.partsInTz(new Date(), timezone);
  const monthStart = tz.midnightUtc(p.year, p.month, 1, timezone);
  const monthCount = allTickets.filter(t => t.createdAt && new Date(t.createdAt).getTime() >= monthStart).length;

  return {
    range: { preset: range.preset, label: range.label, fromMs: range.fromMs, toMs: range.toMs },
    totals: {
      created: createdL.length,
      closed: closedL.length,
      currentlyOpen: openAll.length,
      createdToday: todayCount,
      createdThisWeek: weekCount,
      createdThisMonth: monthCount,
      closedToday: closedTodayCount,
      closedThisWeek: closedWeekCount,
      allTimeCreated: allTickets.length,
      allTimeClosed: allTickets.filter(t => t.closedAt).length,
    },
    averages: {
      firstResponseMs: avg(responseValues),
      closeMs: avg(closeDurations),
      durationMs: avg(closeDurations),
      sampleSizeFirstResponse: responseValues.length,
      sampleSizeClose: closeDurations.length,
    },
    weekSeries: buildWeeklySeries(allTickets, timezone),
    monthSeries: buildMonthlySeries(allTickets, timezone),
  };
}

/** Operations snapshot for the selected range (real fields only; unavailable metrics are null). */
function operations(allTickets, range, timezone) {
  const open = allTickets.filter(t => t.status !== 'closed');
  const createdL = allTickets.filter(t => createdInRange(t, range.fromMs, range.toMs));
  const closedL = allTickets.filter(t => closedInRange(t, range.fromMs, range.toMs));
  const waitingStaff = open.filter(t => {
    if (t.lastMessageAuthorId) return t.lastMessageAuthorId === t.ownerId;
    return (t.totalMessages || 0) > 0 && (t.staffMessageCount || 0) === 0;
  });
  const unclaimed = open.filter(t => !Array.isArray(t.staffIds) || t.staffIds.length === 0);
  let oldest = null;
  for (const t of open) {
    const ts = validTs(t.createdAt);
    if (ts == null) continue;
    if (!oldest || ts < validTs(oldest.createdAt)) oldest = t;
  }
  const closeDurations = closedL.map(durationOf).filter(v => v != null);
  const responseValues = createdL.map(responseTimeOf).filter(v => v != null);
  return {
    openNow: open.length,
    waitingStaff: waitingStaff.length,
    unclaimed: unclaimed.length,
    oldestOpen: oldest ? { number: oldest.number, channelId: oldest.channelId, createdAt: oldest.createdAt, ageMs: Date.now() - validTs(oldest.createdAt) } : null,
    opened: createdL.length,
    closed: closedL.length,
    avgCloseMs: avg(closeDurations),
    avgFirstResponseMs: avg(responseValues),
    resolutionRate: createdL.length ? Math.round((closedL.length / createdL.length) * 100) : null,
    resolvedInRange: closedL.length,
    createdInRange: createdL.length,
  };
}

module.exports = {
  PRESETS, DEFAULT_RANGE, resolveRange,
  createdInRange, closedInRange, responseTimeOf, durationOf,
  buildSeries, buildWeeklySeries, buildMonthlySeries,
  categoryBreakdown, mostPopular, staffBreakdown, kpis, avg, granularityFor,
  operations,
};
