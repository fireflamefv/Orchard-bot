'use strict';
/* Orchard Ticket Analytics — core app: navigation, range filter, API client, helpers, refresh loop */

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
  { id: 'dashboard', label: 'Dashboard', icon: '📊' },
  { id: 'stats', label: 'Ticket Statistics', icon: '📈' },
  { id: 'staff', label: 'Staff Statistics', icon: '🛡️' },
  { id: 'history', label: 'Ticket History', icon: '🗂️' },
  { id: 'categories', label: 'Categories', icon: '🏷️' },
  { id: 'logs', label: 'Activity Logs', icon: '📜' },
  { id: 'exports', label: 'Exports', icon: '⬇️' },
  { id: 'settings', label: 'Settings', icon: '⚙️' },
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

const RANGE_PAGES = new Set(['dashboard', 'stats', 'staff', 'history', 'categories', 'logs', 'exports']);

function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return [...(root || document).querySelectorAll(sel)]; }

function toast(message, type) {
  const el = document.createElement('div');
  el.className = `toast ${type || ''}`.trim();
  el.textContent = message;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateX(20px)'; }, 4200);
  setTimeout(() => el.remove(), 4700);
}

async function api(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' } });
  let body = null;
  try { body = await res.json(); } catch { /* empty */ }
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
  if (!res.ok) { const err = new Error((body && body.error) || `Save failed (${res.status})`); err.status = res.status; throw err; }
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
    Chart.defaults.color = getComputedStyle(document.documentElement).getPropertyValue('--text-dim').trim() || '#a99cc8';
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

/* ───────── Navigation ───────── */
function renderNav() {
  $('#nav').innerHTML = NAV.map(item => `<button class="nav-item" data-nav="${item.id}" aria-label="${escapeHtml(item.label)}"><span class="nav-icon">${item.icon}</span><span>${escapeHtml(item.label)}</span></button>`).join('');
}
function setActiveNav(id) { $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.nav === id)); }

function showPage(id) {
  state.currentPage = id;
  $$('.page').forEach(p => { p.hidden = p.id !== `page-${id}`; });
  $('#pageTitle').textContent = (NAV.find(n => n.id === id) || {}).label || 'Orchard';
  $('#rangeBar').hidden = !RANGE_PAGES.has(id);
  setActiveNav(id);
  $('#sidebar').classList.remove('open');
  refreshCurrentPage();
}

/* ───────── Range bar ───────── */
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

/* ───────── Refresh loop ───────── */
function refreshCurrentPage() {
  const renderers = {
    dashboard: window.renderDashboard, stats: window.renderStats, staff: window.renderStaff,
    history: window.renderHistory, categories: window.renderCategories, logs: window.renderLogs,
    exports: window.renderExports, settings: window.renderSettings,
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

/* ───────── Boot ───────── */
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
    $('#portText').textContent = window.location.port ? `:${window.location.port}` : '';
  } catch { $('#botStatusText').textContent = 'Status unavailable'; }

  // Global <img> error fallback (CSP-safe; no inline handlers)
  document.addEventListener('error', ev => {
    const t = ev.target;
    if (t && t.tagName === 'IMG' && t.classList && t.classList.contains('avatar-img')) t.style.display = 'none';
  }, true);

  // Nav events
  $('#nav').addEventListener('click', ev => { const btn = ev.target.closest('[data-nav]'); if (btn) showPage(btn.dataset.nav); });
  $('#hamburger').addEventListener('click', () => $('#sidebar').classList.toggle('open'));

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

document.addEventListener('DOMContentLoaded', boot);

// Expose helpers for page modules
window.Orchard = { $, $$, api, apiPut, escapeHtml, fmtNumber, fmtDateTime, fmtDateOnly, fmtTimeAgo, fmtDuration, avatarHtml, statusChip, unavailable, skeletonRows, emptyState, destroyChart, state, rangeQueryString, toast, setRange, syncSegmentedTheme, applyTheme, restartRefreshTimer, closeStaffDrawer, closeTicketModal };
