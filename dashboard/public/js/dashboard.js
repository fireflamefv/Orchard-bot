/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Overview page: real tiles, quick config, recent tickets, 7-day activity, category distribution */
const O = () => window.Orchard;

async function renderDashboard() {
  const { $, api, escapeHtml, fmtNumber, fmtDateTime, avatarHtml, statusChip, emptyState, destroyChart, state, toast } = O();

  // ── Stat tiles (skeletons first) ──────────────────────────────────────────
  const tilesEl = $('#dashTiles');
  tilesEl.innerHTML = Array.from({ length: 4 }, () => '<div class="stat-tile"><div class="skeleton" style="width:60%;margin-bottom:10px"></div><div class="skeleton" style="width:40%;height:34px"></div></div>').join('');
  $('#dashRecentTickets').innerHTML = '<div class="skeleton" style="height:52px;margin-bottom:8px"></div>'.repeat(4);
  $('#dashRecentStaff').innerHTML = '<div class="skeleton" style="height:32px;margin-bottom:6px"></div>'.repeat(4);

  let data, tickets, week;
  try {
    [data, tickets, week] = await Promise.all([
      api('/api/dashboard?range=all'),
      api('/api/history?range=all&page=1&pageSize=5'),
      api('/api/dashboard?range=last7'),
    ]);
  } catch (err) {
    tilesEl.innerHTML = `<div class="card" style="grid-column:1/-1">${emptyState('⚠️', 'Could not load overview', err.message)}</div>`;
    $('#dashRecentTickets').innerHTML = '';
    $('#dashRecentStaff').innerHTML = '';
    toast(err.message, 'error');
    return;
  }

  const t = data.totals;
  const closedToday = t.closedToday ?? 0;
  const closedWeek = t.closedThisWeek ?? 0;
  const tile = (label, value, accent, sub) => `<div class="stat-tile"><div class="stat-tile-accent ${accent}"></div><div class="stat-tile-label">${escapeHtml(label)}</div><div class="stat-tile-value">${value}</div><div class="stat-tile-sub">${sub}</div></div>`;
  tilesEl.innerHTML = [
    tile('Open Tickets', fmtNumber(t.currentlyOpen), 'accent-violet', `Across all time`),
    tile('Closed Today', fmtNumber(closedToday), 'accent-green', `Since local midnight`),
    tile('Closed This Week', fmtNumber(closedWeek), 'accent-violet', `Rolling 7 days`),
    tile('Total All Time', fmtNumber(t.allTimeCreated), 'accent-amber', `<b>${fmtNumber(t.allTimeClosed)}</b> closed · ${fmtNumber(t.currentlyOpen)} open`),
  ].join('');

  // Category count for the configuration quick card (real: five configured types)
  $('#dashConfigCategories').textContent = `${(data.byCategory || []).length} categories · panel & channels`;

  $('#dashSeriesChip').textContent = week.range.label;
  $('#dashPopularChip').textContent = data.mostPopularCategory ? `Top: ${data.mostPopularCategory.name} (${data.mostPopularCategory.total})` : 'No tickets yet';

  // ── 7-day activity chart (created vs closed) ──────────────────────────────
  destroyChart('dashTrend');
  if (window.Chart) {
    state.charts.dashTrend = new Chart(document.getElementById('dashTrendChart').getContext('2d'), {
      type: 'line',
      data: {
        labels: week.series.labels,
        datasets: [
          { label: 'Created', data: week.series.created, borderColor: '#A435FF', backgroundColor: 'rgba(164,53,255,.12)', tension: .35, fill: true, pointRadius: 3, pointHoverRadius: 5 },
          { label: 'Closed', data: week.series.closed, borderColor: '#10b981', backgroundColor: 'rgba(16,185,129,.08)', tension: .35, fill: true, pointRadius: 3, pointHoverRadius: 5 },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: { grid: { display: false }, ticks: { maxTicksLimit: 7 } },
          y: { beginAtZero: true, grid: { color: 'rgba(128,128,160,.14)' }, ticks: { precision: 0 } },
        },
        plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, padding: 16 } } },
      },
    });

    destroyChart('dashCategory');
    state.charts.dashCategory = new Chart(document.getElementById('dashCategoryChart').getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: data.byCategory.map(c => c.name),
        datasets: [{ data: data.byCategory.map(c => c.total), backgroundColor: ['#A435FF', '#C084FC', '#F43F5E', '#10B981', '#F59E0B'], borderWidth: 2, borderColor: getComputedStyle(document.documentElement).getPropertyValue('--surface').trim() || '#1b1a22', hoverOffset: 6 }],
      },
      options: { cutout: '62%', maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8, padding: 14 } } } },
    });
  }

  // ── Recent tickets list ───────────────────────────────────────────────────
  const recentEl = $('#dashRecentTickets');
  const items = (tickets && tickets.items) || [];
  if (!items.length) {
    recentEl.innerHTML = emptyState('🎫', 'No tickets yet', 'Tickets created in Discord will appear here.');
  } else {
    const dot = s => (s === 'closed' ? 'dot-closed' : s === 'requested_close' ? 'dot-requested' : 'dot-open');
    recentEl.innerHTML = items.map(t => `<button class="ticket-mini" data-ticket="${escapeHtml(t.channelId)}">
      <span class="ticket-mini-dot ${dot(t.status)}" aria-hidden="true"></span>
      <span class="ticket-mini-main"><span class="ticket-mini-title">#${String(t.number).padStart(4, '0')} · ${escapeHtml(t.ownerName || `user-${t.ownerId}`)}</span><span class="ticket-mini-sub">${escapeHtml(t.category)}${t.ownerName ? '' : ''}</span></span>
      <span class="ticket-mini-right">${statusChip(t.status)}<span class="ticket-mini-time">${escapeHtml(fmtDateTime(t.createdAt))}</span></span>
    </button>`).join('');
    recentEl.querySelectorAll('[data-ticket]').forEach(btn => btn.addEventListener('click', () => {
      showPageAndFind(btn.dataset.ticket);
    }));
  }

  $('#dashViewAllTickets').onclick = () => document.querySelector('#nav [data-nav="history"]')?.click();

  // ── Recent staff activity ─────────────────────────────────────────────────
  $('#dashRecentStaff').innerHTML = renderActivityList(data.recentStaffActivity, 'No staff activity recorded yet.');
}

