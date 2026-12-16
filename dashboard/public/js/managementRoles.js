(function () {
'use strict';
/* Tiger Market — Management Roles multi-select (Settings page).
 *
 * The server stores one revision number per guild. This module:
 *   • keeps the user's unsaved selection when the page re-renders,
 *   • saves against the revision the selection was based on, so a stale tab cannot overwrite
 *     a newer change (the server answers 409 and we keep the user's choice), and
 *   • only enables saving for a current Developer Role holder.
 */
const $ = id => document.getElementById(id);
let config = null;          // last server payload
let selected = new Set();   // draft selection (role IDs)
let dirty = false;          // draft differs from the loaded revision
let saving = false;
let generation = 0;

function el(id) { return $(id); }

async function request(url, options) {
  const response = await fetch(url, options);
  if (response.status === 401) { window.location.replace('/login'); throw new Error('Signed out.'); }
  let data = null;
  try { data = await response.json(); } catch { /* empty */ }
  if (!response.ok) throw Object.assign(new Error((data && data.error) || `Request failed (${response.status})`), { status: response.status });
  return data;
}

function wipe() {
  generation++;
  config = null; selected = new Set(); dirty = false;
  if (el('managementRolesCard')) el('managementRolesCard').hidden = true;
  if (el('managementRolesSelect')) el('managementRolesSelect').innerHTML = '';
  if (el('managementRolesDeveloper')) el('managementRolesDeveloper').textContent = '';
  if (el('managementRolesStatus')) el('managementRolesStatus').textContent = '';
}

function syncDraft() {
  const select = el('managementRolesSelect');
  if (!select || select.disabled) return;
  selected = new Set([...select.selectedOptions].map(o => o.value));
  dirty = true;
  renderStatus();
}

function renderStatus(message) {
  const status = el('managementRolesStatus');
  if (!status || !config) return;
  if (message) { status.textContent = message; return; }
  const unavailable = [...selected].filter(id => id !== config.developerRoleId && !config.roles.some(r => r.id === id));
  if (dirty) status.textContent = 'Unsaved changes — click Save Management Roles.';
  else if (unavailable.length) status.textContent = `${unavailable.length} selected role(s) are no longer available. Remove them and save.`;
  else status.textContent = '';
}

function render(payload, message) {
  if (!payload) return;
  const esc = window.Orchard.escapeHtml;
  const developerRole = payload.roles.find(r => r.id === payload.developerRoleId);
  if (el('managementRolesDeveloper')) {
    el('managementRolesDeveloper').textContent = `Developer Role: ${developerRole ? developerRole.name : payload.developerRoleId} (${payload.developerRoleId})`;
  }
  const select = el('managementRolesSelect');
  if (select) {
    const known = new Set(payload.roles.map(r => r.id));
    const options = payload.roles
      .filter(r => r.id !== payload.developerRoleId)
      .map(r => `<option value="${esc(r.id)}"${selected.has(r.id) ? ' selected' : ''}>${esc(r.name)} (${esc(r.id)})</option>`);
    for (const id of selected) {
      if (id === payload.developerRoleId || known.has(id)) continue;
      options.push(`<option value="${esc(id)}" selected>${esc(id)} (role unavailable in Discord — remove before saving)</option>`);
    }
    select.innerHTML = options.join('');
    select.disabled = payload.isDeveloper !== true;
  }
  if (el('managementRolesSave')) el('managementRolesSave').hidden = payload.isDeveloper !== true;
  if (el('managementRolesReload')) el('managementRolesReload').hidden = false;
  if (el('managementRolesCard')) el('managementRolesCard').hidden = false;
  renderStatus(message);
}

/** Load the configuration. Unless `reset` is set, an unsaved draft is kept and never replaced. */
async function load({ reset = false } = {}) {
  const gen = ++generation;
  try {
    const payload = await request('/api/management-roles');
    if (gen !== generation) return;
    if (!reset && dirty && config && payload.revision !== config.revision) {
      // Someone changed the roles elsewhere. Keep the draft, but make the conflict obvious and
      // keep saving against the old revision so the server rejects a blind overwrite.
      config = { ...payload, revision: config.revision, roles: payload.roles };
      render(payload, 'Role settings changed elsewhere. Your selection was kept; click Reload to review the current roles.');
      return;
    }
    config = payload;
    if (reset || !dirty) { selected = new Set(payload.managementRoleIds); dirty = false; }
    render(payload);
  } catch (error) {
    if (gen !== generation) return;
    if (error.status === 404) {
      wipe();
      if (el('managementRolesCard')) el('managementRolesCard').hidden = false;
      if (el('managementRolesDeveloper')) el('managementRolesDeveloper').textContent = 'Developer Role is not configured. A server owner can run /setupdevrole in Discord.';
      if (el('managementRolesSelect')) el('managementRolesSelect').innerHTML = '';
      if (el('managementRolesStatus')) el('managementRolesStatus').textContent = '';
      return;
    }
    wipe();
  }
}

async function save() {
  if (!config || saving || !config.isDeveloper) return;
  const button = el('managementRolesSave');
  saving = true;
  if (button) button.disabled = true;
  const gen = generation;
  try {
    const result = await request('/api/management-roles', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ guildId: config.guildId, revision: config.revision, managementRoleIds: [...selected] }),
    });
    if (gen !== generation) return;
    config = { ...config, ...result };
    selected = new Set(result.managementRoleIds);
    dirty = false;
    render(config, 'Management Roles saved.');
  } catch (error) {
    if (gen !== generation) return;
    if (error.status === 409) {
      renderStatus('Role settings changed elsewhere. Your selection was kept — click Reload to see the current roles, then save again.');
    } else if (error.status === 422) {
      renderStatus(error.message);
    } else {
      renderStatus(error.message || 'Could not save Management Roles.');
    }
  } finally {
    saving = false;
    if (button) button.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const select = el('managementRolesSelect');
  if (select) select.addEventListener('change', syncDraft);
  if (el('managementRolesSave')) el('managementRolesSave').addEventListener('click', save);
  if (el('managementRolesReload')) el('managementRolesReload').addEventListener('click', () => load({ reset: true }));
  document.addEventListener('management-session-changed', event => {
    if (event.detail && event.detail.signedIn) load({ reset: true });
    else wipe();
  });
});
})();
