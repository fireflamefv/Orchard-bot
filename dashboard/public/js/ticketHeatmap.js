(function () {
'use strict';
const $ = id => document.getElementById(id), O = () => window.Orchard, esc = v => O().escapeHtml(v);
const state = { guild: '', data: null, query: '', loadedAt: 0, generation: 0, detailsSequence: 0, selection: null, page: 1 };
async function request(url) { const r = await fetch(url); const body = await r.json(); if (!r.ok) { const e = new Error(body.error || 'Request failed'); e.status = r.status; throw e; } return body; }
function clear() { state.generation++; state.data = null; state.query = ''; state.selection = null; $('hmMap').innerHTML = ''; $('hmRows').innerHTML = ''; $('hmCoverage').textContent = ''; $('hmDetails').hidden = true; }
function showError(e) { $('hmMessage').textContent = (e.status === 401 || e.status === 403) ? `${e.message} Sign in with Discord using an account that holds the Developer Role or a Management Role.` : e.message; }
function level(n) { return n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : n <= 10 ? 3 : 4; }
function label(from, to, created, closed, total) { return `${from === to ? from : `${from} to ${to}`}: ${total} recorded event${total === 1 ? '' : 's'} — ${created} opened, ${closed} closed`; }
function monthTitle(date) { return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z')); }
function daily(days) {
  const months = new Map(); for (const d of days) { const key = d.date.slice(0, 7); if (!months.has(key)) months.set(key, []); months.get(key).push(d); }
  return `<div class="hm-months">${[...months.values()].map(list => {
    const first = list[0], weekday = (new Date(first.date + 'T00:00:00Z').getUTCDay() + 6) % 7;
    return `<section class="hm-month"><h3>${esc(monthTitle(first.date))}</h3><div class="hm-calendar">${['M','T','W','T','F','S','S'].map(x => `<span class="hm-weekday" aria-hidden="true">${x}</span>`).join('')}${'<span></span>'.repeat(weekday)}${list.map(d => {
      const text = d.exists ? label(d.date, d.date, d.created, d.closed, d.total) : `${d.date}: No data — local calendar date unavailable`;
      return `<button type="button" class="hm-day ${d.exists ? `hm-level-${level(d.total)}` : 'hm-unavailable'}" ${d.exists ? `data-hm-from="${esc(d.date)}" data-hm-to="${esc(d.date)}"` : 'disabled'} aria-label="${esc(text)}" title="${esc(text)}" aria-pressed="false"><span>${Number(d.date.slice(-2))}</span><strong>${d.exists ? esc(d.total) : '—'}</strong></button>`;
    }).join('')}</div></section>`;
  }).join('')}</div>`;
}
function periods(days, view) {
  const groups = new Map();
  for (const d of days) {
    let key = d.date.slice(0, 7);
    if (view === 'weekly') { const ms = Date.parse(d.date + 'T00:00:00Z'), weekday = (new Date(ms).getUTCDay() + 6) % 7; key = new Date(ms - weekday * 86400000).toISOString().slice(0, 10); }
    if (!groups.has(key)) groups.set(key, { from: d.date, to: d.date, created: 0, closed: 0, total: 0, available: true });
    const g = groups.get(key); g.to = d.date;
    if (!d.exists) g.available = false; else { g.created += d.created; g.closed += d.closed; g.total += d.total; }
  }
  return `<div class="hm-periods">${[...groups.values()].map(g => {
    const text = g.available ? label(g.from, g.to, g.created, g.closed, g.total) : `${g.from} to ${g.to}: No data — contains an unavailable local date`;
    return `<button type="button" class="hm-period ${g.available ? `hm-level-${level(g.total)}` : 'hm-unavailable'}" ${g.available ? `data-hm-from="${esc(g.from)}" data-hm-to="${esc(g.to)}"` : 'disabled'} title="${esc(text)}" aria-label="${esc(text)}" aria-pressed="false"><span>${esc(g.from)}${g.from === g.to ? '' : ` – ${esc(g.to)}`}</span><strong>${g.available ? `${esc(g.total)} recorded events` : 'No data'}</strong>${g.available ? `<small>${esc(g.created)} opened · ${esc(g.closed)} closed</small>` : ''}</button>`;
  }).join('')}</div>`;
}
function render() {
  const data = state.data; if (!data) return;
  if (!data.available) { $('hmMap').innerHTML = '<p class="field-hint">No data — no usable ticket timestamps are recorded for this server.</p>'; return; }
  $('hmMap').innerHTML = $('hmView').value === 'daily' ? daily(data.days) : periods(data.days, $('hmView').value);
}
async function load(force = false) {
  const query = O().rangeQueryString($('hmGuild').value.trim() ? { guildId: $('hmGuild').value.trim() } : {});
  if (!force && state.data && query === state.query && Date.now() - state.loadedAt < 60000) return;
  const gen = ++state.generation; state.detailsSequence++; $('hmDetails').hidden = true; $('hmMessage').textContent = 'Loading recorded ticket activity…';
  try {
    const data = await request('/api/heatmap?' + query); if (gen !== state.generation) return;
    state.data = data; state.guild = data.guildId; state.query = query; state.loadedAt = Date.now(); state.selection = null; $('hmDetails').hidden = true;
    $('hmMessage').textContent = data.range.from ? `Server ${data.guildId} · ${data.range.from} to ${data.range.to} · ${data.timezone}.` : `Server ${data.guildId} · ${data.timezone}.`;
    const c = data.coverage;
    $('hmCoverage').textContent = `${c.tickets} ticket records; ${c.missingCreated} missing or invalid opening timestamps and ${c.missingClosed} closed tickets missing or invalid closure timestamps. Only stored timestamps count. Earlier closures of reopened tickets may not be retained.`;
    render();
  } catch (e) { if (gen === state.generation) { clear(); showError(e); } }
}
async function details(from, to, page = 1) {
  const gen = state.generation, sequence = ++state.detailsSequence; $('hmDetails').hidden = true;
  const p = new URLSearchParams({ guildId: state.guild, from, to, page: String(page), pageSize: '25' });
  try {
    const data = await request('/api/heatmap/details?' + p); if (gen !== state.generation || sequence !== state.detailsSequence) return;
    state.selection = { from, to }; state.page = data.page; state.pages = data.pages;
    $('hmDetailTitle').textContent = `${from === to ? from : `${from} to ${to}`} · ${data.total} recorded events · ${data.timezone}`;
    $('hmRows').innerHTML = data.events.length ? data.events.map(e => `<tr><td>${e.kind === 'created' ? 'Opened' : 'Closed'}</td><td>${e.ticket.number == null ? 'No data' : `#${esc(e.ticket.number)}`}<br><span class="mono">${esc(e.ticket.channelId || 'No data')}</span></td><td>${esc(e.ticket.ownerName || e.ticket.ownerId || 'No data')}</td><td>${esc(e.ticket.type || 'No data')}</td><td>${esc(O().fmtDateTime(e.at, data.timezone))}</td><td>${['open','closed','requested_close'].includes(e.ticket.status) ? O().statusChip(e.ticket.status) : 'No data'}</td></tr>`).join('') : '<tr><td colspan="6">No recorded opening or closure events in this period.</td></tr>';
    $('hmPage').textContent = `Page ${data.page} of ${data.pages}`; $('hmPrev').disabled = data.page <= 1; $('hmNext').disabled = data.page >= data.pages; $('hmDetails').hidden = false;
    document.querySelectorAll('#hmMap [data-hm-from]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.hmFrom === from && el.dataset.hmTo === to)));
  } catch (e) { if (gen === state.generation && sequence === state.detailsSequence) showError(e); }
}
document.addEventListener('DOMContentLoaded', () => {
  $('hmReload').addEventListener('click', () => load(true));
  $('hmView').addEventListener('change', () => { state.detailsSequence++; state.selection = null; $('hmDetails').hidden = true; render(); });
  $('hmMap').addEventListener('click', e => { const b = e.target.closest('[data-hm-from]'); if (b) details(b.dataset.hmFrom, b.dataset.hmTo); });
  $('hmPrev').addEventListener('click', () => { if (state.selection && state.page > 1) details(state.selection.from, state.selection.to, state.page - 1); });
  $('hmNext').addEventListener('click', () => { if (state.selection && state.page < state.pages) details(state.selection.from, state.selection.to, state.page + 1); });
  document.addEventListener('management-session-changed', e => { if (!e.detail.signedIn) { clear(); $('hmMessage').textContent = 'Sign in with Discord using an account that holds the Developer Role or a Management Role.'; } });
});
window.renderTicketHeatmap = async () => { try { await request('/api/management-auth/session'); await load(); } catch (e) { clear(); showError(e); } };
})();
