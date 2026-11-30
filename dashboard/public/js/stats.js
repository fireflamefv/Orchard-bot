'use strict';
/* Orchard — Ticket Statistics page */
const O2 = () => window.Orchard;

async function renderStats() {
  const { $, api, rangeQueryString, escapeHtml, fmtNumber, fmtDuration, destroyChart, state, emptyState, toast } = O2();

  const kpisEl = $('#statsKpis');
  kpisEl.innerHTML = Array.from({ length: 8 }, () => '<div class="kpi-card"><div class="skeleton" style="width:55%;margin-bottom:10px"></div><div class="skeleton" style="width:45%;height:30px"></div></div>').join('');

  let data;
  try { data = await api(`/api/tickets/stats?${rangeQueryString()}`); }
  catch (err) {
    kpisEl.innerHTML = `<div class="card" style="grid-column:1/-1">${emptyState('⚠️', 'Could not load statistics', err.message)}</div>`;
    toast(err.message, 'error');
    return;
  }

  const t = data.totals, a = data.averages;
  const fmtMs = v => (v == null ? '<span class="muted" title="No recorded data yet">N/A</span>' : fmtDuration(v));
  kpisEl.innerHTML = [
    { label: 'Total Created', value: fmtNumber(t.created), sub: `<b>${fmtNumber(t.allTimeCreated)}</b> all time` },
    { label: 'Total Closed', value: fmtNumber(t.closed), sub: `<b>${fmtNumber(t.allTimeClosed)}</b> all time` },
    { label: 'Currently Open', value: fmtNumber(t.currentlyOpen), sub: 'Across all time' },
    { label: 'Deleted Tickets', value: data.totals.deleted == null ? '<span class="muted" title="This bot does not track deleted tickets separately">N/A</span>' : fmtNumber(data.totals.deleted), sub: 'Not tracked by this bot' },
    { label: 'Avg Ticket Duration', value: fmtMs(a.durationMs), sub: `${a.sampleSizeDuration} sample(s)` },
    { label: 'Avg Time to First Response', value: fmtMs(a.firstResponseMs), sub: `${a.sampleSizeFirstResponse} sample(s)` },
    { label: 'Most Popular Category', value: data.mostPopularCategory ? escapeHtml(data.mostPopularCategory.name) : '<span class="muted">N/A</span>', sub: data.mostPopularCategory ? `${data.mostPopularCategory.total} created in range` : 'No data' },
    { label: 'Range', value: escapeHtml(data.range.label), sub: 'Applied to all values on this page' },
  ].map(k => `<div class="kpi-card"><div class="kpi-label">${k.label}</div><div class="kpi-value" style="font-size:${String(k.value).length > 14 ? 16 : 26}px">${k.value}</div><div class="kpi-sub">${k.sub}</div></div>`).join('');

  $('#statsPopularChip').textContent = data.mostPopularCategory ? `Most popular: ${data.mostPopularCategory.emoji || ''} ${data.mostPopularCategory.name} · ${data.mostPopularCategory.percent}% of created` : 'No tickets in range';

  // Charts
  if (window.Chart) {
    const purple = '#A435FF';
    const gridColor = 'rgba(164,53,255,.12)';
    const baseScales = { x: { grid: { color: 'rgba(164,53,255,.08)' }, ticks: { maxTicksLimit: 10 } }, y: { beginAtZero: true, grid: { color: gridColor }, ticks: { precision: 0 } } };

    destroyChart('statsDaily');
    state.charts.statsDaily = new Chart(document.getElementById('statsDailyChart').getContext('2d'), {
      type: data.perDay.granularity === 'day' ? 'bar' : 'line',
      data: {
        labels: data.perDay.labels,
        datasets: [
          { label: 'Created', data: data.perDay.created, borderColor: purple, backgroundColor: data.perDay.granularity === 'day' ? 'rgba(164,53,255,.55)' : 'rgba(164,53,255,.18)', borderRadius: 6, tension: .3, fill: data.perDay.granularity !== 'day' },
          { label: 'Closed', data: data.perDay.closed, borderColor: '#3ddc97', backgroundColor: data.perDay.granularity === 'day' ? 'rgba(61,220,151,.5)' : 'rgba(61,220,151,.08)', borderRadius: 6, tension: .3, fill: data.perDay.granularity !== 'day' },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false, scales: baseScales, plugins: { legend: { position: 'bottom' } } },
    });

    destroyChart('statsCategory');
    state.charts.statsCategory = new Chart(document.getElementById('statsCategoryChart').getContext('2d'), {
      type: 'bar',
      data: { labels: data.byCategory.map(c => c.name), datasets: [
        { label: 'Total', data: data.byCategory.map(c => c.total), backgroundColor: 'rgba(164,53,255,.75)', borderRadius: 6 },
        { label: 'Open', data: data.byCategory.map(c => c.open), backgroundColor: 'rgba(61,220,151,.6)', borderRadius: 6 },
        { label: 'Closed', data: data.byCategory.map(c => c.closed), backgroundColor: 'rgba(255,93,115,.6)', borderRadius: 6 },
      ] },
      options: { responsive: true, maintainAspectRatio: false, scales: baseScales, plugins: { legend: { position: 'bottom' } } },
    });

    destroyChart('statsWeekly');
    state.charts.statsWeekly = new Chart(document.getElementById('statsWeeklyChart').getContext('2d'), {
      type: 'bar',
      data: { labels: data.perWeek.labels, datasets: [{ label: 'Created', data: data.perWeek.counts, backgroundColor: 'rgba(193,115,255,.7)', borderRadius: 6 }] },
      options: { responsive: true, maintainAspectRatio: false, scales: baseScales, plugins: { legend: { display: false } } },
    });

    destroyChart('statsMonthly');
    state.charts.statsMonthly = new Chart(document.getElementById('statsMonthlyChart').getContext('2d'), {
      type: 'bar',
      data: { labels: data.perMonth.labels, datasets: [{ label: 'Created', data: data.perMonth.counts, backgroundColor: 'rgba(111,43,214,.8)', borderRadius: 6 }] },
      options: { responsive: true, maintainAspectRatio: false, scales: baseScales, plugins: { legend: { display: false } } },
    });
  }

  // Category table
  const tbody = $('#statsCategoryTable tbody');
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
window.renderStats = renderStats;
