'use strict';
/** routes/applications.js — applications config + panel posting, on the web.
 *  GET/PUT /api/applications and POST /api/applications/panel.
 *  Reads/writes the same guild config store the bot uses, so changes apply immediately.
 *  The application forms themselves (questions) are code-defined; this manages channels,
 *  roles, the panel embed text, and posting the picker panel. */
const express = require('express');
const store = require('../../src/store');
const { applicationPanel, applicationPanelDefaults, getApplications, getApplicationForm, decideApplication } = require('../../src/applications');
const applicationPanels = require('../../src/applicationPanels');
const { asyncHandler } = require('../lib/http');
const { resolveGuildId } = require('../lib/panelResync');
const { discordOptions } = require('../lib/discordOptions');
const analytics = require('../lib/analytics');
const { requireManagement } = require('../lib/managementAuth');

const SNOWFLAKE_RE = /^\d{5,25}$/;
const PANEL_TEXT_MAX = 3500;

function applicationSummary(app, questionTotal) {
  const answers = Array.isArray(app.answers) ? app.answers : [];
  return {
    id: app.id,
    type: app.type,
    username: app.username || 'Unknown user',
    userId: app.userId,
    avatarUrl: app.avatarUrl || null,
    status: app.status,
    createdAt: app.createdAt || null,
    startedAt: app.startedAt || null,
    completedAt: app.completedAt || null,
    cancelledAt: app.cancelledAt || null,
    timedOutAt: app.timedOutAt || null,
    reviewedAt: app.reviewedAt || null,
    reviewedBy: app.reviewedBy || null,
    reviewReason: app.reviewReason || null,
    reviewedByName: app.reviewedByName || null,
    reviewedVia: app.reviewedVia || null,
    answerCount: answers.filter(a => a && typeof a.value === 'string' && a.value.length).length,
    questionTotal: questionTotal == null ? null : questionTotal,
  };
}

async function listGuildApplications(guildId, strict = false) {
  const data = await store.readData();
  return Object.values(data.applications || {}).filter(a => a && (a.guildId === guildId || (!strict && !a.guildId)));
}

function parsePositiveInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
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

/** The panel as the dashboard shows it: effective values, the built-in defaults and the saved overrides. */
function panelState(guildId, cfg) {
  const config = cfg && typeof cfg === 'object' ? cfg : {};
  const defaults = applicationPanelDefaults(config);
  const panel = applicationPanels.resolvePanel(config.applicationPanel, defaults);
  const payload = applicationPanels.buildPanelPayload(panel);
  const row = payload.components[0] ? payload.components[0].toJSON() : null;
  return {
    guildId,
    panel,
    defaults,
    stored: config.applicationPanel && typeof config.applicationPanel === 'object' ? config.applicationPanel : null,
    embed: payload.embeds[0] ? payload.embeds[0].toJSON() : null,
    select: row && row.components && row.components[0] ? row.components[0] : null,
    lastPosted: config.applicationPanelMessageId
      ? { channelId: config.applicationPanelChannelId || null, messageId: config.applicationPanelMessageId, at: config.applicationPanelPostedAt || null }
      : null,
  };
}

/**
 * Push saved edits to the panel message that is already in Discord. Mirrors the ticket panel's
 * "Save & update Discord": nothing is reposted, and a deleted or unreachable message is reported
 * rather than treated as an error.
 */
