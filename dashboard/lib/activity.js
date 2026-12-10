'use strict';
/**
 * dashboard/lib/activity.js — append-only activity log (data/ticket-activity.json) with dedupe.
 * ActivityEvent: { id, type, action, ticketNumber, ticketId, actorId, actorName,
 *                  targetId, targetName, category, details, at (ISO), key }
 */
const crypto = require('crypto');
const paths = require('./paths');
const { getStore } = require('./safe-json');

const ACTIVITY_DEFAULT = () => ({ version: 1, events: [] });
const DEDUPE_WINDOW_MS = 5000;

function activity() {
  return getStore(paths.activityFile(), ACTIVITY_DEFAULT());
}

function migrateActivityData() {
  const s = activity();
  const data = s.readSync();
  let changed = false;
  if (!Number.isInteger(data.version)) { data.version = 1; changed = true; }
  if (!Array.isArray(data.events)) { data.events = []; changed = true; }
  if (changed) s.writeSync(data);
  return data;
}

const KNOWN_TYPES = new Set([
  'ticket_opened', 'ticket_closed', 'ticket_reopened',
  'close_request_submitted', 'close_request_accepted', 'close_request_denied',
  'staff_added', 'staff_removed', 'member_added', 'member_removed',
  'ticket_transcript_generated', 'ticket_transcript_failed',
  'ticket_panel_created', 'ticket_settings_changed', 'faq_settings_changed',
  'application_panel_created', 'applications_settings_changed', 'application_reviewed',
  'afk_cleared', 'staff_profile_note_added', 'staff_profile_note_updated', 'staff_profile_note_removed',
  'management_account_updated', 'management_account_disabled',
  'ticket_cooldowns_updated', 'ticket_cooldown_cleared',
  'weekly_report_settings_changed', 'weekly_report_manual',
  'break_glass_signin',
]);

const ACTION_LABELS = {
  ticket_opened: 'Ticket opened',
  ticket_closed: 'Ticket closed',
  ticket_reopened: 'Ticket reopened',
  close_request_submitted: 'Close request submitted',
  close_request_accepted: 'Close request accepted',
  close_request_denied: 'Close request denied',
  staff_added: 'Staff member added to ticket',
  staff_removed: 'Staff member removed from ticket',
  member_added: 'Member added to ticket',
  member_removed: 'Member removed from ticket',
  ticket_transcript_generated: 'Ticket transcript generated',
  ticket_transcript_failed: 'Ticket transcript failed',
  ticket_panel_created: 'Ticket panel created',
  ticket_settings_changed: 'Ticket settings changed',
  faq_settings_changed: 'FAQ settings changed',
  application_panel_created: 'Application panel created',
  applications_settings_changed: 'Application settings changed',
  application_reviewed: 'Application reviewed',
  afk_cleared: 'AFK status cleared',
  staff_profile_note_added: 'Management note added',
  staff_profile_note_updated: 'Management note edited',
  staff_profile_note_removed: 'Management note deleted',
  management_account_updated: 'Management account created or updated',
  management_account_disabled: 'Management account disabled',
  ticket_cooldowns_updated: 'Ticket cooldown settings changed',
  ticket_cooldown_cleared: 'Ticket cooldown cleared',
  weekly_report_settings_changed: 'Weekly report settings changed',
  weekly_report_manual: 'Weekly report sent manually',
  break_glass_signin: 'Developer access code sign-in',
};

function prettyType(type) { return ACTION_LABELS[type] || type; }

function fingerprint(type, ticketId, actorId, targetId, details) {
  const bucket = Math.floor(Date.now() / DEDUPE_WINDOW_MS);
  return crypto.createHash('sha1').update([type, ticketId || '-', actorId || '-', targetId || '-', details || '-', bucket].join('|')).digest('hex');
}

/**
 * Append an activity event (deduplicated). Never throws into ticket flows — callers also wrap.
 * Returns the created event, or null when it was a duplicate.
 */
async function logActivity(type, { actorId = null, actorName = null, ticket = null, guildId = null, applicationId = null, targetId = null, targetName = null, category = null, details = null, dedupe = true } = {}) {
  try {
    if (!KNOWN_TYPES.has(type)) console.warn(`[activity] unknown event type: ${type}`);
    const ticketId = ticket ? String(ticket.channelId || '') : null;
    const ticketNumber = ticket && Number.isInteger(ticket.number) ? ticket.number : null;
    const key = dedupe ? fingerprint(type, ticketId, actorId, targetId, details) : crypto.randomBytes(20).toString('hex');
    migrateActivityData();
    const data = activity().readSync();
    if (data.events.slice(-200).some(e => e.key === key)) return null;
    const event = {
      id: crypto.randomBytes(8).toString('hex'),
      type, action: prettyType(type),
      ticketNumber, ticketId, guildId: ticket?.guildId || guildId || null,
      applicationId: applicationId ? String(applicationId) : null,
      actorId: actorId || null, actorName: actorName || null,
      targetId: targetId || null, targetName: targetName || null,
      category: category || (ticket ? ticket.category || null : null),
      details: details || null,
      at: new Date().toISOString(),
      key,
    };
    await activity().update(d => {
      if (!Array.isArray(d.events)) d.events = [];
      if (d.events.slice(-200).some(e => e.key === key)) return d;
      d.events.push(event);
      return d;
    });
    return event;
  } catch (err) {
    console.error('[activity] failed to log event:', err.message);
    return null;
  }
}

function readActivity() {
  return migrateActivityData().events;
}

module.exports = { logActivity, readActivity, migrateActivityData, prettyType, KNOWN_TYPES };
