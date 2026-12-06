(function () {
'use strict';
const $ = id => document.getElementById(id), O = () => window.Orchard, esc = v => O().escapeHtml(v);
const state = { compareLoaded: false, reportLoaded: false, compareGuild: '', reportGuild: '', chart: null, loadingCompare: false, loadingReport: false, generation: 0 };
async function request(url, options) { const r = await fetch(url, options); const body = await r.json(); if (!r.ok) { const e = new Error(body.error || 'Request failed'); e.status = r.status; throw e; } return body; }
function reportError(id, e) { $(id).textContent = (e.status === 401 || e.status === 403) ? `${e.message} Sign in with Discord using an account that holds the Developer Role or a Management Role.` : e.message; }
function suffix(id) { return id ? `?guildId=${encodeURIComponent(id)}` : ''; }
function clearPrivate() {
  state.generation++; state.compareLoaded = false; state.reportLoaded = false;
  $('cmpControls').hidden = true; $('cmpResults').hidden = true; $('cmpStaff').innerHTML = ''; $('cmpRows').innerHTML = ''; $('cmpTrend').innerHTML = ''; $('cmpTrendHead').innerHTML = ''; $('cmpNotes').innerHTML = ''; $('cmpRange').textContent = '';
  $('wrControls').hidden = true; if (state.chart) { state.chart.destroy(); state.chart = null; }
}
function defaultDates() {
  if ($('cmpTo').value) return;
  let today; try { today = new Intl.DateTimeFormat('en-CA', { timeZone: O().state.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch { today = new Date().toISOString().slice(0, 10); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) today = new Date().toISOString().slice(0, 10);
  $('cmpTo').value = today; $('cmpFrom').value = new Date(Date.parse(today + 'T00:00:00Z') - 29 * 86400000).toISOString().slice(0, 10);
}
async function loadComparison(force) {
  if (state.loadingCompare || (state.compareLoaded && !force)) return;
  state.loadingCompare = true; const generation = state.generation;
  try {
    state.compareGuild = $('cmpGuild').value.trim(); const data = await request('/api/staff-profiles' + suffix(state.compareGuild)); if (generation !== state.generation) return; state.compareGuild = data.guildId;
    $('cmpStaff').innerHTML = data.staff.map(s => `<option value="${esc(s.id)}">${esc(s.username || 'No data')} · ${esc(s.id)}</option>`).join('');
    $('cmpControls').hidden = false; $('cmpResults').hidden = true; $('cmpMessage').textContent = `Server ${data.guildId}. Select staff and dates.`; defaultDates(); state.compareLoaded = true;
  } catch (e) { if (generation === state.generation) { state.compareLoaded = false; $('cmpControls').hidden = true; reportError('cmpMessage', e); } }
  finally { state.loadingCompare = false; }
}
function metric(row, key, fmt) {
  const v = row[key], prev = row.previous[key];
  const now = v == null ? 'No data' : fmt(v), change = v == null || prev == null ? 'No data' : ((v - prev >= 0 ? '+' : '−') + fmt(Math.abs(v - prev)));
  return `${esc(now)}<br><span class="field-hint">Δ ${esc(change)}</span>`;
}
async function compare() {
  const ids = [...$('cmpStaff').selectedOptions].map(o => o.value);
  const query = new URLSearchParams({ guildId: state.compareGuild, ids: ids.join(','), from: $('cmpFrom').value, to: $('cmpTo').value });
  const button = $('cmpRun'), generation = state.generation; button.disabled = true;
  try {
    const data = await request('/api/performance/compare?' + query);
    if (generation !== state.generation) return;
    $('cmpRange').textContent = `${data.period.from} to ${data.period.to} (${data.period.timezone}); Δ compares ${data.period.previousFrom} to ${data.period.previousTo}.`;
    const number = x => O().fmtNumber(x), duration = x => O().fmtDuration(x);
    $('cmpRows').innerHTML = data.rows.map(r => `<tr><td><button class="link-btn" data-cmp-profile="${esc(r.id)}" type="button">${esc(r.name || r.id)}</button></td><td>${metric(r,'participated',number)}</td><td>${metric(r,'handled',number)}</td><td>${metric(r,'closed',number)}</td><td>${metric(r,'solo',number)}</td><td>${metric(r,'messages',number)}</td><td>${metric(r,'avgFirstResponseMs',duration)}<br><span class="field-hint">n=${esc(r.responseSamples)}</span></td><td>${metric(r,'avgHandlingMs',duration)}<br><span class="field-hint">n=${esc(r.handlingSamples)}</span></td><td>${metric(r,'recordedActivity',number)}</td></tr>`).join('');
    $('cmpNotes').innerHTML = data.notes.map(n => `<p>${esc(n)}</p>`).join('');
    $('cmpTrendHead').innerHTML = `<tr><th>Week</th>${data.rows.map(r => `<th>${esc(r.name || r.id)}</th>`).join('')}</tr>`;
    $('cmpTrend').innerHTML = data.trend.map(t => `<tr><td>${esc(t.from)}–${esc(t.to)}</td>${t.staff.map(s => `<td>${s.recordedActivity == null ? 'No data' : esc(number(s.recordedActivity))}</td>`).join('')}</tr>`).join('');
    if (state.chart) state.chart.destroy();
    if (typeof Chart !== 'undefined') {
      const colors = ['#a855f7','#43c3c1','#f8b84e','#ef6f91','#7297ff','#dba5ff','#60be85','#ef995e','#d274a4','#96bc54'];
      state.chart = new Chart($('cmpChart'), { type: 'line', data: { labels: data.trend.map(t => t.from), datasets: data.rows.map((r,i) => ({ label: r.name || r.id, data: data.trend.map(t => t.staff[i].recordedActivity), borderColor: colors[i], tension: .2, spanGaps: false })) }, options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
    }
    $('cmpResults').hidden = false;
  } catch (e) { reportError('cmpMessage', e); } finally { button.disabled = false; }
}
async function loadReports(force) {
  if (state.loadingReport || (state.reportLoaded && !force)) return;
  state.loadingReport = true; const generation = state.generation;
  try {
    state.reportGuild = $('wrGuild').value.trim(); const data = await request('/api/performance/reports' + suffix(state.reportGuild)); if (generation !== state.generation) return; state.reportGuild = data.guildId;
    const c = data.config; $('wrEnabled').checked = c.enabled; $('wrChannel').value = c.channelId; $('wrDay').value = String(c.day); $('wrTime').value = c.time; $('wrTimezone').value = c.timezone;
    $('wrChannels').innerHTML = '<option value="">Choose a channel (optional)</option>' + data.channels.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
    document.querySelectorAll('[data-wr-section]').forEach(el => { el.checked = c.sections.includes(el.dataset.wrSection); });
    $('wrTimezoneHint').textContent = `Dashboard timezone: ${data.dashboardTimezone}. Empty means use this setting.`;
    $('wrLast').textContent = data.lastAttempt ? `Last automatic attempt: ${data.lastAttempt.day} — ${data.lastAttempt.status}.` : 'No automatic attempt recorded.';
    $('wrMessage').textContent = `Server ${data.guildId}. Report uses the seven complete local days before the send date.`; $('wrControls').hidden = false; state.reportLoaded = true;
  } catch (e) { if (generation === state.generation) { state.reportLoaded = false; $('wrControls').hidden = true; reportError('wrMessage', e); } } finally { state.loadingReport = false; }
}
async function saveReports() {
  const config = { enabled: $('wrEnabled').checked, channelId: $('wrChannel').value.trim(), day: Number($('wrDay').value), time: $('wrTime').value, timezone: $('wrTimezone').value.trim(), sections: [...document.querySelectorAll('[data-wr-section]:checked')].map(x => x.dataset.wrSection) };
  const button = $('wrSave'); button.disabled = true;
  try { await request('/api/performance/reports', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: state.reportGuild, config }) }); O().toast('Report settings saved.', 'success'); await loadReports(true); }
  catch (e) { reportError('wrMessage', e); } finally { button.disabled = false; }
}
async function sendReport() {
  if (!confirm('Send the last seven complete days to the saved report channel now?')) return;
  const button = $('wrSend'); button.disabled = true;
  try { const result = await request('/api/performance/reports/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: state.reportGuild }) }); O().toast(`Report sent for ${result.period.from}–${result.period.to}.`, 'success'); }
  catch (e) { reportError('wrMessage', e); } finally { button.disabled = false; }
}
document.addEventListener('DOMContentLoaded', () => {
  $('cmpLoad').addEventListener('click', () => loadComparison(true)); $('cmpRun').addEventListener('click', compare);
  $('cmpRows').addEventListener('click', e => { const b = e.target.closest('[data-cmp-profile]'); if (b) window.openStaffProfile(b.dataset.cmpProfile, state.compareGuild); });
  $('wrLoad').addEventListener('click', () => loadReports(true)); $('wrSave').addEventListener('click', saveReports); $('wrSend').addEventListener('click', sendReport);
  $('wrChannels').addEventListener('change', e => { if (e.target.value) $('wrChannel').value = e.target.value; });
  document.addEventListener('management-session-changed', e => { if (!e.detail.signedIn) clearPrivate(); });
});
async function guard(fn, msg) { try { await request('/api/management-auth/session'); await fn(); } catch (e) { clearPrivate(); reportError(msg, e); } }
window.renderStaffComparisons = () => guard(() => loadComparison(false), 'cmpMessage');
window.renderWeeklyReports = () => guard(() => loadReports(false), 'wrMessage');
})();
