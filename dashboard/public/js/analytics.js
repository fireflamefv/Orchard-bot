/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Analytics page: Overview / Team / Operations tabs (real data only) */
const OA = () => window.Orchard;

/* ───────── Tab machinery ───────── */
const ANALYTICS_TABS = ['aoverview', 'ateam', 'aops'];

function switchAnalyticsTab(name) {
  const { $ } = OA();
  if (!ANALYTICS_TABS.includes(name)) name = 'aoverview';
  window.Orchard.state.analyticsTab = name;
  document.querySelectorAll('#page-analytics .tab').forEach(btn => {
    const active = btn.dataset.tab === name;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('#page-analytics .tab-pane').forEach(p => { p.hidden = p.id !== `pane-${name}`; });
  renderActiveAnalyticsTab();
}

function renderActiveAnalyticsTab() {
  const tab = (window.Orchard.state.analyticsTab) || 'aoverview';
  if (tab === 'ateam') return renderAnalyticsTeam();
  if (tab === 'aops') return renderAnalyticsOperations();
  return renderAnalyticsOverview();
}

async function renderAnalytics() {
  renderActiveAnalyticsTab();
}

/* ───────── Overview tab (KPIs, volume, category distribution, breakdown) ───────── */
async function renderAnalyticsOverview() {
  const { $, api, rangeQueryString, escapeHtml, fmtNumber, fmtDuration, destroyChart, state, emptyState, toast } = OA();

  const kpisEl = $('#anKpis');
  kpisEl.innerHTML = Array.from({ length: 4 }, () => '<div class="kpi-card"><div class="skeleton" style="width:55%;margin-bottom:10px"></div><div class="skeleton" style="width:45%;height:30px"></div></div>').join('');

  let data;
  try { data = await api(`/api/tickets/stats?${rangeQueryString()}`); }
  catch (err) {
    kpisEl.innerHTML = `<div class="card" style="grid-column:1/-1">${emptyState('⚠️', 'Could not load analytics', err.message)}</div>`;
    toast(err.message, 'error');
    return;
  }

  const t = data.totals, a = data.averages;
  const rate = t.created > 0 ? Math.round((t.closed / t.created) * 100) : null;
  const ms = v => (v == null ? '<span class="muted" title="No recorded data yet">N/A</span>' : fmtDuration(v));
  const icon = (cls, svg) => `<div class="kpi-icon ${cls}">${svg}</div>`;
  const ICONS = {
    tickets: icon('icon-violet', '<svg width="19" height="19" viewBox="0 0 24 24" fill="none"><path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>'),
    check: icon('icon-green', '<svg width="19" height="19" viewBox="0 0 24 24" fill="none"><path d="M5 13l4.5 4.5L19 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
    clock: icon('icon-amber', '<svg width="19" height="19" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.7"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>'),
    reply: icon('icon-violet', '<svg width="19" height="19" viewBox="0 0 24 24" fill="none"><path d="M9 17l-4-4 4-4M5 13h9a5 5 0 0 1 5 5v1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
  };
  kpisEl.innerHTML = [
    { icon: ICONS.tickets, label: 'Total Tickets', value: fmtNumber(t.created), sub: `<b>${fmtNumber(t.allTimeCreated)}</b> all time` },
    { icon: ICONS.check, label: 'Resolution Rate', value: rate == null ? '<span class="muted">N/A</span>' : `${rate}%`, sub: `<b>${fmtNumber(t.closed)}</b> of ${fmtNumber(t.created)} resolved in range` },
    { icon: ICONS.clock, label: 'Avg Resolution Time', value: ms(a.durationMs), sub: `${a.sampleSizeDuration} closed ticket(s)` },
    { icon: ICONS.reply, label: 'Avg First Response', value: ms(a.firstResponseMs), sub: `${a.sampleSizeFirstResponse} sample(s)` },
  ].map(k => `<div class="kpi-card kpi-row">${k.icon}<div class="kpi-row-body"><div class="kpi-label">${k.label}</div><div class="kpi-value" style="font-size:${String(k.value).length > 12 ? 20 : 26}px">${k.value}</div><div class="kpi-sub">${k.sub}</div></div></div>`).join('');

  $('#anPopularChip').textContent = data.mostPopularCategory ? `Most popular: ${data.mostPopularCategory.emoji || ''} ${data.mostPopularCategory.name}` : 'No tickets in range';

  if (window.Chart) {
    const gridColor = getComputedStyle(document.documentElement).getPropertyValue('--chart-grid').trim() || 'rgba(128,128,160,.14)';
    const baseScales = { x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } }, y: { beginAtZero: true, grid: { color: gridColor }, ticks: { precision: 0 } } };

    destroyChart('anVolume');
    state.charts.anVolume = new Chart(document.getElementById('anVolumeChart').getContext('2d'), {
      type: 'bar',
      data: {
        labels: data.perDay.labels,
        datasets: [
          { label: 'Created', data: data.perDay.created, backgroundColor: '#A435FF', borderRadius: 5, maxBarThickness: 34 },
          { label: 'Closed', data: data.perDay.closed, backgroundColor: '#10B981', borderRadius: 5, maxBarThickness: 34 },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false, scales: baseScales, plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, padding: 16 } } } },
    });

    destroyChart('anCategory');
    state.charts.anCategory = new Chart(document.getElementById('anCategoryChart').getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: data.byCategory.map(c => c.name),
        datasets: [{ data: data.byCategory.map(c => c.total), backgroundColor: ['#A435FF', '#C084FC', '#F43F5E', '#10B981', '#F59E0B'], borderWidth: 2, borderColor: getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#1b1a22', hoverOffset: 6 }],
      },
      options: { cutout: '64%', maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, padding: 14 } } } },
    });

    destroyChart('anWeekly');
    state.charts.anWeekly = new Chart(document.getElementById('anWeeklyChart').getContext('2d'), {
      type: 'bar',
      data: { labels: data.perWeek.labels, datasets: [{ label: 'Created', data: data.perWeek.counts, backgroundColor: '#8B7CF8', borderRadius: 5 }] },
      options: { responsive: true, maintainAspectRatio: false, scales: baseScales, plugins: { legend: { display: false } } },
    });

    destroyChart('anMonthly');
    state.charts.anMonthly = new Chart(document.getElementById('anMonthlyChart').getContext('2d'), {
      type: 'bar',
      data: { labels: data.perMonth.labels, datasets: [{ label: 'Created', data: data.perMonth.counts, backgroundColor: '#6D5CF0', borderRadius: 5 }] },
      options: { responsive: true, maintainAspectRatio: false, scales: baseScales, plugins: { legend: { display: false } } },
    });
  }

  const tbody = $('#anCategoryTable tbody');
  if (!data.byCategory.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6">${emptyState('📭', 'No data', 'No categories match this range yet.')}</td></tr>`;
  } else {
    tbody.innerHTML = data.byCategory.map(c => `<tr>
      <td>${escapeHtml(c.emoji)} <b>${escapeHtml(c.name)}</b></td>
      <td>${fmtNumber(c.total)}</td>
      <td>${fmtNumber(c.open)}</td>
      <td>${fmtNumber(c.closed)}</td>
      <td>${c.avgClosingMs == null ? '<span class="muted">N/A</span>' : fmtDuration(c.avgClosingMs)}</td>
      <td>${fmtNumber(c.percent)}%</td>
    </tr>`).join('');
  }
}

