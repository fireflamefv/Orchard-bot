/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Categories page */
const O5 = () => window.Orchard;

async function renderCategories() {
  const { $, api, rangeQueryString, escapeHtml, fmtNumber, fmtDuration, destroyChart, state, emptyState, toast } = O5();

  let data;
  try { data = await api(`/api/categories?${rangeQueryString()}`); }
  catch (err) {
    $('#categoryCards').innerHTML = `<div class="card" style="grid-column:1/-1">${emptyState('⚠️', 'Could not load categories', err.message)}</div>`;
    toast(err.message, 'error');
    return;
  }

  $('#catPopularChip').textContent = data.mostPopularCategory
    ? `Most popular: ${data.mostPopularCategory.emoji} ${data.mostPopularCategory.name}`
    : 'No tickets in range';

  if (window.Chart) {
    destroyChart('categoriesChart');
    state.charts.categoriesChart = new Chart(document.getElementById('categoriesChart').getContext('2d'), {
      type: 'bar',
      data: {
        labels: data.categories.map(c => c.name),
        datasets: [
          { label: 'Total (range)', data: data.categories.map(c => c.total), backgroundColor: '#A435FF', borderRadius: 7 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: 'rgba(164,53,255,.12)' }, ticks: { precision: 0 } } },
        plugins: { legend: { display: false } },
      },
    });
  }

  $('#categoryCards').innerHTML = data.categories.map(c => {
    const isTop = data.mostPopularCategory && data.mostPopularCategory.id === c.id;
    return `<div class="category-card${isTop ? ' top' : ''}">
      <div style="display:flex;justify-content:space-between;align-items:flex-start"><div class="category-emoji">${escapeHtml(c.emoji)}</div>${isTop ? '<span class="chip chip-purple">Most popular</span>' : ''}</div>
      <div class="category-name">${escapeHtml(c.name)}</div>
      <div class="category-stats">
        <div><b>${fmtNumber(c.total)}</b>Total (range)</div>
        <div><b>${fmtNumber(c.open)}</b>Open now</div>
        <div><b>${fmtNumber(c.closed)}</b>Closed (range)</div>
        <div><b>${c.avgClosingMs == null ? 'N/A' : fmtDuration(c.avgClosingMs)}</b>Avg closing</div>
        <div><b>${fmtNumber(c.percent)}%</b>Of total</div>
        <div><b>${fmtNumber(c.closedTotalAllTime)}</b>Closed all time</div>
      </div>
      <div class="percent-bar" title="${escapeHtml(c.percent)}% of tickets in range"><div class="percent-fill" style="width:${Math.min(100, c.percent)}%"></div></div>
    </div>`;
  }).join('');

  const tbody = $('#categoryConfigTable tbody');
  const configured = data.configured || [];
  tbody.innerHTML = configured.length
    ? configured.map(g => `<tr>
        <td class="cell-id">${escapeHtml(g.guildId)}</td>
        ${['support', 'report', 'billing', 'miscellaneous', 'bug_report'].map(k => `<td>${g.channels && g.channels[k] ? `<span class="cell-id">${escapeHtml(g.channels[k])}</span>` : '<span class="muted">Not set</span>'}</td>`).join('')}
        <td>${g.panelChannelId ? `<span class="cell-id">${escapeHtml(g.panelChannelId)}</span>` : '<span class="muted">Not set</span>'}</td>
        <td>${g.transcriptChannelId ? `<span class="cell-id">${escapeHtml(g.transcriptChannelId)}</span>` : '<span class="muted">Not set</span>'}</td>
      </tr>`).join('')
    : '<tr class="empty-row"><td colspan="8"><span class="muted">No guild configuration found yet — finish setup on the dashboard first.</span></td></tr>';
}
window.renderCategories = renderCategories;
})();
