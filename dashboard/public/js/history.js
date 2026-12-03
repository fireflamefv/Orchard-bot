/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Ticket Management queue (search, filters, tiles, pagination, detail modal + transcript) */
const O4 = () => window.Orchard;

const historyState = { page: 1, search: '', category: 'all', status: 'all', staff: '', creator: '', closer: '' };
let tilesFetchedAt = 0;
const TILES_TTL_MS = 60000;
const HISTORY_CATEGORIES = [
  { id: 'all', name: 'All categories' },
  { id: 'support', name: 'Support' },
  { id: 'report', name: 'Report' },
  { id: 'billing', name: 'Billing' },
  { id: 'miscellaneous', name: 'Miscellaneous' },
  { id: 'bug_report', name: 'Bug Report' },
];

function initHistoryCategoryOptions() {
  const sel = document.getElementById('histCategory');
  if (sel && !sel.options.length) {
    sel.innerHTML = HISTORY_CATEGORIES.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
  }
}

function historyQuery() {
  const O = O4();
  const p = new URLSearchParams(O.rangeQueryString());
  p.set('page', String(historyState.page));
  p.set('pageSize', '15');
  if (historyState.search) p.set('search', historyState.search);
  if (historyState.category !== 'all') p.set('category', historyState.category);
  if (historyState.status !== 'all') p.set('status', historyState.status);
  if (historyState.staff) p.set('staff', historyState.staff);
  if (historyState.creator) p.set('creator', historyState.creator);
  if (historyState.closer) p.set('closer', historyState.closer);
  return p.toString();
}

const accentTile = (label, value, accent, sub) => `<div class="stat-tile ${accent}"><div class="stat-tile-label">${label}</div><div class="stat-tile-value">${value}</div><div class="stat-tile-sub">${sub}</div></div>`;

async function renderQueueTiles(force) {
  const { $, api, escapeHtml, fmtNumber } = O4();
  const el = $('#histTiles');
  if (!el) return;
  if (!force && Date.now() - tilesFetchedAt < TILES_TTL_MS) return;
  const skeleton = Array.from({ length: 4 }, () => '<div class="stat-tile"><div class="skeleton" style="width:55%;margin-bottom:8px"></div><div class="skeleton" style="width:40%;height:28px"></div><div class="skeleton" style="width:70%;margin-top:8px"></div></div>').join('');
  if (!el.children.length || force) el.innerHTML = skeleton;
  try {
    const data = await api('/api/dashboard?range=all');
    const t = data.totals;
    el.innerHTML = [
      accentTile('Open queue', fmtNumber(t.currentlyOpen), 'accent-violet', 'Currently open tickets'),
      accentTile('Created (7d)', fmtNumber(t.createdThisWeek), 'accent-violet', `Today: <b>${fmtNumber(t.createdToday)}</b>`),
      accentTile('Closed (7d)', fmtNumber(t.closedThisWeek), 'accent-green', `Today: <b>${fmtNumber(t.closedToday)}</b>`),
      accentTile('All-time created', fmtNumber(t.allTimeCreated), 'accent-amber', `Closed: <b>${fmtNumber(t.allTimeClosed)}</b> all time`),
    ].join('');
    tilesFetchedAt = Date.now();
  } catch (err) {
    el.innerHTML = `<div class="card" style="grid-column:1/-1">${escapeHtml(`Could not load queue stats: ${err.message}`)}</div>`;
  }
}

async function renderHistory() {
  const { $, api, escapeHtml, fmtNumber, fmtDateOnly, fmtDuration, avatarHtml, statusChip, emptyState, toast } = O4();
  initHistoryCategoryOptions();
  renderQueueTiles(false);

  const tbody = $('#historyTable tbody');
  tbody.innerHTML = '<tr class="loading-row"><td colspan="10"><span class="spinner"></span>Loading tickets…</td></tr>';

  let data;
  try { data = await api(`/api/history?${historyQuery()}`); }
  catch (err) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="10">${emptyState('⚠️', 'Could not load tickets', err.message)}</td></tr>`;
    toast(err.message, 'error');
    return;
  }

  $('#histCount').textContent = `· ${fmtNumber(data.total)} ticket(s)`;

  if (!data.items.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="10">${emptyState('🗂️', 'No tickets found', 'Try a different search or filter combination.')}</td></tr>`;
  } else {
    tbody.innerHTML = data.items.map(t => `<tr class="row-click" data-ticket="${escapeHtml(t.channelId)}">
      <td><button class="link-btn" data-ticket="${escapeHtml(t.channelId)}">#${String(t.number).padStart(4, '0')}</button></td>
      <td><div class="staff-cell">${avatarHtml(t.ownerAvatar, t.ownerName || `user-${t.ownerId}`, 30)}<div><div class="staff-name">${escapeHtml(t.ownerName || `user-${t.ownerId}`)}</div><div class="staff-id">${escapeHtml(t.ownerId || '')}</div></div></div></td>
      <td>${escapeHtml(t.category)}</td>
      <td>${statusChip(t.status)}</td>
      <td>${escapeHtml(fmtDateOnly(t.createdAt))}</td>
      <td>${escapeHtml(fmtDateOnly(t.closedAt))}</td>
      <td>${t.durationMs == null ? '—' : fmtDuration(t.durationMs)}</td>
      <td>${fmtNumber(t.totalMessages)}</td>
      <td><div class="staff-avatars" title="${escapeHtml(t.staff.map(s => s.name).join(', ') || 'No staff recorded')}">${t.staff.slice(0, 4).map(s => avatarHtml(s.avatar, s.name, 26)).join('')}${t.staff.length > 4 ? `<span class="chip">+${t.staff.length - 4}</span>` : ''}${t.staff.length === 0 ? '<span class="muted">—</span>' : ''}</div></td>
      <td class="cell-actions">${t.transcript ? '<span class="chip chip-accent" title="Transcript archived">🧾</span>' : ''}<button class="link-btn" data-ticket="${escapeHtml(t.channelId)}">View →</button></td>
    </tr>`).join('');
    tbody.querySelectorAll('[data-ticket]').forEach(btn => btn.addEventListener('click', ev => { ev.stopPropagation(); openTicketModal(btn.dataset.ticket); }));
    tbody.querySelectorAll('tr.row-click').forEach(row => row.addEventListener('click', () => openTicketModal(row.dataset.ticket)));
  }

  renderPagination($('#histPagination'), data.page, data.pages, page => { historyState.page = page; renderHistory(); });
}