/* ───────── Team tab (staff leaderboard + boards, from Staff Statistics) ───────── */
async function renderAnalyticsTeam() {
  const { $, api, rangeQueryString, escapeHtml, fmtNumber, fmtDateTime, fmtDuration, avatarHtml, emptyState, toast } = OA();

  const tbody = $('#anTable tbody');
  tbody.innerHTML = '<tr class="loading-row"><td colspan="9"><span class="spinner"></span>Loading staff…</td></tr>';
  $('#anBoards').innerHTML = Array.from({ length: 4 }, () => '<div class="card board-card"><div class="skeleton" style="width:60%"></div><div class="skeleton" style="width:90%;margin-top:10px"></div><div class="skeleton" style="width:80%;margin-top:8px"></div></div>').join('');

  let data;
  try { data = await api(`/api/staff?${rangeQueryString()}`); }
  catch (err) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="9">${emptyState('⚠️', 'Could not load team statistics', err.message)}</td></tr>`;
    $('#anBoards').innerHTML = '';
    toast(err.message, 'error');
    return;
  }

  $('#anRangeChip').textContent = data.range.label;
  const boards = data.leaderboards;
  const boardHtml = (title, entries, valueFn, emptyMsg) => `<div class="card board-card"><h3>${escapeHtml(title)}</h3>${
    entries && entries.length
      ? entries.map((s, i) => `<div class="board-entry"><span class="board-rank">${i + 1}</span>${avatarHtml(s.avatar, s.name, 26)}<span class="board-name" title="${escapeHtml(s.name)}">${escapeHtml(s.name)}</span><span class="board-value">${valueFn(s)}</span></div>`).join('')
      : `<div class="board-empty">${escapeHtml(emptyMsg)}</div>`
  }</div>`;

  $('#anBoards').innerHTML = [
    boardHtml('Most tickets handled', boards.mostHandled, s => fmtNumber(s.handled), 'No recorded handling yet.'),
    boardHtml('Most tickets closed', boards.mostClosed, s => fmtNumber(s.closed), 'No recorded closures yet.'),
    boardHtml('Fastest first response', boards.fastestResponse, s => (s.avgFirstResponseMs == null ? 'N/A' : fmtDuration(s.avgFirstResponseMs)), 'No recorded responses yet.'),
    boardHtml('Most active (messages)', boards.mostActive, s => fmtNumber(s.messages), 'No staff messages recorded yet.'),
  ].join('');

  if (!data.staff.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="9">${emptyState('🛡️', 'No staff activity yet', 'Team statistics appear once staff members send messages or close tickets. Older tickets without analytics data contribute only to totals.')}</td></tr>`;
    return;
  }
  tbody.innerHTML = data.staff.map((s, i) => `<tr>
    <td class="cell-id">${i + 1}</td>
    <td><div class="staff-cell">${avatarHtml(s.avatar, s.name, 34)}<div><button class="link-btn staff-name" type="button" data-profile="${escapeHtml(s.id)}">${escapeHtml(s.name)}</button><div class="staff-id">${escapeHtml(s.id)}</div></div></div></td>
    <td>${fmtNumber(s.handled)}</td>
    <td>${fmtNumber(s.closed)}</td>
    <td>${fmtNumber(s.messages)}</td>
    <td>${s.avgFirstResponseMs == null ? '<span class="muted">N/A</span>' : fmtDuration(s.avgFirstResponseMs)}</td>
    <td>${s.avgCloseMs == null ? '<span class="muted">N/A</span>' : fmtDuration(s.avgCloseMs)}</td>
    <td>${escapeHtml(fmtDateTime(s.lastActiveAt))}</td>
    <td><button class="link-btn" data-staff="${escapeHtml(s.id)}">View →</button></td>
  </tr>`).join('');

  tbody.querySelectorAll('[data-staff]').forEach(btn => btn.addEventListener('click', () => openStaffDrawer(btn.dataset.staff)));
  tbody.querySelectorAll('[data-profile]').forEach(btn => btn.addEventListener('click', () => window.openStaffProfile(btn.dataset.profile)));
}

