'use strict';
/* Submissions UI — jsdom against a mocked dashboard API.
 * Covers the decision panel in the application drawer: Accept / Deny with an optional reason,
 * the request it sends, and the read-only state afterwards. No browser and no Discord. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'dashboard/public/index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'dashboard/public/js/submissions.js'), 'utf8');

const stub = `
window.__toasts = [];
window.__posts = [];
window.__applications = {
  'APP-PENDING': { id: 'APP-PENDING', type: 'staff', username: 'pending.user', userId: '1', avatarUrl: null, status: 'pending', createdAt: '2026-01-01T00:00:00.000Z', answerCount: 1, questionTotal: 1, answers: [{ question: 'Why?', value: 'Because' }] },
  'APP-DENY': { id: 'APP-DENY', type: 'staff', username: 'deny.user', userId: '3', avatarUrl: null, status: 'pending', createdAt: '2026-01-01T00:00:00.000Z', answerCount: 0, questionTotal: 1, answers: [] },
  'APP-ACCEPTED': { id: 'APP-ACCEPTED', type: 'media', username: 'accepted.user', userId: '2', avatarUrl: null, status: 'accepted', createdAt: '2026-01-01T00:00:00.000Z', answerCount: 1, questionTotal: 1, reviewedAt: '2026-01-02T00:00:00.000Z', reviewedBy: '99', reviewedByName: 'manager.one', reviewedVia: 'dashboard', reviewReason: 'Great answers', answers: [] }
};
window.Orchard = {
  escapeHtml: v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  toast: (m, t) => { window.__toasts.push([m, t]); },
  fmtDateTime: v => (v ? new Date(v).toISOString().slice(0, 16).replace('T', ' ') : '—'),
  avatarHtml: (url, name) => '<span class="avatar">' + window.Orchard.escapeHtml(name || '') + '</span>',
  emptyState: (icon, title, body) => icon + ' ' + title + ' ' + body,
  state: { timezone: 'UTC' },
  apiPost: async (url, payload) => {
    window.__posts.push([url, payload]);
    const id = decodeURIComponent(String(url).split('/submissions/')[1].split('/decision')[0]);
    const app = window.__applications[id];
    if (!app) throw Object.assign(new Error('Application not found.'), { status: 404 });
    if (app.status !== 'pending') throw Object.assign(new Error('This application has already been ' + app.status + '.'), { status: 409 });
    Object.assign(app, {
      status: payload.decision === 'accept' ? 'accepted' : 'denied',
      reviewedAt: '2026-01-03T00:00:00.000Z', reviewedBy: '99', reviewedByName: 'manager.one',
      reviewedVia: 'dashboard', reviewReason: payload.reason || null
    });
    return { ok: true, application: app };
  },
  api: async url => {
    const u = String(url);
    if (u.includes('/decision')) return window.Orchard.apiPost(u, {});
    const detail = u.match(/\\/applications\\/submissions\\/([^?]+)$/);
    if (detail) {
      const app = window.__applications[decodeURIComponent(detail[1])];
      if (!app) throw Object.assign(new Error('Application not found.'), { status: 404 });
      return { guildId: 'g1', application: app };
    }
    return {
      guildId: 'g1', counts: { all: 2, pending: 1, accepted: 1, denied: 0, cancelled: 0 }, total: 2, pages: 1, page: 1, pageSize: 12,
      items: Object.values(window.__applications).map(a => ({ ...a, answers: undefined }))
    };
  }
};
`;

const page = html.replace('</body>', () => `<script>${stub}</script>\n<script>${js}</script>\n</body>`);

const dom = new JSDOM(page, { runScripts: 'dangerously', url: 'https://dashboard.test/' });
const { window } = dom;
const { document } = window;
const $ = id => document.getElementById(id);
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const tick = () => new Promise(resolve => setTimeout(resolve, 30));

(async () => {
  window.confirm = () => true;
  await window.renderSubmissions();
  await tick();

  assert.equal($('subTiles').textContent.includes('Pending review'), true, 'tiles render');

  // ── Pending application: decision panel ─────────────────────────────────
  click(document.querySelector('[data-view="APP-PENDING"]'));
  await tick();
  assert.equal($('submissionModal').hidden, false, 'drawer opens');
  assert.ok($('subDecisionReason'), 'a reason field is offered');
  assert.equal(document.querySelectorAll('#submissionModal [data-decision]').length, 2, 'accept and deny are both offered');
  assert.match($('submissionModalBody').textContent, /Accepting gives the applicant the configured acceptance role/);

  $('subDecisionReason').value = 'Strong application.';
  click(document.querySelector('#submissionModal [data-decision="accept"]'));
  await tick();

  assert.equal(window.__posts[0][0], '/api/applications/submissions/APP-PENDING/decision');
  assert.equal(window.__posts[0][1].decision, 'accept');
  assert.equal(window.__posts[0][1].reason, 'Strong application.');
  assert.equal(window.__toasts[0][0], 'Application accepted.');
  assert.equal(window.__applications['APP-PENDING'].status, 'accepted');
  assert.equal($('subDecisionReason'), null, 'the decision panel is gone once the application is decided');
  assert.match($('submissionModalBody').textContent, /via dashboard/, 'the drawer says where the decision was made');
  assert.match($('submissionModalBody').textContent, /Strong application\./, 'the reason is shown back');

  // ── Declining is a separate confirmation-free path once confirmed ────────
  click(document.querySelector('[data-view="APP-DENY"]'));
  await tick();
  assert.ok($('subDecisionReason'), 'a second pending application still offers the panel');
  click(document.querySelector('#submissionModal [data-decision="deny"]'));
  await tick();
  const lastPost = window.__posts[window.__posts.length - 1];
  assert.equal(lastPost[1].decision, 'deny');
  assert.equal(window.__toasts[window.__toasts.length - 1][0], 'Application denied.');

  // ── An already-decided application is read-only ─────────────────────────
  click(document.querySelector('[data-view="APP-ACCEPTED"]'));
  await tick();
  assert.equal(document.querySelector('#submissionModal [data-decision]'), null, 'no buttons on a decided application');
  assert.match($('submissionModalBody').textContent, /manager\.one/);
  assert.match($('submissionModalBody').textContent, /Reason: Great answers/);

  console.log('Submissions UI (jsdom, mocked API): accept/deny with reason, refresh and read-only decided state passed.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
