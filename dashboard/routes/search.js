'use strict';
/**
 * routes/search.js — global dashboard search.
 *
 * One management-only endpoint that searches the signed-in server's tickets, staff, applications
 * and dashboard pages. Everything is filtered server-side: the store is read once, results are
 * capped per group, and private notes are never part of the index.
 */
const express = require('express');
const store = require('../../src/store');
const afk = require('../../src/afk');
const { requireManagement } = require('../lib/managementAuth');
const { resolveGuildId } = require('../lib/panelResync');
const { asyncHandler } = require('../lib/http');

const GROUP_LIMIT = 6;
const QUERY_MAX = 80;
const CACHE_MS = 2000;

const PAGES = [
  { id: 'dashboard', label: 'Overview', keywords: ['home', 'dashboard', 'overview', 'summary'] },
  { id: 'analytics', label: 'Analytics', keywords: ['stats', 'statistics', 'charts', 'volume'] },
  { id: 'staff-comparisons', label: 'Staff Comparisons', keywords: ['compare', 'staff', 'team'] },
  { id: 'ticket-heatmap', label: 'Ticket Activity Heatmap', keywords: ['heatmap', 'activity', 'calendar'] },
  { id: 'weekly-reports', label: 'Weekly Reports', keywords: ['reports', 'weekly', 'schedule'] },
  { id: 'ticket-settings', label: 'Tickets → Configuration', keywords: ['ticket settings', 'blacklist', 'staff role', 'category'] },
  { id: 'panel', label: 'Tickets → Ticket Panels', keywords: ['panel', 'ticket types', 'forms', 'questions'] },
  { id: 'history', label: 'Tickets → Ticket Management', keywords: ['tickets', 'queue', 'search', 'closed', 'open'] },
  { id: 'staff-tracker', label: 'Tickets → Staff Tracker', keywords: ['staff', 'tracker', 'activity'] },
  { id: 'cooldowns', label: 'Tickets → Cooldowns', keywords: ['cooldown', 'rate limit'] },
  { id: 'staff-profiles', label: 'Staff Management → Staff Profiles', keywords: ['staff', 'profile', 'notes'] },
  { id: 'staff-afk', label: 'Staff Management → Staff AFK', keywords: ['afk', 'away', 'status', 'nickname'] },
  { id: 'applications', label: 'Applications → Configuration', keywords: ['application', 'apply', 'review', 'role'] },
  { id: 'app-panels', label: 'Applications → Application Panels', keywords: ['application panel', 'apply', 'picker'] },
  { id: 'submissions', label: 'Applications → Submissions', keywords: ['applications', 'submissions', 'review', 'accept', 'deny'] },
  { id: 'autoresponder', label: 'System → Autoresponder', keywords: ['auto responder', 'autoresponder', 'trigger'] },
  { id: 'embed-builder', label: 'System → Embed Builder', keywords: ['embed', 'template', 'send'] },
  { id: 'categories', label: 'System → Categories', keywords: ['categories', 'cohort'] },
  { id: 'logs', label: 'System → Activity Logs', keywords: ['logs', 'activity', 'audit'] },
  { id: 'exports', label: 'System → Exports', keywords: ['export', 'csv', 'json', 'download'] },
  { id: 'settings', label: 'System → Settings', keywords: ['settings', 'theme', 'timezone', 'refresh', 'appearance'] },
];

let cached = { at: 0, guildId: null, tickets: [], applications: [] };

async function load(guildId) {
  if (cached.guildId === guildId && Date.now() - cached.at < CACHE_MS) return cached;
  const data = await store.readData();
  const tickets = Object.values(data.tickets || {}).filter(ticket => ticket && ticket.guildId === guildId);
  const applications = Object.values(data.applications || {}).filter(app => app && app.guildId === guildId);
  cached = { at: Date.now(), guildId, tickets, applications };
  return cached;
}

const text = value => String(value == null ? '' : value).toLowerCase();

