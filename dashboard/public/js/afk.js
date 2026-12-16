(function () {
'use strict';
/* Tiger Market — Staff AFK: who is away right now, why, for how long, and the recent history.
 * Management can clear an AFK status by hand; members never set a second kind of status here. */
const O = () => window.Orchard;
const $ = id => document.getElementById(id);
const esc = value => O().escapeHtml(value);
const state = { loaded: false, loading: false, clearing: false };

const ACTION_LABELS = {
  afk: 'Went AFK',
  reason_updated: 'Updated AFK reason',
  returned: 'Returned from AFK',
  cleared: 'AFK cleared by management',
  left: 'Left the server while AFK',
  nickname_failed: 'AFK nickname could not be set',
  nickname_restore_failed: 'Nickname could not be restored',
  nickname_restore_skipped: 'Nickname left as changed by someone else',
};

function tile(label, value, accent, sub) {
  return `<div class="stat-tile" style="--tile-accent: var(--${accent})"><div class="stat-tile-label">${esc(label)}</div><div class="stat-tile-value">${esc(String(value))}</div><div class="stat-tile-sub">${esc(sub)}</div></div>`;
}

function renderTiles(data) {
  const el = $('afkTiles');
  if (!el) return;
  const dayAgo = Date.now() - 86400000;
  const recent = data.history.filter(entry => Date.parse(entry.at || '') >= dayAgo);
  const returned = recent.filter(entry => entry.action === 'returned').length;
  const cleared = recent.filter(entry => entry.action === 'cleared').length;
  el.innerHTML = [
    tile('Currently AFK', data.active.length, 'accent', 'Members away right now'),
    tile('Returned today', returned, 'green', 'AFK removed by speaking again'),
    tile('Cleared today', cleared, 'amber', 'Manually cleared by management'),
  ].join('');
}

function renderTable(data) {
  const tbody = document.querySelector('#afkTable tbody');
  const count = $('afkCount');
  if (count) count.textContent = data.active.length ? `· ${data.active.length} member${data.active.length === 1 ? '' : 's'}` : '';
  if (!tbody) return;
  if (!data.active.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6">${O().emptyState('🌙', 'Nobody is AFK', 'When a member uses /afk they appear here with their reason and how long they have been away.')}</td></tr>`;
    return;
  }
  tbody.innerHTML = data.active.map(person => `<tr>
    <td><div class="staff-cell">${O().avatarHtml(null, person.username || person.userId, 30)}<div><div class="staff-name">${esc(person.username || 'Unknown member')}</div><div class="staff-id">${esc(person.userId)}</div></div></div></td>
    <td><span class="chip chip-amber">AFK</span></td>
    <td>${person.reason ? esc(person.reason) : '<span class="muted">No reason given</span>'}</td>
    <td>${esc(O().fmtDateTime(person.since))}</td>
    <td>${person.durationMs == null ? '—' : esc(O().fmtDuration(person.durationMs))}</td>
    <td><button class="btn btn-ghost btn-sm" type="button" data-afk-clear="${esc(person.userId)}" data-afk-name="${esc(person.username || person.userId)}">Clear</button></td>
  </tr>`).join('');
}

function renderMe(data) {
  const el = $('afkMe');
  if (!el) return;
  el.textContent = data.me.afk
    ? `You are AFK${data.me.reason ? ` — ${data.me.reason}` : ' (no reason given)'} since ${O().fmtDateTime(data.me.since)}.`
    : 'You are not AFK. Use /afk in Discord to mark yourself away.';
}

function renderHistory(data) {
  const el = $('afkHistory');
  if (!el) return;
  if (!data.history.length) {
    el.innerHTML = `<p class="field-hint" style="margin:0">${esc('No AFK activity recorded yet.')}</p>`;
    return;
  }
  el.innerHTML = data.history.map(entry => {
    const extra = [
      entry.reason ? `Reason: ${entry.reason}` : null,
      entry.durationMs != null ? `Away for ${O().fmtDuration(entry.durationMs)}` : null,
      entry.by && entry.by.name ? `By ${entry.by.name}` : null,
      entry.detail ? entry.detail : null,
    ].filter(Boolean).join(' · ');
    return `<div class="activity-item"><div class="activity-main">
      <div class="activity-action">${esc(ACTION_LABELS[entry.action] || entry.action)} — ${esc(entry.username || entry.userId)}</div>
      <div class="activity-meta">${esc(O().fmtDateTime(entry.at))}${extra ? ` · ${esc(extra)}` : ''}</div>
    </div></div>`;
  }).join('');
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  const tbody = document.querySelector('#afkTable tbody');
  if (tbody) tbody.innerHTML = '<tr class="loading-row"><td colspan="6"><span class="spinner"></span>Loading AFK status…</td></tr>';
  try {
    const data = await O().api('/api/afk');
    renderTiles(data); renderTable(data); renderMe(data); renderHistory(data);
    state.loaded = true;
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    if (tbody) tbody.innerHTML = `<tr class="empty-row"><td colspan="6">${O().emptyState('⚠️', 'Could not load AFK status', err.message)}</td></tr>`;
    O().toast(err.message, 'error');
  } finally {
    state.loading = false;
  }
}

async function clear(userId, name) {
  if (state.clearing) return;
  if (!window.confirm(`Clear ${name}'s AFK status? Their nickname is restored if it can be.`)) return;
  const button = document.querySelector(`[data-afk-clear="${userId}"]`);
  state.clearing = true;
  if (button) button.disabled = true;
  try {
    const result = await O().apiPost(`/api/afk/${encodeURIComponent(userId)}/clear`, {});
    O().toast(result.nicknameRestored ? `${name} is no longer AFK.` : `${name} is no longer AFK (nickname left unchanged).`, 'success');
    await load();
  } catch (err) {
    O().toast(err.message, 'error');
    if (button) button.disabled = false;
  } finally {
    state.clearing = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.getElementById('page-staff-afk');
  if (!page) return;
  page.addEventListener('click', event => {
    const button = event.target.closest('[data-afk-clear]');
    if (button) clear(button.dataset.afkClear, button.dataset.afkName || button.dataset.afkClear);
  });
  const refresh = $('afkRefresh');
  if (refresh) refresh.addEventListener('click', () => load());
});

window.renderAfk = load;
})();
