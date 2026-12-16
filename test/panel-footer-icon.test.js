'use strict';
/**
 * Panel footer icon — the small round image Discord draws beside the footer text.
 *
 * Covers both panels on the server side (validation, payload, tolerance for panels saved before the
 * field existed) and the ticket panel editor in a DOM: the new field loads, the preview draws the
 * icon, and an invalid URL blocks the save. No Discord connection.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ticketPanels = require('../src/ticketPanels');
const applicationPanels = require('../src/applicationPanels');

const ICON = 'https://cdn.example.com/footer.png';

// ── Ticket panels ──────────────────────────────────────────────────────────
const ticketDefault = ticketPanels.defaultPanel();
assert.equal(ticketDefault.footerIconUrl, '', 'the default ticket panel has no footer icon');
assert.equal(ticketPanels.buildPanelPayload(ticketDefault).embeds[0].toJSON().footer.icon_url, undefined, 'no icon means no icon_url');

const ticketWithIcon = ticketPanels.validatePanel({ ...ticketDefault, footerIconUrl: ICON });
assert.equal(ticketWithIcon.ok, true);
assert.equal(ticketWithIcon.value.footerIconUrl, ICON);
assert.equal(ticketPanels.buildPanelPayload(ticketWithIcon.value).embeds[0].toJSON().footer.icon_url, ICON);
assert.equal(ticketPanels.buildPanelPayload(ticketWithIcon.value).embeds[0].toJSON().footer.text, 'Please open only one ticket at a time.', 'the footer text is untouched');

for (const bad of ['ftp://example.com/i.png', 'javascript:alert(1)', `https://example.com/${'a'.repeat(500)}.png`]) {
  const result = ticketPanels.validatePanel({ ...ticketDefault, footerIconUrl: bad });
  assert.equal(result.ok, false, `the ticket panel rejects ${bad.slice(0, 20)}`);
  assert.ok(result.errors.some(error => /Footer icon URL/.test(error)));
}

const legacyTicket = ticketPanels.validatePanel(ticketDefault);
assert.equal(legacyTicket.ok, true, 'a panel saved before this field existed still validates');
assert.equal(legacyTicket.value.footerIconUrl, '', 'and simply has no icon');

// ── Application panels ─────────────────────────────────────────────────────
const appDefaults = {
  title: 'Tiger Market Applications',
  description: 'Pick an application.',
  color: '#F06D0F',
  imageUrl: '',
  footer: 'Tiger Market Applications',
  options: [{ value: 'staff', label: 'Support Staff', description: 'Apply', emoji: '🛡️' }],
};

assert.equal(applicationPanels.resolvePanel(null, appDefaults).footerIconUrl, '', 'no icon by default');
const appResolved = applicationPanels.resolvePanel({ footerIconUrl: ICON }, appDefaults);
assert.equal(appResolved.footerIconUrl, ICON);
assert.equal(applicationPanels.buildPanelPayload(appResolved).embeds[0].toJSON().footer.icon_url, ICON);

assert.equal(
  applicationPanels.resolvePanel({ footer: '', footerIconUrl: ICON }, appDefaults).footerIconUrl,
  '',
  'an icon without footer text is dropped, because Discord cannot draw it',
);
assert.equal(
  applicationPanels.resolvePanel({ footerIconUrl: 'not-a-url' }, appDefaults).footerIconUrl,
  '',
  'a corrupt stored icon is ignored',
);

const appValid = applicationPanels.validatePanel({ ...appDefaults, footerIconUrl: ICON }, appDefaults);
assert.equal(appValid.ok, true);
assert.equal(appValid.value.footerIconUrl, ICON);
assert.equal(applicationPanels.validatePanel({ ...appDefaults, footer: '', footerIconUrl: ICON }, appDefaults).ok, false, 'icon without footer text is refused');
assert.ok(applicationPanels.validatePanel({ ...appDefaults, footer: '', footerIconUrl: ICON }, appDefaults).errors.some(e => /footer text/i.test(e)));
assert.equal(applicationPanels.validatePanel({ ...appDefaults, footerIconUrl: 'ftp://x' }, appDefaults).ok, false, 'non-http icons are refused');

// ── Ticket panel editor (jsdom) ────────────────────────────────────────────
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'dashboard/public/index.html'), 'utf8');
const panelJs = fs.readFileSync(path.join(root, 'dashboard/public/js/panel.js'), 'utf8');

const savedTicketPanel = JSON.parse(JSON.stringify(ticketDefault));
const stub = `
window.__calls = { puts: [], toasts: [] };
window.confirm = () => true;
window.Orchard = {
  escapeHtml: v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  toast: (m, t) => { window.__calls.toasts.push([m, t]); },
  api: async url => {
    if (String(url) === '/api/panels') return { guildId: 'g1', panel: ${JSON.stringify(savedTicketPanel)} };
    return {};
  },
};
`;

const dom = new JSDOM(html.replace('</body>', () => `<script>${stub}</script>\n<script>${panelJs}</script>\n</body>`), {
  runScripts: 'dangerously',
  url: 'https://dashboard.test/',
  beforeParse(window) {
    window.fetch = async (url, options = {}) => {
      if (String(url) === '/api/panels' && (options.method || 'GET').toUpperCase() === 'PUT') {
        const body = JSON.parse(options.body);
        window.__calls.puts.push(body);
        return { ok: true, status: 200, json: async () => ({ ok: true, panel: body, guildId: 'g1', sync: { status: 'edited', message: 'Panel edited in Discord.' } }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
  },
});

const { window } = dom;
const { document } = window;
const $ = id => document.getElementById(id);
const tick = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  await tick(20);
  await window.renderPanel();
  await tick(40);

  assert.equal($('panelFooterIconUrl').value, '', 'the editor loads the (empty) footer icon');
  assert.equal(document.querySelector('#discordPanelPreview .de-footer-icon'), null);
  assert.equal(document.querySelector('#discordPanelPreview .de-footer').classList.contains('has-icon'), false);

  const input = $('panelFooterIconUrl');
  input.value = ICON;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await tick(20);
  assert.ok(document.querySelector('#discordPanelPreview .de-footer-icon'), 'the preview draws the footer icon');
  assert.equal(document.querySelector('#discordPanelPreview .de-footer').classList.contains('has-icon'), true, 'the placeholder dot is suppressed');
  assert.equal(document.querySelector('#discordPanelPreview .de-footer-icon').getAttribute('src'), ICON);
  assert.equal($('panelDirtyHint').hidden, false, 'the icon counts as an unsaved change');

  input.value = 'not-a-url';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  $('panelSaveBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await tick(40);
  assert.equal(window.__calls.puts.length, 0, 'an invalid footer icon URL blocks the save');
  assert.equal($('panelErrors').hidden, false);
  assert.match($('panelErrorList').textContent, /Footer icon/);

  input.value = ICON;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  $('panelSaveBtn').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await tick(60);
  assert.equal(window.__calls.puts.length, 1, 'a valid icon saves');
  assert.equal(window.__calls.puts[0].footerIconUrl, ICON, 'and is part of the saved panel');

  console.log('Panel footer icon: ticket and application validation, payloads, legacy panels and the ticket editor preview passed.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