function showPageAndFind(channelId) {
  const navBtn = document.querySelector('#nav [data-nav="history"]');
  if (navBtn) navBtn.click();
  // Pre-fill the history search with the ticket number once the page renders
  setTimeout(() => {
    const { api, $ } = window.Orchard;
    api(`/api/history/${encodeURIComponent(channelId)}`).then(d => {
      const num = d && d.ticket && d.ticket.number;
      const search = $('#histSearch');
      if (search && num != null) { search.value = `#${String(num).padStart(4, '0')}`; }
      const apply = $('#histApply'); if (apply) apply.click();
    }).catch(() => { const apply = $('#histApply'); if (apply) apply.click(); });
  }, 60);
}

function renderActivityList(events, emptyMessage) {
  const { escapeHtml, fmtTimeAgo, emptyState } = O();
  if (!events || !events.length) return emptyState('🦗', 'Nothing here yet', emptyMessage);
  const icons = { ticket_opened: '🎫', ticket_closed: '🔒', close_request_submitted: '📋', close_request_accepted: '✅', close_request_denied: '❌', staff_added: '🛡️', staff_removed: '➖', member_added: '➕', member_removed: '➖', ticket_transcript_generated: '🧾', ticket_transcript_failed: '⚠️', ticket_panel_created: '📌', ticket_settings_changed: '⚙️', faq_settings_changed: '❓' };
  return events.map(e => `<div class="activity-item">
    <div class="activity-icon">${icons[e.type] || '•'}</div>
    <div class="activity-main">
      <div class="activity-action">${escapeHtml(e.action)}${e.ticketNumber != null ? ` · <span class="cell-id">#${String(e.ticketNumber).padStart(4, '0')}</span>` : ''}</div>
      <div class="activity-meta"><span>${escapeHtml(e.actorName || (e.actorId ? `user-${e.actorId}` : 'System'))}</span>${e.category ? `<span>· ${escapeHtml(e.category)}</span>` : ''}</div>
    </div>
    <div class="activity-time">${escapeHtml(fmtTimeAgo(e.at))}</div>
  </div>`).join('');
}

window.renderDashboard = renderDashboard;
})();
