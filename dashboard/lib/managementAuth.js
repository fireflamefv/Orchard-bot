'use strict';
const crypto = require('node:crypto');
const express = require('express');
const accounts = require('./managementAccounts');
const { createRateLimiter } = require('./publicAccess');
const COOKIE = 'orchard_management';
const TTL = 8 * 60 * 60 * 1000;
const sessions = new Map(); // Random bearer tokens, never stored on disk; restart signs everyone out.
const limiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxFailures: 8 });

function sameOrigin(req) {
  try { const url = new URL(req.get('origin')); return (url.protocol === 'https:' || url.protocol === 'http:') && url.host === req.get('host') && url.protocol === (req.secure ? 'https:' : 'http:'); } catch { return false; }
}
function cookie(req) {
  const match = String(req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='));
  const value = match ? match.slice(COOKIE.length + 1) : '';
  return /^[a-f0-9]{64}$/.test(value) ? value : null;
}
function current(req) {
  const token = cookie(req); if (!token) return null;
  const session = sessions.get(token); if (!session) return null;
  if (session.expires <= Date.now()) { sessions.delete(token); return null; }
  const account = accounts.lookup(session.id);
  if (!account || account.revision !== session.revision) { sessions.delete(token); return null; }
  return account;
}
function requireManagement(role = 'manager') {
  if (!['manager', 'admin'].includes(role)) throw new Error('Unknown management permission');
  return (req, res, next) => {
    // Set only by the server-side Discord OAuth verifier, never from request data.
    if (req.discordRoleAuth === true && req.managementUser && req.managementGuildId) return next();
    try {
      if (req.app.locals.managementHttpsRequired && !req.secure) return res.status(403).json({ error: 'Management access requires HTTPS' });
      const account = current(req);
      if (!account) return res.status(401).json({ error: 'Individual management sign-in required' });
      if (role === 'admin' && account.role !== 'admin') return res.status(403).json({ error: 'Administrator access required' });
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !sameOrigin(req)) return res.status(403).json({ error: 'Same-origin request required' });
      req.managementUser = account; return next();
    } catch (err) { console.error('[management] account verification failed:', err.message); return res.status(503).json({ error: 'Management authentication unavailable' }); }
  };
}
function router({ publicMode }) {
  const r = express.Router();
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  r.post('/login', async (req, res) => {
    if (!sameOrigin(req) || !req.is('application/json')) return res.status(403).json({ error: 'Same-origin JSON request required' });
    if (publicMode && !req.secure) return res.status(403).json({ error: 'Management login requires HTTPS through a trusted proxy' });
    const ip = req.ip || 'unknown';
    if (limiter.isLimited(ip)) return res.status(429).json({ error: 'Too many sign-in attempts; try again later' });
    limiter.recordFailure(ip); // Count before the expensive hash to limit concurrent attempts.
    try {
      const account = await accounts.verify(req.body?.username, req.body?.password);
      if (!account) return res.status(401).json({ error: 'Invalid credentials' });
      limiter.recordSuccess(ip);
      const old = cookie(req); if (old) sessions.delete(old);
      // Bound memory and purge expired sessions on login.
      for (const [key, session] of sessions) if (session.expires <= Date.now()) sessions.delete(key);
      if (sessions.size >= 1000) return res.status(503).json({ error: 'Too many active management sessions' });
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { id: account.id, revision: account.revision, expires: Date.now() + TTL });
      res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/', maxAge: TTL });
      return res.json({ user: { id: account.id, username: account.username, role: account.role } });
    } catch (err) { console.error('[management] login failed:', err.message); return res.status(503).json({ error: 'Management authentication unavailable' }); }
  });
  r.get('/session', requireManagement(), (req, res) => res.json({ user: { id: req.managementUser.id, username: req.managementUser.username, role: req.managementUser.role } }));
  r.get('/admin-check', requireManagement('admin'), (req, res) => res.json({ authorized: true }));
  r.post('/logout', requireManagement(), (req, res) => { sessions.delete(cookie(req)); res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/' }); res.json({ ok: true }); });
  return r;
}
function clearSessions() { sessions.clear(); }
module.exports = { router, requireManagement, clearSessions };
