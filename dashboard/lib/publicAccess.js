'use strict';
/**
 * dashboard/lib/publicAccess.js — OPTIONAL shared-hosting mode for the analytics website.
 *
 * Default (secure): the dashboard binds to 127.0.0.1 and requires no token.
 *
 * Shared hosting (opt-in): set DASHBOARD_BIND=0.0.0.0 (or another non-loopback address) AND
 * DASHBOARD_ACCESS_TOKEN with at least MIN_TOKEN_LENGTH random characters. The dashboard then
 * serves publicly but requires a token login; sessions are stateless HMAC cookies.
 *
 * SAFETY RULE: a non-loopback bind WITHOUT a strong token is refused outright — there is no
 * code path that serves the dashboard publicly and unauthenticated.
 */
const crypto = require('crypto');

const MIN_TOKEN_LENGTH = 16;
const SESSION_COOKIE = 'orchard_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function bindHost() {
  const raw = String(process.env.DASHBOARD_BIND || '127.0.0.1').trim();
  return raw || '127.0.0.1';
}

function isLoopbackHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

function accessToken() { return String(process.env.DASHBOARD_ACCESS_TOKEN || ''); }

/** Returns { public, bind, tokenOk, reason } — reason explains a refusal in public mode. */
function publicAccessMode(env = process.env) {
  const bind = String(env.DASHBOARD_BIND || '127.0.0.1').trim() || '127.0.0.1';
  const token = String(env.DASHBOARD_ACCESS_TOKEN || '');
  if (isLoopbackHost(bind)) return { public: false, bind, tokenOk: true, reason: null };
  if (token.length < MIN_TOKEN_LENGTH) {
    return { public: false, bind, tokenOk: false, reason: `DASHBOARD_BIND=${bind} is not a loopback address but DASHBOARD_ACCESS_TOKEN is missing or shorter than ${MIN_TOKEN_LENGTH} characters — refusing to expose the dashboard publicly` };
  }
  return { public: true, bind, tokenOk: true, reason: null };
}

function createSessionValue(token) {
  return crypto.createHmac('sha256', token).update('orchard-dashboard-session-v1').digest('hex');
}

function isValidSessionValue(value, token) {
  if (!token || !value) return false;
  const expected = createSessionValue(token);
  const a = Buffer.from(String(value));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function tokenMatches(candidate, token) {
  if (!token) return false;
  const a = Buffer.from(String(candidate || ''));
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function cookieValueFromHeader(header, name = SESSION_COOKIE) {
  const raw = String(header || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function sanitizeNextPath(input) {
  const p = String(input || '/');
  // Only same-origin absolute paths; blocks open redirects to external hosts.
  if (!p.startsWith('/') || p.startsWith('//')) return '/';
  if (p.length > 512) return '/';
  return p;
}

/** Sliding-window rate limiter for the login endpoint. */
function createRateLimiter({ windowMs, maxFailures }) {
  const hits = new Map(); // ip -> { count, resetAt }
  return {
    isLimited(ip) {
      const now = Date.now();
      const hit = hits.get(ip);
      if (hit && hit.resetAt > now && hit.count >= maxFailures) return true;
      return false;
    },
    recordFailure(ip) {
      const now = Date.now();
      const hit = hits.get(ip);
      if (!hit || hit.resetAt <= now) hits.set(ip, { count: 1, resetAt: now + windowMs });
      else hit.count += 1;
      // keep the map bounded
      if (hits.size > 5000) for (const [k, v] of hits) { if (v.resetAt <= now) hits.delete(k); }
    },
    recordSuccess(ip) { hits.delete(ip); },
  };
}

module.exports = {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  MIN_TOKEN_LENGTH,
  bindHost,
  isLoopbackHost,
  publicAccessMode,
  createSessionValue,
  isValidSessionValue,
  tokenMatches,
  cookieValueFromHeader,
  sanitizeNextPath,
  createRateLimiter,
};
