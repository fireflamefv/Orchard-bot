'use strict';
/** routes/panels.js — Ticket panel editor API: GET/PUT /api/panels, POST /api/panels/repost. */
const express = require('express');
const panels = require('../../src/ticketPanels');
const { resyncPanel, repostPanel, resolveGuildId } = require('../lib/panelResync');
const { asyncHandler } = require('../lib/http');
const store = require('../../src/store');

module.exports = function panelsRouter(ctx = {}) {
  const router = express.Router();

  async function legacyDescription(guildId) {
    try {
      const cfg = await store.getGuild(guildId);
      return cfg && typeof cfg.ticketPanelDescription === 'string' ? cfg.ticketPanelDescription : undefined;
    } catch { return undefined; }
  }

  router.get('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const panel = await panels.getTicketPanel(guildId, await legacyDescription(guildId));
    res.json({ guildId, panel });
  }));

  router.put('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Body must be a JSON object' });
    }
    const candidate = req.body.panel && typeof req.body.panel === 'object' ? req.body.panel : req.body;
    const result = await panels.saveTicketPanel(guildId, candidate);
    if (!result.ok) return res.status(422).json({ error: 'Panel failed validation.', errors: result.errors });
    const sync = await resyncPanel(ctx.client, guildId, result.panel);
    res.json({ ok: true, guildId, panel: result.panel, sync });
  }));

  router.post('/repost', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const panel = await panels.getTicketPanel(guildId, await legacyDescription(guildId));
    const sync = await repostPanel(ctx.client, guildId, panel);
    const status = sync.status === 'error' ? 502 : 200;
    res.status(status).json({ ok: sync.status !== 'error' && sync.status !== 'no-guild' && sync.status !== 'no-channel' && sync.status !== 'no-discord', guildId, sync });
  }));

  return router;
};
