'use strict';
/* Orchard — Staff Statistics page (leaderboard + per-member detail drawer) */
const O3 = () => window.Orchard;

async function renderStaff() {
  const { $, api, rangeQueryString, escapeHtml, fmtNumber, fmtDateTime, fmtDuration, avatarHtml, emptyState, toast } = O3();

  const tbody = $('#staffTable tbody');
  tbody.innerHTML = '<tr class="loading-row"><td colspan="9"><span class="spinner"></span>Loading staff…</td></tr>';
  $('#staffBoards').innerHTML = Array.from({ length: 4 }, () => '<div class="card board-card"><div class="skeleton" style="width:60%"></div><div class="skeleton" style="width:90%;margin-top:10px"></div><div class="skeleton" style="width:80%;margin-top:8px"></div></div>').join('');

  let data;
  try { data = await api(`/api/staff?${rangeQueryString()}`); }
  catch (err) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="9">${emptyState('⚠️', 'Could not load staff statistics', err.message)}</td></tr>`;
    $('#staffBoards').innerHTML = '';
    toast(err.message, 'error');
    return;
  }

  $('#staffRangeChip').textContent = data.range.label;
  const boards = data.leaderboards;
  const boardHtml = (title, entries, valueFn, emptyMsg) => `<div class="card board-card"><h3>${escapeHtml(title)}</h3>${
    entries && entries.length
      ? entries.map((s, i) => `<div class="board-entry"><span class="board-rank">${i + 1}</span>${avatarHtml(s.avatar, s.name, 26)}<span class="board-name" title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</span><span class="board-value">${valueFn(s)}</span></div>`).join('')
      : `<div class="board-empty">${escapeHtml(emptyMsg)}</div>`
  }</div>`;

  $('#staffBoards').innerHTML = [
    boardHtml('Most tickets handled', boards.mostHandled, s => fmtNumber(s.handled), 'No recorded handling yet.'),
    boardHtml('Most tickets closed', boards.mostClosed, s => fmtNumber(s.closed), 'No recorded closures yet.'),
    boardHtml('Fastest first response', boards.fastestResponse, s => (s.avgFirstResponseMs == null ? 'N/A' : fmtDuration(s.avgFirstResponseMs)), 'No recorded responses yet.'),
    boardHtml('Most active (messages)', boards.mostActive, s => fmtNumber(s.messages), 'No staff messages recorded yet.'),
  ].join('');

  if (!data.staff.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="9">${emptyState('🛡️', 'No staff activity yet', 'Staff statistics appear once staff members send messages or close tickets. Older tickets without analytics data contribute only to totals.')}</td></tr>`;
    return;
  }
  tbody.innerHTML = data.staff.map((s, i) => `<tr>
    <td class="cell-id">${i + 1}</td>
    <td><div class="staff-cell">${avatarHtml(s.avatar, s.name, 34)}<div><div class="staff-name">${escapeHtml(s.name)}</div><div class="staff-id">${escapeHtml(s.id)}</div></div></div></td>
    <td>${fmtNumber(s.handled)}</td>
    <td>${fmtNumber(s.closed)}</td>
    <td>${fmtNumber(s.messages)}</td>
    <td>${s.avgFirstResponseMs == null ? '<span class="muted">N/A</span>' : fmtDuration(s.avgFirstResponseMs)}</td>
    <td>${s.avgCloseMs == null ? '<span class="muted">N/A</span>' : fmtDuration(s.avgCloseMs)}</td>
    <td>${escapeHtml(fmtDateTime(s.lastActiveAt))}</td>
    <td><button class="link-btn" data-staff="${escapeHtml(s.id)}">View →</button></td>
  </tr>`).join('');

  tbody.querySelectorAll('[data-staff]').forEach(btn => btn.addEventListener('click', () => openStaffDrawer(btn.dataset.staff)));
}

async function openStaffDrawer(id) {
  const { $, api, rangeQueryString, escapeHtml, fmtNumber, fmtDateTime, fmtDuration, avatarHtml, statusChip, toast } = O3();
  const drawer = $('#staffDrawer');
  drawer.hidden = false;
  drawer.setAttribute('aria-hidden', 'false');
  $('#staffDrawerTitle').textContent = 'Staff member';
  $('#staffDrawerBody').innerHTML = '<div class="skeleton skeleton-block"></div>';

  let data;
  try { data = await api(`/api/staff/${encodeURIComponent(id)}?${rangeQueryString()}`); }
  catch (err) { $('#staffDrawerBody').innerHTML = `<div class="empty-state"><h3>Could not load</h3><div>${escapeHtml(err.message)}</div></div>`; toast(err.message, 'error'); return; }

  const s = data.staff;
  $('#staffDrawerTitle').textContent = s.name;
  const fmtMs = v => (v == null ? '<span class="muted">N/A · no samples</span>' : fmtDuration(v));
  $('#staffDrawerBody').innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">${avatarHtml(s.avatar, s.name, 64)}
      <div><div style="font-size:18px;font-weight:800">${escapeHtml(s.name)}</div><div class="staff-id">${escapeHtml(s.id)}</div></div></div>
    <div class="detail-grid">
      <div class="info-item"><div class="info-label">Tickets handled</div><div class="info-value" style="font-size:20px">${fmtNumber(s.handled)}</div></div>
      <div class="info-item"><div class="info-label">Tickets closed</div><div class="info-value" style="font-size:20px">${fmtNumber(s.closed)}</div></div>
      <div class="info-item"><div class="info-label">Messages in tickets</div><div class="info-value" style="font-size:20px">${fmtNumber(s.messages)}</div></div>
      <div class="info-item"><div class="info-label">Last activity</div><div class="info-value">${escapeHtml(fmtDateTime(s.lastActiveAt))}</div></div>
      <div class="info-item"><div class="info-label">Avg first response</div><div class="info-value">${fmtMs(s.avgFirstResponseMs)}</div></div>
      <div class="info-item"><div class="info-label">Avg close time</div><div class="info-value">${fmtMs(s.avgCloseMs)}</div></div>
    </div>
    <h3 style="font-size:13px;text-transform:uppercase;letter-spacing:.07em;color:var(--text-dim);margin:16px 0 8px">Tickets in range (${data.recentTickets.length})</h3>
    ${data.recentTickets.length ? data.recentTickets.map(t => `<div class="activity-item"><div class="activity-icon">🎫</div><div class="activity-main"><div class="activity-action">#${String(t.number).padStart(4, '0')} · ${escapeHtml(t.category)} ${statusChip(t.status)}</div><div class="activity-meta"><span>Owner: ${escapeHtml(t.ownerName || `user-${t.ownerId}`)}</span><span>· ${escapeHtml(fmtDateTime(t.createdAt))}</span></div></div></div>`).join('') : '<div class="board-empty">No tickets in this range.</div>'}
    <h3 style="font-size:13px;text-transform:uppercase;letter-spacing:.07em;color:var(--text-dim);margin:16px 0 8px">Recent activity (${data.recentActivity.length})</h3>
    ${data.recentActivity.length ? data.recentActivity.map(e => `<div class="activity-item"><div class="activity-icon">•</div><div class="activity-main"><div class="activity-action">${escapeHtml(e.action)}</div><div class="activity-meta"><span>${escapeHtml(fmtDateTime(e.at))}</span>${e.ticketNumber != null ? `<span>· #${String(e.ticketNumber).padStart(4, '0')}</span>` : ''}</div></div></div>`).join('') : '<div class="board-empty">No logged activity for this member.</div>'}
  `;
}

window.renderStaff = renderStaff;
