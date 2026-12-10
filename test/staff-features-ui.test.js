'use strict';
/* Staff feature UI — jsdom against a mocked dashboard API.
 * Covers the global search overlay (shortcut, debounce, groups, keyboard navigation, navigation
 * hooks) and the Staff AFK page (active list, own status, manual clear). No browser, no Discord. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'dashboard/public/index.html'), 'utf8');
const scripts = ['afk.js', 'search.js']
  .map(name => `<script>${fs.readFileSync(path.join(root, 'dashboard/public/js', name), 'utf8')}</script>`)
  .join('\n');

const stub = `
window.__calls = { pages: [], tickets: [], posts: [], toasts: [], searches: [] };
window.confirm = () => true;
window.Orchard = {
  escapeHtml: v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  emptyState: (icon, title, body) => icon + ' ' + title + ' ' + body,
  toast: (m, t) => { window.__calls.toasts.push([m, t]); },
  avatarHtml: (url, name) => '<span class="avatar">' + window.Orchard.escapeHtml(name || '') + '</span>',
  fmtDateTime: v => (v ? String(v).slice(0, 16).replace('T', ' ') : '—'),
  fmtDuration: ms => Math.round(ms / 60000) + 'm',
  showPage: id => { window.__calls.pages.push(id); },
  api: async url => {
    if (String(url) === '/api/afk') return {
      guildId: 'g1',
      me: { userId: '9', username: 'manager.one', afk: false },
      active: [{ userId: '10', username: 'dana', reason: 'Lunch break', since: '2026-01-01T10:00:00.000Z', durationMs: 1800000, nicknameApplied: true }],
      history: [{ id: 'h1', userId: '10', username: 'dana', action: 'afk', reason: 'Lunch break', at: '2026-01-01T10:00:00.000Z', durationMs: null, by: null }],
    };
    throw new Error('Unexpected api call: ' + url);
  },
  apiPost: async (url, body) => { window.__calls.posts.push([url, body]); return { ok: true, active: [], history: [], nicknameRestored: true }; },
};
window.openTicketById = id => { window.__calls.tickets.push(id); };
`;

const page = html.replace('</body>', () => `<script>${stub}</script>\n${scripts}\n</body>`);

const searchResults = {
  '1024': {
    query: '1024', guildId: 'g1',
    groups: { tickets: [{ id: 'T1', title: 'Ticket #1024', subtitle: 'Opened by Alice · support · closed', status: 'closed' }], staff: [], applications: [], pages: [] },
    totals: { tickets: 1, staff: 0, applications: 0, pages: 0 },
  },
  zzz: { query: 'zzz', guildId: 'g1', groups: { tickets: [], staff: [], applications: [], pages: [] }, totals: { tickets: 0, staff: 0, applications: 0, pages: 0 } },
  app: {
    query: 'app', guildId: 'g1',
    groups: { tickets: [], staff: [{ id: '10', title: 'dana', subtitle: '10', status: 'AFK' }], applications: [{ id: 'APP-1', title: 'jo', subtitle: 'Support Staff · APP-1', status: 'pending' }], pages: [{ id: 'staff-afk', title: 'Staff Management → Staff AFK', subtitle: 'Dashboard page' }] },
    totals: { tickets: 0, staff: 1, applications: 1, pages: 1 },
  },
};

const dom = new JSDOM(page, {
  runScripts: 'dangerously',
  url: 'https://dashboard.test/',
  beforeParse(window) {
    window.fetch = async url => {
      const u = String(url);
      if (u.startsWith('/api/search')) {
        const query = new URL(u, 'https://dashboard.test').searchParams.get('q') || '';
        window.__calls.searches.push(query);
        const body = searchResults[query] || { query, guildId: 'g1', groups: { tickets: [], staff: [], applications: [], pages: [] }, totals: { tickets: 0, staff: 0, applications: 0, pages: 0 } };
        return { ok: true, status: 200, json: async () => body };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
  },
});

const { window } = dom;
const { document } = window;
const $ = id => document.getElementById(id);
const tick = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms));
const key = (name, init = {}) => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }));

(async () => {
  await tick(20);

  // ── Search opens from the shortcut and the toolbar button ───────────────
  key('k', { ctrlKey: true });
  assert.equal($('searchOverlay').hidden, false, 'Ctrl+K opens search');
  assert.equal($('searchOverlay').getAttribute('aria-hidden'), 'false');
  assert.equal(document.activeElement, $('searchInput'), 'the input is focused');
  key('k', { ctrlKey: true });
  await tick(10);

  $('searchOpen').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal($('searchOverlay').hidden, false, 'the toolbar button opens search too');
  assert.equal($('searchResults').textContent.includes('Search tickets'), true, 'the empty state invites a query');

  // ── Live results, grouped ───────────────────────────────────────────────
  const input = $('searchInput');
  input.value = '1024';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await tick(260);
  assert.equal(window.__calls.searches.filter(q => q === '1024').length, 1, 'the query is debounced into one request');
  assert.match($('searchResults').textContent, /Tickets/);
  assert.match($('searchResults').textContent, /Ticket #1024/);
  assert.equal($('searchClear').hidden, false, 'the clear button appears');
  assert.equal(input.getAttribute('aria-expanded'), 'true');

  // ── Keyboard navigation and opening ─────────────────────────────────────
  key('Enter');
  await tick(10);
  assert.equal(window.__calls.pages[0], 'history', 'a ticket result opens the ticket page');
  assert.equal(window.__calls.tickets[0], 'T1', 'and the ticket itself');
  assert.equal($('searchOverlay').getAttribute('aria-hidden'), 'true', 'choosing a result closes search');

  // ── Staff, application and page results ─────────────────────────────────
  $('searchOpen').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  input.value = 'app';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await tick(260);
  const resultsText = $('searchResults').textContent;
  assert.match(resultsText, /Staff/);
  assert.match(resultsText, /staff-afk|Staff AFK/);
  const afkChip = [...$('searchResults').querySelectorAll('.chip')].some(chip => chip.textContent === 'AFK');
  assert.equal(afkChip, true, 'AFK status is shown on staff results');
  assert.match(resultsText, /Applications/);

  // ── No results and clear ────────────────────────────────────────────────
  input.value = 'zzz';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await tick(260);
  assert.match($('searchResults').textContent, /No results/);
  $('searchClear').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await tick(20);
  assert.equal(input.value, '');
  assert.equal($('searchClear').hidden, true);

  // ── Escape and outside click ────────────────────────────────────────────
  key('Escape');
  assert.equal($('searchOverlay').getAttribute('aria-hidden'), 'true', 'Escape closes search');
  $('searchOpen').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal($('searchOverlay').getAttribute('aria-hidden'), 'false');
  document.querySelector('#searchOverlay [data-search-close]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal($('searchOverlay').getAttribute('aria-hidden'), 'true', 'clicking the backdrop closes search');

  // ── Staff AFK page ──────────────────────────────────────────────────────
  await window.renderAfk();
  await tick(20);
  assert.match($('afkTiles').textContent, /Currently AFK/);
  assert.match(document.querySelector('#afkTable tbody').textContent, /dana/);
  assert.match(document.querySelector('#afkTable tbody').textContent, /Lunch break/);
  assert.match($('afkMe').textContent, /You are not AFK/, 'your own status is shown');
  assert.match($('afkHistory').textContent, /Went AFK/);

  const clearButton = document.querySelector('[data-afk-clear="10"]');
  assert.ok(clearButton, 'each active member can be cleared');
  clearButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await tick(60);
  assert.equal(window.__calls.posts[0][0], '/api/afk/10/clear');
  assert.match(window.__calls.toasts[0][0], /no longer AFK/);

  console.log('Staff feature UI (jsdom, mocked API): search shortcut/debounce/groups/keyboard/navigation and the AFK page with manual clear passed.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
