'use strict';
// Cooldown configuration and clear markers are dashboard-owned per-guild data. Ticket creation
// times remain the source of truth: this avoids a second post-creation write that could be lost
// on restart. A global rule examines any prior ticket; a type rule examines that type only.
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('../dashboard/lib/paths');
const { getStore } = require('../dashboard/lib/safe-json');
const { readData } = require('./store');
const { memberHasRole } = require('./blacklist');
const FILE = path.join(DATA_DIR, 'ticket-cooldowns.json');
const DEFAULT = { version: 1, guilds: {} };
const MAX_SECONDS = 365 * 86400;
const TYPE_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const ID_RE = /^\d{5,25}$/;
const GUILD_RE = /^[a-zA-Z0-9-]{1,64}$/;
const initialConfig = () => ({ enabled: false, globalSeconds: 0, categorySeconds: {}, bypassRoleIds: [] });

function validateConfig(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { errors: ['Settings must be an object.'] };
  if (typeof input.enabled !== 'boolean') errors.push('Enabled must be true or false.');
  const duration = (value, label) => {
    if (!Number.isInteger(value) || value < 0 || value > MAX_SECONDS) { errors.push(`${label} must be a whole number of seconds from 0 to ${MAX_SECONDS}.`); return 0; }
    return value;
  };
  const globalSeconds = duration(input.globalSeconds, 'Global cooldown');
  const categorySeconds = {};
  if (!input.categorySeconds || typeof input.categorySeconds !== 'object' || Array.isArray(input.categorySeconds) || Object.keys(input.categorySeconds).length > 25) errors.push('Category cooldowns must be an object with at most 25 ticket types.');
  else for (const [key, value] of Object.entries(input.categorySeconds)) {
    if (!TYPE_RE.test(key) || key === 'constructor') errors.push('Invalid ticket type ID.');
    else categorySeconds[key] = duration(value, `Cooldown for ${key}`);
  }
  if (!Array.isArray(input.bypassRoleIds) || input.bypassRoleIds.length > 25 || input.bypassRoleIds.some(id => typeof id !== 'string' || !ID_RE.test(id))) errors.push('Bypass roles must be a list of up to 25 Discord role IDs.');
  return { errors, value: { enabled: input.enabled, globalSeconds, categorySeconds, bypassRoleIds: Array.isArray(input.bypassRoleIds) ? [...new Set(input.bypassRoleIds)] : [] } };
}
function assertGuild(guildId) { if (typeof guildId !== 'string' || !GUILD_RE.test(guildId) || guildId === 'constructor') throw new Error('Invalid guild ID'); }
function validateDoc(doc) {
  if (!doc || doc.version !== 1 || !doc.guilds || typeof doc.guilds !== 'object' || Array.isArray(doc.guilds)) throw new Error('Cooldown storage invalid');
  for (const [id, record] of Object.entries(doc.guilds)) {
    assertGuild(id);
    if (!record || validateConfig(record.config).errors.length || !record.cleared || typeof record.cleared !== 'object' || Array.isArray(record.cleared) || Object.entries(record.cleared).some(([key, value]) => !ID_RE.test(key) || !Number.isSafeInteger(value) || value < 0)) throw new Error('Cooldown storage invalid');
  }
}
function ensureValidFile() {
  if (!fs.existsSync(FILE)) {
    // A missing primary with a backup is not a new install: never silently reset enforcement.
    if (fs.existsSync(FILE + '.bak')) throw new Error('Cooldown storage is missing; operator recovery required');
    return;
  }
  try { validateDoc(JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { throw new Error('Cooldown storage is unreadable or invalid; operator recovery required'); }
}
function fileStore() { ensureValidFile(); return getStore(FILE, DEFAULT); }
function recordFor(doc, guildId) { return doc.guilds[guildId] || { config: initialConfig(), cleared: {} }; }
function getRecord(guildId) {
  assertGuild(guildId);
  const s = fileStore();
  try { const doc = JSON.parse(fs.readFileSync(s.filePath, 'utf8')); validateDoc(doc); return recordFor(doc, guildId); }
  catch { throw new Error('Cooldown storage is unreadable or invalid; operator recovery required'); }
}
async function saveConfig(guildId, input) {
  assertGuild(guildId);
  const checked = validateConfig(input);
  if (checked.errors.length) { const err = new Error(checked.errors.join(' ')); err.statusCode = 422; throw err; }
  const s = fileStore();
  await s.update(doc => { validateDoc(doc); const record = recordFor(doc, guildId); doc.guilds[guildId] = { ...record, config: checked.value }; return doc; }, { strict: true });
  return checked.value;
}
async function clearMember(guildId, userId, now = Date.now()) {
  assertGuild(guildId);
  if (typeof userId !== 'string' || !ID_RE.test(userId)) { const err = new Error('Member ID must be a Discord user ID (5–25 digits).'); err.statusCode = 422; throw err; }
  const s = fileStore();
  await s.update(doc => { validateDoc(doc); const record = recordFor(doc, guildId); record.cleared[userId] = now; doc.guilds[guildId] = record; return doc; }, { strict: true });
}
function calculate(record, tickets, guildId, userId, type, now = Date.now()) {
  const cfg = record.config;
  if (!cfg.enabled) return null;
  const cutoff = record.cleared[userId] || 0;
  let globalUntil = 0, typeUntil = 0;
  for (const ticket of tickets) {
    if (!ticket || ticket.guildId !== guildId || ticket.ownerId !== userId) continue;
    const at = Date.parse(ticket.createdAt || '');
    if (!Number.isFinite(at) || at <= cutoff) continue;
    if (cfg.globalSeconds > 0) globalUntil = Math.max(globalUntil, at + cfg.globalSeconds * 1000);
    if (ticket.type === type && cfg.categorySeconds[type] > 0) typeUntil = Math.max(typeUntil, at + cfg.categorySeconds[type] * 1000);
  }
  const until = Math.max(globalUntil, typeUntil);
  return until > now ? { until, remainingMs: until - now } : null;
}
async function check(guildId, userId, type, member, now = Date.now()) {
  const record = getRecord(guildId);
  if (!record.config.enabled || record.config.bypassRoleIds.some(id => memberHasRole(member, id))) return null;
  const data = await readData();
  return calculate(record, Object.values(data.tickets || {}), guildId, userId, type, now);
}
async function active(guildId, types, now = Date.now()) {
  const record = getRecord(guildId);
  if (!record.config.enabled) return [];
  const data = await readData();
  const tickets = Object.values(data.tickets || {}).filter(t => t && t.guildId === guildId && ID_RE.test(t.ownerId || ''));
  const users = new Map();
  for (const t of tickets) {
    if (!users.has(t.ownerId)) users.set(t.ownerId, { name: t.ownerName || null, tickets: [] });
    const entry = users.get(t.ownerId); entry.tickets.push(t); if (t.ownerName) entry.name = t.ownerName;
  }
  const results = [];
  for (const [userId, entry] of users) {
    const perType = {};
    for (const type of types) { const result = calculate(record, entry.tickets, guildId, userId, type.id, now); if (result) perType[type.id] = result.until; }
    if (Object.keys(perType).length) results.push({ userId, userName: entry.name, perType });
  }
  return results;
}
function message(result) {
  const seconds = Math.ceil(result.remainingMs / 1000), days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), minutes = Math.floor(seconds % 3600 / 60), secs = seconds % 60;
  const parts = [[days, 'day'], [hours, 'hour'], [minutes, 'minute'], [secs, 'second']].filter(([n]) => n).map(([n, label]) => `${n} ${label}${n === 1 ? '' : 's'}`);
  return `You are on a ticket cooldown. Please wait ${parts.join(' ')} before opening this ticket. (Available <t:${Math.ceil(result.until / 1000)}:R>.)`;
}
module.exports = { getRecord, saveConfig, clearMember, check, active, message, validateConfig, calculate };
