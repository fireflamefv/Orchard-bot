'use strict';
/** dashboard/lib/paths.js — single source for repo root and data directory (matches src/store.js). */
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = process.env.ORCHARD_DATA_DIR ? path.resolve(process.env.ORCHARD_DATA_DIR) : path.join(process.cwd(), 'data');
module.exports = {
  ROOT,
  DATA_DIR,
  ticketsFile: () => path.join(DATA_DIR, 'tickets.json'),
  activityFile: () => path.join(DATA_DIR, 'ticket-activity.json'),
  settingsFile: () => path.join(DATA_DIR, 'dashboard-settings.json'),
  transcriptsDir: () => path.join(DATA_DIR, 'transcripts'),
};
