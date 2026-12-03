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

function loginPageHtml(error, next) {
  const msg = error ? `<p class="err">${String(error).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>` : '';
  const safeNext = publicAccess.sanitizeNextPath(next);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Orchard · Ticket Analytics — Sign in</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0d0715;color:#efe7ff;font-family:'Inter',-apple-system,'Segoe UI',sans-serif}
.card{width:min(92vw,380px);background:#17101f;border:1px solid rgba(164,53,255,.35);border-radius:16px;padding:28px;box-shadow:0 20px 60px rgba(164,53,255,.15)}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 14px;color:#a99cc8;font-size:13px}
label{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.07em;color:#a99cc8;margin-bottom:6px}
input[type=password]{width:100%;box-sizing:border-box;padding:11px 12px;border-radius:10px;border:1px solid rgba(164,53,255,.4);background:#100a18;color:#efe7ff;font-size:14px;outline:none}
input[type=password]:focus{border-color:#A435FF;box-shadow:0 0 0 3px rgba(164,53,255,.25)}
button{width:100%;margin-top:14px;padding:11px 12px;border:0;border-radius:10px;background:#A435FF;color:#fff;font-weight:700;font-size:14px;cursor:pointer}
button:hover{background:#8b24f0}.err{color:#ff9db0;background:rgba(255,93,115,.12);border:1px solid rgba(255,93,115,.4);padding:8px 10px;border-radius:8px;font-size:12px}
.note{font-size:11px;color:#8f829e;margin-top:12px}
</style></head>
<body><main class="card">
<h1>🔒 Orchard · Ticket Analytics</h1>
<p>This instance is protected by an access token (shared-hosting mode).</p>
${msg}
<form method="post" action="/auth/login" autocomplete="off">
<label for="token">Access token</label>
<input id="token" name="token" type="password" required autofocus autocomplete="current-password" aria-label="Access token">
<input type="hidden" name="next" value="${safeNext.replace(/"/g, '&quot;')}">
<button type="submit">Sign in</button>
</form>
<p class="note">The token is the value of DASHBOARD_ACCESS_TOKEN in the bot's .env. Ask the server owner if you need access.</p>
</main></body></html>`;
}

function loginCsp(res) {
  // Self-contained page: inline styles only; no scripts at all.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'");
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
    res.setHeader('Set-Cookie', `${publicAccess.SESSION_COOKIE}=${publicAccess.createSessionValue(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${publicAccess.SESSION_TTL_SECONDS}`);
    return res.redirect(nextPath);
  };
  const handleLogout = (req, res) => {
    res.setHeader('Set-Cookie', `${publicAccess.SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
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
  app.set('trust proxy', false);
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

  app.use('/api/dashboard', require('./routes/dashboard')(ctx));
  app.use('/api/tickets', require('./routes/tickets')(ctx));
  app.use('/api/staff', require('./routes/staff')(ctx));
  app.use('/api/history', require('./routes/history')(ctx));
  app.use('/api/categories', require('./routes/categories')(ctx));
  app.use('/api/activity', require('./routes/activity')(ctx));
  app.use('/api/export', require('./routes/exports')(ctx));
  app.use('/api/settings', require('./routes/settings')(ctx));
  app.use('/api/panels', require('./routes/panels')(ctx));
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
