'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { DATA_DIR } = require('./paths');
const { getStore } = require('./safe-json');
const { assertTimeZone, partsInTz, dayKey } = require('./tz');
const settings = require('./settings');
const store = require('../../src/store');
const activity = require('./activity');
const perf = require('./performance');
const FILE = path.join(DATA_DIR, 'weekly-reports.json');
const LOCK = FILE + '.scheduler.lock';
const SECTIONS = ['statistics', 'changes', 'active', 'inactive'];
const defaults = () => ({ enabled: false, channelId: '', day: 1, time: '09:00', timezone: '', sections: [...SECTIONS] });
let timer = null, ticking = false;
function validate(c) {
  const errors = [];
  if (!c || typeof c !== 'object' || Array.isArray(c)) return { errors: ['Invalid report settings.'] };
  if (typeof c.enabled !== 'boolean') errors.push('Enabled must be true or false.');
  if (typeof c.channelId !== 'string' || (c.channelId && !/^\d{5,25}$/.test(c.channelId))) errors.push('Channel must be a Discord channel ID.');
  if (c.enabled && !c.channelId) errors.push('A destination channel is required when enabled.');
  if (!Number.isInteger(c.day) || c.day < 0 || c.day > 6) errors.push('Day must be 0 (Sunday) through 6 (Saturday).');
  if (typeof c.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time)) errors.push('Time must be HH:MM.');
  if (typeof c.timezone !== 'string' || (c.timezone && !assertTimeZone(c.timezone))) errors.push('Timezone must be a valid IANA timezone or empty to use dashboard timezone.');
  if (!Array.isArray(c.sections) || !c.sections.length || c.sections.some(x => !SECTIONS.includes(x)) || new Set(c.sections).size !== c.sections.length) errors.push('Choose one or more valid report sections.');
  return { errors, value: { enabled: c.enabled, channelId: c.channelId, day: c.day, time: c.time, timezone: c.timezone, sections: c.sections } };
}
function file() {
  if (!fs.existsSync(FILE) && fs.existsSync(FILE + '.bak')) throw new Error('Weekly report storage missing; manual recovery required');
  if (fs.existsSync(FILE)) {
    try { const doc = JSON.parse(fs.readFileSync(FILE, 'utf8')); checkDoc(doc); } catch { throw new Error('Weekly report storage unreadable; manual recovery required'); }
  }
  return getStore(FILE, { version: 1, guilds: {} });
}
function checkDoc(doc) {
  if (!doc || doc.version !== 1 || !doc.guilds || typeof doc.guilds !== 'object' || Array.isArray(doc.guilds)) throw new Error('Invalid report storage');
  for (const [id, rec] of Object.entries(doc.guilds)) if (!/^[a-zA-Z0-9-]{1,64}$/.test(id) || id === 'constructor' || !rec || validate(rec.config).errors.length || (rec.lastAttempt != null && (typeof rec.lastAttempt !== 'object' || !/^\d{4}-\d{2}-\d{2}$/.test(rec.lastAttempt.day) || !['reserved', 'sent', 'failed'].includes(rec.lastAttempt.status)))) throw new Error('Invalid report storage');
}
function document() { const s = file(); const doc = JSON.parse(fs.readFileSync(s.filePath, 'utf8')); checkDoc(doc); return doc; }
function get(guild) { return document().guilds[guild] || { config: defaults(), lastAttempt: null }; }
async function save(guild, cfg) {
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(guild) || guild === 'constructor') throw new Error('Invalid guild');
  const v = validate(cfg); if (v.errors.length) { const e = new Error(v.errors.join(' ')); e.statusCode = 422; throw e; }
  await file().update(doc => { checkDoc(doc); const old = doc.guilds[guild] || { lastAttempt: null }; doc.guilds[guild] = { ...old, config: v.value }; return doc; }, { strict: true });
  return v.value;
}
async function reserve(guild, day, expected) {
  let claimed = false;
  await file().update(doc => {
    checkDoc(doc); const rec = doc.guilds[guild];
    if (rec && rec.config.enabled && JSON.stringify(rec.config) === JSON.stringify(expected) && rec.lastAttempt?.day !== day) { rec.lastAttempt = { day, status: 'reserved', at: new Date().toISOString() }; claimed = true; }
    return doc;
  }, { strict: true });
  return claimed;
}
async function finish(guild, day, status) {
  await file().update(doc => { checkDoc(doc); const rec = doc.guilds[guild]; if (rec?.lastAttempt?.day === day) rec.lastAttempt.status = status; return doc; }, { strict: true });
}
function roster(data, guild) {
  const out = new Set();
  for (const t of Object.values(data.tickets || {})) if (t && t.guildId === guild) {
    for (const id of [...(Array.isArray(t.staffIds) ? t.staffIds : []), ...Object.keys(t.messagesByStaff || {}), t.firstResponderId]) if (typeof id === 'string' && /^\d{5,25}$/.test(id)) out.add(id);
  }
  return [...out];
}
const count = n => n == null ? 'No data' : String(n);
function safeName(s) { return String(s || 'No data').replace(/[\\`*_~|<>@]/g, '').slice(0, 60); }
function delta(a, b) { return a == null || b == null ? 'No data' : `${a - b >= 0 ? '+' : ''}${a - b}`; }
function duration(n) { return n == null ? 'No data' : `${Math.round(n / 60000)} min`; }
function durationDelta(a, b) { if (a == null || b == null) return 'No data'; const n = Math.round((a - b) / 60000); return `${n >= 0 ? '+' : ''}${n} min`; }
async function generate(guild, cfg, now = new Date()) {
  const timezone = cfg.timezone || settings.getSettingsSync().timezone;
  const period = perf.previousWeek(now, timezone), data = await store.readData();
  const rows = perf.compare(Object.values(data.tickets || {}), activity.readActivity(), guild, roster(data, guild), period);
  return { period, rows };
}
function embed(report, cfg) {
  const { period, rows } = report;
  const e = new EmbedBuilder().setColor(0xA435FF).setTitle('Weekly staff performance — recorded evidence').setDescription(`Full local days ${period.from} through ${period.to} (${period.timezone}). Ticket volume is not a measure of staff quality.\nData can be incomplete; No data is not zero. Showing up to 8 staff with recorded evidence, sorted by ID.`);
  const active = rows.filter(r => r.recordedActivity != null).sort((a, b) => a.id.localeCompare(b.id));
  if (cfg.sections.includes('statistics')) {
    const lines = active.slice(0, 8).map(r => `**${safeName(r.name || r.id)}** · participated ${count(r.participated)}, handled ${count(r.handled)}, closed ${count(r.closed)}, recorded solo ${count(r.solo)}, messages ${count(r.messages)}\nResponse ${duration(r.avgFirstResponseMs)} (n=${r.responseSamples}) · handling ${duration(r.avgHandlingMs)} (n=${r.handlingSamples})`);
    e.addFields({ name: 'Ticket statistics', value: lines.join('\n').slice(0, 1000) || 'No data' });
  }
  if (cfg.sections.includes('changes')) {
    const lines = active.slice(0, 8).map(r => `${safeName(r.name || r.id)}: participated ${delta(r.participated, r.previous.participated)}, handled ${delta(r.handled, r.previous.handled)}, closed ${delta(r.closed, r.previous.closed)}, solo ${delta(r.solo, r.previous.solo)}, messages ${delta(r.messages, r.previous.messages)}, response ${durationDelta(r.avgFirstResponseMs, r.previous.avgFirstResponseMs)}, handling ${durationDelta(r.avgHandlingMs, r.previous.avgHandlingMs)}`);
    e.addFields({ name: `Change vs ${period.previousFrom}–${period.previousTo}`, value: lines.join('\n').slice(0, 1000) || 'No data' });
  }
  if (cfg.sections.includes('active')) e.addFields({ name: 'Most active staff', value: 'No data — incomplete historical event coverage prevents a comparable ranking.' });
  if (cfg.sections.includes('inactive')) e.addFields({ name: 'No recorded activity', value: 'No data — the bot cannot verify a complete current staff roster or historical event coverage.' });
  return e.setFooter({ text: 'Timestamped evidence only; older aggregate messages cannot be assigned to weeks. Solo is unavailable. Recorded staff IDs may include unverified closers.' });
}
async function send(client, guildId, cfg, now = new Date()) {
  const guild = client?.guilds?.cache?.get(guildId);
  if (!guild) throw new Error('Server is unavailable to the bot.');
  if (!guild.channels || typeof guild.channels.fetch !== 'function') throw new Error('Report channel lookup is unavailable.');
  const channel = await guild.channels.fetch(cfg.channelId).catch(() => null);
  if (!channel || channel.guildId !== guildId || typeof channel.isTextBased !== 'function' || !channel.isTextBased() || typeof channel.send !== 'function') throw new Error('Report channel is missing or unavailable.');
  const me = guild.members?.me, perms = me && channel.permissionsFor?.(me);
  if (!perms || !perms.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) throw new Error('Bot needs View Channel, Send Messages and Embed Links in the report channel.');
  const report = await generate(guildId, cfg, now);
  try { await channel.send({ embeds: [embed(report, cfg)], allowedMentions: { parse: [] } }); }
  catch (error) { console.error('[weekly-reports] Discord send failed:', String(error?.code || 'unknown')); throw new Error('Discord could not deliver the report. Check the channel and bot permissions.'); }
  return report;
}
async function tick(client, now = new Date()) {
  if (ticking) return;
  ticking = true; let fd;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    try { fd = fs.openSync(LOCK, 'wx', 0o600); fs.writeFileSync(fd, String(process.pid)); }
    catch (e) { if (e.code === 'EEXIST') return; throw e; }
    const doc = document();
    for (const [guild, rec] of Object.entries(doc.guilds)) {
      const c = rec.config; if (!c.enabled) continue;
      const tz = c.timezone || settings.getSettingsSync().timezone, local = partsInTz(now, tz), date = dayKey(now, tz);
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      const [hour, minute] = c.time.split(':').map(Number);
      if (weekday !== c.day || local.hour * 60 + local.minute < hour * 60 + minute) continue;
      if (!await reserve(guild, date, c)) continue;
      try { await send(client, guild, c, now); await finish(guild, date, 'sent'); }
      catch (err) { console.error('[weekly-reports] delivery failed:', err.message); await finish(guild, date, 'failed'); }
    }
  } catch (err) { console.error('[weekly-reports] scheduler error:', err.message); }
  finally { if (fd != null) { try { fs.closeSync(fd); fs.unlinkSync(LOCK); } catch { /* the lock file may already be gone */ } } ticking = false; }
}
function start(client) { if (timer) return; tick(client); timer = setInterval(() => tick(client), 30000); timer.unref(); }
function stop() { if (timer) clearInterval(timer); timer = null; }
module.exports = { defaults, validate, get, save, generate, embed, send, start, stop, roster, tick };
