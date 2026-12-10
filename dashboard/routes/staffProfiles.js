'use strict';
const express = require('express');
const store = require('../../src/store');
const profiles = require('../lib/staffProfiles');
const notes = require('../lib/managementNotes');
const activity = require('../lib/activity');
const settings = require('../lib/settings');
const { requireManagement } = require('../lib/managementAuth');
const { resolveGuildId } = require('../lib/panelResync');
const { asyncHandler } = require('../lib/http');
const staffTimeline = require('../lib/staffTimeline');

module.exports = function staffProfilesRouter(ctx = {}) {
  const router = express.Router();
  router.use(requireManagement());
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  function guild(req, res) {
    const result = resolveGuildId((req.body && req.body.guildId) || req.query.guildId, ctx.client, req.managementGuildId);
    if (result.error) { res.status(400).json({ error: result.error }); return null; }
    const cache = ctx.client?.guilds?.cache;
    if (!cache || typeof cache.has !== 'function' || !cache.has(result.guildId)) { res.status(403).json({ error: 'Guild is not available to this bot.' }); return null; }
    return result.guildId;
  }
  async function getProfile(id, userId, scoped) {
    if (!/^\d{5,25}$/.test(userId)) { const e = new Error('Invalid staff ID.'); e.statusCode = 400; throw e; }
    const data = await store.readData();
    return profiles.profile(Object.values(data.tickets || {}), activity.readActivity(), id, userId, settings.getSettingsSync(scoped ? id : undefined).timezone);
  }
  async function requireProfile(id, userId, scoped) {
    const p = await getProfile(id, userId, scoped);
    if (!p) { const e = new Error('No recorded staff profile in this server.'); e.statusCode = 404; throw e; }
    return p;
  }
  router.get('/', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const data = await store.readData(); const tickets = Object.values(data.tickets || {}).filter(t => t && t.guildId === id);
    const roster = new Map();
    for (const t of tickets) {
      const participants = new Set([...(Array.isArray(t.staffIds) ? t.staffIds : []), ...Object.keys(t.messagesByStaff && typeof t.messagesByStaff === 'object' && !Array.isArray(t.messagesByStaff) ? t.messagesByStaff : {})]);
      const ids = new Set([...participants, t.firstResponderId]);
      for (const staffId of ids) {
        if (typeof staffId !== 'string' || !/^\d{5,25}$/.test(staffId)) continue;
        if (!roster.has(staffId)) roster.set(staffId, { id: staffId, username: null, avatar: null, participated: 0 });
        const row = roster.get(staffId);
        if (participants.has(staffId)) row.participated++;
        if (t.staffNames?.[staffId]) row.username = t.staffNames[staffId];
        else if (t.firstResponderId === staffId && t.firstResponderName) row.username = t.firstResponderName;
        if (t.staffAvatars?.[staffId]) row.avatar = t.staffAvatars[staffId];
      }
    }
    const staff = [...roster.values()].sort((a, b) => String(a.username || a.id).localeCompare(String(b.username || b.id)));
    res.json({ guildId: id, staff });
  }));
  router.get('/:staffId', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const p = await requireProfile(id, req.params.staffId, Boolean(req.managementGuildId));
    await profiles.addLiveIdentity(p, ctx.client, id, await store.getGuild(id));
    res.json({ guildId: id, timezone: settings.getSettingsSync(req.managementGuildId).timezone, profile: p });
  }));
  router.get('/:staffId/timeline', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const staffId = String(req.params.staffId || '');
    if (!/^\d{5,25}$/.test(staffId)) { const e = new Error('Invalid staff ID.'); e.statusCode = 400; throw e; }
    const data = staffTimeline.timeline({
      guildId: id,
      staffId,
      category: req.query.category,
      range: req.query.range,
      page: Number.parseInt(req.query.page, 10),
      pageSize: Number.parseInt(req.query.pageSize, 10),
      timezone: settings.getSettingsSync(req.managementGuildId).timezone,
    });
    res.json({ guildId: id, staffId, ...data });
  }));

  router.get('/:staffId/notes', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return; await requireProfile(id, req.params.staffId, Boolean(req.managementGuildId));
    res.json({ notes: notes.list(id, req.params.staffId), audit: notes.auditList(id, req.params.staffId) });
  }));
  function validateBody(req) {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).some(k => !['guildId', 'text', 'category'].includes(k))) {
      const e = new Error('Invalid note request.'); e.statusCode = 422; throw e;
    }
  }
  router.post('/:staffId/notes', asyncHandler(async (req, res) => {
    validateBody(req);
    const id = guild(req, res); if (!id) return; await requireProfile(id, req.params.staffId, Boolean(req.managementGuildId));
    const note = await notes.mutate(id, req.params.staffId, 'create', null, req.body, req.managementUser);
    await activity.logActivity('staff_profile_note_added', {
      guildId: id, actorId: req.managementUser?.id || null, actorName: req.managementUser?.username || null,
      targetId: req.params.staffId, targetName: null, details: 'Management note added', dedupe: false,
    }).catch(() => { /* the note change already succeeded */ });
    res.status(201).json({ note });
  }));
  router.put('/:staffId/notes/:noteId', asyncHandler(async (req, res) => {
    validateBody(req);
    const id = guild(req, res); if (!id) return; await requireProfile(id, req.params.staffId, Boolean(req.managementGuildId));
    const note = await notes.mutate(id, req.params.staffId, 'edit', req.params.noteId, req.body, req.managementUser);
    await activity.logActivity('staff_profile_note_updated', {
      guildId: id, actorId: req.managementUser?.id || null, actorName: req.managementUser?.username || null,
      targetId: req.params.staffId, targetName: null, details: 'Management note edited', dedupe: false,
    }).catch(() => { /* the note change already succeeded */ });
    res.json({ note });
  }));
  router.delete('/:staffId/notes/:noteId', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return; await requireProfile(id, req.params.staffId, Boolean(req.managementGuildId));
    await notes.mutate(id, req.params.staffId, 'delete', req.params.noteId, null, req.managementUser);
    await activity.logActivity('staff_profile_note_removed', {
      guildId: id, actorId: req.managementUser?.id || null, actorName: req.managementUser?.username || null,
      targetId: req.params.staffId, targetName: null, details: 'Management note deleted', dedupe: false,
    }).catch(() => { /* the note change already succeeded */ });
    res.json({ ok: true });
  }));
  return router;
};
