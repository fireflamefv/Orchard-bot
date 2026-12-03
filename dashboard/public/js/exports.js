/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Exports page: real CSV/JSON downloads via /api/export */
const O7 = () => window.Orchard;

const EXPORT_TYPES = [
  { type: 'ticket-stats', title: 'Analytics KPIs', desc: 'KPIs (created/closed/open/today/week/month, averages) plus a per-category breakdown for the selected range.', formats: ['csv', 'json'] },
  { type: 'staff-stats', title: 'Team Statistics', desc: 'Per staff member: handled, closed, messages, average first response and close time, last activity.', formats: ['csv', 'json'] },
  { type: 'ticket-history', title: 'Ticket History', desc: 'Every recorded ticket with owner, category, status, timestamps, duration, messages and staff — filtered by the selected date range.', formats: ['csv', 'json'] },
  { type: 'activity-logs', title: 'Activity Logs', desc: 'The full ticket event feed (opens, closes, close requests, member changes, transcripts, panel/settings/FAQ changes) — filtered by the selected date range.', formats: ['csv', 'json'] },
  { type: 'category-stats', title: 'Category Statistics', desc: 'Per-category totals, open/closed counts, average closing time and percentage of total for the selected range.', formats: ['csv', 'json'] },
];

function renderExports() {
  const { $, rangeQueryString, escapeHtml } = O7();
  const qs = rangeQueryString();
  $('#exportGrid').innerHTML = EXPORT_TYPES.map(item => `
    <div class="export-card">
      <div class="export-title">${escapeHtml(item.title)}</div>
      <div class="export-desc">${escapeHtml(item.desc)}</div>
      <div class="export-actions">
        ${item.formats.map(f => `<a class="btn btn-primary btn-sm" style="${f === 'json' ? 'background:var(--card);color:var(--text);border-color:var(--border-strong);box-shadow:none' : ''}" href="/api/export?type=${encodeURIComponent(item.type)}&amp;format=${f}&amp;${qs}" download>⬇ ${f.toUpperCase()}</a>`).join('')}
      </div>
    </div>`).join('');
}
window.renderExports = renderExports;
})();
