'use strict';
/* Application panel editor UI — jsdom against a mocked dashboard API.
 * Covers loading the saved embed into the form, the live preview, saving, revert / reset, the
 * validation block and dropdown option editing. No browser and no Discord. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'dashboard/public/index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'dashboard/public/js/appPanels.js'), 'utf8');

const DEFAULT_DESCRIPTION = '**Want to join the Tiger Market staff team?**\n\nSelect Support Staff below.';
const defaults = {
  title: 'Tiger Market Applications',
  description: DEFAULT_DESCRIPTION,
  color: '#F06D0F',
  imageUrl: '',
  footer: 'Tiger Market Applications',
  footerIconUrl: '',
  options: [
    { value: 'staff', label: 'Support Staff Application', description: 'Apply to join the Tiger Market staff team.', emoji: '🛡️' },
    { value: 'media', label: 'Media Rank Application', description: 'Apply for the Tiger Market Media rank.', emoji: '📹' },
  ],
};

const stub = `
window.__calls = { gets: 0, puts: [], posts: [], toasts: [] };
window.confirm = () => true;
window.__panel = ${JSON.stringify(defaults)};
window.Orchard = {
  escapeHtml: v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  toast: (m, t) => { window.__calls.toasts.push([m, t]); },
  fmtDateTime: v => (v ? String(v).slice(0, 16).replace('T', ' ') : '—'),
  emptyState: (icon, title, body) => icon + ' ' + title + ' ' + body,
  api: async url => {
    window.__calls.gets += 1;
    return window.fetch(url).then(res => res.json());
  },
};
`;

const page = html.replace('</body>', () => `<script>${stub}</script>\n<script>${js}</script>\n</body>`);

const dom = new JSDOM(page, {
  runScripts: 'dangerously',
  url: 'https://dashboard.test/',
  beforeParse(window) {
    window.fetch = async (url, options = {}) => {
      const method = (options.method || 'GET').toUpperCase();
      const u = String(url);
      if (u === '/api/applications/panel' && method === 'GET') {
        return { ok: true, status: 200, json: async () => ({ guildId: 'g1', panel: window.__panel, defaults, stored: null, lastPosted: null }) };
      }
      if (u === '/api/applications/panel' && method === 'PUT') {
        const body = JSON.parse(options.body);
        window.__calls.puts.push(body);
        return {
          ok: true, status: 200,
          json: async () => ({ ok: true, guildId: 'g1', panel: body.panel, defaults, stored: body.panel, lastPosted: null, sync: { status: 'updated' } }),
        };
      }
      if (u === '/api/applications/panel' && method === 'POST') {
        window.__calls.posts.push(JSON.parse(options.body));
        return { ok: true, status: 200, json: async () => ({ ok: true, channelName: 'applications' }) };
      }
      return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
    };
  },
});

const { window } = dom;
const { document } = window;
const $ = id => document.getElementById(id);
const tick = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
const type = (id, value) => {
  const el = $(id);
  el.value = value;
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
};
const click = id => $(id).dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

(async () => {
  await tick(20);
  await window.renderAppPanels();
  await tick(20);

  // ── Loaded into the form and the preview ────────────────────────────────
  assert.equal($('appPanelTitle').value, 'Tiger Market Applications');
  assert.equal($('appPanelDescription').value, DEFAULT_DESCRIPTION);
  assert.equal($('appPanelColorText').value, '#F06D0F');
  assert.equal($('appPanelFooter').value, 'Tiger Market Applications');
  assert.equal(document.querySelectorAll('#appPanelOptions [data-option]').length, 2, 'both application types are editable');
  assert.match($('appPickerPreview').textContent, /Tiger Market Applications/);
  assert.match($('appPickerPreview').textContent, /Want to join the Tiger Market staff team/);
  assert.match($('appPickerPreview').innerHTML, /<strong>/, 'Discord markdown is previewed');
  assert.match($('appPickerChoices').textContent, /Support Staff Application/);
  assert.equal($('appPanelsDeleteBtn').disabled, true, 'nothing is posted yet');
  assert.equal($('appPanelDirtyHint').hidden, true);

  // ── Editing updates the preview and marks the form dirty ────────────────
  type('appPanelTitle', 'Apply to Tiger Market');
  assert.match($('appPickerPreview').textContent, /Apply to Tiger Market/);
  assert.equal($('appPanelDirtyHint').hidden, false, 'unsaved changes are flagged');

  type('appPanelColorText', '#00FF88');
  assert.equal($('appPickerPreview').style.borderLeftColor, 'rgb(0, 255, 136)');
  assert.equal($('appPanelColorPicker').value, '#00ff88');

  type('appPanelDescription', 'Pick the application you want.');
  assert.equal($('appPanelDescCounter').textContent, '30');

  const staffLabel = document.querySelector('#appPanelOptions [data-option="staff"] [data-ofield="label"]');
  staffLabel.value = 'Join the team';
  staffLabel.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.match($('appPickerChoices').textContent, /Join the team/);

  // ── Save sends the edited panel ─────────────────────────────────────────
  click('appPanelSaveBtn');
  await tick(60);
  assert.equal(window.__calls.puts.length, 1);
  const sent = window.__calls.puts[0];
  assert.equal(sent.guildId, 'g1');
  assert.equal(sent.panel.title, 'Apply to Tiger Market');
  assert.equal(sent.panel.color, '#00FF88');
  assert.equal(sent.panel.description, 'Pick the application you want.');
  assert.equal(sent.panel.options[0].label, 'Join the team');
  assert.equal(sent.panel.options[1].label, 'Media Rank Application', 'untouched options keep their value');
  assert.equal(window.__calls.toasts[0][1], 'success');
  assert.match(window.__calls.toasts[0][0], /posted message updated/);
  assert.equal($('appPanelDirtyHint').hidden, true, 'saving clears the dirty flag');
  assert.match($('appPanelSyncInfo').textContent, /updated/);

  // ── Revert restores the last saved panel ────────────────────────────────
  type('appPanelTitle', 'Scratch that');
  click('appPanelRevertBtn');
  assert.equal($('appPanelTitle').value, 'Apply to Tiger Market');
  assert.equal($('appPanelDirtyHint').hidden, true);

  // ── Footer icon ─────────────────────────────────────────────────────────
  assert.equal($('appPanelFooterIconUrl').value, '', 'the editor starts with no footer icon');
  assert.equal(document.querySelector('#appPickerPreview .de-footer-icon'), null);
  type('appPanelFooterIconUrl', 'https://cdn.example.com/icon.png');
  assert.ok(document.querySelector('#appPickerPreview .de-footer-icon'), 'the preview draws the footer icon');
  assert.equal(document.querySelector('#appPickerPreview .de-footer').classList.contains('has-icon'), true);
  assert.equal(document.querySelector('#appPickerPreview .de-footer-icon').getAttribute('src'), 'https://cdn.example.com/icon.png');

  type('appPanelFooter', '');
  const beforeEmptyFooter = window.__calls.puts.length;
  click('appPanelSaveBtn');
  await tick(40);
  assert.equal(window.__calls.puts.length, beforeEmptyFooter, 'an icon without footer text is refused before the request');
  assert.match($('appPanelErrorList').textContent, /footer text/i);

  type('appPanelFooter', 'Tiger Market Applications');
  click('appPanelSaveBtn');
  await tick(60);
  const iconSave = window.__calls.puts[window.__calls.puts.length - 1];
  assert.equal(iconSave.panel.footerIconUrl, 'https://cdn.example.com/icon.png', 'the icon is part of the saved panel');
  assert.equal(iconSave.panel.footer, 'Tiger Market Applications');

  // ── Validation blocks a bad colour without calling the API ──────────────
  type('appPanelColorText', 'purple');
  const before = window.__calls.puts.length;
  click('appPanelSaveBtn');
  await tick(40);
  assert.equal(window.__calls.puts.length, before, 'an invalid panel is not sent');
  assert.equal($('appPanelErrors').hidden, false);
  assert.match($('appPanelErrorList').textContent, /hex value/);

  // ── Reset to defaults fills the built-in panel (still unsaved) ──────────
  click('appPanelResetBtn');
  assert.equal($('appPanelTitle').value, 'Tiger Market Applications');
  assert.equal($('appPanelFooter').value, 'Tiger Market Applications');
  assert.equal(document.querySelector('#appPanelOptions [data-option="staff"] [data-ofield="label"]').value, 'Support Staff Application');
  assert.equal($('appPanelErrors').hidden, true);
  assert.equal($('appPanelDirtyHint').hidden, false, 'resetting is an unsaved change');

  // ── Posting requires saved edits ────────────────────────────────────────
  click('appPanelsPostBtn');
  await tick(40);
  assert.equal(window.__calls.posts.length, 0, 'posting is refused while edits are unsaved');

  console.log('Application panel editor UI (jsdom, mocked API): load, live preview, save, revert, reset, validation and posting guard passed.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
