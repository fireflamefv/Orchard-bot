'use strict';
/** dashboard/server.js — Express server for the local analytics website. Binds to 127.0.0.1 only. */
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const express = require('express');
const paths = require('./lib/paths');
const { getSettingsSync } = require('./lib/settings');

let httpServer = null;

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: https:",   // Discord CDN avatars require https:
    "connect-src 'self'",
    "font-src 'self' data:",
    "frame-ancestors 'none'",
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
  app.use('/api/dashboard', require('./routes/dashboard')(ctx));
  app.use('/api/tickets', require('./routes/tickets')(ctx));
  app.use('/api/staff', require('./routes/staff')(ctx));
  app.use('/api/history', require('./routes/history')(ctx));
  app.use('/api/categories', require('./routes/categories')(ctx));
  app.use('/api/activity', require('./routes/activity')(ctx));
  app.use('/api/export', require('./routes/exports')(ctx));
  app.use('/api/settings', require('./routes/settings')(ctx));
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
  return new Promise(resolve => {
    const server = app.listen(actualPort, '127.0.0.1');
    server.once('error', err => {
      if (err.code === 'EADDRINUSE') {
        resolve({ started: false, error: `Port ${actualPort} is already in use. Set DASHBOARD_PORT in .env to choose another port.` });
      } else if (err.code === 'EACCES') {
        resolve({ started: false, error: `Permission denied binding 127.0.0.1:${actualPort}.` });
      } else {
        resolve({ started: false, error: `${err.code || 'ERROR'}: ${err.message}` });
      }
    });
    server.once('listening', () => {
      httpServer = server;
      const url = `http://127.0.0.1:${actualPort}`;
      console.log(`[dashboard] listening on ${url} (localhost only)`);
      openBrowser(url);
      resolve({ started: true, port: actualPort });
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
