'use strict';
/**
 * dashboard/lib/publicAccess.js — binding policy helpers for the analytics website.
 *
 * Authentication is NOT handled here. Every dashboard page and API is gated by Discord OAuth
 * (dashboard/lib/discordOAuth.js); there is no shared-token mode.
 *
 * This module only answers "which address may the server bind to, and is that address exposed
 * beyond the machine?" so the server can log an accurate warning. Binding publicly is safe only
 * because OAuth is mandatory; when OAuth cannot be configured the dashboard refuses to start.
 */

function bindHost(env = process.env) {
  const raw = String(env.DASHBOARD_BIND || '127.0.0.1').trim();
  return raw || '127.0.0.1';
}

function isLoopbackHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

/** { bind, public } — `public` only describes the bind address, never authorization. */
function publicAccessMode(env = process.env) {
  const bind = bindHost(env);
  return { bind, public: !isLoopbackHost(bind) };
}

/** Only same-origin absolute paths; blocks open redirects. */
function sanitizeNextPath(input) {
  const p = String(input || '/');
  if (!p.startsWith('/') || p.startsWith('//') || p.length > 512) return '/';
  return p;
}

module.exports = { bindHost, isLoopbackHost, publicAccessMode, sanitizeNextPath };
