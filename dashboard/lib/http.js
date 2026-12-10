'use strict';
/** dashboard/lib/http.js — shared helpers for API routes. */
const settings = require('./settings');
const stats = require('./stats');

const asyncHandler = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function timezone(guildId) { return settings.getSettingsSync(guildId).timezone; }

/** Resolve the shared date-range query (?range=&from=&to=) or throw 400. */
function rangeFromQuery(req) { return stats.resolveRange(req.query, timezone(req.managementGuildId)); }

function parsePage(req, { defaultSize = 20, maxSize = 50 } = {}) {
  const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
  const pageSize = Math.min(maxSize, Math.max(1, Number.parseInt(String(req.query.pageSize || String(defaultSize)), 10) || defaultSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function publicEvent(e) {
  if (!e) return e;
  const { key, ...rest } = e;
  return rest;
}

module.exports = { asyncHandler, timezone, rangeFromQuery, parsePage, publicEvent };
