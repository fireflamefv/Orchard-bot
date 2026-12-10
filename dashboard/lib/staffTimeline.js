'use strict';
/**
 * Staff activity timeline — one merged, paginated view of what a staff member actually did.
 *
 * Sources: the existing activity log (ticket, application and management events) and the AFK
 * history. Nothing is synthesised: an item appears only because a recorded event exists, and the
 * event's own timestamp, ticket number and actor are used as-is.
 */
const activity = require('./activity');
const afk = require('../../src/afk');

const PAGE_SIZE_DEFAULT = 25;
const PAGE_SIZE_MAX = 100;

const TICKET_TYPES = new Set([
  'ticket_opened', 'ticket_closed', 'ticket_reopened',
  'close_request_submitted', 'close_request_accepted', 'close_request_denied',
  'staff_added', 'staff_removed', 'member_added', 'member_removed',
  'ticket_transcript_generated', 'ticket_transcript_failed', 'ticket_panel_created',
  'ticket_settings_changed',
]);

const APPLICATION_TYPES = new Set(['application_reviewed', 'application_panel_created', 'applications_settings_changed']);

const MANAGEMENT_TYPES = new Set([
  'ticket_cooldowns_updated', 'ticket_cooldown_cleared',
  'weekly_report_settings_changed', 'weekly_report_manual',
  'management_account_updated', 'management_account_disabled', 'break_glass_signin',
  'staff_profile_note_added', 'staff_profile_note_updated', 'staff_profile_note_removed',
]);

const AFK_LABELS = {
  afk: 'Went AFK',
  reason_updated: 'Updated AFK reason',
  returned: 'Returned from AFK',
  cleared: 'AFK cleared by management',
  left: 'Left the server while AFK',
  nickname_failed: 'AFK nickname could not be set',
  nickname_restore_failed: 'Nickname could not be restored',
  nickname_restore_skipped: 'Nickname left as changed by someone else',
};

const RANGE_LABELS = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days', all: 'All time' };

function categoryOf(type) {
  if (TICKET_TYPES.has(type)) return 'tickets';
  if (APPLICATION_TYPES.has(type)) return 'applications';
  if (MANAGEMENT_TYPES.has(type)) return 'management';
  return 'management';
}

function rangeStart(range, timezone) {
  const now = new Date();
  if (range === 'all') return null;
  if (range === 'today') {
    // Midnight in the dashboard timezone, so "today" matches the rest of the dashboard.
    try {
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
      const midnightUtc = Date.parse(`${parts}T00:00:00.000Z`);
      const offset = new Intl.DateTimeFormat('en-US', { timeZone: timezone || 'UTC', timeZoneName: 'shortOffset' })
        .formatToParts(now).find(p => p.type === 'timeZoneName')?.value || 'GMT';
      const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(offset);
      const shift = match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] || 0)) : 0;
      return midnightUtc - shift * 60000;
    } catch {
      return Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
    }
  }
  const days = range === '7d' ? 7 : 30;
  return Date.now() - days * 86400000;
}

function ticketLabel(event) {
  if (event.ticketNumber != null) return ` · Ticket #${event.ticketNumber}`;
  if (event.ticketId) return ' · Ticket';
  return '';
}

function fromActivity(event) {
  const type = String(event.type || '');
  if (type.startsWith('afk_')) return null;
  const category = categoryOf(type);
  return {
    id: `act-${event.id}`,
    at: event.at || null,
    category,
    type,
    title: event.action || type,
    description: event.details || null,
    ticketId: event.ticketId || null,
    ticketNumber: event.ticketNumber == null ? null : event.ticketNumber,
    applicationId: event.applicationId || null,
    actor: event.actorId ? { id: event.actorId, name: event.actorName || null } : null,
    context: ticketLabel(event).trim() || null,
  };
}

function fromAfk(entry) {
  const title = AFK_LABELS[entry.action] || 'AFK update';
  const parts = [];
  if (entry.reason) parts.push(`Reason: ${entry.reason}`);
  if (entry.durationMs != null) parts.push(`After ${formatDuration(entry.durationMs)}`);
  if (entry.by?.name) parts.push(`By ${entry.by.name}`);
  if (entry.detail) parts.push(entry.detail);
  return {
    id: `afk-${entry.id || `${entry.action}-${entry.at}`}`,
    at: entry.at || null,
    category: 'afk',
    type: `afk_${entry.action}`,
    title,
    description: parts.length ? parts.join(' · ') : null,
    ticketId: null,
    ticketNumber: null,
    applicationId: null,
    actor: entry.by ? { id: entry.by.id || null, name: entry.by.name || null } : { id: entry.userId, name: entry.username || null },
    context: null,
  };
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m`;
  return `${totalSeconds}s`;
}

/**
 * @param {{guildId: string, staffId: string, category?: string, range?: string, page?: number,
 *          pageSize?: number, timezone?: string}} options
 */
function timeline({ guildId, staffId, category = 'all', range = 'all', page = 1, pageSize = PAGE_SIZE_DEFAULT, timezone = 'UTC' }) {
  const categoryFilter = ['tickets', 'afk', 'applications', 'management'].includes(category) ? category : 'all';
  const rangeFilter = Object.keys(RANGE_LABELS).includes(range) ? range : 'all';
  const since = rangeStart(rangeFilter, timezone);

  const events = activity.readActivity()
    .filter(event => event && event.guildId === guildId)
    .filter(event => event.actorId === staffId || event.targetId === staffId)
    .map(fromActivity)
    .filter(Boolean);

  const afkItems = afk.historyFor(guildId, staffId, 500).map(fromAfk);

  const inRange = [...events, ...afkItems]
    .filter(item => item.at && Number.isFinite(Date.parse(item.at)))
    .filter(item => (since == null ? true : Date.parse(item.at) >= since));

  // Counts describe the range, so the filter buttons can show totals while a filter is active.
  const counts = { all: inRange.length, tickets: 0, afk: 0, applications: 0, management: 0 };
  for (const item of inRange) if (counts[item.category] != null) counts[item.category] += 1;

  const all = inRange
    .filter(item => (categoryFilter === 'all' ? true : item.category === categoryFilter))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  const size = Math.min(PAGE_SIZE_MAX, Math.max(1, Number(pageSize) || PAGE_SIZE_DEFAULT));
  const pages = Math.max(1, Math.ceil(all.length / size));
  const safePage = Math.min(Math.max(1, Number(page) || 1), pages);
  const start = (safePage - 1) * size;

  return {
    category: categoryFilter,
    range: rangeFilter,
    counts,
    total: all.length,
    page: safePage,
    pageSize: size,
    pages,
    hasMore: safePage < pages,
    items: all.slice(start, start + size),
  };
}

module.exports = { timeline, categoryOf, rangeStart, formatDuration, AFK_LABELS, RANGE_LABELS, TICKET_TYPES, APPLICATION_TYPES, MANAGEMENT_TYPES };
