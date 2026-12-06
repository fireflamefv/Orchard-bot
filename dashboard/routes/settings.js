'use strict';
/** routes/settings.js — GET/PUT /api/settings (validated, persisted in data/dashboard-settings.json). */
const express = require('express');
const settings = require('../lib/settings');
const paths = require('../lib/paths');
const { asyncHandler } = require('../lib/http');
const { getDashboardInfo, storageCounts } = require('./status');
const { requireManagement } = require('../lib/managementAuth');

module.exports = function settingsRouter() {
  const router = express.Router();
  router.use(requireManagement());

  router.get('/', asyncHandler(async (req, res) => {
    const counts = await storageCounts(req.managementGuildId);
    const info = getDashboardInfo(req.managementGuildId);
    info.storage = { ...info.storage, ...counts };
    res.json({ settings: settings.getSettingsSync(req.managementGuildId), info });
  }));

  router.put('/', asyncHandler(async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Body must be a JSON object' });
    }
    const allowed = ['theme', 'refreshMs', 'defaultRange', 'timezone'];
    const unknown = Object.keys(req.body).filter(k => !allowed.includes(k));
    if (unknown.length) return res.status(400).json({ error: `Unknown setting(s): ${unknown.join(', ')}` });
    try {
      const value = await settings.saveSettings(req.body, req.managementGuildId);
      return res.json({ settings: value });
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }
  }));

  return router;
};
