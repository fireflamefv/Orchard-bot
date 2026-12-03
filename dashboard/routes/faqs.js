'use strict';
/** routes/faqs.js — web editor for the FAQ shown before the ticket form.
 *  GET/PUT /api/faqs — entries (question, answer, categories, enabled) + bug report guidelines.
 *  Same guild config store the ticket-open flow (src/faq.js) reads — applies immediately. */
const express = require('express');
const store = require('../../src/store');
const faq = require('../../src/faq');
const panels = require('../../src/ticketPanels');
const { asyncHandler } = require('../lib/http');
const { resolveGuildId } = require('../lib/panelResync');

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_FAQS = 100;
const MAX_CATEGORIES_PER_FAQ = 10;

function publicFaqs(cfg) {
  const c = faq.normalizeFaqs({ ...(cfg || {}) });
  const faqs = [...c.faqs].sort((a, b) => a.order - b.order);
  return { faqs, bugReportGuidelines: c.bugReportGuidelines || '' };
}

module.exports = function faqsRouter(ctx = {}) {
  const router = express.Router();

  router.get('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    let cfg = null;
    try { cfg = await store.getGuild(guildId); } catch (err) { console.error('[faqs] read failed:', err.message); }
    const data = publicFaqs(cfg);
    // The selectable category list = the enabled ticket types in the panel (falls back to the stored slugs).
    let categories = [];
    try {
      const panel = await panels.getTicketPanel(guildId, cfg && typeof cfg.ticketPanelDescription === 'string' ? cfg.ticketPanelDescription : undefined);
      categories = (panel.types || []).filter(t => t.enabled).map(t => ({ id: t.id, label: t.label, emoji: t.emoji || '🎫' }));
    } catch (err) { console.error('[faqs] could not load panel types for category chips:', err.message); }
    res.json({ guildId, ...data, categories });
  }));

  router.put('/', asyncHandler(async (req, res) => {
    const resolved = resolveGuildId(req.body && req.body.guildId != null ? req.body.guildId : req.query.guildId, ctx.client);
    if (resolved.error) return res.status(400).json({ error: resolved.error });
    const { guildId } = resolved;
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Body must be a JSON object' });
    }
    const errors = [];
    const rawFaqs = Array.isArray(body.faqs) ? body.faqs : [];
    if (rawFaqs.length > MAX_FAQS) errors.push(`At most ${MAX_FAQS} FAQ entries.`);
    const faqs = [];
    const seen = new Set();
    for (let i = 0; i < rawFaqs.length; i++) {
      const x = rawFaqs[i];
      if (!x || typeof x !== 'object' || Array.isArray(x)) { errors.push(`FAQ ${i + 1}: must be an object.`); continue; }
      const id = String(x.id || '').trim().toLowerCase();
      if (id && !ID_RE.test(id)) errors.push(`FAQ ${i + 1}: invalid id "${id.slice(0, 40)}".`);
      const question = String(x.question || '').trim();
      const answer = String(x.answer || '').trim();
      const name = question.slice(0, 40) || `FAQ ${i + 1}`;
      if (!question) errors.push(`FAQ ${i + 1}: a question is required.`);
      if (question.length > 100) errors.push(`FAQ "${name}": question must be 100 characters or fewer.`);
      if (!answer) errors.push(`FAQ "${name}": an answer is required.`);
      if (answer.length > 4000) errors.push(`FAQ "${name}": answer must be 4000 characters or fewer.`);
      const cats = [];
      for (const raw of Array.isArray(x.categories) ? x.categories : []) {
        const c = String(raw).trim().toLowerCase();
        if (!SLUG_RE.test(c)) { errors.push(`FAQ "${name}": invalid category "${c.slice(0, 40)}".`); continue; }
        if (!cats.includes(c)) cats.push(c);
        if (cats.length >= MAX_CATEGORIES_PER_FAQ) break;
      }
      const entry = { id: id || undefined, question, answer, categories: cats, enabled: x.enabled !== false, order: (faqs.length + 1) * 10 };
      if (entry.id && seen.has(entry.id)) errors.push(`Duplicate FAQ id "${entry.id}".`);
      if (entry.id) seen.add(entry.id);
      faqs.push(entry);
    }
    const guidelines = typeof body.bugReportGuidelines === 'string' ? body.bugReportGuidelines : '';
    if (guidelines.length > 4096) errors.push('Bug report guidelines must be 4096 characters or fewer.');
    if (errors.length) return res.status(422).json({ error: 'FAQ failed validation.', errors });

    let saved;
    try {
      saved = await faq.saveFaqs(guildId, { faqs, bugReportGuidelines: guidelines });
    } catch (err) {
      console.error('[faqs] save failed:', err);
      return res.status(500).json({ error: 'Could not save the FAQ.' });
    }
    try {
      const analytics = require('../lib/analytics');
      analytics.clearConfigCache(guildId);
      await analytics.recordFaqSettingsChanged(null, `FAQ updated via dashboard — ${faqs.length} entr${faqs.length === 1 ? 'y' : 'ies'}`);
    } catch { /* cache/log is best-effort */ }
    const data = publicFaqs(saved);
    res.json({ ok: true, guildId, ...data });
  }));

  return router;
};