async function syncPostedPanel(client, guildId, cfg) {
  const messageId = cfg && cfg.applicationPanelMessageId;
  const channelId = cfg && cfg.applicationPanelChannelId;
  if (!client || typeof client.isReady !== 'function' || !client.isReady()) return { status: 'no-discord' };
  if (!messageId || !channelId) return { status: 'not-posted' };
  const guild = typeof client.guilds?.fetch === 'function' ? await client.guilds.fetch(guildId).catch(() => null) : null;
  const channel = guild && typeof guild.channels?.fetch === 'function' ? await guild.channels.fetch(channelId).catch(() => null) : null;
  if (!channel) return { status: 'no-channel' };
  const message = typeof channel.messages?.fetch === 'function' ? await channel.messages.fetch(messageId).catch(() => null) : null;
  if (!message || typeof message.edit !== 'function') return { status: 'no-message' };
  try {
    await message.edit(applicationPanel(cfg));
    return { status: 'updated', channelId, messageId };
  } catch (err) {
    console.error('[applications] updating posted panel failed:', err.message);
    return { status: 'error', error: err.message };
  }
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
    applicationBlacklistRoleId: typeof c.applicationBlacklistRoleId === 'string' ? c.applicationBlacklistRoleId : '',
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
  router.use(requireManagement());

  router.get('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const [cfg, options] = await Promise.all([
      store.getGuild(guildId).catch(err => { console.error('[applications] read failed:', err.message); return null; }),
      discordOptions(ctx.client, guildId, { force: req.query.refresh === '1' }),
    ]);
    res.json({ guildId, config: publicConfig(cfg), options });
  }));

  router.put('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client, req.managementGuildId);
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
    const applicationBlacklistRoleId = cleanSnowflake(body.applicationBlacklistRoleId, 'Application blacklist role', errors);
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
      applicationBlacklistRoleId,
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

  router.get('/panel', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    let cfg = null;
    try { cfg = await store.getGuild(guildId); } catch (err) { console.error('[applications] panel read failed:', err.message); }
    res.json(panelState(guildId, cfg));
  }));

  router.put('/panel', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const candidate = body.panel && typeof body.panel === 'object' && !Array.isArray(body.panel) ? body.panel : body;
    let existing = null;
    try { existing = (await store.getGuild(guildId)) || {}; } catch (err) {
      // Saving a panel built on a failed read would overwrite the rest of the guild config.
      console.error('[applications] panel read before save failed:', err.message);
      return res.status(500).json({ error: 'Could not read the saved applications configuration. Try again.' });
    }
    const result = applicationPanels.validatePanel(candidate, applicationPanelDefaults(existing));
    if (!result.ok) return res.status(422).json({ error: 'Panel failed validation.', errors: result.errors });

    const merged = { ...existing, applicationPanel: result.value };
    try {
      await store.setGuild(guildId, merged);
    } catch (err) {
      console.error('[applications] panel save failed:', err);
      return res.status(500).json({ error: 'Could not save the application panel.' });
    }
    try { analytics.clearConfigCache(guildId); } catch { /* cache is best-effort */ }
    try { await analytics.recordApplicationsSettingsChanged(req.managementUser || null, 'Application panel embed updated via dashboard'); } catch { /* best effort */ }
    const sync = await syncPostedPanel(ctx.client, guildId, merged);
    res.json({ ok: true, ...panelState(guildId, merged), sync });
  }));

  router.post('/panel', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client, req.managementGuildId);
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
    let sentPanel = null;
    try {
      sentPanel = await channel.send(applicationPanel(cfg));
    } catch (err) {
      console.error('[applications] posting panel failed:', err);
      return res.status(502).json({ error: `Could not post the panel: ${err.message}` });
    }
    try {
      const fresh = (await store.getGuild(guildId)) || {};
      const lastMessage = sentPanel && sentPanel.id ? sentPanel : null;
      const posted = { ...fresh, applicationPanelChannelId: channel.id };
      if (lastMessage) {
        posted.applicationPanelMessageId = lastMessage.id;
        posted.applicationPanelPostedAt = new Date().toISOString();
      }
      await store.setGuild(guildId, posted);
    } catch (err) { console.error('[applications] could not record posted panel:', err.message); }
    try { await analytics.recordApplicationPanelCreated(channel, null); } catch { /* best effort */ }
    res.json({ ok: true, guildId, channelId: channel.id, channelName: channel.name, lastPosted: { channelId: channel.id, messageId: sentPanel && sentPanel.id ? sentPanel.id : null, at: new Date().toISOString() } });
  }));

  router.get('/preview', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    let cfg = null;
    try { cfg = await store.getGuild(guildId) || {}; } catch (err) { console.error('[applications] preview read failed:', err.message); }
    const payload = applicationPanel(cfg);
    const embed = payload.embeds[0] ? payload.embeds[0].toJSON() : null;
    const row = payload.components[0] ? payload.components[0].toJSON() : null;
    res.json({
      guildId,
      embed,
      select: row && row.components && row.components[0] ? row.components[0] : null,
      lastPosted: cfg.applicationPanelMessageId
        ? { channelId: cfg.applicationPanelChannelId || null, messageId: cfg.applicationPanelMessageId, at: cfg.applicationPanelPostedAt || null }
        : null,
    });
  }));

  router.get('/submissions', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const status = String(req.query.status || 'all').toLowerCase();
    const search = String(req.query.search || '').trim().toLowerCase();
    const type = String(req.query.type || 'all').toLowerCase();
    const page = parsePositiveInt(req.query.page, 1);
    const pageSize = Math.min(50, parsePositiveInt(req.query.pageSize, 12));

    let all = [];
    try { all = await listGuildApplications(guildId, Boolean(req.managementGuildId)); } catch (err) { console.error('[applications] submissions read failed:', err.message); return res.status(500).json({ error: 'Could not read the applications store.' }); }
    const counts = { all: all.length, pending: 0, accepted: 0, denied: 0, cancelled: 0 };
    for (const a of all) { const k = counts[a.status] === undefined ? null : a.status; if (k) counts[k] += 1; }

    let filtered = all;
    if (status !== 'all') filtered = filtered.filter(a => a.status === status);
    if (type !== 'all') filtered = filtered.filter(a => (a.type || 'staff') === type);
    if (search) {
      filtered = filtered.filter(a => [a.id, a.username, a.userId].some(v => String(v || '').toLowerCase().includes(search)));
    }
    filtered = [...filtered].sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
    const total = filtered.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, pages);
    const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
    const questionTotalByType = {};
    try { const cfg = await store.getGuild(guildId); for (const t of ['staff', 'media']) questionTotalByType[t] = (getApplicationForm(cfg, t)?.questions || []).length; } catch { /* best effort */ }
    res.json({
      guildId, counts, total, pages, page: safePage, pageSize,
      items: slice.map(a => applicationSummary(a, questionTotalByType[a.type] ?? null)),
    });
  }));

  router.get('/submissions/:id', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    let all = [];
    try { all = await listGuildApplications(guildId, Boolean(req.managementGuildId)); } catch (err) { return res.status(500).json({ error: 'Could not read the applications store.' }); }
    const app = all.find(a => a.id === req.params.id);
    if (!app) return res.status(404).json({ error: 'Application not found.' });
    let questionTotal = null;
    try { const cfg = await store.getGuild(guildId); questionTotal = (getApplicationForm(cfg, app.type)?.questions || []).length; } catch { /* best effort */ }
    res.json({ guildId, application: { ...applicationSummary(app, questionTotal), answers: Array.isArray(app.answers) ? app.answers : [] } });
  }));

  /**
   * Accept or deny a pending application from the dashboard.
   *
   * Goes through the same decision code as the review-channel buttons, so the Discord role, the
   * stored record and the applicant's DM are identical whichever way a manager reviews.
   */
  router.post('/submissions/:id/decision', asyncHandler(async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const resolved = resolveGuildId(body.guildId != null ? body.guildId : req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;

    const decision = String(body.decision || '').toLowerCase();
    if (decision !== 'accept' && decision !== 'deny') {
      return res.status(422).json({ error: 'Decision must be "accept" or "deny".' });
    }

    let application = null;
    try { application = await store.getApplication(req.params.id); }
    catch (err) { console.error('[applications] decision read failed:', err.message); return res.status(500).json({ error: 'Could not read the applications store.' }); }

    const strict = Boolean(req.managementGuildId);
    if (!application || (application.guildId ? application.guildId !== guildId : strict)) {
      return res.status(404).json({ error: 'Application not found.' });
    }

    let config = null;
    try { config = await store.getGuild(guildId); } catch { /* form name falls back to the type */ }
    const form = getApplicationForm(config, application.type) || { name: application.type };
    const reviewer = req.managementUser || {};

    const result = await decideApplication({
      client: ctx.client,
      application,
      form,
      accepted: decision === 'accept',
      reason: body.reason,
      reviewer: { id: reviewer.id, name: reviewer.username },
      via: 'dashboard',
    });
    if (!result.ok) {
      const status = result.code === 'conflict' ? 409 : result.code === 'not_found' ? 404 : 422;
      return res.status(status).json({ error: result.error });
    }

    const questionTotal = Array.isArray(form.questions) ? form.questions.length : null;
    res.json({ ok: true, application: applicationSummary(result.application, questionTotal) });
  }));

  router.post('/panel/delete', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client, req.managementGuildId);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const client = ctx.client;
    let cfg = null;
    try { cfg = await store.getGuild(guildId); } catch (err) { console.error('[applications] delete read failed:', err.message); }
    const messageId = cfg && cfg.applicationPanelMessageId;
    const channelId = cfg && cfg.applicationPanelChannelId;
    if (!messageId) return res.status(422).json({ error: 'No posted application panel is recorded for this guild.' });
    if (!client || typeof client.isReady !== 'function' || !client.isReady()) {
      // Still clear the stale record so the page stops offering to delete it.
      const merged = { ...cfg }; delete merged.applicationPanelMessageId; delete merged.applicationPanelPostedAt;
      await store.setGuild(guildId, merged);
      return res.json({ ok: true, guildId, cleared: true, note: 'Discord is unavailable — cleared the record without deleting the message.' });
    }
    let deleted = false;
    try {
      const guild = typeof client.guilds?.fetch === 'function' ? await client.guilds.fetch(guildId).catch(() => null) : null;
      const channel = guild && channelId && typeof guild.channels?.fetch === 'function' ? await guild.channels.fetch(channelId).catch(() => null) : null;
      const message = channel && typeof channel.messages?.fetch === 'function' ? await channel.messages.fetch(messageId).catch(() => null) : null;
      if (message) { await message.delete().catch(() => {}); deleted = true; }
    } catch (err) { console.error('[applications] delete panel failed:', err.message); }
    const merged = { ...cfg }; delete merged.applicationPanelMessageId; delete merged.applicationPanelPostedAt;
    try { await store.setGuild(guildId, merged); } catch (err) { console.error('[applications] clear posted record failed:', err.message); }
    res.json({ ok: true, guildId, deleted });
  }));

  return router;
};
