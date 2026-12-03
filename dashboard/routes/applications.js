'use strict';
/** routes/applications.js — applications config + panel posting, on the web.
 *  GET/PUT /api/applications and POST /api/applications/panel.
 *  Reads/writes the same guild config store the bot uses, so changes apply immediately.
 *  The application forms themselves (questions) are code-defined; this manages channels,
 *  roles, the panel embed text, and posting the picker panel. */
const express = require('express');
const store = require('../../src/store');
const { applicationPanel, getApplications } = require('../../src/applications');
const { asyncHandler } = require('../lib/http');
const { resolveGuildId } = require('../lib/panelResync');
const { discordOptions } = require('../lib/discordOptions');
const analytics = require('../lib/analytics');

const SNOWFLAKE_RE = /^\d{5,25}$/;
const PANEL_TEXT_MAX = 3500;

function cleanSnowflake(value, label, errors) {
  const v = String(value ?? '').trim();
  if (!v) return ''; // empty clears the setting
  if (!SNOWFLAKE_RE.test(v)) { errors.push(`${label} must be a Discord channel/role ID (5–25 digits) — or empty to clear it.`); return null; }
  return v;
}

function cleanPanelText(value, label, errors) {
  const v = String(value ?? '').trim();
  if (v.length > PANEL_TEXT_MAX) { errors.push(`${label} must be ${PANEL_TEXT_MAX} characters or fewer.`); return null; }
  return v;
}

function publicConfig(cfg) {
  const c = cfg || {};
  const apps = (c.applications && typeof c.applications === 'object') ? c.applications : {};
  const forms = getApplications(c);
  return {
    applicationPanelChannelId: c.applicationPanelChannelId || '',
    applicationReviewChannelId: c.applicationReviewChannelId || '',
    mediaApplicationReviewChannelId: c.mediaApplicationReviewChannelId || '',
    mediaApplicationRoleId: c.mediaApplicationRoleId || '',
    // The Support Staff application hands out the staff role — shared with the ticket system on purpose.
    staffRoleId: c.staffRoleId || '',
    staffPanelDescription: apps.staff && typeof apps.staff.panelDescription === 'string' ? apps.staff.panelDescription : '',
    mediaPanelDescription: apps.media && typeof apps.media.panelDescription === 'string' ? apps.media.panelDescription : '',
    forms: Object.entries(forms).map(([type, form]) => ({
      type,
      name: form.name,
      description: form.description,
      emoji: form.emoji,
      questionCount: Array.isArray(form.questions) ? form.questions.length : 0,
    })),
  };
}

module.exports = function applicationsRouter(ctx = {}) {
  const router = express.Router();

  router.get('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const [cfg, options] = await Promise.all([
      store.getGuild(guildId).catch(err => { console.error('[applications] read failed:', err.message); return null; }),
      discordOptions(ctx.client, guildId),
    ]);
    res.json({ guildId, config: publicConfig(cfg), options });
  }));

  router.put('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Body must be a JSON object' });
    }
    const errors = [];
    const applicationPanelChannelId = cleanSnowflake(body.applicationPanelChannelId, 'Application panel channel', errors);
    const applicationReviewChannelId = cleanSnowflake(body.applicationReviewChannelId, 'Staff review channel', errors);
    const mediaApplicationReviewChannelId = cleanSnowflake(body.mediaApplicationReviewChannelId, 'Media review channel', errors);
    const mediaApplicationRoleId = cleanSnowflake(body.mediaApplicationRoleId, 'Media accepted role', errors);
    const staffRoleId = cleanSnowflake(body.staffRoleId, 'Staff accepted role (ticket staff role)', errors);
    const staffPanelDescription = cleanPanelText(body.staffPanelDescription, 'Support Staff panel text', errors);
    const mediaPanelDescription = cleanPanelText(body.mediaPanelDescription, 'Media panel text', errors);
    if (errors.length) return res.status(422).json({ error: 'Applications failed validation.', errors });

    let existing = {};
    try { existing = (await store.getGuild(guildId)) || {}; } catch (err) { console.error('[applications] read before save failed:', err.message); }
    const existingApps = existing.applications && typeof existing.applications === 'object' ? existing.applications : {};
    const merged = {
      ...existing,
      applicationPanelChannelId,
      applicationReviewChannelId,
      mediaApplicationReviewChannelId,
      mediaApplicationRoleId,
      staffRoleId,
      applications: {
        ...existingApps,
        staff: { ...(existingApps.staff && typeof existingApps.staff === 'object' ? existingApps.staff : {}), panelDescription: staffPanelDescription },
        media: { ...(existingApps.media && typeof existingApps.media === 'object' ? existingApps.media : {}), panelDescription: mediaPanelDescription },
      },
    };
    // Empty panel text clears the override — the bot falls back to its built-in default.
    if (!merged.applications.staff.panelDescription) delete merged.applications.staff.panelDescription;
    if (!merged.applications.media.panelDescription) delete merged.applications.media.panelDescription;
    try {
      await store.setGuild(guildId, merged);
    } catch (err) {
      console.error('[applications] save failed:', err);
      return res.status(500).json({ error: 'Could not save applications.' });
    }
    try { analytics.clearConfigCache(guildId); } catch { /* cache is best-effort */ }
    try { await analytics.recordApplicationsSettingsChanged(null, 'Applications updated via dashboard'); } catch { /* best effort */ }
    res.json({ ok: true, guildId, config: publicConfig(merged) });
  }));

  router.post('/panel', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const client = ctx.client;
    if (!client || typeof client.isReady !== 'function' || !client.isReady()) {
      return res.status(502).json({ error: 'The bot is not connected to Discord right now. Try again in a moment.' });
    }
    let cfg = null;
    try { cfg = await store.getGuild(guildId); } catch (err) { console.error('[applications] read for panel failed:', err.message); }
    const channelId = cfg && cfg.applicationPanelChannelId;
    if (!channelId) return res.status(422).json({ error: 'Set an application panel channel and save first.' });
    if (!cfg.applicationReviewChannelId || !cfg.mediaApplicationReviewChannelId || !cfg.mediaApplicationRoleId) {
      return res.status(422).json({ error: 'Configure both review channels and the Media accepted role (and save) before posting the panel.' });
    }
    const guildFetch = client.guilds && typeof client.guilds.fetch === 'function' ? client.guilds.fetch.bind(client.guilds) : null;
    const guild = guildFetch ? await guildFetch(guildId).catch(() => null) : null;
    const channel = guild && typeof guild.channels?.fetch === 'function' ? await guild.channels.fetch(channelId).catch(() => null) : null;
    if (!channel || !channel.isTextBased || !channel.isTextBased()) {
      return res.status(502).json({ error: 'The configured application panel channel could not be found. Pick a valid channel and save first.' });
    }
    try {
      await channel.send(applicationPanel(cfg));
    } catch (err) {
      console.error('[applications] posting panel failed:', err);
      return res.status(502).json({ error: `Could not post the panel: ${err.message}` });
    }
    try { await analytics.recordApplicationPanelCreated(channel, null); } catch { /* best effort */ }
    res.json({ ok: true, guildId, channelId: channel.id, channelName: channel.name });
  }));

  return router;
};
