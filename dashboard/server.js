'use strict';
/**
 * dashboard/server.js — Tiger Market analytics website.
 *
 * Authorization is Discord OAuth only (dashboard/lib/discordOAuth.js). The dashboard refuses to
 * start when the OAuth environment is incomplete or the proxy configuration is unsafe, so a
 * misconfiguration can never expose an unauthenticated dashboard. The bot itself keeps running.
 *
 * Binding defaults to 127.0.0.1. A public bind (DASHBOARD_BIND=0.0.0.0) is supported because every
 * page and API requires a verified Discord session.
 */
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const express = require('express');
const publicAccess = require('./lib/publicAccess');
const { createFromEnvironment, OAuthConfigurationError } = require('./lib/discordOAuth');
const { createDiscordDashboardGate } = require('./lib/discordDashboardGate');

let httpServer = null;
let activeOAuth = null;

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    // Chart.js and JS-rendered avatar/skeleton markup use inline style attributes; scripts stay locked to 'self'.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",   // Discord CDN avatars require https:
    "connect-src 'self'",
    "font-src 'self' data:",
    // The sign-in form posts to /api/management-auth/start, which 302s to discord.com.
    // form-action applies to the final destination (including redirects), so discord.com must be
    // listed or the browser silently refuses to start sign-in.
    "form-action 'self' https://discord.com",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; '));
  next();
}

function openBrowser(url) {
  if (process.env.DASHBOARD_NO_OPEN === 'true' || process.env.CI === 'true') return;
  const cmd = process.platform === 'win32' ? `cmd /c start "" "${url}"`
    : process.platform === 'darwin' ? `open "${url}"`
    : `xdg-open "${url}"`;
  exec(cmd, err => {
    if (err) {
      console.log(`[dashboard] no local browser found (${process.platform}). Open ${url} in your browser, or forward it over SSH: ssh -L ${new URL(url).port || '3000'}:127.0.0.1:${new URL(url).port || '3000'} <user>@<server>`);
      console.log('[dashboard] set DASHBOARD_NO_OPEN=true in .env to silence this message.');
    }
  });
}

/**
 * Start the dashboard. Never throws for port conflicts or OAuth misconfiguration — the bot must
 * keep running. OAuth misconfiguration returns { started: false } so the operator sees a clear
 * error instead of a partially protected website.
 *
 * @param {{client: object, port?: number, oauthFetch?: Function}} options
 * @returns {Promise<{started: boolean, port?: number, error?: string}>}
 */
