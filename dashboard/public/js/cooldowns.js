(function () {
'use strict';
const $ = id => document.getElementById(id);
const state = { loaded: false, loading: false, guildId: '', types: [] };
async function request(url, options) {
  const res = await fetch(url, options); const data = await res.json();
  if (!res.ok) { const err = new Error(data.error || 'Request failed'); err.status = res.status; throw err; }
  return data;
}
function showError(error) {
  $('cdMessage').textContent = error.status === 401 || error.status === 403 ? `${error.message}. Sign in with Discord using an account that holds the Developer Role or a Management Role.` : error.message;
}
function render(data) {
  const escape = window.Orchard.escapeHtml;
  state.guildId = data.guildId; state.types = data.types;
  $('cdEnabled').checked = data.config.enabled; $('cdGlobal').value = data.config.globalSeconds;
  $('cdTypes').innerHTML = data.types.map(t => `<div class="field"><label for="cdType_${escape(t.id)}">${escape(t.label)}${t.enabled ? '' : ' (disabled)'}</label><input id="cdType_${escape(t.id)}" data-cd-type="${escape(t.id)}" type="number" min="0" max="31536000" step="1" value="${escape(data.config.categorySeconds[t.id] || 0)}"></div>`).join('');
  $('cdRoles').value = data.config.bypassRoleIds.join(', ');
  $('cdRoleOptions').innerHTML = data.roles.map(role => `<label><input type="checkbox" data-cd-role="${escape(role.id)}" ${data.config.bypassRoleIds.includes(role.id) ? 'checked' : ''}> ${escape(role.name)}</label>`).join('');
  $('cdActive').innerHTML = data.active.length ? data.active.map(item => {
    const labels = Object.entries(item.perType).map(([id, until]) => `${escape((data.types.find(t => t.id === id) || {}).label || id)}: ${escape(window.Orchard.fmtDateTime(new Date(until).toISOString()))} (${escape(window.Orchard.fmtDuration(Math.max(0, until - Date.now())))} remaining)`).join('<br>');
    return `<tr><td>${escape(item.userName || 'Unknown')}<br><span class="mono">${escape(item.userId)}</span></td><td>${labels}</td><td><button class="btn btn-ghost btn-sm" type="button" data-cd-clear="${escape(item.userId)}">Clear</button></td></tr>`;
  }).join('') : '<tr><td colspan="3">No active cooldowns.</td></tr>';
  $('cdControls').hidden = false; $('cdMessage').textContent = `Settings loaded for server ${data.guildId}.`;
}
async function load(force) {
  if (state.loading || (state.loaded && !force)) return;
  state.loading = true;
  try { const id = $('cdGuild').value.trim(); const data = await request('/api/cooldowns' + (id ? `?guildId=${encodeURIComponent(id)}` : '')); render(data); state.loaded = true; }
  catch (error) { state.loaded = false; $('cdControls').hidden = true; $('cdActive').innerHTML = '<tr><td colspan="3">Sign in and load a server.</td></tr>'; showError(error); }
  finally { state.loading = false; }
}
async function save() {
  const categorySeconds = {};
  document.querySelectorAll('[data-cd-type]').forEach(input => { categorySeconds[input.dataset.cdType] = Number(input.value); });
  const config = { enabled: $('cdEnabled').checked, globalSeconds: Number($('cdGlobal').value), categorySeconds, bypassRoleIds: $('cdRoles').value.split(/[\s,]+/).filter(Boolean) };
  try {
    await request('/api/cooldowns', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: state.guildId, config }) });
    window.Orchard.toast('Cooldown settings saved.', 'success'); await load(true);
  } catch (error) { showError(error); window.Orchard.toast(error.message, 'error'); }
}
async function clear(userId) {
  if (!userId || !window.confirm(`Clear all ticket cooldowns for ${userId}?`)) return;
  try {
    await request('/api/cooldowns/clear', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: state.guildId, userId }) });
    window.Orchard.toast('Cooldown cleared.', 'success'); $('cdClearId').value = ''; await load(true);
  } catch (error) { showError(error); window.Orchard.toast(error.message, 'error'); }
}
document.addEventListener('DOMContentLoaded', () => {
  $('cdReload').addEventListener('click', () => load(true)); $('cdSave').addEventListener('click', save);
  $('cdClear').addEventListener('click', () => clear($('cdClearId').value.trim()));
  $('cdActive').addEventListener('click', e => { const btn = e.target.closest('[data-cd-clear]'); if (btn) clear(btn.dataset.cdClear); });
  $('cdRoleOptions').addEventListener('change', e => {
    const role = e.target.dataset.cdRole; if (!role) return;
    const roles = new Set($('cdRoles').value.split(/[\s,]+/).filter(Boolean));
    if (e.target.checked) roles.add(role); else roles.delete(role);
    $('cdRoles').value = [...roles].join(', ');
  });
});
window.renderCooldowns = async () => {
  try { await request('/api/management-auth/admin-check'); await load(false); }
  catch (error) { state.loaded = false; $('cdControls').hidden = true; $('cdActive').innerHTML = '<tr><td colspan="3">Sign in and load a server.</td></tr>'; showError(error); }
};
})();
