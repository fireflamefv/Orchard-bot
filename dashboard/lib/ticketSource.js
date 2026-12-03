'use strict';
/**
 * dashboard/lib/ticketSource.js — single read/normalisation layer over data/tickets.json.
 * The tickets object is keyed by channelId; this module produces a consistent array shape
 * for the whole dashboard and guarantees analytics fields exist (with defaults) on read.
 */
const store = require('../../src/store');

const TICKET_CATEGORIES = [
  { id: 'support', name: 'Support', emoji: '🎫' },
  { id: 'report', name: 'Report', emoji: '🆘' },
  { id: 'billing', name: 'Billing', emoji: '💵' },
  { id: 'miscellaneous', name: 'Miscellaneous', emoji: '❓' },
  { id: 'bug_report', name: 'Bug Report', emoji: '🐛' },
];

function categoryOf(type) {
  return TICKET_CATEGORIES.find(c => c.id === type) || { id: String(type || 'unknown'), name: String(type || 'Unknown'), emoji: '🎫' };
}

/** Fill analytics defaults on a raw record; keeps every original field untouched. */
function normalizeTicket(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const type = raw.type || 'miscellaneous';
  const cat = categoryOf(type);
  const createdAt = raw.createdAt || null;
  return {
    ...raw,
    channelId: raw.channelId || null,
    guildId: raw.guildId || null,
    ownerId: raw.ownerId || null,
    ownerName: raw.ownerName || null,
    ownerAvatar: raw.ownerAvatar || null,
    number: Number.isInteger(raw.number) ? raw.number : null,
    type,
    category: cat.name,
    categoryEmoji: cat.emoji,
    status: raw.status === 'closed' ? 'closed' : (raw.closeRequest ? 'requested_close' : 'open'),
    closeRequest: raw.closeRequest || null,
    createdAt,
    closedAt: raw.closedAt || null,
    closedBy: raw.closedBy || null,
    closedByName: raw.closedByName || null,
    firstResponseAt: raw.firstResponseAt || null,
    firstResponderId: raw.firstResponderId || null,
    firstResponderName: raw.firstResponderName || null,
    totalMessages: Number.isFinite(raw.totalMessages) ? raw.totalMessages : 0,
    staffMessageCount: Number.isFinite(raw.staffMessageCount) ? raw.staffMessageCount : 0,
    messagesByStaff: raw.messagesByStaff && typeof raw.messagesByStaff === 'object' ? raw.messagesByStaff : {},
    staffIds: Array.isArray(raw.staffIds) ? raw.staffIds : [],
    staffNames: raw.staffNames && typeof raw.staffNames === 'object' ? raw.staffNames : {},
    staffAvatars: raw.staffAvatars && typeof raw.staffAvatars === 'object' ? raw.staffAvatars : {},
    memberIds: Array.isArray(raw.memberIds) ? raw.memberIds : [],
    lastActiveAt: raw.lastActiveAt || raw.closedAt || createdAt,
    lastMessageAuthorId: raw.lastMessageAuthorId || null,
    lastMessageAt: raw.lastMessageAt || null,
    transcript: raw.transcript && typeof raw.transcript === 'object' ? raw.transcript : null,
    analyticsV: Number.isInteger(raw.analyticsV) ? raw.analyticsV : 1,
  };
}

/** All tickets as normalised array (sorted by number). */
async function listTickets() {
  const data = await store.readData();
  const tickets = data && data.tickets ? Object.values(data.tickets) : [];
  return tickets.map(normalizeTicket).sort((a, b) => (a.number || 0) - (b.number || 0));
}

/** Read one normalised ticket. */
async function getTicketNormalized(channelId) {
  const data = await store.readData();
  const raw = data && data.tickets ? data.tickets[channelId] : null;
  return raw ? normalizeTicket(raw) : null;
}

/**
 * Mutate a ticket by channel id. `mutator` receives the normalised record; return the next
 * state (or mutate in place). Persists via the shared write queue in src/store.js.
 */
async function mutateTicket(channelId, mutator) {
  let result = null;
  await store.updateTicket(channelId, raw => {
    const normalized = normalizeTicket(raw);
    const next = mutator(normalized) || normalized;
    result = next;
    return next;
  });
  return result ? normalizeTicket(result) : null;
}

/**
 * One-time, idempotent migration: adds analytics defaults to every ticket record missing them.
 * Never deletes data. Safe to run on every boot.
 */
async function migrateTicketAnalytics() {
  const result = await store.updateData(data => {
    if (!data.tickets || typeof data.tickets !== 'object') return data;
    let touched = 0;
    for (const key of Object.keys(data.tickets)) {
      const before = data.tickets[key];
      const after = normalizeTicket(before);
      if (JSON.stringify(after) !== JSON.stringify(before)) { data.tickets[key] = after; touched += 1; }
    }
    if (touched) console.log(`[migration] normalised ${touched} ticket record(s) for analytics`);
    return data;
  });
  return result;
}

module.exports = {
  TICKET_CATEGORIES,
  categoryOf,
  normalizeTicket,
  listTickets,
  getTicketNormalized,
  mutateTicket,
  migrateTicketAnalytics,
};
