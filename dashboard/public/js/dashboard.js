'use strict';
/* Orchard — Dashboard page */
const O = () => window.Orchard;

async function renderDashboard() {
  const { $, api, rangeQueryString, escapeHtml, fmtNumber, fmtDateTime, fmtDuration, avatarHtml, statusChip, unavailable, fmtTimeAgo, emptyState, destroyChart, state } = O();

  // KPI skeletons
  const kpisEl = $('#dashKpis');
  kpisEl.innerHTML = Array.from({ length: 8 }, () => '<div class="kpi-card"><div class="skeleton" style="width:55%;margin-bottom:10px"></div><div class="skeleton" style="width:40%;height:30px"></div><div class="skeleton" style="width:70%;margin-top:10px"></div></div>').join('');
  $('#dashRecentActivity').innerHTML = '<div class="activity-item"><div class="skeleton" style="width:100%"></div></div>'.repeat(4);
  $('#dashRecentStaff').innerHTML = '<div class="activity-item"><div class="skeleton" style="width:100%"></div></div>'.repeat(4);

  let data;
  try { data = await api(`/api/dashboard?${rangeQueryString()}`); }
  catch (err) {
    kpisEl.innerHTML = `<div class="card" style="grid-column:1/-1">${emptyState('⚠️', 'Could not load dashboard', err.message)}</div>`;
    $('#dashRecentActivity').innerHTML = '';
    $('#dashRecentStaff').innerHTML = '';
    O().toast(err.message, 'error');
    return;
  }

  const t = data.totals;
  const a = data.averages;
  const na = (v, suffix) => (v == null ? '<span class="muted" title="No recorded data yet">N/A</span>' : `${fmtNumber(v)}${suffix || ''}`);
  const fmtMs = v => (v == null ? '<span class="muted" title="No recorded data yet">N/A · no samples</span>' : `<b>${fmtDuration(v)}</b>`);

  kpisEl.innerHTML = [
    { label: 'Total Created', value: fmtNumber(t.created), sub: `<b>${fmtNumber(t.allTimeCreated)}</b> all time` },
    { label: 'Total Closed', value: fmtNumber(t.closed), sub: `<b>${fmtNumber(t.allTimeClosed)}</b> all time` },
    { label: 'Currently Open', value: fmtNumber(t.currentlyOpen), sub: 'Across all time' },
    { label: 'Created Today', value: fmtNumber(t.createdToday), sub: 'Since local midnight' },
    { label: 'Created This Week', value: fmtNumber(t.createdThisWeek), sub: 'Rolling 7 days' },
    { label: 'Created This Month', value: fmtNumber(t.createdThisMonth), sub: 'Since the 1st' },
    { label: 'Avg First Response', value: fmtMs(a.firstResponseMs), sub: `${na(a.sampleSizeFirstResponse)} sample(s)` },
    { label: 'Avg Closing Time', value: fmtMs(a.closeMs), sub: `${na(a.sampleSizeClose)} sample(s)` },
  ].map(k => `<div class="kpi-card"><div class="kpi-label">${escapeHtml(k.label)}</div><div class="kpi-value">${k.value}</div><div class="kpi-sub">${k.sub}</div></div>`).join('');

  $('#dashSeriesChip').textContent = data.range.label;
  $('#dashPopularChip').textContent = data.mostPopularCategory ? `Most popular: ${data.mostPopularCategory.name} (${data.mostPopularCategory.total})` : 'No tickets in range';

  // Trend chart
  destroyChart('dashTrend');
  if (window.Chart) {
    const ctx = document.getElementById('dashTrendChart').getContext('2d');
    const purple = '#A435FF';
    state.charts.dashTrend = new Chart(ctx, {
      type: 'line',
      data: {
        labels: data.series.labels,
        datasets: [
          { label: 'Created', data: data.series.created, borderColor: purple, backgroundColor: 'rgba(164,53,255,.18)', tension: .35, fill: true, pointRadius: 3 },
          { label: 'Closed', data: data.series.closed, borderColor: '#3ddc97', backgroundColor: 'rgba(61,220,151,.08)', tension: .35, fill: true, pointRadius: 3 },
        ],
      },
      options: chartOpts('tickets'),
    });
    const dctx = document.getElementById('dashCategoryChart').getContext('2d');
    destroyChart('dashCategory');
    state.charts.dashCategory = new Chart(dctx, {
      type: 'doughnut',
      data: {
        labels: data.byCategory.map(c => c.name),
        datasets: [{ data: data.byCategory.map(c => c.total), backgroundColor: ['#A435FF', '#6f2bd6', '#c173ff', '#4f1d96', '#e0b3ff'], borderColor: 'rgba(0,0,0,.25)', borderWidth: 2 }],
      },
      options: { plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, padding: 14 } } }, cutout: '58%', maintainAspectRatio: false },
    });
  }

  $('#dashRecentActivity').innerHTML = renderActivityList(data.recentActivity, 'No ticket activity yet. Activity will appear here as tickets are opened, closed and managed.');
  $('#dashRecentStaff').innerHTML = renderActivityList(data.recentStaffActivity, 'No staff activity recorded yet.');
}

function renderActivityList(events, emptyMessage) {
  const { escapeHtml, fmtTimeAgo, emptyState } = O();
  if (!events || !events.length) return emptyState('🦗', 'Nothing here yet', emptyMessage);
  const icons = { ticket_opened: '🎫', ticket_closed: '🔒', close_request_submitted: '📋', close_request_accepted: '✅', close_request_denied: '❌', staff_added: '🛡️', staff_removed: '➖', member_added: '➕', member_removed: '➖', ticket_transcript_generated: '🧾', ticket_transcript_failed: '⚠️', ticket_panel_created: '📌', ticket_settings_changed: '⚙️', faq_settings_changed: '❓' };
  return events.map(e => `<div class="activity-item">
    <div class="activity-icon">${icons[e.type] || '•'}</div>
    <div class="activity-main">
      <div class="activity-action">${escapeHtml(e.action)}${e.ticketNumber != null ? ` · <span class="cell-id">#${String(e.ticketNumber).padStart(4, '0')}</span>` : ''}</div>
      <div class="activity-meta"><span>${escapeHtml(e.actorName || (e.actorId ? `user-${e.actorId}` : 'System'))}</span>${e.category ? `<span>· ${escapeHtml(e.category)}</span>` : ''}${e.details ? `<span>· ${escapeHtml(String(e.details).slice(0, 120))}</span>` : ''}</div>
    </div>
    <div class="activity-time">${escapeHtml(fmtTimeAgo(e.at))}</div>
  </div>`).join('');
}

function chartOpts(unit) {
  return {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    scales: {
      x: { grid: { color: 'rgba(164,53,255,.08)' }, ticks: { maxTicksLimit: 8 } },
      y: { beginAtZero: true, grid: { color: 'rgba(164,53,255,.12)' }, ticks: { precision: 0 }, title: { display: true, text: unit } },
    },
    plugins: { legend: { position: 'bottom' } },
  };
}

window.renderDashboard = renderDashboard;