function renderPagination(el, page, pages, onPage) {
  if (pages <= 1) { el.innerHTML = `<span class="muted">Page ${page} of 1</span>`; return; }
  const items = [];
  const push = p => items.push(`<button class="page-btn${p === page ? ' active' : ''}" data-page="${p}">${p}</button>`);
  items.push(`<button class="page-btn" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>‹ Prev</button>`);
  const windowStart = Math.max(1, Math.min(page - 2, pages - 4));
  const windowEnd = Math.min(pages, windowStart + 4);
  for (let p = windowStart; p <= windowEnd; p++) push(p);
  items.push(`<button class="page-btn" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next ›</button>`);
  el.innerHTML = items.join('');
  el.querySelectorAll('[data-page]').forEach(btn => btn.addEventListener('click', () => {
    const p = Number.parseInt(btn.dataset.page, 10);
    if (Number.isInteger(p) && p >= 1 && p <= pages) onPage(p);
  }));
}

function activeFilterCount() {
  return (historyState.category !== 'all' ? 1 : 0)
    + (historyState.creator ? 1 : 0)
    + (historyState.staff ? 1 : 0)
    + (historyState.closer ? 1 : 0);
}

function syncFilterBadge() {
  const badge = document.getElementById('histFiltersBadge');
  if (!badge) return;
  const n = activeFilterCount();
  badge.hidden = n === 0;
  badge.textContent = String(n);
}