async function startDashboard({ client, port, oauthFetch } = {}) {
  const publicDir = path.join(__dirname, 'public');
  const app = express();
  app.disable('x-powered-by');

  let oauth, proxyTrust, oauthConfig;
  try {
    ({ oauth, proxyTrust, config: oauthConfig } = createFromEnvironment({ client, env: process.env, fetchImpl: oauthFetch }));
  } catch (error) {
    const reason = error instanceof OAuthConfigurationError
      ? `Discord OAuth configuration is incomplete: ${error.message}`
      : `Discord OAuth could not be initialized: ${error.message}`;
    console.error(`[dashboard] NOT STARTED — ${reason}`);
    console.error('[dashboard] The dashboard fails closed without Discord sign-in. The bot keeps running.');
    return { started: false, error: reason };
  }
  activeOAuth = oauth;
  if (oauthConfig.loginWebhookUrl) {
    console.log('[dashboard] sign-in notifications are enabled: every successful sign-in posts an embed to DASHBOARD_LOGIN_WEBHOOK_URL.');
  }
  if (oauthConfig.loginWebhookRejected) {
    console.warn('[dashboard] DASHBOARD_LOGIN_WEBHOOK_URL is not a Discord webhook URL (https://discord.com/api/webhooks/<id>/<token>); sign-in notifications are disabled.');
  }
  if (oauthConfig.assumeHttps) {
    const bind = String(process.env.DASHBOARD_BIND || '127.0.0.1').trim();
    console.warn(['127.0.0.1', '::1', 'localhost'].includes(bind)
      ? '[dashboard] DASHBOARD_ASSUME_HTTPS is set: every request is treated as HTTPS regardless of headers.'
      : `[dashboard] DASHBOARD_ASSUME_HTTPS is set while binding to ${bind}: make sure this port is reachable only through the HTTPS proxy, or cookies and sign-in can travel over plain HTTP.`);
  }
  if (oauthConfig.devAccessCode) {
    console.warn('[dashboard] DASHBOARD_DEV_ACCESS_CODE is set: the developer access code can open a dashboard session (it cannot change role settings). Unset it once Discord sign-in works.');
  }

  // Never trust forwarded headers unless the operator names the reverse proxy explicitly.
  app.set('trust proxy', proxyTrust);
  app.use(securityHeaders);
  app.use(express.json({ limit: '32kb' }));

  // ── Discord sign-in (the only unauthenticated API surface) ──────────────────
  app.use('/api/management-auth', oauth.router);

  // Role settings manage their own authentication (developer-only writes) so they are mounted
  // before the blanket gate and cannot be reached without it anyway.
  app.use('/api/management-roles', require('./routes/managementRoles')({ client, authenticate: oauth.authenticate, developer: oauth.developer }));

  // ── Every other API requires a freshly verified Discord session ─────────────
  // createDiscordDashboardGate() runs oauth.authenticate and then pins req.query.guildId to the
  // guild verified for this session, so legacy route code can never select another guild.
  app.use('/api', ...createDiscordDashboardGate(oauth));

  const ctx = { client };
  app.use('/api/dashboard', require('./routes/dashboard')(ctx));
  app.use('/api/tickets', require('./routes/tickets')(ctx));
  app.use('/api/staff', require('./routes/staff')(ctx));
  app.use('/api/staff-profiles', require('./routes/staffProfiles')(ctx));
  app.use('/api/afk', require('./routes/afk')(ctx));
  app.use('/api/search', require('./routes/search')(ctx));
  app.use('/api/performance', require('./routes/performance')(ctx));
  app.use('/api/heatmap', require('./routes/heatmap')(ctx));
  app.use('/api/embeds', require('./routes/embeds')(ctx));
  app.use('/api/autoresponder', require('./routes/autoresponder')(ctx));
  app.use('/api/history', require('./routes/history')(ctx));
  app.use('/api/categories', require('./routes/categories')(ctx));
  app.use('/api/activity', require('./routes/activity')(ctx));
  app.use('/api/export', require('./routes/exports')(ctx));
  app.use('/api/settings', require('./routes/settings')(ctx));
  app.use('/api/panels', require('./routes/panels')(ctx));
  app.use('/api/ticket-settings', require('./routes/ticketSettings')(ctx));
  app.use('/api/cooldowns', require('./routes/cooldowns')(ctx));
  app.use('/api/applications', require('./routes/applications')(ctx));
  app.use('/api/staff-tracker', require('./routes/staffTracker')(ctx));
  app.use('/api/status', require('./routes/status')(ctx));

  app.use('/api', (req, res) => res.status(404).json({ error: `Unknown endpoint: ${req.method} ${req.path}` }));
  // API error handler (4-arg) must precede the generic static handler so API errors keep their status codes.
  app.use('/api', (err, req, res, next) => {
    const status = Number.isInteger(err.statusCode) ? err.statusCode : (Number.isInteger(err.status) ? err.status : 500);
    if (status >= 500) console.error('[dashboard] API error:', err);
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : String(err.message || err) });
  });

  // ── Pages: the SPA requires a live Discord session; assets do not ──────────
  const requirePageSession = (req, res, next) => {
    if (oauth.hasSession(req)) return next();
    return res.redirect('/login');
  };
  app.get('/', requirePageSession, (req, res) => res.sendFile(path.join(publicDir, 'index.html')));
  app.get('/index.html', requirePageSession, (req, res) => res.redirect('/'));
  app.get('/login', (req, res) => {
    if (oauth.hasSession(req)) return res.redirect('/');
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(path.join(publicDir, 'discord-login.html'));
  });
  // The sign-in script carries behaviour fixes operators depend on; never let a proxy serve a
  // stale copy of it (the page itself is already no-store).
  app.get('/js/login.js', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(publicDir, 'js', 'login.js'));
  });
  app.use(express.static(publicDir, { index: false, fallthrough: false, maxAge: 0 }));
  app.use((err, req, res, next) => {
    const status = Number.isInteger(err.statusCode) ? err.statusCode : (Number.isInteger(err.status) ? err.status : null);
    if (status && status >= 400 && status < 500) return res.status(status).json({ error: 'Not found' });
    console.error('[dashboard] static error:', err.message);
    res.status(500).json({ error: 'Static asset error' });
  });

  const access = publicAccess.publicAccessMode();
  console.log(`[dashboard] Discord sign-in redirect URI: ${oauth.redirectUri}`);
  if (proxyTrust === false && String(oauth.redirectUri).startsWith('https://')) {
    console.warn('[dashboard] OAuth redirect URI is HTTPS but no trusted proxy is configured. Requests reaching this');
    console.warn('[dashboard] process over plain HTTP will be refused (fail closed). Set DASHBOARD_TRUST_PROXY=loopback');
    console.warn('[dashboard] when a reverse proxy on this host terminates TLS and overwrites X-Forwarded-Proto.');
  }
  if (access.public) {
    console.warn(`[dashboard] Exposed on ${access.bind}: every page and API requires a verified Discord session.`);
    console.warn('[dashboard] This server does not terminate TLS — terminate HTTPS at the hosting proxy and keep the port firewalled to that proxy.');
  }

  const actualPort = Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 3000;
  const actualHost = access.bind || '127.0.0.1';
  return new Promise(resolve => {
    const server = app.listen(actualPort, actualHost);
    server.once('error', err => {
      if (err.code === 'EADDRINUSE') {
        resolve({ started: false, error: `Port ${actualPort} is already in use. Set DASHBOARD_PORT in .env to choose another port.` });
      } else if (err.code === 'EACCES') {
        resolve({ started: false, error: `Permission denied binding ${actualHost}:${actualPort}.` });
      } else {
        resolve({ started: false, error: `${err.code || 'ERROR'}: ${err.message}` });
      }
    });
    server.once('listening', () => {
      httpServer = server;
      const localUrl = `http://127.0.0.1:${actualPort}`;
      console.log(access.public
        ? `[dashboard] listening on ${actualHost}:${actualPort} (public bind — Discord sign-in required at /login)`
        : `[dashboard] listening on ${localUrl} (localhost only — Discord sign-in required at /login)`);
      if (!access.public) openBrowser(localUrl);
      resolve({ started: true, port: actualPort, public: access.public });
    });
  });
}

/** Gracefully close the HTTP server (called on SIGINT/SIGTERM). */
async function stopDashboard() {
  if (activeOAuth) { try { activeOAuth.clear(); } catch { /* ignore */ } activeOAuth = null; }
  if (!httpServer) return;
  const server = httpServer;
  httpServer = null;
  await new Promise(resolve => {
    server.close(() => resolve());
    // Force-resolve after 5s rather than hang shutdown.
    setTimeout(resolve, 5000).unref();
  });
}

module.exports = { startDashboard, stopDashboard };
