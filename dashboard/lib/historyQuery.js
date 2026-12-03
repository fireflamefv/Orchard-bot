'use strict';
/** dashboard/lib/historyQuery.js — shared ticket filtering for the history API and exports. */
const stats = require('./stats');

function staffList(t) {
  return (t.staffIds || []).map(id => ({ id, name: (t.staffNames && t.staffNames[id]) || `user-${id}`, avatar: (t.staffAvatars && t.staffAvatars[id]) || null }));
}

function ticketSummary(t) {
  return {
    id: t.channelId, channelId: t.channelId, number: t.number,
    ownerId: t.ownerId, ownerName: t.ownerName || null, ownerAvatar: t.ownerAvatar || null,
    type: t.type, category: t.category, panelName: t.panelName || null,
    status: t.status, closeRequest: t.closeRequest || null,
    createdAt: t.createdAt, closedAt: t.closedAt,
    durationMs: stats.durationOf(t),
    totalMessages: t.totalMessages || 0,
    staffMessageCount: t.staffMessageCount || 0,
    staff: staffList(t),
    transcript: Boolean(t.transcript && t.transcript.generated),
    firstResponseAt: t.firstResponseAt || null,
    firstResponderId: t.firstResponderId || null,
    firstResponderName: t.firstResponderName || null,
    staffIds: Array.isArray(t.staffIds) ? t.staffIds.slice() : [],
  };
}

/**
 * Filter tickets by query params. Supports: status, category, staff, search, plus date filtering
 * via explicit from/to (YYYY-MM-DD) or, when provided, `range` (resolved by caller's helper).
 */
function filterTickets(tickets, query, resolveRangeFn) {
  let out = [...tickets];
  const status = String(query.status || '').trim().toLowerCase();
  if (status && status !== 'all') out = out.filter(t => t.status === status);

  const category = String(query.category || '').trim().toLowerCase();
  if (category && category !== 'all') {
    out = out.filter(t => t.type === category || (t.category || '').toLowerCase() === category);
  }

  const staff = String(query.staff || '').trim();
  if (staff) {
    const q = staff.toLowerCase();
    out = out.filter(t =>
      (t.staffIds || []).includes(staff) ||
      t.firstResponderId === staff ||
      t.closedBy === staff ||
      staffList(t).some(s => s.name.toLowerCase().includes(q))
    );
  }

  const creator = String(query.creator || '').trim();
  if (creator) {
    const q = creator.toLowerCase();
    out = out.filter(t =>
      t.ownerId === creator ||
      (t.ownerName && t.ownerName.toLowerCase().includes(q))
    );
  }

  const closer = String(query.closer || '').trim();
  if (closer) {
    const q = closer.toLowerCase();
    out = out.filter(t =>
      t.closedBy === closer ||
      (t.closedByName && t.closedByName.toLowerCase().includes(q))
    );
  }

  const search = String(query.search || '').trim();
  if (search) {
    const q = search.toLowerCase();
    const asNumber = /^\d+$/.test(q.replace(/^#/, '')) ? Number.parseInt(q.replace(/^#/, ''), 10) : null;
    out = out.filter(t =>
      (asNumber != null && t.number === asNumber) ||
      (t.ownerId && t.ownerId.includes(q)) ||
      (t.ownerName && t.ownerName.toLowerCase().includes(q)) ||
      (t.channelId && t.channelId.includes(q)) ||
      (t.panelName && t.panelName.toLowerCase().includes(q)) ||
      staffList(t).some(s => s.id.includes(q) || s.name.toLowerCase().includes(q))
    );
  }

  const fromQ = String(query.from || '').trim();
  const toQ = String(query.to || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(fromQ) || /^\d{4}-\d{2}-\d{2}$/.test(toQ)) {
    const fromMs = /^\d{4}-\d{2}-\d{2}$/.test(fromQ) ? new Date(`${fromQ}T00:00:00Z`).getTime() : null;
    const toMs = /^\d{4}-\d{2}-\d{2}$/.test(toQ) ? new Date(`${toQ}T00:00:00Z`).getTime() + 86400000 : null;
    out = out.filter(t => {
      if (!t.createdAt) return false;
      const ts = new Date(t.createdAt).getTime();
      if (fromMs != null && ts < fromMs) return false;
      if (toMs != null && ts >= toMs) return false;
      return true;
    });
  } else if (query.range && typeof resolveRangeFn === 'function') {
    const range = resolveRangeFn(query);
    out = out.filter(t => stats.createdInRange(t, range.fromMs, range.toMs));
  }
  return out;
}

module.exports = { staffList, ticketSummary, filterTickets };
