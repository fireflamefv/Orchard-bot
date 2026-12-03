/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Activity Logs page */
const O6 = () => window.Orchard;
const logState = { page: 1, search: '', type: 'all', ticket: '' };

async function renderLogs() {
  const { $, api, escapeHtml, fmtNumber, fmtDateTime, emptyState, toast } = O6();
  const tbody = $('#logsTable tbody');
  tbody.innerHTML = '<tr class="loading-row"><td colspan="5"><span class="spinner"></span>Loading activity…</td></tr>';

  const p = new URLSearchParams(O6().rangeQueryString());
  p.set('page', String(logState.page));
  p.set('pageSize', '20');
  if (logState.search) p.set('search', logState.search);
  if (logState.type !== 'all') p.set('type', logState.type);
  if (logState.ticket) p.set('ticket', logState.ticket);

  let data;
  try { data = await api(`/api/activity?${p.toString()}`); }
  catch (err) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="5">${emptyState('⚠️', 'Could not load activity', err.message)}</td></tr>`;
    toast(err.message, 'error');
    return;
  }

  $('#logCount').textContent = `· ${fmtNumber(data.total)} event(s)`;
  if (!data.items.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="5">${emptyState('📜', 'No activity logged', 'Ticket events (opens, closes, close requests, member changes, transcripts, panel/settings/FAQ changes) will appear here.')}</td></tr>`;
  } else {
    tbody.innerHTML = data.items.map(e => `<tr>
      <td style="white-space:nowrap">${escapeHtml(fmtDateTime(e.at))}</td>
      <td><b>${escapeHtml(e.action)}</b>${e.targetName ? `<div class="staff-id">target: ${escapeHtml(e.targetName)}</div>` : ''}</td>
      <td>${escapeHtml(e.actorName || (e.actorId ? `user-${e.actorId}` : 'System'))}${e.actorId ? `<div class="staff-id">${escapeHtml(e.actorId)}</div>` : ''}</td>
      <td>${e.ticketNumber != null ? `<span class="cell-id">#${String(e.ticketNumber).padStart(4, '0')}</span>` : '—'}</td>
      <td class="muted" style="max-width:340px;overflow-wrap:anywhere">${escapeHtml(e.details || '')}</td>
    </tr>`).join('');
  }
  renderLogsPagination(data.page, data.pages);
}

function renderLogsPagination(page, pages) {
  const el = document.getElementById('logPagination');
  if (pages <= 1) { el.innerHTML = `<span class="muted">Page ${page} of 1</span>`; return; }
  const items = [];
  items.push(`<button class="page-btn" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>‹ Prev</button>`);
  const start = Math.max(1, Math.min(page - 2, pages - 4));
  const end = Math.min(pages, start + 4);
  for (let p = start; p <= end; p++) items.push(`<button class="page-btn${p === page ? ' active' : ''}" data-page="${p}">${p}</button>`);
  items.push(`<button class="page-btn" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next ›</button>`);
  el.innerHTML = items.join('');
  el.querySelectorAll('[data-page]').forEach(btn => btn.addEventListener('click', () => {
    const p = Number.parseInt(btn.dataset.page, 10);
    if (Number.isInteger(p) && p >= 1 && p <= pages) { logState.page = p; renderLogs(); }
  }));
}

async function loadLogTypes() {
  try {
    const { types } = await O6().api('/api/activity/types');
    const sel = document.getElementById('logType');
    sel.innerHTML = '<option value="all">All actions</option>' + types.map(t => `<option value="${t.type}">${O6().escapeHtml(t.label)}</option>`).join('');
  } catch { /* leave default option */ }
}

function bindLogsControls() {
  const apply = () => {
    logState.search = document.getElementById('logSearch').value.trim();
    logState.type = document.getElementById('logType').value;
    logState.ticket = document.getElementById('logTicket').value.trim();
    logState.page = 1;
    renderLogs();
  };
  document.getElementById('logApply').addEventListener('click', apply);
  document.getElementById('logReset').addEventListener('click', () => {
    document.getElementById('logSearch').value = '';
    document.getElementById('logType').value = 'all';
    document.getElementById('logTicket').value = '';
    logState.search = ''; logState.type = 'all'; logState.ticket = ''; logState.page = 1;
    renderLogs();
  });
  document.getElementById('logSearch').addEventListener('keydown', ev => { if (ev.key === 'Enter') apply(); });
  document.getElementById('logTicket').addEventListener('keydown', ev => { if (ev.key === 'Enter') apply(); });
  document.getElementById('logType').addEventListener('change', apply);
}

window.renderLogs = renderLogs;
document.addEventListener('DOMContentLoaded', () => { bindLogsControls(); loadLogTypes(); });
})();