async function openStaffDrawer(id) {
  const { $, api, rangeQueryString, escapeHtml, fmtNumber, fmtDateTime, fmtDuration, avatarHtml, statusChip, toast } = OA();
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
    <div class="staff-drawer-head">${avatarHtml(s.avatar, s.name, 64)}
      <div><div class="staff-drawer-name">${escapeHtml(s.name)}</div><div class="staff-id">${escapeHtml(s.id)}</div></div></div>
    <div class="detail-grid">
      <div class="info-item"><div class="info-label">Tickets handled</div><div class="info-value info-value-lg">${fmtNumber(s.handled)}</div></div>
      <div class="info-item"><div class="info-label">Tickets closed</div><div class="info-value info-value-lg">${fmtNumber(s.closed)}</div></div>
      <div class="info-item"><div class="info-label">Messages in tickets</div><div class="info-value info-value-lg">${fmtNumber(s.messages)}</div></div>
      <div class="info-item"><div class="info-label">Last activity</div><div class="info-value">${escapeHtml(fmtDateTime(s.lastActiveAt))}</div></div>
      <div class="info-item"><div class="info-label">Avg first response</div><div class="info-value">${fmtMs(s.avgFirstResponseMs)}</div></div>
      <div class="info-item"><div class="info-label">Avg close time</div><div class="info-value">${fmtMs(s.avgCloseMs)}</div></div>
    </div>
    <h3 class="drawer-section-title">Tickets in range (${data.recentTickets.length})</h3>
    ${data.recentTickets.length ? data.recentTickets.map(t => `<div class="activity-item"><div class="activity-icon">🎫</div><div class="activity-main"><div class="activity-action">#${String(t.number).padStart(4, '0')} · ${escapeHtml(t.category)} ${statusChip(t.status)}</div><div class="activity-meta"><span>Owner: ${escapeHtml(t.ownerName || `user-${t.ownerId}`)}</span><span>· ${escapeHtml(fmtDateTime(t.createdAt))}</span></div></div></div>`).join('') : '<div class="board-empty">No tickets in this range.</div>'}
    <h3 class="drawer-section-title">Recent activity (${data.recentActivity.length})</h3>
    ${data.recentActivity.length ? data.recentActivity.map(e => `<div class="activity-item"><div class="activity-icon">•</div><div class="activity-main"><div class="activity-action">${escapeHtml(e.action)}</div><div class="activity-meta"><span>${escapeHtml(fmtDateTime(e.at))}</span>${e.ticketNumber != null ? `<span>· #${String(e.ticketNumber).padStart(4, '0')}</span>` : ''}</div></div></div>`).join('') : '<div class="board-empty">No logged activity for this member.</div>'}
  `;
}

/* ───────── Operations tab (queue snapshot + ticket flow) ───────── */
const OP_MARKERS = { open: 'accent-violet', waiting: 'accent-red', unclaimed: 'accent-amber', oldest: 'accent-orange', opened: 'accent-violet', closed: 'accent-green', reply: 'accent-violet', close: 'accent-cyan' };

async function renderAnalyticsOperations() {
  const { $, api, rangeQueryString, escapeHtml, fmtNumber, fmtDuration, fmtDateTime, destroyChart, state, toast } = OA();

  const tilesEl = $('#anOpsTiles');
  tilesEl.innerHTML = Array.from({ length: 8 }, () => '<div class="stat-tile"><div class="skeleton" style="width:55%;margin-bottom:8px"></div><div class="skeleton" style="width:40%;height:28px"></div><div class="skeleton" style="width:70%;margin-top:8px"></div></div>').join('');

  let data;
  try { data = await api(`/api/dashboard?${rangeQueryString()}`); }
  catch (err) {
    tilesEl.innerHTML = `<div class="card" style="grid-column:1/-1">${OA().emptyState('⚠️', 'Could not load operations', err.message)}</div>`;
    toast(err.message, 'error');
    return;
  }

  const ops = data.operations || {};
  const rangeLabel = (data.range && data.range.label) || 'Selected range';
  $('#anOpsRangeChip').textContent = rangeLabel;

  const fmtMs = v => (v == null ? '<span class="muted">No data</span>' : fmtDuration(v));
  const tile = (label, value, accent, sub) => `<div class="stat-tile ${accent}"><div class="stat-tile-label">${escapeHtml(label)}</div><div class="stat-tile-value">${value}</div><div class="stat-tile-sub">${sub}</div></div>`;

  const oldest = ops.oldestOpen;
  const oldestValue = oldest ? fmtDuration(oldest.ageMs) : 'None';
  const oldestSub = oldest ? `<b>#${String(oldest.number || 0).padStart(4, '0')}</b> · opened ${escapeHtml(fmtDateTime(oldest.createdAt))}` : 'The queue is empty';

  tilesEl.innerHTML = [
    tile('Open right now', fmtNumber(ops.openNow || 0), OP_MARKERS.open, ops.openNow ? 'Tickets still waiting for staff' : 'Nothing in the queue'),
    tile('Waiting on staff', fmtNumber(ops.waitingStaff || 0), OP_MARKERS.waiting, ops.waitingStaff ? 'User wrote last · no staff reply yet' : 'Nobody is waiting on staff'),
    tile('Unclaimed', fmtNumber(ops.unclaimed || 0), OP_MARKERS.unclaimed, ops.unclaimed ? 'Open with no staff assigned' : 'Everything open is claimed'),
    tile('Oldest open', oldestValue, OP_MARKERS.oldest, oldestSub),
    tile('Opened', fmtNumber(ops.opened || 0), OP_MARKERS.opened, `Over the selected period`),
    tile('Closed', fmtNumber(ops.closed || 0), OP_MARKERS.closed, `Over the selected period`),
    tile('First reply', fmtMs(ops.avgFirstResponseMs), OP_MARKERS.reply, 'Average wait before staff reply'),
    tile('Avg close time', fmtMs(ops.avgCloseMs), OP_MARKERS.close, 'Average time to close'),
  ].join('');

  // Ticket flow: opened vs closed with an "expected" dashed reference at the opened average
  destroyChart('anFlow');
  if (window.Chart) {
    const series = data.series || { labels: [], created: [], closed: [] };
    const avgOpened = series.created.length ? series.created.reduce((a, b) => a + b, 0) / series.created.length : 0;
    const gridColor = getComputedStyle(document.documentElement).getPropertyValue('--chart-grid').trim() || 'rgba(128,128,160,.14)';
    state.charts.anFlow = new Chart(document.getElementById('anFlowChart').getContext('2d'), {
      type: 'line',
      data: {
        labels: series.labels,
        datasets: [
          { label: 'Opened', data: series.created, borderColor: '#8B7CF8', backgroundColor: 'rgba(139,124,248,.12)', pointRadius: 3, pointHoverRadius: 5, tension: .3, fill: true },
          { label: 'Closed', data: series.closed, borderColor: '#34D399', backgroundColor: 'rgba(52,211,153,.08)', pointRadius: 3, pointHoverRadius: 5, tension: .3, fill: true },
          { label: 'Expected', data: series.labels.map(() => Number(avgOpened.toFixed(2))), borderColor: '#9E9AA9', borderDash: [6, 5], borderWidth: 1.6, pointRadius: 0, tension: 0, fill: false },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { grid: { display: false }, ticks: { maxTicksLimit: 7 } },
          y: { beginAtZero: true, grid: { color: gridColor }, ticks: { precision: 0 } },
        },
        plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, padding: 16 } } },
      },
    });
  }
}

/* ───────── Wire-up ───────── */
document.addEventListener('DOMContentLoaded', () => {
  const bar = document.getElementById('anTabs');
  if (bar) bar.addEventListener('click', ev => { const btn = ev.target.closest('.tab'); if (btn) switchAnalyticsTab(btn.dataset.tab); });
});

window.renderAnalytics = renderAnalytics;
window.switchAnalyticsTab = switchAnalyticsTab;
})();
