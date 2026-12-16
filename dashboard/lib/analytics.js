'use strict';
/**
 * dashboard/lib/analytics.js — analytics hooks for the Tiger Market ticket system.
 * Adapted to the real store (src/store.js): tickets.json is the source of truth;
 * analytics appends fields onto ticket records and logs events to ticket-activity.json.
 * Every public function is exception-safe (logs to console, never throws into ticket flows).
 */
const { PermissionFlagsBits } = require('discord.js');
const store = require('../../src/store');
const tsource = require('./ticketSource');
const activity = require('./activity');

// getGuild() reads data/tickets.json on every call — cache briefly for the hot message path.
const configCache = new Map(); // guildId -> { at, config }
const CACHE_TTL_MS = 5000;
async function guildConfig(guildId) {
  const hit = configCache.get(guildId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.config;
  let config = null;
  try { config = await store.getGuild(guildId); } catch (err) { console.error('[analytics] getGuild failed:', err.message); }
  configCache.set(guildId, { at: Date.now(), config });
  return config;
}
function clearConfigCache(guildId) { if (guildId) configCache.delete(guildId); else configCache.clear(); }

/** Staff definition mirrors the bot: ManageChannels permission OR configured staff roles. */
async function isStaffMember(member, guildId) {
  if (!member) return false;
  try {
    if (member.permissions && typeof member.permissions.has === 'function' && member.permissions.has(PermissionFlagsBits.ManageChannels)) return true;
    const config = await guildConfig(guildId);
    if (!config) return false;
    const ids = new Set([
      config.staffRoleId,
      ...(Array.isArray(config.highStaffRoleIds) ? config.highStaffRoleIds : (config.highStaffRoleId ? [config.highStaffRoleId] : [])),
    ].filter(Boolean));
    return Boolean(member.roles && member.roles.cache && typeof member.roles.cache.some === 'function' && member.roles.cache.some(r => ids.has(r.id)));
  } catch { return false; }
}

const userName = u => (u && (u.username || u.tag || u.globalName)) || (u && u.id ? `user-${u.id}` : null);
const userAvatar = u => { try { return typeof u.displayAvatarURL === 'function' ? u.displayAvatarURL({ size: 128 }) : null; } catch { return null; } };

/** Ticket opened (called after saveTicket). */
async function recordTicketOpened(ticket, user) {
  try { await tsource.mutateTicket(ticket.channelId, t => { t.lastActiveAt = new Date().toISOString(); return t; }); } catch (err) { console.error('[analytics] open touch failed:', err.message); }
  try {
    await activity.logActivity('ticket_opened', {
      actorId: user?.id, actorName: userName(user), ticket,
      details: `Category: ${ticket.category || ticket.type || 'unknown'}`,
    });
  } catch (err) { console.error('[analytics] ticket_opened log failed:', err.message); }
}

/** Ticket closed — call AFTER store.closeTicket() has persisted status/closedAt/closedBy. */
async function recordTicketClosed(closedTicket, actorId, actorName) {
  try {
    await tsource.mutateTicket(closedTicket.channelId, t => {
      if (actorId) {
        if (!t.staffIds.includes(actorId)) t.staffIds.push(actorId);
        if (actorName) t.staffNames[actorId] = actorName;
      }
      t.lastActiveAt = new Date().toISOString();
      return t;
    });
  } catch (err) { console.error('[analytics] close update failed:', err.message); }
  try {
    const durationMs = closedTicket.closedAt && closedTicket.createdAt
      ? new Date(closedTicket.closedAt) - new Date(closedTicket.createdAt) : null;
    await activity.logActivity('ticket_closed', {
      actorId, actorName,
      ticket: { ...closedTicket, category: closedTicket.category || closedTicket.type },
      details: durationMs != null ? `Duration: ${Math.round(durationMs / 60000)} min` : null,
    });
  } catch (err) { console.error('[analytics] ticket_closed log failed:', err.message); }
}

async function recordTranscriptGenerated(ticket, relPath, actorId, actorName) {
  try { await tsource.mutateTicket(ticket.channelId, t => { t.transcript = { generated: true, file: relPath, at: new Date().toISOString(), error: null }; return t; }); } catch (err) { console.error('[analytics] transcript meta failed:', err.message); }
  try { await activity.logActivity('ticket_transcript_generated', { actorId, actorName, ticket: { ...ticket, category: ticket.category || ticket.type }, details: relPath }); } catch (err) { console.error('[analytics] transcript log failed:', err.message); }
}

async function recordTranscriptFailed(ticket, error) {
  try { await tsource.mutateTicket(ticket.channelId, t => { t.transcript = { generated: false, file: null, at: new Date().toISOString(), error: String(error && error.message || error) }; return t; }); } catch (err) { console.error('[analytics] transcript fail meta failed:', err.message); }
  try { await activity.logActivity('ticket_transcript_failed', { ticket: { ...ticket, category: ticket.category || ticket.type }, details: String(error && error.message || error) }); } catch (err) { console.error('[analytics] transcript fail log failed:', err.message); }
}

async function recordCloseRequestSubmitted(ticket, user, reason) {
  try { await activity.logActivity('close_request_submitted', { actorId: user?.id, actorName: userName(user), ticket: { ...ticket, category: ticket.category || ticket.type }, details: reason ? `Reason: ${String(reason).slice(0, 200)}` : null }); } catch (err) { console.error('[analytics] close request log failed:', err.message); }
}
async function recordCloseRequestAccepted(ticket, user) {
  try { await activity.logActivity('close_request_accepted', { actorId: user?.id, actorName: userName(user), ticket: { ...ticket, category: ticket.category || ticket.type } }); } catch (err) { console.error('[analytics] accept log failed:', err.message); }
}
async function recordCloseRequestDenied(ticket, user) {
  try { await activity.logActivity('close_request_denied', { actorId: user?.id, actorName: userName(user), ticket: { ...ticket, category: ticket.category || ticket.type } }); } catch (err) { console.error('[analytics] deny log failed:', err.message); }
}

/** Member added/removed; role = 'staff' | 'member' decided from target's roles at action time. */
async function recordMemberDelta(ticket, actor, targetUser, role, action) {
  try {
    await tsource.mutateTicket(ticket.channelId, t => {
      const targetId = targetUser?.id;
      if (action === 'added') {
        if (role === 'staff') {
          if (targetId && !t.staffIds.includes(targetId)) t.staffIds.push(targetId);
          if (targetId) { t.staffNames[targetId] = userName(targetUser); const a = userAvatar(targetUser); if (a) t.staffAvatars[targetId] = a; }
        } else if (targetId && !t.memberIds.includes(targetId)) t.memberIds.push(targetId);
      } else {
        if (role === 'staff' && targetId) t.staffIds = t.staffIds.filter(id => id !== targetId);
        if (role === 'member' && targetId) t.memberIds = t.memberIds.filter(id => id !== targetId);
      }
      t.lastActiveAt = new Date().toISOString();
      return t;
    });
  } catch (err) { console.error('[analytics] member delta update failed:', err.message); }
  try { await activity.logActivity(`${role}_${action}`, { actorId: actor?.id, actorName: userName(actor), ticket: { ...ticket, category: ticket.category || ticket.type }, targetId: targetUser?.id, targetName: userName(targetUser) }); } catch (err) { console.error('[analytics] member delta log failed:', err.message); }
}

/** Per-message hook for ticket channels. Ignores bots; detects first staff response. */
async function recordTicketMessage(ticket, message, member) {
  try {
    const author = message.author;
    if (!author || author.bot) return;
    const staff = Boolean(member) && await isStaffMember(member, ticket.guildId);
    const now = new Date().toISOString();
    await tsource.mutateTicket(ticket.channelId, t => {
      t.totalMessages = (t.totalMessages || 0) + 1;
      t.lastActiveAt = now;
        if (staff) {
          t.staffMessageCount = (t.staffMessageCount || 0) + 1;
          t.messagesByStaff[author.id] = (t.messagesByStaff[author.id] || 0) + 1;
          // Timestamped metadata for date-range comparisons; no message content is retained.
          if (message.id && typeof message.id === 'string') {
            if (t.staffMessageEvents == null) t.staffMessageEvents = [];
            if (Array.isArray(t.staffMessageEvents) && !t.staffMessageEvents.some(event => event && event.id === message.id)) t.staffMessageEvents.push({ id: message.id, userId: author.id, at: now });
          }
          if (!t.staffIds.includes(author.id)) t.staffIds.push(author.id);
          t.staffNames[author.id] = author.username;
          const av = userAvatar(author); if (av) t.staffAvatars[author.id] = av;
          if (!t.firstResponseAt && author.id !== t.ownerId) {
            t.firstResponseAt = now;
            t.firstResponderId = author.id;
            t.firstResponderName = author.username;
          }
        }
        t.lastMessageAuthorId = author.id;
        t.lastMessageAt = now;
      return t;
    });
  } catch (err) { console.error('[analytics] message tracking failed:', err.message); }
}

async function recordPanelCreated(channel, user) {
  try { await activity.logActivity('ticket_panel_created', { guildId: channel?.guildId || null, actorId: user?.id, actorName: userName(user), details: `Panel posted in #${channel?.name || 'unknown'}` }); } catch (err) { console.error('[analytics] panel log failed:', err.message); }
}
async function recordTicketSettingsChanged(user, details) {
  try { await activity.logActivity('ticket_settings_changed', { actorId: user?.id, actorName: userName(user), details }); } catch (err) { console.error('[analytics] settings log failed:', err.message); }
}
async function recordApplicationPanelCreated(channel, user) {
  try { await activity.logActivity('application_panel_created', { guildId: channel?.guildId || null, actorId: user?.id, actorName: userName(user), details: `Application panel posted in #${channel?.name || 'unknown'}` }); } catch (err) { console.error('[analytics] application panel log failed:', err.message); }
}
async function recordApplicationReviewed(application, form, accepted, reviewer, via) {
  try {
    await activity.logActivity('application_reviewed', {
      guildId: application.guildId || null,
      applicationId: application.id || null,
      actorId: reviewer?.id || null,
      actorName: reviewer?.name || null,
      targetId: application.userId || null,
      targetName: application.username || null,
      category: 'Applications',
      details: `${form.name} application ${accepted ? 'accepted' : 'denied'} for ${application.username || application.userId}${via === 'dashboard' ? ' (dashboard)' : ''}`,
      dedupe: false,
    });
  } catch (err) { console.error('[analytics] application review log failed:', err.message); }
}

async function recordApplicationsSettingsChanged(user, details) {
  try { await activity.logActivity('applications_settings_changed', { actorId: user?.id, actorName: userName(user), details }); } catch (err) { console.error('[analytics] applications log failed:', err.message); }
}

module.exports = { isStaffMember, clearConfigCache, recordTicketOpened, recordTicketClosed, recordTranscriptGenerated, recordTranscriptFailed, recordCloseRequestSubmitted, recordCloseRequestAccepted, recordCloseRequestDenied, recordMemberDelta, recordTicketMessage, recordPanelCreated, recordApplicationPanelCreated, recordApplicationsSettingsChanged, recordApplicationReviewed };
