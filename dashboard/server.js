'use strict';
/** dashboard/server.js — Local analytics website. Defaults to 127.0.0.1-only; optional token-gated public bind via DASHBOARD_BIND + DASHBOARD_ACCESS_TOKEN. */
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const express = require('express');
const paths = require('./lib/paths');
const { getSettingsSync } = require('./lib/settings');
const publicAccess = require('./lib/publicAccess');

let httpServer = null;

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    // Chart.js and JS-rendered avatar/skeleton markup use inline style attributes; scripts stay locked to 'self'.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",   // Discord CDN avatars require https:
    "connect-src 'self'",
    "font-src 'self' data:",
    "frame-ancestors 'none'",
  ].join('; '));
  next();
}

const LOGIN_LOGO_SRC = 'data:image/png;base64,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';

function loginPageHtml(error, next) {
  const msg = error ? `<div class="err" role="alert">${String(error).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div>` : '';
  const safeNext = publicAccess.sanitizeNextPath(next);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Orchard Dashboard</title>
<link rel="icon" type="image/png" href="${LOGIN_LOGO_SRC}">
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:28px 16px;font-family:'Inter',-apple-system,'Segoe UI',Roboto,sans-serif;color:#f4f4f8;
background:radial-gradient(1100px 600px at 50% -10%, #1c1226 0%, #121017 42%, #0b0b10 100%)}
.card{width:min(880px,100%);background:linear-gradient(180deg,#15151d 0%,#121219 100%);border:1px solid rgba(255,255,255,.07);border-radius:20px;padding:34px 40px 30px;box-shadow:0 40px 90px rgba(0,0,0,.55)}
.brand{display:flex;align-items:center;gap:26px}
.brand img{width:96px;height:96px;object-fit:contain;filter:drop-shadow(0 6px 18px rgba(168,85,247,.35))}
.brand-divider{width:2px;align-self:stretch;background:linear-gradient(180deg,transparent,rgba(192,132,252,.85) 22%,rgba(192,132,252,.85) 78%,transparent)}
.brand h1{margin:0;font-size:clamp(28px,4.6vw,44px);font-weight:800;letter-spacing:-0.02em;color:#ffffff}
.brand p{margin:10px 0 0;font-size:clamp(14px,1.8vw,18px);color:#a6a8bc}
hr{border:0;border-top:1px solid rgba(255,255,255,.08);margin:26px 0}
.section-label{display:block;font-size:13px;font-weight:700;letter-spacing:.06em;color:#8f93aa;margin:0 0 10px;text-transform:uppercase}
.input-wrap{position:relative}
.input-wrap svg{position:absolute;left:18px;top:50%;transform:translateY(-50%);width:24px;height:24px;color:#6d7086;pointer-events:none}
input[type=password]{width:100%;height:62px;padding:0 18px 0 56px;border-radius:12px;border:1px solid #252532;background:#0e0e15;color:#f4f4f8;font-size:19px;outline:none;caret-color:#a855f7;transition:border-color .15s, box-shadow .15s}
input[type=password]::placeholder{color:#565a70}
input[type=password]:focus{border-color:#8b3dff;box-shadow:0 0 0 3px rgba(139,61,255,.28)}
.err{margin:14px 0 0;color:#ffb3c0;background:rgba(255,93,115,.10);border:1px solid rgba(255,93,115,.38);padding:10px 14px;border-radius:10px;font-size:13.5px}
button{width:100%;height:72px;margin-top:22px;border:0;border-radius:16px;cursor:pointer;
background:linear-gradient(180deg,#a259ff 0%,#8a3ffc 55%,#7c2fee 100%);
color:#ffffff;font-size:clamp(18px,2.2vw,23px);font-weight:800;letter-spacing:.01em;
box-shadow:0 14px 34px rgba(147,51,234,.35), inset 0 1px 0 rgba(255,255,255,.28);transition:transform .12s, filter .12s}
button:hover{filter:brightness(1.06)}button:active{transform:translateY(1px)}
.foot{display:flex;align-items:center;gap:14px}
.foot svg{flex:0 0 auto;width:26px;height:26px;color:#a855f7}
.foot span{font-size:clamp(13px,1.7vw,17px);color:#a6a8bc}
@media (max-width:560px){.brand{gap:16px}.brand img{width:64px;height:64px}.card{padding:26px 20px}}
</style></head>
<body><main class="card">
<div class="brand">
<img src="${LOGIN_LOGO_SRC}" alt="Orchard" width="96" height="96">
<div class="brand-divider" aria-hidden="true"></div>
<div>
<h1>Orchard Dashboard</h1>
<p>This dashboard is protected by an access token.</p>
</div>
</div>
<hr>
<form method="post" action="/auth/login" autocomplete="off">
<label class="section-label" for="token">Access token</label>
<div class="input-wrap">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15.5" r="4.5"/><path d="M11.2 12.3 20 3.5M16.5 7l3 3M13.8 9.7l2.4 2.4"/></svg>
<input id="token" name="token" type="password" required autofocus autocomplete="current-password" aria-label="Access token" placeholder="">
</div>
${msg}
<input type="hidden" name="next" value="${safeNext.replace(/"/g, '&quot;')}">
<button type="submit">Sign in</button>
</form>
<hr>
<div class="foot">
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.6h.01" stroke-width="2.4"/></svg>
<span>Ask Dragon King if you need the ACCESS TOKEN</span>
</div>
</main></body></html>`;
}

function loginCsp(res) {
  // Self-contained page: inline styles only; no scripts at all.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'");
}

/** Gate middleware for public mode — everything except /login and /auth/login requires a session. */
function createAuthGate(token) {
  const limiter = publicAccess.createRateLimiter({ windowMs: 5 * 60 * 1000, maxFailures: 10 });
  const gate = (req, res, next) => {
    const session = publicAccess.cookieValueFromHeader(req.headers.cookie);
    if (publicAccess.isValidSessionValue(session, token)) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Authentication required' });
    const nextPath = publicAccess.sanitizeNextPath(req.path + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''));
    return res.redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  };
  const handleLoginGet = (req, res) => {
    const session = publicAccess.cookieValueFromHeader(req.headers.cookie);
    if (publicAccess.isValidSessionValue(session, token)) return res.redirect('/');
    res.status(200); loginCsp(res);
    return res.send(loginPageHtml(null, req.query.next));
  };
  const handleLoginPost = (req, res) => {
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    if (limiter.isLimited(ip)) {
      res.status(429); loginCsp(res);
      return res.send(loginPageHtml('Too many failed attempts. Try again in 5 minutes.', req.body && req.body.next));
    }
    const provided = req.body && typeof req.body.token === 'string' ? req.body.token : '';
    const nextPath = publicAccess.sanitizeNextPath(req.body && req.body.next);
    if (!publicAccess.tokenMatches(provided, token)) {
      limiter.recordFailure(ip);
      res.status(401); loginCsp(res);
      return res.send(loginPageHtml('Invalid access token.', nextPath));
    }
    limiter.recordSuccess(ip);
    res.setHeader('Set-Cookie', `${publicAccess.SESSION_COOKIE}=${publicAccess.createSessionValue(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${publicAccess.SESSION_TTL_SECONDS}${req.secure ? "; Secure" : ""}`);
    return res.redirect(nextPath);
  };
  const handleLogout = (req, res) => {
    res.setHeader('Set-Cookie', `${publicAccess.SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${req.secure ? "; Secure" : ""}`);
    return res.redirect('/login');
  };
  return { gate, handleLoginGet, handleLoginPost, handleLogout };
}

function openBrowser(url) {
  if (process.env.DASHBOARD_NO_OPEN === 'true' || process.env.CI === 'true') return;
  const cmd = process.platform === 'win32' ? `cmd /c start "" "${url}"`
    : process.platform === 'darwin' ? `open "${url}"`
    : `xdg-open "${url}"`;
  exec(cmd, err => {
    if (err) {
      // Headless Linux / no desktop browser: expected on VPS and remote servers — not an error.
      console.log(`[dashboard] no local browser found (${process.platform}). Open ${url} in your browser, or forward it over SSH: ssh -L ${new URL(url).port || '3000'}:127.0.0.1:${new URL(url).port || '3000'} <user>@<server>`);
      console.log('[dashboard] set DASHBOARD_NO_OPEN=true in .env to silence this message.');
    }
  });
}

/**
 * Start the dashboard. Never throws for port conflicts — the bot must keep running.
 * @returns {Promise<{started: boolean, port?: number, error?: string}>}
 */
async function startDashboard({ client, port }) {
  const publicDir = path.join(__dirname, 'public');
  const app = express();
  app.disable('x-powered-by');
  // Only a loopback reverse proxy can supply HTTPS metadata for management login.
  app.set('trust proxy', process.env.MANAGEMENT_TRUST_LOOPBACK_PROXY === 'true' ? 'loopback' : false);
  app.use(securityHeaders);
  app.use(express.json({ limit: '32kb' }));

  const ctx = { client };
  // ── Public shared-hosting mode (opt-in): DASHBOARD_BIND + DASHBOARD_ACCESS_TOKEN ──
  const access = publicAccess.publicAccessMode();
  if (!access.public && access.reason) {
    console.error(`[dashboard] ${access.reason}`);
    return { started: false, error: access.reason };
  }
  if (access.public) {
    console.warn('[dashboard] PUBLIC binding enabled (DASHBOARD_BIND=' + access.bind + '). Every page now requires DASHBOARD_ACCESS_TOKEN to sign in.');
    console.warn('[dashboard] Note: this server does not provide TLS — prefer an SSH tunnel or a reverse proxy with TLS where possible.');
  }
  let publicMode = false;
  if (access.public) {
    publicMode = true;
    const token = String(process.env.DASHBOARD_ACCESS_TOKEN || '');
    const { gate, handleLoginGet, handleLoginPost, handleLogout } = createAuthGate(token);
    app.use(express.urlencoded({ extended: false, limit: '8kb' }));
    app.get('/login', handleLoginGet);
    app.post('/auth/login', handleLoginPost);
    app.get('/auth/logout', handleLogout);
    app.post('/auth/logout', handleLogout);
    app.use(gate);
  }

  const managementHttpsRequired = publicMode || process.env.MANAGEMENT_TRUST_LOOPBACK_PROXY === 'true';
  app.locals.managementHttpsRequired = managementHttpsRequired;
  app.use('/api/management-auth', require('./lib/managementAuth').router({ publicMode: managementHttpsRequired }));
  app.use('/api/dashboard', require('./routes/dashboard')(ctx));
  app.use('/api/tickets', require('./routes/tickets')(ctx));
  app.use('/api/staff', require('./routes/staff')(ctx));
  app.use('/api/staff-profiles', require('./routes/staffProfiles')(ctx));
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
    const status = Number.isInteger(err.statusCode) ? err.statusCode : 500;
    if (status >= 500) console.error('[dashboard] API error:', err);
    res.status(status).json({ error: status >= 500 ? 'Internal server error' : String(err.message || err) });
  });

  app.use(express.static(publicDir, { index: 'index.html', fallthrough: false, maxAge: 0 }));
  app.use((err, req, res, next) => {
    const status = Number.isInteger(err.statusCode) ? err.statusCode : (Number.isInteger(err.status) ? err.status : null);
    if (status && status >= 400 && status < 500) return res.status(status).json({ error: 'Not found' });
    console.error('[dashboard] static error:', err.message);
    res.status(500).json({ error: 'Static asset error' });
  });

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
        ? `[dashboard] listening on ${actualHost}:${actualPort} (public — token required at /login)`
        : `[dashboard] listening on ${localUrl} (localhost only)`);
      openBrowser(localUrl);
      resolve({ started: true, port: actualPort, public: access.public });
    });
  });
}

/** Gracefully close the HTTP server (called on SIGINT/SIGTERM). */
async function stopDashboard() {
  require('./lib/managementAuth').clearSessions();
  if (!httpServer) return;
  const server = httpServer;
  httpServer = null;
  await new Promise(resolve => {
    server.close(() => resolve());
    // Force-resolve after 5s rather than hang shutdown.
    setTimeout(resolve, 5000).unref();
  });
}

function isRunning() { return Boolean(httpServer && httpServer.listening); }

module.exports = { startDashboard, stopDashboard, isRunning };