function syncStatusSeg() {
  document.querySelectorAll('#histStatusSeg .seg-btn').forEach(btn => {
    const active = btn.dataset.hstatus === historyState.status;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

async function openTicketModal(channelId) {
  const { $, api, escapeHtml, fmtNumber, fmtDateTime, fmtDuration, avatarHtml, statusChip, toast } = O4();
  const modal = $('#ticketModal');
  modal.hidden = false;
  modal.setAttribute('aria-hidden', 'false');
  $('#ticketModalTitle').textContent = 'Ticket details';
  $('#ticketModalBody').innerHTML = '<div class="skeleton skeleton-block"></div>';

  let data;
  try { data = await api(`/api/history/${encodeURIComponent(channelId)}`); }
  catch (err) { $('#ticketModalBody').innerHTML = `<div class="empty-state"><h3>Could not load</h3><div>${escapeHtml(err.message)}</div></div>`; toast(err.message, 'error'); return; }

  const t = data.ticket;
  $('#ticketModalTitle').textContent = `Ticket #${String(t.number).padStart(4, '0')}`;
  const transcriptBtn = t.transcript
    ? `<a class="btn btn-primary btn-sm" href="/api/history/${encodeURIComponent(channelId)}/transcript" download>⬇ Download transcript</a>`
    : '<span class="muted">No transcript archived for this ticket.</span>';
  $('#ticketModalBody').innerHTML = `
    <div class="detail-grid">
      <div class="info-item"><div class="info-label">Status</div><div class="info-value">${statusChip(t.status)}</div></div>
      <div class="info-item"><div class="info-label">Category</div><div class="info-value">${escapeHtml(t.category)}</div></div>
      <div class="info-item"><div class="info-label">Creator</div><div class="info-value">${escapeHtml(t.ownerName || `user-${t.ownerId}`)}<br><span class="staff-id">${escapeHtml(t.ownerId || '')}</span></div></div>
      <div class="info-item"><div class="info-label">Channel</div><div class="info-value"><span class="cell-id">${escapeHtml(channelId)}</span></div></div>
      <div class="info-item"><div class="info-label">Created</div><div class="info-value">${escapeHtml(fmtDateTime(t.createdAt))}</div></div>
      <div class="info-item"><div class="info-label">Closed</div><div class="info-value">${escapeHtml(fmtDateTime(t.closedAt))}</div></div>
      <div class="info-item"><div class="info-label">Time to close</div><div class="info-value">${t.durationMs == null ? '—' : fmtDuration(t.durationMs)}</div></div>
      <div class="info-item"><div class="info-label">Time to first reply</div><div class="info-value">${t.firstResponseAt && t.createdAt ? fmtDuration(new Date(t.firstResponseAt) - new Date(t.createdAt)) : '<span class="muted">N/A</span>'}</div></div>
      <div class="info-item"><div class="info-label">Messages</div><div class="info-value">${fmtNumber(t.totalMessages)} total · ${fmtNumber(t.staffMessageCount)} staff</div></div>
      <div class="info-item"><div class="info-label">Closed by</div><div class="info-value">${escapeHtml(t.closedByName || (t.closedBy ? `user-${t.closedBy}` : '—'))}</div></div>
      <div class="info-item"><div class="info-label">Panel</div><div class="info-value">${escapeHtml(t.panelName || '—')}</div></div>
    </div>
    <div class="ticket-modal-actions">${transcriptBtn}</div>
    <h3 class="drawer-section-title">Staff involved</h3>
    ${t.staff.length ? `<div class="ticket-staff-chips">${t.staff.map(s => `<div class="staff-chip">${avatarHtml(s.avatar, s.name, 28)}<span>${escapeHtml(s.name)}</span></div>`).join('')}</div>` : '<div class="board-empty">No staff involvement recorded.</div>'}
    <h3 class="drawer-section-title">Ticket activity (${data.events.length})</h3>
    ${data.events.length ? data.events.map(e => `<div class="activity-item"><div class="activity-icon">•</div><div class="activity-main"><div class="activity-action">${escapeHtml(e.action)}</div><div class="activity-meta"><span>${escapeHtml(e.actorName || (e.actorId ? `user-${e.actorId}` : 'System'))}</span><span>· ${escapeHtml(fmtDateTime(e.at))}</span>${e.targetName ? `<span>· target: ${escapeHtml(e.targetName)}</span>` : ''}</div></div></div>`).join('') : '<div class="board-empty">No activity logged for this ticket.</div>'}
  `;
}

function bindHistoryControls() {
  const $ = id => document.getElementById(id);
  const apply = () => {
    historyState.search = $('histSearch').value.trim();
    historyState.category = $('histCategory').value;
    historyState.staff = $('histStaff').value.trim();
    historyState.creator = $('histCreator').value.trim();
    historyState.closer = $('histCloser').value.trim();
    historyState.page = 1;
    syncFilterBadge();
    renderHistory();
  };
  const reset = () => {
    $('histSearch').value = ''; $('histCategory').value = 'all'; $('histStaff').value = ''; $('histCreator').value = ''; $('histCloser').value = '';
    historyState.search = ''; historyState.category = 'all'; historyState.staff = ''; historyState.creator = ''; historyState.closer = ''; historyState.status = 'all'; historyState.page = 1;
    syncFilterBadge(); syncStatusSeg();
    renderHistory();
  };
  $('histApply').addEventListener('click', apply);
  $('histReset').addEventListener('click', reset);
  ['histSearch', 'histStaff', 'histCreator', 'histCloser'].forEach(id => $(id).addEventListener('keydown', ev => { if (ev.key === 'Enter') apply(); }));
  $('histCategory').addEventListener('change', apply);

  // Status segmented control
  $('histStatusSeg').addEventListener('click', ev => {
    const btn = ev.target.closest('[data-hstatus]');
    if (!btn) return;
    historyState.status = btn.dataset.hstatus;
    historyState.page = 1;
    syncStatusSeg();
    renderHistory();
  });

  // Filters panel toggle
  const toggle = $('histFiltersToggle');
  const panel = $('histFilterPanel');
  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.classList.toggle('active', !panel.hidden);
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
  });
  toggle.classList.toggle('active', !panel.hidden);

  // Export CSV of the currently filtered view
  $('histExportCsv').addEventListener('click', () => {
    const O = O4();
    const p = new URLSearchParams(O.rangeQueryString());
    p.set('type', 'ticket-history');
    p.set('format', 'csv');
    if (historyState.search) p.set('search', historyState.search);
    if (historyState.category !== 'all') p.set('category', historyState.category);
    if (historyState.status !== 'all') p.set('status', historyState.status);
    if (historyState.staff) p.set('staff', historyState.staff);
    if (historyState.creator) p.set('creator', historyState.creator);
    if (historyState.closer) p.set('closer', historyState.closer);
    window.location.href = `/api/export?${p.toString()}`;
  });
}

window.renderHistory = renderHistory;
document.addEventListener('DOMContentLoaded', bindHistoryControls);
})();
