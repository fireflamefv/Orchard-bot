'use strict';
const express = require('express');
const { requireManagement } = require('../lib/managementAuth');
const { resolveGuildId } = require('../lib/panelResync');
const { discordOptions } = require('../lib/discordOptions');
const { asyncHandler } = require('../lib/http');
const perf = require('../lib/performance');
const weekly = require('../lib/weeklyReports');
const settings = require('../lib/settings');
const activity = require('../lib/activity');
const store = require('../../src/store');
module.exports = function performanceRouter(ctx = {}) {
  const r = express.Router();
  r.use(requireManagement());
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  function guild(req, res) {
    const found = resolveGuildId((req.body && req.body.guildId) || req.query.guildId, ctx.client, req.managementGuildId);
    if (found.error) { res.status(400).json({ error: found.error }); return null; }
    if (!ctx.client?.guilds?.cache?.has(found.guildId)) { res.status(403).json({ error: 'Server is not available to this bot.' }); return null; }
    return found.guildId;
  }
  r.get('/compare', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const ids = typeof req.query.ids === 'string' ? req.query.ids.split(',') : [];
    if (ids.length < 2 || ids.length > 10 || new Set(ids).size !== ids.length || ids.some(x => !/^\d{5,25}$/.test(x))) return res.status(422).json({ error: 'Select between 2 and 10 distinct staff IDs.' });
    const timezone = settings.getSettingsSync(req.managementGuildId).timezone;
    const period = perf.range(req.query.from, req.query.to, timezone);
    const data = await store.readData(), roster = new Set(weekly.roster(data, id));
    if (ids.some(x => !roster.has(x))) return res.status(422).json({ error: 'One or more staff members have no recorded participation in this server.' });
    const tickets = Object.values(data.tickets || {}), events = activity.readActivity();
    const rows = perf.compare(tickets, events, id, ids, period), trend = [];
    for (let d = period.from; d <= period.to;) {
      const next = perf.shiftDate(d, 7), end = next <= period.to ? next : perf.shiftDate(period.to, 1);
      trend.push({ from: d, to: perf.shiftDate(end, -1), staff: perf.compute(tickets, events, id, ids, perf.boundary(d, timezone), perf.boundary(end, timezone)).map(row => ({ id: row.id, recordedActivity: row.recordedActivity })) });
      d = end;
    }
    res.json({ guildId: id, period, rows, trend, notes: ['Timestamped recorded evidence only; missing historical events are No data, not zero.', 'Participation and handling are lower bounds from timestamped staff messages, first responses, staff additions and closes. Solo is No data because participant membership history may be incomplete.', 'Message event tracking starts with this version; old ticket-level message totals cannot be allocated to a date range.', 'Recorded activity combines evidence types and is not a measure of staff quality.', 'Recorded staff IDs can include ticket closers whose staff status was not verified.'] });
  }));
  r.get('/reports', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const options = await discordOptions(ctx.client, id);
    res.json({ guildId: id, ...weekly.get(id), dashboardTimezone: settings.getSettingsSync(req.managementGuildId).timezone, channels: options.textChannels });
  }));
  r.put('/reports', requireManagement('admin'), asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const check = weekly.validate(req.body?.config);
    if (check.errors.length) return res.status(422).json({ error: 'Report settings failed validation.', errors: check.errors });
    const config = await weekly.save(id, check.value);
    await activity.logActivity('weekly_report_settings_changed', { guildId: id, actorId: req.managementUser.id, actorName: req.managementUser.username, details: `Guild ${id}: weekly report settings changed`, dedupe: false });
    res.json({ ok: true, config });
  }));
  r.post('/reports/send', asyncHandler(async (req, res) => {
    const id = guild(req, res); if (!id) return;
    const cfg = weekly.get(id).config;
    if (!cfg.channelId) return res.status(422).json({ error: 'Configure a report channel first.' });
    try {
      const result = await weekly.send(ctx.client, id, cfg);
      await activity.logActivity('weekly_report_manual', { guildId: id, actorId: req.managementUser.id, actorName: req.managementUser.username, details: `Guild ${id}: manual weekly report sent`, dedupe: false });
      res.json({ ok: true, period: result.period });
    } catch (err) {
      const safe = ['Server is unavailable to the bot.', 'Report channel lookup is unavailable.', 'Report channel is missing or unavailable.', 'Bot needs View Channel, Send Messages and Embed Links in the report channel.', 'Discord could not deliver the report. Check the channel and bot permissions.'];
      console.error('[weekly-reports] manual send failed:', safe.includes(err.message) ? err.message : 'report generation failed');
      res.status(422).json({ error: safe.includes(err.message) ? err.message : 'Could not generate the report. Check the bot logs.' });
    }
  }));
  return r;
};
