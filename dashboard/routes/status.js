'use strict';
/** routes/status.js — GET /api/status; also exposes getDashboardInfo() for reuse. */
const express = require('express');
const fs = require('fs');
const path = require('path');
const tsource = require('../lib/ticketSource');
const scope = require('../lib/guildScope');
const activity = require('../lib/activity');
const settings = require('../lib/settings');
const paths = require('../lib/paths');
const { publicAccessMode } = require('../lib/publicAccess');
const { asyncHandler } = require('../lib/http');
const { requireManagement } = require('../lib/managementAuth');

let clientRef = null;

async function storageCounts(guildId) {
  let ticketsCount = 0, activityCount = 0, transcriptsCount = 0;
  try { const tickets = await tsource.listTickets(); const own = guildId ? scope.ticketsFor(tickets, guildId) : tickets; ticketsCount = own.length; activityCount = guildId ? scope.eventsFor(activity.readActivity(), own, guildId).length : activity.readActivity().length; transcriptsCount = guildId ? own.filter(t => t.transcript?.generated && t.transcript?.file).length : (fs.existsSync(paths.transcriptsDir()) ? fs.readdirSync(paths.transcriptsDir()).filter(f => f.endsWith('.html')).length : 0); } catch { /* no counts available */ }
  return { ticketsCount, activityCount, transcriptsCount };
}

function getDashboardInfo(guildId) {
  const s = settings.getSettingsSync(guildId);
  const client = clientRef;
  const ready = Boolean(client && client.isReady && client.isReady());
  return {
    bot: {
      connected: ready,
      tag: ready ? (client.user && (client.user.tag || client.user.username)) : null,
      guilds: ready && client.guilds && client.guilds.cache ? client.guilds.cache.size : null,
      uptimeSeconds: ready && client.uptime != null ? Math.floor(client.uptime / 1000) : null,
    },
    storage: {
      dataDir: paths.DATA_DIR,
      ticketsFile: paths.ticketsFile(),
      activityFile: paths.activityFile(),
      transcriptsDir: paths.transcriptsDir(),
    },
    dashboard: {
      theme: s.theme,
      refreshMs: s.refreshMs,
      defaultRange: s.defaultRange,
      timezone: s.timezone,
      // Discord OAuth protects every page and API, on loopback and on a public bind alike.
      authProtected: true,
      authMode: 'discord-oauth',
      bind: publicAccessMode().bind,
      publicBind: publicAccessMode().public,
    },
  };
}

module.exports = function statusRouter(ctx) {
  clientRef = ctx && ctx.client ? ctx.client : null;
  const router = express.Router();
  router.use(requireManagement());

  router.get('/', asyncHandler(async (req, res) => {
    const counts = await storageCounts(req.managementGuildId);
    res.json({
      ok: true,
      uptimeSeconds: Math.floor(process.uptime()),
      node: process.version,
      ...getDashboardInfo(req.managementGuildId),
      storage: { ...getDashboardInfo(req.managementGuildId).storage, ...counts },
    });
  }));

  return router;
};
module.exports.getDashboardInfo = getDashboardInfo;
module.exports.storageCounts = storageCounts;
