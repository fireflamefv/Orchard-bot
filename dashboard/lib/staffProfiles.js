'use strict';
// Only use individually attributable events for first/last activity. Ticket-level
// lastActiveAt is deliberately not credited to every participant.
const { monthKey } = require('./tz');
const stats = require('./stats');
const { PermissionFlagsBits } = require('discord.js');
function timestamp(value) { const t = Date.parse(value || ''); return Number.isFinite(t) ? t : null; }
function participants(t) {
  return new Set([...(Array.isArray(t.staffIds) ? t.staffIds : []), ...Object.keys(t.messagesByStaff && typeof t.messagesByStaff === 'object' ? t.messagesByStaff : {})].filter(Boolean));
}
function profile(tickets, events, guildId, id, timezone) {
  const own = tickets.filter(t => t && t.guildId === guildId);
  const related = own.filter(t => participants(t).has(id) || t.firstResponderId === id || t.closedBy === id);
  if (!related.some(t => participants(t).has(id) || t.firstResponderId === id)) return null;
  const p = { id, username: null, avatar: null, firstRecordedAt: null, lastActivityAt: null, participated: 0, handled: 0, closed: 0, solo: 0, messages: null, avgFirstResponseMs: null, avgHandlingMs: null, currentStaffRoles: null, history: [] };
  const times = [], responses = [], durations = [], months = new Map(); let hasMessages = false, messages = 0;
  for (const t of related) {
    const ids = participants(t), joined = ids.has(id), closed = t.closedBy === id;
    if (joined) { p.participated++; if (ids.size === 1) p.solo++; }
    p.handled++; if (closed) p.closed++;
    if (t.staffNames?.[id]) p.username = t.staffNames[id];
    else if (t.firstResponderId === id && t.firstResponderName) p.username = t.firstResponderName;
    else if (closed && t.closedByName) p.username = t.closedByName;
    if (t.staffAvatars?.[id]) p.avatar = t.staffAvatars[id];
    if (t.messagesByStaff && typeof t.messagesByStaff === 'object' && !Array.isArray(t.messagesByStaff)) {
      hasMessages = true; const count = t.messagesByStaff[id]; if (Number.isFinite(count) && count > 0) messages += count;
    }
    if (t.firstResponderId === id) { const start = timestamp(t.createdAt), end = timestamp(t.firstResponseAt); if (start != null && end != null && end >= start) responses.push(end - start); const n = timestamp(t.firstResponseAt); if (n != null) times.push(n); }
    if (closed) { const start = timestamp(t.createdAt), end = timestamp(t.closedAt); if (start != null && end != null && end >= start) durations.push(end - start); const n = timestamp(t.closedAt); if (n != null) times.push(n); }
    if (t.lastMessageAuthorId === id) { const n = timestamp(t.lastMessageAt); if (n != null) times.push(n); }
    const created = timestamp(t.createdAt);
    if (created != null) {
      const key = monthKey(new Date(created), timezone);
      if (!months.has(key)) months.set(key, { month: key, participated: 0, handled: 0, closed: 0 });
      const row = months.get(key); row.handled++; if (joined) row.participated++; if (closed) row.closed++;
    }
  }
  const ticketIds = new Set(related.map(t => t.channelId).filter(Boolean));
  for (const event of events) if (event.actorId === id && event.ticketId && ticketIds.has(event.ticketId)) { const n = timestamp(event.at); if (n != null) times.push(n); }
  if (times.length) { p.firstRecordedAt = new Date(times.reduce((a, b) => Math.min(a, b))).toISOString(); p.lastActivityAt = new Date(times.reduce((a, b) => Math.max(a, b))).toISOString(); }
  p.messages = hasMessages ? messages : null;
  p.avgFirstResponseMs = stats.avg(responses); p.avgHandlingMs = stats.avg(durations);
  p.history = [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
  return p;
}
async function addLiveIdentity(profile, client, guildId, config) {
  try {
    if (!client || typeof client.isReady !== 'function' || !client.isReady()) return profile;
    const guild = client.guilds?.cache?.get(guildId); if (!guild) return profile;
    let member = guild.members?.cache?.get(profile.id);
    if ((!member || member.partial) && typeof guild.members?.fetch === 'function') {
      let timer; try { member = await Promise.race([guild.members.fetch(profile.id).catch(() => null), new Promise(resolve => { timer = setTimeout(() => resolve(null), 2500); })]); } finally { clearTimeout(timer); }
    }
    if (!member || member.partial) return profile;
    if (member.user?.username) profile.username = member.user.username;
    try { const avatar = member.user?.displayAvatarURL?.({ extension: 'png', size: 128 }); if (avatar) profile.avatar = avatar; } catch { /* the avatar is cosmetic; keep whatever is stored */ }
    const configured = new Set([config?.staffRoleId, ...(Array.isArray(config?.highStaffRoleIds) ? config.highStaffRoleIds : []), config?.highStaffRoleId].filter(Boolean));
    if (member.roles?.cache && typeof member.roles.cache.values === 'function') {
      profile.currentStaffRoles = [...member.roles.cache.values()].filter(r => configured.has(r.id) || (r.permissions && typeof r.permissions.has === 'function' && r.permissions.has(PermissionFlagsBits.ManageChannels))).map(r => ({ id: r.id, name: r.name || r.id }));
    }
  } catch { /* Missing Discord state is No data, not a fabricated role list. */ }
  return profile;
}
module.exports = { profile, addLiveIdentity };