function matchTickets(tickets, query) {
  const hits = [];
  for (const ticket of tickets) {
    const staffNames = Object.entries(ticket.staffNames && typeof ticket.staffNames === 'object' ? ticket.staffNames : {});
    const haystack = [
      ticket.channelId, ticket.number, ticket.number != null ? `#${ticket.number}` : '', ticket.ownerName,
      ticket.ownerId, ticket.type, ticket.panelName, ticket.status, ticket.reasonText,
      ...staffNames.map(([id, name]) => `${name} ${id}`),
      ...(Array.isArray(ticket.staffIds) ? ticket.staffIds : []),
    ].map(text).join(' \u0000 ');
    if (!haystack.includes(query)) continue;
    hits.push({
      id: ticket.channelId,
      title: ticket.number != null ? `Ticket #${String(ticket.number).padStart(4, '0')}` : 'Ticket',
      subtitle: [ticket.ownerName && `Opened by ${ticket.ownerName}`, ticket.panelName || ticket.type, ticket.status].filter(Boolean).join(' · '),
      status: ticket.status || null,
      createdAt: ticket.createdAt || null,
    });
  }
  return hits.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function matchApplications(applications, query) {
  const hits = [];
  for (const app of applications) {
    const haystack = [app.id, app.username, app.userId, app.type, app.status, app.reviewReason].map(text).join(' \u0000 ');
    if (!haystack.includes(query)) continue;
    hits.push({
      id: app.id,
      title: app.username || app.id,
      subtitle: [app.type === 'media' ? 'Media Rank' : 'Support Staff', app.id].filter(Boolean).join(' · '),
      status: app.status || null,
      createdAt: app.createdAt || null,
    });
  }
  return hits.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function staffIndex(tickets, guildId) {
  const map = new Map();
  const add = (id, name) => {
    if (typeof id !== 'string' || !/^\d{5,25}$/.test(id)) return;
    const row = map.get(id) || { id, username: null, participated: 0 };
    if (name && !row.username) row.username = name;
    map.set(id, row);
  };
  for (const ticket of tickets) {
    const names = ticket.staffNames && typeof ticket.staffNames === 'object' ? ticket.staffNames : {};
    for (const id of Array.isArray(ticket.staffIds) ? ticket.staffIds : []) add(id, names[id]);
    for (const [id, name] of Object.entries(names)) add(id, name);
    if (ticket.firstResponderId) add(ticket.firstResponderId, ticket.firstResponderName);
    if (ticket.closedBy) add(ticket.closedBy, ticket.closedByName);
    const row = map.get(ticket.firstResponderId);
    if (row) row.participated += 1;
  }
  for (const record of afk.overview(guildId).active) add(record.userId, record.username);
  return [...map.values()];
}

function matchStaff(staff, query, guildId) {
  const afkUsers = new Set(afk.overview(guildId).active.map(record => record.userId));
  return staff
    .filter(person => text(person.username).includes(query) || person.id.includes(query))
    .map(person => ({
      id: person.id,
      title: person.username || person.id,
      subtitle: person.id,
      status: afkUsers.has(person.id) ? 'AFK' : null,
    }))
    .sort((a, b) => String(a.title).localeCompare(String(b.title)));
}

function matchPages(query) {
  if (!query) return [];
  return PAGES.filter(page => text(page.label).includes(query)
    || (query.length >= 2 && page.keywords.some(keyword => keyword.includes(query) || query.includes(keyword))))
    .map(page => ({ id: page.id, title: page.label, subtitle: 'Dashboard page', status: null }));
}

module.exports = function searchRouter(ctx = {}) {
  const router = express.Router();
  router.use(requireManagement());
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const guildId = resolved.guildId;

    const query = text(req.query.q).trim().slice(0, QUERY_MAX);
    if (!query) return res.json({ guildId, query: '', groups: { tickets: [], staff: [], applications: [], pages: [] }, totals: { tickets: 0, staff: 0, applications: 0, pages: 0 } });

    const { tickets, applications } = await load(guildId);
    const ticketHits = matchTickets(tickets, query);
    const applicationHits = matchApplications(applications, query);
    const staffHits = matchStaff(staffIndex(tickets, guildId), query, guildId);
    const pageHits = matchPages(query);

    res.json({
      guildId,
      query,
      groups: {
        tickets: ticketHits.slice(0, GROUP_LIMIT),
        staff: staffHits.slice(0, GROUP_LIMIT),
        applications: applicationHits.slice(0, GROUP_LIMIT),
        pages: pageHits.slice(0, GROUP_LIMIT),
      },
      totals: {
        tickets: ticketHits.length,
        staff: staffHits.length,
        applications: applicationHits.length,
        pages: pageHits.length,
      },
    });
  }));

  return router;
};

module.exports.PAGES = PAGES;
