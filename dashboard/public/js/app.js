'use strict';
/* Tiger Market Dashboard — core app: navigation, range filter, API client, helpers, refresh loop */

const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, ch => ESCAPE_MAP[ch]); }

const state = {
  currentPage: 'dashboard',
  range: { preset: 'last30', from: null, to: null },
  refreshMs: 10000,
  timezone: 'UTC',
  charts: {},
  refreshTimer: null,
  defaultRange: 'last30',
};

const NAV = [
  { group: null, items: [
    { id: 'dashboard', label: 'Home', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 11.5 12 5l8 6.5M7 10.5V19h10v-8.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
    { id: 'analytics', label: 'Analytics', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 19h16M6.5 16l4-5 3.5 3L19 7.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="19" cy="7.5" r="1.15" fill="currentColor"/></svg>' },
  ] },
  { group: 'Analytics', items: [
    { id: 'staff-comparisons', label: 'Staff Comparisons', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 19h16M7 16V9m5 7V5m5 11v-4" stroke="currentColor" stroke-width="1.6"/></svg>' },
    { id: 'ticket-heatmap', label: 'Ticket Activity Heatmap', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="15" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M4 10h16M8 3v4m8-4v4M8 13h2m4 0h2m-8 4h2m4 0h2" stroke="currentColor" stroke-width="1.6"/></svg>' },
    { id: 'weekly-reports', label: 'Weekly Reports', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="15" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M8 3v4m8-4v4M4 10h16" stroke="currentColor" stroke-width="1.6"/></svg>' },
  ] },
  { group: 'Tickets', items: [
    { id: 'ticket-settings', label: 'Configuration', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M12 3 4.5 7.2v9.6L12 21l7.5-4.2V7.2L12 3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M4.5 7.2 12 11.4l7.5-4.2M12 11.4V21" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>' },
    { id: 'panel', label: 'Ticket Panels', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><rect x="3.5" y="4.5" width="13" height="13" rx="2" stroke="currentColor" stroke-width="1.6"/><rect x="7.5" y="8.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>' },
    { id: 'history', label: 'Ticket Management', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.4a2.4 2.4 0 0 0 0 5.2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.4a2.4 2.4 0 0 0 0-5.2V7Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M13 5v14" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.4 2.4"/></svg>' },
    { id: 'staff-tracker', label: 'Staff Tracker', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.2" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="4.4" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/></svg>' },
    { id: 'cooldowns', label: 'Cooldowns', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.6"/><path d="M12 7v5l3 2" stroke="currentColor" stroke-width="1.6"/></svg>' },
  ] },
  { group: 'Staff Management', items: [
    { id: 'staff-profiles', label: 'Staff Profiles', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="8" r="3" stroke="currentColor" stroke-width="1.6"/><path d="M5 20c0-4 3-6 7-6s7 2 7 6" stroke="currentColor" stroke-width="1.6"/></svg>' },
    { id: 'staff-afk', label: 'Staff AFK', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M20.5 12.5A8.5 8.5 0 1 1 11.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M15 10.5 18.5 13 22 10.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8v4l2.5 1.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
  ] },
  { group: 'Applications', items: [
    { id: 'applications', label: 'Configuration', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M7 4h10a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9.5 9.5h5M9.5 13h5M9.5 16.5h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
    { id: 'app-panels', label: 'Application Panels', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M8.5 9.5h7M8.5 13h7M8.5 16.5h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
    { id: 'submissions', label: 'Submissions', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M7 3.5h7l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20V5A1.5 1.5 0 0 1 7.5 3.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M14 3.5V8h4.5M9.5 12h5M9.5 15.5h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
  ] },
  { group: 'System', items: [
    { id: 'autoresponder', label: 'Autoresponder', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 5h16v11H9l-5 4V5Z" stroke="currentColor" stroke-width="1.6"/><path d="M8 9h8M8 12h5" stroke="currentColor" stroke-width="1.6"/></svg>' },
    { id: 'embed-builder', label: 'Embed Builder', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M8 9h8M8 13h8M8 17h5" stroke="currentColor" stroke-width="1.6"/></svg>' },
    { id: 'categories', label: 'Categories', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>' },
    { id: 'logs', label: 'Activity Logs', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M5 6h14M5 10h14M5 14h9M5 18h6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
    { id: 'exports', label: 'Exports', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><path d="M12 3v12M8 11l4 4 4-4M4 19h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' },
    { id: 'settings', label: 'Settings', icon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="3.2" stroke="currentColor" stroke-width="1.6"/><path d="M12 2.8v2.3M12 18.9v2.3M2.8 12h2.3M18.9 12h2.3M5 5l1.6 1.6M17.4 17.4 19 19M5 19l1.6-1.6M17.4 6.6 19 5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' },
  ] },
];
const RANGE_OPTIONS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last7', label: 'Last 7 days' },
  { id: 'last30', label: 'Last 30 days' },
  { id: 'last90', label: 'Last 90 days' },
  { id: 'year', label: 'This year' },
  { id: 'all', label: 'All time' },
  { id: 'custom', label: 'Custom range' },
];

const RANGE_PAGES = new Set(['analytics', 'history', 'categories', 'logs', 'exports', 'staff-tracker', 'ticket-heatmap']);

function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return [...(root || document).querySelectorAll(sel)]; }

// Mapped settings fields (Discord-backed channel/role/category pickers)
function fillSelect(select, items, currentId, emptyLabel) {
  const opts = [`<option value="">${escapeHtml(emptyLabel || '— Not set —')}</option>`];
  let found = false;
  for (const item of items || []) {
    if (item.id === currentId) found = true;
    opts.push(`<option value="${escapeHtml(item.id)}"${item.id === currentId ? ' selected' : ''}>${escapeHtml(item.name)}</option>`);
  }
  if (currentId && !found) opts.push(`<option value="${escapeHtml(currentId)}" selected>${escapeHtml(currentId)} (not in list)</option>`);
  select.innerHTML = opts.join('');
}

function describeCurrent(items, cur) {
  const it = (items || []).find(i => i.id === cur);
  if (it) return `<strong>${escapeHtml(it.name)}</strong> <span class="mono">(${escapeHtml(it.id)})</span>`;
  return cur ? `<span class="mono">${escapeHtml(cur)}</span>` : 'Not set';
}

function setMappedField(cfg) {
  const select = document.getElementById(cfg.selectId);
  const manual = document.getElementById(cfg.manualId);
  const hint = cfg.hintId ? document.getElementById(cfg.hintId) : null;
  const cur = String(cfg.value || '').trim();
  if (cfg.discord) {
    if (select) { select.classList.remove('hidden'); fillSelect(select, cfg.items || [], cur, cfg.emptyLabel); }
    if (manual) manual.classList.add('hidden');
  } else {
    if (select) select.classList.add('hidden');
    if (manual) { manual.classList.remove('hidden'); manual.value = cur; }
  }
  if (hint) hint.innerHTML = `Currently: ${describeCurrent(cfg.items || [], cur)}`;
}

function refreshMappedHint(cfg) {
  const select = document.getElementById(cfg.selectId);
  const manual = document.getElementById(cfg.manualId);
  const hint = cfg.hintId ? document.getElementById(cfg.hintId) : null;
  if (!hint) return;
  const cur = cfg.discord && select ? select.value : (manual ? manual.value.trim() : '');
  hint.innerHTML = `Currently: ${describeCurrent(cfg.items || [], cur)}`;
}

function toast(message, type) {
  const el = document.createElement('div');
  el.className = `toast ${type || ''}`.trim();
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateX(20px)'; }, 4200);
  setTimeout(() => el.remove(), 4700);
}

function signedOut() {
  // Every API answers 401 when the Discord session is missing, expired or revoked.
  if (window.location.pathname !== '/login') window.location.replace('/login');
}
async function api(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' } });
  let body = null;
  try { body = await res.json(); } catch { /* empty */ }
  if (res.status === 401) signedOut();
  if (!res.ok) {
    const err = new Error((body && body.error) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return body;
}
async function apiPut(path, payload) {
  const res = await fetch(path, { method: 'PUT', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload) });
  let body = null;
  try { body = await res.json(); } catch { /* empty */ }
  if (res.status === 401) signedOut();
  if (!res.ok) { const err = new Error((body && body.error) || `Save failed (${res.status})`); err.status = res.status; throw err; }
  return body;
}

async function apiPost(path, payload) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload || {}) });
  let body = null;
  try { body = await res.json(); } catch { /* empty */ }
  if (res.status === 401) signedOut();
  if (!res.ok) { const err = new Error((body && body.error) || `Request failed (${res.status})`); err.status = res.status; throw err; }
  return body;
}

function fmtNumber(n) { return Number.isFinite(n) ? new Intl.NumberFormat('en-NZ').format(n) : '—'; }
function fmtDateTime(iso, tz) {
  if (!iso) return '—';
  try { return new Intl.DateTimeFormat('en-NZ', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: tz || state.timezone }).format(new Date(iso)); }
  catch { return new Date(iso).toLocaleString(); }
}
function fmtDateOnly(iso, tz) {
  if (!iso) return '—';
  try { return new Intl.DateTimeFormat('en-NZ', { month: 'short', day: 'numeric', year: 'numeric', timeZone: tz || state.timezone }).format(new Date(iso)); }
  catch { return new Date(iso).toLocaleDateString(); }
}
function fmtTimeAgo(iso) {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return '—';
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return fmtDateOnly(iso);
}
function fmtDuration(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(totalSec / 86400), h = Math.floor((totalSec % 86400) / 3600), m = Math.floor((totalSec % 3600) / 60), s = totalSec % 60;
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (!d && !h && !m) parts.push(`${s}s`);
  return parts.join(' ');
}
function avatarHtml(url, name, size) {
  const s = size || 34;
  const fontSize = Math.max(10, Math.floor(s / 2.4));
  const label = String(name || '?').trim().charAt(0).toUpperCase() || '?';
  const initials = `<span class="avatar placeholder" style="width:${s}px;height:${s}px;font-size:${fontSize}px">${escapeHtml(label)}</span>`;
  if (url && /^https?:\/\//i.test(url)) {
    // If the CDN image fails, a global error listener hides it and the initials fallback shows.
    return `<span class="avatar-wrap" style="position:relative;display:inline-block;width:${s}px;height:${s}px"><span class="avatar-fallback">${initials}</span><img class="avatar avatar-img" style="position:absolute;inset:0;width:${s}px;height:${s}px" src="${escapeHtml(url)}" alt="${escapeHtml(label)}" loading="lazy"></span>`;
  }
  return initials;
}
function statusChip(status) {
  if (status === 'closed') return '<span class="chip chip-red">Closed</span>';
  if (status === 'requested_close') return '<span class="chip chip-amber">Close requested</span>';
  return '<span class="chip chip-green">Open</span>';
}
function unavailable(v) { return v == null ? '<span class="muted" title="Not enough recorded data yet">N/A · no data</span>' : escapeHtml(v); }
function skeletonRows(cols, rows) {
  return Array.from({ length: rows || 4 }, () => `<tr class="loading-row"><td colspan="${cols}"><span class="skeleton" style="display:inline-block;width:70%"></span></td></tr>`).join('');
}
function emptyState(emoji, title, sub) {
  return `<div class="empty-state"><span class="empty-emoji">${emoji}</span><h3>${escapeHtml(title)}</h3><div>${escapeHtml(sub || '')}</div></div>`;
}
function destroyChart(key) {
  if (state.charts[key]) { try { state.charts[key].destroy(); } catch { /* noop */ } delete state.charts[key]; }
}
function chartDefaults() {
  if (window.Chart) {
    Chart.defaults.color = getComputedStyle(document.documentElement).getPropertyValue('--text-dim').trim() || '#aca298';
    Chart.defaults.font.family = "'Inter', -apple-system, 'Segoe UI', sans-serif";
  }
}

function rangeQueryString(extra) {
  const p = new URLSearchParams(extra || {});
  if (state.range.preset === 'custom') {
    p.set('range', 'custom');
    if (state.range.from) p.set('from', state.range.from);
    if (state.range.to) p.set('to', state.range.to);
  } else {
    p.set('range', state.range.preset);
  }
  return p.toString();
}
function renderNav() {
  $('#nav').innerHTML = NAV.map(section => `<div class="nav-section">${section.group ? `<div class="nav-group">${escapeHtml(section.group)}</div>` : ''}${
    section.items.map(item => `<button class="nav-item" data-nav="${item.id}"><span class="nav-icon">${item.icon}</span><span class="nav-label">${escapeHtml(item.label)}</span></button>`).join('')
  }</div>`).join('');
}
function setActiveNav(id) { $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.nav === id)); }
const narrowSidebar = window.matchMedia('(max-width: 1024px)');

function sidebarOpen() { return !document.body.classList.contains('sidebar-closed'); }

/** One code path for every open/close: hamburger, X, backdrop, outside click, nav, Escape. */
function setSidebar(open, options) {
  const sidebar = $('#sidebar');
  if (!sidebar) return;
  const isOpen = Boolean(open);
  if (isOpen === sidebarOpen()) {
    document.body.classList.toggle('sidebar-lock', isOpen && narrowSidebar.matches);
    syncSidebarA11y(isOpen);
    return;
  }
  document.body.classList.toggle('sidebar-closed', !isOpen);
  sidebar.classList.toggle('open', isOpen); // legacy hook kept for older code paths
  document.body.classList.toggle('sidebar-lock', isOpen && narrowSidebar.matches);
  syncSidebarA11y(isOpen);
  if (!isOpen && sidebar.contains(document.activeElement)) {
    const ham = $('#hamburger');
    if (ham) ham.focus();
  } else if (isOpen && options && options.focus && narrowSidebar.matches) {
    const close = $('#sidebarClose');
    if (close) close.focus();
  }
}
function syncSidebarA11y(isOpen) {
  const sidebar = $('#sidebar');
  const ham = $('#hamburger');
  if (sidebar) {
    sidebar.setAttribute('aria-hidden', String(!isOpen));
    try { sidebar.inert = !isOpen; } catch { /* not supported: visibility already blocks focus */ }
  }
  if (ham) ham.setAttribute('aria-expanded', String(isOpen));
}
function syncSidebarForViewport() {
  // Desktop keeps the docked sidebar; narrow screens start with the drawer closed.
  setSidebar(!narrowSidebar.matches);
}

/** Wire the drawer immediately after parsing so the first paint already has the right state. */
function initSidebar() {
  const sidebarEl = $('#sidebar');
  if (!sidebarEl) return;
  syncSidebarForViewport();
  $('#hamburger')?.addEventListener('click', () => setSidebar(!sidebarOpen(), { focus: true }));
  $('#sidebarClose')?.addEventListener('click', () => { setSidebar(false); $('#hamburger')?.focus(); });
  $('#sidebarBackdrop')?.addEventListener('click', () => setSidebar(false));
  // Outside click: anything outside the sidebar closes it (and never does while interacting inside).
  document.addEventListener('pointerdown', ev => {
    if (!sidebarOpen()) return;
    const target = ev.target;
    if (!target || sidebarEl.contains(target)) return;
    if (target.closest && target.closest('#hamburger')) return; // the toggle handles its own click
    setSidebar(false);
  }, true);
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && sidebarOpen()) setSidebar(false);
  });
  if (typeof narrowSidebar.addEventListener === 'function') narrowSidebar.addEventListener('change', syncSidebarForViewport);
  // Re-enable animations after the initial state has been applied (no slide on first paint).
  requestAnimationFrame(() => document.documentElement.classList.add('sidebar-ready'));
}

function showPage(id) {
  state.currentPage = id;
  $$('.page').forEach(p => { p.hidden = p.id !== `page-${id}`; });
  const allItems = NAV.flatMap(s => s.items);
  const found = allItems.find(n => n.id === id);
  const label = found ? found.label : 'Tiger Market';
  $('#pageTitle').textContent = label;
  const crumb = $('#breadcrumb'); if (crumb) crumb.textContent = label;
  $('#rangeBar').hidden = !RANGE_PAGES.has(id);
  setActiveNav(id);
  if (narrowSidebar.matches) setSidebar(false);
  refreshCurrentPage();
}
function renderRangeButtons() {
  $('#rangeButtons').innerHTML = RANGE_OPTIONS.map(o => `<button class="range-btn" data-range="${o.id}">${escapeHtml(o.label)}</button>`).join('');
}
function syncRangeUI() {
  $$('.range-btn').forEach(b => b.classList.toggle('active', b.dataset.range === state.range.preset));
  if (state.range.preset === 'custom') {
    $('#customFrom').value = state.range.from || '';
    $('#customTo').value = state.range.to || '';
  }
  const activeLabel = state.range.preset === 'custom'
    ? `Custom: ${state.range.from || '…'} → ${state.range.to || '…'}`
    : (RANGE_OPTIONS.find(o => o.id === state.range.preset) || {}).label;
  $('#rangeActiveLabel').textContent = activeLabel || '';
}
function setRange(preset, from, to) {
  state.range = { preset, from: from || null, to: to || null };
  syncRangeUI();
  refreshCurrentPage();
}
function refreshCurrentPage() {
  const renderers = {
    dashboard: window.renderDashboard, analytics: window.renderAnalytics,
    history: window.renderHistory, categories: window.renderCategories, logs: window.renderLogs,
    exports: window.renderExports, settings: window.renderSettings,
    panel: window.renderPanel, 'ticket-settings': window.renderTicketSettings, applications: window.renderApplications,
    'app-panels': window.renderAppPanels, submissions: window.renderSubmissions,
    'staff-tracker': window.renderStaffTracker, cooldowns: window.renderCooldowns, 'staff-profiles': window.renderStaffProfiles, 'staff-afk': window.renderAfk,
    'staff-comparisons': window.renderStaffComparisons, 'weekly-reports': window.renderWeeklyReports, 'ticket-heatmap': window.renderTicketHeatmap, 'embed-builder': window.renderEmbedBuilder, 'autoresponder': window.renderAutoresponder,
  };
  const fn = renderers[state.currentPage];
  if (typeof fn === 'function') {
    try { fn(); } catch (err) { console.error(err); toast(`Failed to render: ${err.message}`, 'error'); }
  }
}
function restartRefreshTimer() {
  if (state.refreshTimer) clearInterval(state.refreshTimer);
  if (!state.refreshMs || state.refreshMs < 1000) return;
  state.refreshTimer = setInterval(() => { if (!document.hidden) refreshCurrentPage(); }, state.refreshMs);
  $('#refreshLabel').textContent = `${Math.round(state.refreshMs / 1000)}s`;
}
async function boot() {
  renderNav();
  renderRangeButtons();
  chartDefaults();

  // Settings first (theme, refresh interval, timezone, default range)
  try {
    const data = await api('/api/settings');
    applyTheme(data.settings.theme);
    state.refreshMs = data.settings.refreshMs;
    state.timezone = data.settings.timezone;
    state.defaultRange = data.settings.defaultRange;
    $('#setRefresh').value = String(data.settings.refreshMs);
    $('#setTimezone').value = data.settings.timezone;
    $('#setDefaultRange').innerHTML = RANGE_OPTIONS.filter(o => o.id !== 'custom').map(o => `<option value="${o.id}">${escapeHtml(o.label)}</option>`).join('');
    $('#setDefaultRange').value = data.settings.defaultRange;
    syncSegmentedTheme(data.settings.theme);
  } catch (err) {
    toast(`Could not load settings: ${err.message}`, 'error');
  }

  state.range = { preset: state.defaultRange || 'last30', from: null, to: null };
  syncRangeUI();
  restartRefreshTimer();

  // Status pill
  try {
    const s = await api('/api/status');
    $('#botStatusDot').className = `dot ${s.bot.connected ? 'dot-green' : 'dot-red'}`;
    $('#botStatusText').textContent = s.bot.connected ? `Bot online · ${s.bot.tag || ''}` : 'Bot not ready yet';
    $('#hostText').textContent = window.location.host;
  } catch { $('#botStatusText').textContent = 'Status unavailable'; }

  // Global <img> error fallback (CSP-safe; no inline handlers)
  document.addEventListener('error', ev => {
    const t = ev.target;
    if (t && t.tagName === 'IMG' && t.classList && t.classList.contains('avatar-img')) t.style.display = 'none';
  }, true);

  // Nav events (sidebar + overview quick cards)
  $('#nav').addEventListener('click', ev => { const btn = ev.target.closest('[data-nav]'); if (btn) showPage(btn.dataset.nav); });
  document.querySelectorAll('.config-card[data-nav]').forEach(el => el.addEventListener('click', () => showPage(el.dataset.nav)));

  // Range bar events
  $('#rangeButtons').addEventListener('click', ev => {
    const btn = ev.target.closest('[data-range]');
    if (!btn) return;
    if (btn.dataset.range === 'custom') {
      // Activate custom mode without refreshing yet — wait for dates + Apply
      state.range = { preset: 'custom', from: $('#customFrom').value || null, to: $('#customTo').value || null };
      syncRangeUI();
      return;
    }
    setRange(btn.dataset.range);
  });
  $('#applyCustomRange').addEventListener('click', () => {
    const from = $('#customFrom').value, to = $('#customTo').value;
    if (!from || !to) { toast('Pick both a start and an end date.', 'error'); return; }
    if (from > to) { toast('"From" must be on or before "to".', 'error'); return; }
    setRange('custom', from, to);
  });

  // Theme toggle in topbar (persists like Settings → Theme)
  const toggleBtn = $('#themeToggle');
  if (toggleBtn) toggleBtn.addEventListener('click', async () => {
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    applyTheme(next); syncSegmentedTheme(next);
    try { await apiPut('/api/settings', { theme: next }); } catch (err) { /* theme still applied locally */ }
  });

  // Staff drawer / ticket modal close handling (shared)
  $$('[data-close-drawer]').forEach(el => el.addEventListener('click', closeStaffDrawer));
  $$('[data-close-modal]').forEach(el => el.addEventListener('click', closeTicketModal));
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { closeStaffDrawer(); closeTicketModal(); } });

  showPage('dashboard');
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
}
function syncSegmentedTheme(theme) {
  $$('.seg-btn[data-theme-choice]').forEach(b => b.classList.toggle('active', b.dataset.themeChoice === theme));
}
function closeStaffDrawer() { const d = $('#staffDrawer'); if (d) { d.hidden = true; d.setAttribute('aria-hidden', 'true'); } }
function closeTicketModal() { const d = $('#ticketModal'); if (d) { d.hidden = true; d.setAttribute('aria-hidden', 'true'); } }

initSidebar();
document.addEventListener('DOMContentLoaded', boot);

// Expose helpers for page modules
window.Orchard = { $, $$, api, apiPut, apiPost, showPage, escapeHtml, fmtNumber, fmtDateTime, fmtDateOnly, fmtTimeAgo, fmtDuration, avatarHtml, statusChip, unavailable, skeletonRows, emptyState, destroyChart, state, rangeQueryString, toast, setRange, syncSegmentedTheme, applyTheme, restartRefreshTimer, closeStaffDrawer, closeTicketModal, fillSelect, setMappedField, refreshMappedHint };
