'use strict';
/** routes/staffTracker.js — GET /api/staff-tracker?range=…
 *  Full per-staff activity table computed from the recorded ticket data.
 *
 *  Definitions (exactly the ones requested):
 *  - Participated: unique tickets the staff member took part in (had a recorded staff message,
 *    or was added as staff / is recorded as a participant), regardless of solo or shared.
 *  - Solo: participated in a ticket where exactly ONE staff member participated.
 *  - Shared: participated in a ticket where TWO OR MORE staff members participated (counted for each).
 *  - Messages: staff member's own messages inside tickets. Customers and bots are never counted
 *    (the message tracker records staff authors only and Discord MESSAGE_CREATE is counted once).
 *  - Openers: tickets actually opened by the staff member (ticket owner), resolved against the
 *    staff roster of the period plus the live guild cache when available.
 *  - Participated = Solo + Shared. Usernames are display-only; identity is the Discord user ID.
 *  - When a ticket predates analytics or only partially recorded staff data, gaps are unavoidable
 *    and are reported in `notes` — nothing is estimated. */
const express = require('express');
const { PermissionFlagsBits } = require('discord.js');
const tsource = require('../lib/ticketSource');
const scope = require('../lib/guildScope');
const stats = require('../lib/stats');
const store = require('../../src/store');
const { asyncHandler, rangeFromQuery } = require('../lib/http');
const { requireManagement } = require('../lib/managementAuth');

module.exports = function staffTrackerRouter(ctx = {}) {
  const router = express.Router();
  router.use(requireManagement());

  router.get('/', asyncHandler(async (req, res) => {
    const range = rangeFromQuery(req);
    const tickets = scope.requestTickets(req, await tsource.listTickets());
    const inRange = tickets.filter(t => stats.createdInRange(t, range.fromMs, range.toMs));

    const staff = new Map();
    const ensure = (id, name, avatar) => {
      if (!staff.has(id)) staff.set(id, { id, name: name || `user-${id}`, avatar: avatar || null, participated: 0, solo: 0, shared: 0, messages: 0, openers: 0 });
      const s = staff.get(id);
      if (name) s.name = name;
      if (avatar) s.avatar = avatar;
      return s;
    };

    // Pass 1: participation, solo/shared, messages, unique opener stats.
    const uniqueOpeners = new Set();
    for (const t of inRange) {
      const participants = new Set([
        ...(Array.isArray(t.staffIds) ? t.staffIds : []),
        ...Object.keys(t.messagesByStaff || {}),
      ].filter(Boolean));
      const participantCount = participants.size;
      for (const id of participants) {
        const s = ensure(id, t.staffNames && t.staffNames[id], t.staffAvatars && t.staffAvatars[id]);
        s.participated += 1;
        if (participantCount === 1) s.solo += 1; else s.shared += 1;
      }
      for (const [id, count] of Object.entries(t.messagesByStaff || {})) {
        const n = Number(count);
        if (!Number.isFinite(n) || n <= 0) continue;
        ensure(id, t.staffNames && t.staffNames[id], t.staffAvatars && t.staffAvatars[id]).messages += n;
      }
      if (t.ownerId) uniqueOpeners.add(t.ownerId);
    }

    // Pass 2: openers — tickets opened BY a staff member. Staff = anyone who qualifies as a
    // participant in this period, or is found in the live guild cache with Manage Channels /
    // the configured staff (or high-staff) role. Cache misses are inconclusive, not assumed.
    const guildConfigCache = new Map();
    const guildIds = [...new Set(inRange.map(t => t.guildId).filter(Boolean))];
    for (const gid of guildIds) {
      try { const cfg = await store.getGuild(gid); guildConfigCache.set(gid, cfg || null); } catch { guildConfigCache.set(gid, null); }
    }
    const isCachedStaff = (guildId, userId) => {
      try {
        const client = ctx.client;
        if (!client || typeof client.isReady !== 'function' || !client.isReady()) return false;
        const guildCache = client.guilds && client.guilds.cache;
        const guild = guildCache && typeof guildCache.get === 'function' ? guildCache.get(guildId) : null;
        const member = guild && memberOf(guild, userId);
        if (!member) return false;
        if (member.permissions && typeof member.permissions.has === 'function' && member.permissions.has(PermissionFlagsBits.ManageChannels)) return true;
        const cfg = guildConfigCache.get(guildId);
        if (!cfg) return false;
        const ids = new Set([cfg.staffRoleId, ...(Array.isArray(cfg.highStaffRoleIds) ? cfg.highStaffRoleIds : (cfg.highStaffRoleId ? [cfg.highStaffRoleId] : []))].filter(Boolean));
        return Boolean(member.roles && member.roles.cache && typeof member.roles.cache.some === 'function' && member.roles.cache.some(r => ids.has(r.id)));
      } catch { return false; }
    };

    let staffOpeners = 0;
    for (const t of inRange) {
      if (!t.ownerId) continue;
      if (staff.has(t.ownerId)) { staff.get(t.ownerId).openers += 1; staffOpeners += 1; continue; }
      if (isCachedStaff(t.guildId, t.ownerId)) {
        ensure(t.ownerId, t.ownerName, t.ownerAvatar).openers += 1;
        staffOpeners += 1;
      }
    }

    const list = [...staff.values()].sort((a, b) => b.participated - a.participated || b.messages - a.messages || String(a.name).localeCompare(String(b.name)));
    const staffMessages = list.reduce((acc, s) => acc + s.messages, 0);
    const totals = {
      tickets: inRange.length,
      uniqueOpeners: uniqueOpeners.size,
      staffMessages,
      staffTracked: list.length,
      staffOpeners,
    };
    res.json({
      range: { preset: range.preset, from: range.fromISO || null, to: range.toISO || null, label: range.label },
      staff: list,
      totals,
      notes: [
        'Computed from tickets recorded by this bot. Solo = exactly one staff participant; Shared = two or more (counted for each participant).',
        'Messages count staff authors only — customers and bots are excluded, and only message creates are counted (edits are never double-counted).',
        'Openers detect staff among ticket openers via this period’s staff roster plus the live guild cache (Manage Channels or the configured staff role). Tickets opened by staff who neither participated in any tracked ticket nor are cached as staff cannot be identified — shown as 0 rather than estimated.',
        'Tickets recorded before analytics tracking was enabled may be missing staff participation data; nothing is estimated to fill the gaps.',
      ],
    });
  }));

  return router;
};

/** Best-effort cached member lookup (never fetches from Discord). */
function memberOf(guild, userId) {
  try {
    const members = guild.members;
    const cached = members && members.cache;
    if (cached && typeof cached.get === 'function') return cached.get(userId) || null;
  } catch { /* fall through */ }
  return null;
}
