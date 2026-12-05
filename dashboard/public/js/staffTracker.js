/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Staff Tracker: per-staff Participated / Solo / Shared / Messages / Openers.
 * Sortable table, avatars, purple accents. Respects the global date range filter. */
const O8 = () => window.Orchard;

const state = {
  loaded: false,
  loading: false,
  sortKey: 'participated',
  sortDir: 'desc',
  rows: [],
  totals: null,
  notes: [],
};

const $ = id => document.getElementById(id);
const esc = value => O8().escapeHtml(value);

const accentTile = (label, value, accent, sub) => `<div class="stat-tile" style="--tile-accent: var(--${accent})"><div class="stat-tile-label">${esc(label)}</div><div class="stat-tile-value">${esc(String(value))}</div><div class="stat-tile-sub">${sub}</div></div>`;

function sortRows(rows) {
  const dir = state.sortDir === 'asc' ? 1 : -1;
  const key = state.sortKey;
  return [...rows].sort((a, b) => {
    if (key === 'name') return dir * String(a.name || '').localeCompare(String(b.name || ''));
    const diff = (Number(a[key]) || 0) - (Number(b[key]) || 0);
    return diff !== 0 ? dir * diff : String(a.name || '').localeCompare(String(b.name || ''));
  });
}

function updateSortUI() {
  document.querySelectorAll('#trackerTable .th-sort').forEach(btn => {
    const key = btn.dataset.sort;
    const active = key === state.sortKey;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    const caret = btn.querySelector('.sort-caret');
    if (caret) caret.textContent = active ? (state.sortDir === 'asc' ? '▲' : '▼') : '';
  });
}

function renderTable() {
  const tbody = document.querySelector('#trackerTable tbody');
  const count = $('trackerCount');
  if (count) count.textContent = `· ${state.rows.length} staff`;
  if (!tbody) return;
  if (!state.rows.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6">${O8().emptyState('👥', 'No staff activity recorded', 'Once staff participate in tickets, they will appear here. Try a wider date range.')}</td></tr>`;
    updateSortUI();
    return;
  }
  tbody.innerHTML = sortRows(state.rows).map(s => `<tr>
    <td><div class="staff-cell">${O8().avatarHtml(s.avatar, s.name, 34)}<div><button type="button" class="link-btn staff-name" data-profile="${esc(s.id)}">${esc(s.name)}</button><div class="staff-id">${esc(s.id)}</div></div></div></td>
    <td class="num">${esc(O8().fmtNumber(s.participated))}</td>
    <td class="num">${esc(O8().fmtNumber(s.solo))}</td>
    <td class="num">${esc(O8().fmtNumber(s.shared))}</td>
    <td class="num">${esc(O8().fmtNumber(s.messages))}</td>
    <td class="num">${esc(O8().fmtNumber(s.openers))}</td>
  </tr>`).join('');
  updateSortUI();
}

function renderTiles(totals) {
  const el = $('trackerTiles');
  if (!el || !totals) return;
  el.innerHTML = [
    accentTile('Tickets counted', totals.tickets, 'accent-strong', 'In the selected date range'),
    accentTile('Unique openers', totals.uniqueOpeners, 'amber', 'Members who opened tickets'),
    accentTile('Staff messages', totals.staffMessages, 'green', 'Staff authors only — customers and bots excluded'),
    accentTile('Staff tracked', totals.staffTracked, 'accent-strong', `${O8().fmtNumber(totals.staffOpeners)} tickets opened by staff`),
  ].join('');
}

async function loadTracker(force) {
  if (state.loading) return;
  state.loading = true;
  const tbody = document.querySelector('#trackerTable tbody');
  if (tbody && !state.loaded) tbody.innerHTML = '<tr class="loading-row"><td colspan="6"><span class="spinner"></span>Computing staff statistics…</td></tr>';
  try {
    const data = await O8().api(`/api/staff-tracker?${O8().rangeQueryString()}`);
    state.rows = Array.isArray(data.staff) ? data.staff : [];
    state.totals = data.totals || null;
    state.notes = Array.isArray(data.notes) ? data.notes : [];
    renderTiles(state.totals);
    renderTable();
    const notesEl = $('trackerNotes');
    if (notesEl) notesEl.innerHTML = state.notes.map(n => `<span class="tracker-note">• ${esc(n)}</span>`).join('');
    state.loaded = true;
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    if (tbody) tbody.innerHTML = `<tr class="empty-row"><td colspan="6">${O8().emptyState('⚠️', 'Could not load staff statistics', err.message)}</td></tr>`;
    O8().toast(err.message, 'error');
  } finally {
    state.loading = false;
  }
}

function onClick(event) {
  const profile = event.target.closest ? event.target.closest('[data-profile]') : null;
  if (profile) { window.openStaffProfile(profile.dataset.profile); return; }
  const btn = event.target.closest ? event.target.closest('.th-sort') : null;
  if (btn && btn.closest('#trackerTable')) {
    const key = btn.dataset.sort;
    if (state.sortKey === key) {
      state.sortDir = state.sortDir === 'desc' ? 'asc' : 'desc';
    } else {
      state.sortKey = key;
      state.sortDir = key === 'name' ? 'asc' : 'desc';
    }
    renderTable();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.getElementById('page-staff-tracker');
  if (page) page.addEventListener('click', onClick);
});

async function renderStaffTracker() {
  const active = document.activeElement;
  if (active && active.closest && active.closest('#page-staff-tracker')) return;
  await loadTracker(false);
}

window.renderStaffTracker = renderStaffTracker;
})();
