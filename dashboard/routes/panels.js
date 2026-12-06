'use strict';
/** routes/panels.js — Ticket panel editor API: GET/PUT /api/panels, POST /api/panels/repost. */
const express = require('express');
const panels = require('../../src/ticketPanels');
const { resyncPanel, repostPanel, resolveGuildId, listPanelMessages, actOnPanelMessage } = require('../lib/panelResync');
const { asyncHandler } = require('../lib/http');
const store = require('../../src/store');
const { requireManagement } = require('../lib/managementAuth');

module.exports = function panelsRouter(ctx = {}) {
  const router = express.Router();
  router.use(requireManagement());

  async function legacyDescription(guildId) {
    try {
      const cfg = await store.getGuild(guildId);
      return cfg && typeof cfg.ticketPanelDescription === 'string' ? cfg.ticketPanelDescription : undefined;
    } catch { return undefined; }
  }

  router.get('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const panel = await panels.getTicketPanel(guildId, await legacyDescription(guildId));
    res.json({ guildId, panel });
  }));

  router.put('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client, req.managementGuildId);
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

  router.get('/live', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const panel = await panels.getTicketPanel(guildId, await legacyDescription(guildId));
    const live = await listPanelMessages(ctx.client, guildId, panel);
    res.json({ guildId, trackedMessageId: panel.panelMessageId || null, panelChannelId: panel.panelChannelId || live.channelId || null, ...live });
  }));

  router.post('/live/action', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const messageId = req.body && req.body.messageId;
    const action = req.body && req.body.action;
    const panel = await panels.getTicketPanel(guildId, await legacyDescription(guildId));
    const result = await actOnPanelMessage(ctx.client, guildId, panel, messageId, action);
    if (!result.ok) return res.status(422).json(result);
    res.json(result);
  }));

  router.post('/repost', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const panel = await panels.getTicketPanel(guildId, await legacyDescription(guildId));
    const sync = await repostPanel(ctx.client, guildId, panel);
    const status = sync.status === 'error' ? 502 : 200;
    res.status(status).json({ ok: sync.status !== 'error' && sync.status !== 'no-guild' && sync.status !== 'no-channel' && sync.status !== 'no-discord', guildId, sync });
  }));

  return router;
};
