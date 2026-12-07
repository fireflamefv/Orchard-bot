'use strict';
/* Sidebar drawer — jsdom (mocked API, no Discord).
 * Covers: X button, hamburger toggle, outside-click closing, inside clicks staying open,
 * Escape, backdrop, the narrow-screen drawer with body scroll lock, and nav selection. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'dashboard/public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'dashboard/public/js/app.js'), 'utf8');

const stubs = `
window.__mqls = [];
window.matchMedia = query => {
  const narrow = /max-width/.test(query);
  const mql = {
    media: query,
    matches: Boolean(window.__mobile) && narrow,
    onchange: null,
    listeners: [],
    addEventListener: (type, fn) => { if (type === 'change') mql.listeners.push(fn); },
    removeEventListener: () => {},
    addListener: fn => mql.listeners.push(fn),
    removeListener: () => {},
    dispatchEvent: () => false,
  };
  window.__mqls.push({ mql, narrow });
  return mql;
};
window.__setViewport = mobile => {
  window.__mobile = mobile;
  window.__mqls.forEach(({ mql, narrow }) => {
    mql.matches = Boolean(mobile) && narrow;
    mql.listeners.forEach(fn => fn({ matches: mql.matches }));
  });
};
window.fetch = async () => ({
  ok: true, status: 200,
  json: async () => ({
    settings: { theme: 'dark', refreshMs: 0, timezone: 'UTC', defaultRange: 'last30' },
    bot: { connected: true, tag: 'Orchard#0001', guilds: 1 },
    totals: {}, series: { labels: [], created: [], closed: [] },
    tickets: [], rows: [], items: [], range: { label: '' },
  }),
});
window.Chart = undefined;
`;

function boot(mobile) {
  const vc = new VirtualConsole();
  // NB: pass a function as the replacement — a replacement string would treat `$$` in app.js as `$`.
  const page = html.replace('</body>', () => `<script>window.__mobile = ${mobile};${stubs}</script>\n<script>${app}</script>\n</body>`);
  const dom = new JSDOM(page, { runScripts: 'dangerously', url: 'https://dashboard.test/', pretendToBeVisual: true, virtualConsole: vc });
  const { window } = dom;
  const d = window.document;
  return {
    window, document: d,
    $: id => d.getElementById(id),
    click: el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })),
    press: el => el.dispatchEvent(new window.Event('pointerdown', { bubbles: true })),
    key: key => d.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true })),
    closed: () => d.body.classList.contains('sidebar-closed'),
  };
}

const tick = () => new Promise(resolve => setTimeout(resolve, 20));

(async () => {
  // ── Desktop: docked sidebar, starts open ───────────────────────────────
  const desk = boot(false);
  await tick();
  assert.equal(desk.closed(), false, 'desktop starts with the sidebar open');
  assert.equal(desk.$('hamburger').getAttribute('aria-expanded'), 'true');
  assert.equal(desk.$('sidebar').getAttribute('aria-hidden'), 'false');
  assert.equal(desk.$('sidebarClose').getAttribute('aria-label'), 'Close sidebar', 'close button exists');

  // X button closes
  desk.click(desk.$('sidebarClose'));
  assert.equal(desk.closed(), true, 'X closes the sidebar');
  assert.equal(desk.$('hamburger').getAttribute('aria-expanded'), 'false');
  assert.equal(desk.$('sidebar').getAttribute('aria-hidden'), 'true');

  // hamburger reopens and toggles
  desk.click(desk.$('hamburger'));
  assert.equal(desk.closed(), false, 'hamburger reopens');
  desk.click(desk.$('hamburger'));
  assert.equal(desk.closed(), true, 'hamburger closes');
  desk.click(desk.$('hamburger'));

  // clicking outside (main content) closes
  desk.press(desk.$('breadcrumb'));
  assert.equal(desk.closed(), true, 'outside click closes');

  // clicking inside the sidebar does not close it
  desk.click(desk.$('hamburger'));
  assert.equal(desk.closed(), false);
  desk.press(desk.$('nav'));
  desk.press(desk.$('sidebarClose').parentElement);
  assert.equal(desk.closed(), false, 'inside clicks keep it open');

  // the hamburger's own pointerdown must not close it before its click toggles
  desk.press(desk.$('hamburger'));
  assert.equal(desk.closed(), false, 'hamburger pointerdown is not treated as an outside click');
  desk.click(desk.$('hamburger'));
  assert.equal(desk.closed(), true);

  // Escape
  desk.click(desk.$('hamburger'));
  desk.key('Escape');
  assert.equal(desk.closed(), true, 'Escape closes');

  // nav selection keeps the desktop sidebar docked
  desk.click(desk.$('hamburger'));
  desk.click(desk.$('nav').querySelector('[data-nav="settings"]'));
  assert.equal(desk.closed(), false, 'desktop keeps the sidebar after choosing a page');

  // ── Narrow screens: overlay drawer, starts closed ──────────────────────
  const mob = boot(true);
  await tick();
  assert.equal(mob.closed(), true, 'mobile starts closed');
  assert.equal(mob.document.body.classList.contains('sidebar-lock'), false);

  mob.click(mob.$('hamburger'));
  assert.equal(mob.closed(), false, 'hamburger opens the drawer');
  assert.equal(mob.document.body.classList.contains('sidebar-lock'), true, 'page scroll locked while open');

  // backdrop closes and unlocks scrolling
  mob.click(mob.$('sidebarBackdrop'));
  assert.equal(mob.closed(), true, 'backdrop closes');
  assert.equal(mob.document.body.classList.contains('sidebar-lock'), false, 'scroll lock released');

  // outside click closes
  mob.click(mob.$('hamburger'));
  mob.press(mob.window.document.querySelector('.topbar'));
  assert.equal(mob.closed(), true, 'outside tap closes on mobile');
  assert.equal(mob.document.body.classList.contains('sidebar-lock'), false);

  // choosing a page closes the drawer
  mob.click(mob.$('hamburger'));
  mob.click(mob.$('nav').querySelector('[data-nav="settings"]'));
  assert.equal(mob.closed(), true, 'nav selection closes the mobile drawer');
  assert.equal(mob.document.body.classList.contains('sidebar-lock'), false, 'scroll lock released after navigation');

  // resizing back to desktop docks it again
  mob.window.__setViewport(false);
  assert.equal(mob.closed(), false, 'growing the viewport docks the sidebar');
  mob.window.__setViewport(true);
  assert.equal(mob.closed(), true, 'shrinking the viewport hides it again');

  desk.window.close();
  mob.window.close();
  console.log('Sidebar drawer (jsdom): X button, hamburger, outside click, inside click, Escape, backdrop, scroll lock, viewport switching.');
})().catch(err => { console.error(err); process.exitCode = 1; });
