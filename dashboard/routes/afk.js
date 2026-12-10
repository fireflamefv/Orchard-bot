'use strict';
/** routes/afk.js — staff AFK state for the dashboard.
 *  GET /api/afk and POST /api/afk/:userId/clear. Management-only, server-scoped. */
const express = require('express');
const afk = require('../../src/afk');
const activity = require('../lib/activity');
const { requireManagement } = require('../lib/managementAuth');
const { resolveGuildId } = require('../lib/panelResync');
const { asyncHandler } = require('../lib/http');

module.exports = function afkRouter(ctx = {}) {
  const router = express.Router();
  router.use(requireManagement());
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  function guildId(req, res) {
    const result = resolveGuildId((req.body && req.body.guildId) || req.query.guildId, ctx.client, req.managementGuildId);
    if (result.error) { res.status(400).json({ error: result.error }); return null; }
    return result.guildId;
  }

  router.get('/', asyncHandler(async (req, res) => {
    const guildIdValue = guildId(req, res);
    if (!guildIdValue) return;
    // Records for members who left while the bot was offline are dropped here; the gateway event
    // covers live departures when the Server Members intent is enabled.
    await afk.pruneLeft({ client: ctx.client, guildId: guildIdValue }).catch(() => 0);
    const overview = afk.overview(guildIdValue);
    const me = req.managementUser || {};
    const mine = me.id ? afk.getUser(guildIdValue, me.id) : null;
    res.json({
      guildId: guildIdValue,
      me: {
        userId: me.id || null,
        username: me.username || null,
        afk: Boolean(mine),
        reason: mine?.reason || null,
        since: mine?.since || null,
      },
      active: overview.active,
      history: overview.history,
    });
  }));

  router.post('/:userId/clear', asyncHandler(async (req, res) => {
    const guildIdValue = guildId(req, res);
    if (!guildIdValue) return;
    const userId = String(req.params.userId || '');
    if (!/^\d{5,25}$/.test(userId)) return res.status(400).json({ error: 'Invalid staff ID.' });

    const actor = req.managementUser || {};
    const result = await afk.clearAfk({
      client: ctx.client,
      guildId: guildIdValue,
      userId,
      mode: 'manual',
      actor: { id: actor.id || null, name: actor.username || null },
    });
    if (!result.ok) return res.status(404).json({ error: result.error });

    await activity.logActivity('afk_cleared', {
      guildId: guildIdValue,
      actorId: actor.id || null,
      actorName: actor.username || null,
      targetId: userId,
      targetName: result.record?.username || null,
      details: `AFK status cleared${result.record?.reason ? ` (reason: ${result.record.reason})` : ''}`,
      dedupe: false,
    }).catch(() => { /* the manual clear itself already succeeded */ });

    const overview = afk.overview(guildIdValue);
    res.json({ ok: true, active: overview.active, history: overview.history, nicknameRestored: Boolean(result.nickname?.changed) });
  }));

  return router;
};
