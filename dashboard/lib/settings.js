'use strict';
/** dashboard/lib/settings.js — dashboard settings persisted in data/dashboard-settings.json. */
const paths = require('./paths');
const { getStore } = require('./safe-json');
const { assertTimeZone } = require('./tz');
const { PRESETS, DEFAULT_RANGE } = require('./stats');

const DEFAULTS = () => ({
  version: 1,
  theme: 'dark',
  refreshMs: 10000,
  defaultRange: DEFAULT_RANGE,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
});

function store() {
  return getStore(paths.settingsFile(), DEFAULTS());
}

function normalize(data) {
  const d = DEFAULTS();
  data = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return {
    version: 1,
    theme: data.theme === 'light' ? 'light' : 'dark',
    refreshMs: Number.isInteger(data.refreshMs) ? Math.min(Math.max(data.refreshMs, 2000), 120000) : d.refreshMs,
    defaultRange: PRESETS.includes(data.defaultRange) ? data.defaultRange : d.defaultRange,
    timezone: assertTimeZone(data.timezone) ? data.timezone : d.timezone,
  };
}

function checkGuildId(guildId) {
  if (guildId != null && (typeof guildId !== 'string' || !/^\d{5,25}$/.test(guildId))) throw new Error('Invalid authorized server');
}
function getSettingsSync(guildId) {
  checkGuildId(guildId);
  const data = store().readSync();
  return normalize(guildId ? data.guilds?.[guildId] : data);
}

function validateSettings(input, existing = getSettingsSync()) {
  const errors = [];
  const out = { ...existing };
  if (input.theme !== undefined) {
    if (input.theme === 'dark' || input.theme === 'light') out.theme = input.theme;
    else errors.push('theme must be "dark" or "light"');
  }
  if (input.refreshMs !== undefined) {
    const v = Number(input.refreshMs);
    if (Number.isInteger(v) && v >= 2000 && v <= 120000) out.refreshMs = v;
    else errors.push('refreshMs must be an integer between 2000 and 120000');
  }
  if (input.defaultRange !== undefined) {
    if (PRESETS.includes(input.defaultRange)) out.defaultRange = input.defaultRange;
    else errors.push(`defaultRange must be one of ${PRESETS.join(', ')}`);
  }
  if (input.timezone !== undefined) {
    if (typeof input.timezone === 'string' && assertTimeZone(input.timezone)) out.timezone = input.timezone;
    else errors.push('timezone must be a valid IANA timezone (e.g. "Pacific/Auckland")');
  }
  return { ok: errors.length === 0, errors, value: out };
}

async function saveSettings(input, guildId) {
  checkGuildId(guildId);
  let value;
  await store().update(doc => {
    const existing = normalize(guildId ? doc.guilds?.[guildId] : doc);
    const result = validateSettings(input, existing);
    if (!result.ok) { const err = new Error(result.errors.join('; ')); err.statusCode = 400; throw err; }
    value = result.value;
    if (!guildId) return { ...doc, ...value };
    if (!doc.guilds || typeof doc.guilds !== 'object' || Array.isArray(doc.guilds)) doc.guilds = {};
    doc.guilds[guildId] = value;
    return doc;
  });
  return value;
}

module.exports = { getSettingsSync, saveSettings, validateSettings };
