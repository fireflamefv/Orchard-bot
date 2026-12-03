'use strict';
/* Orchard — Ticket Settings: the Discord Control Panel’s ticket settings, on the web.
 * Channels/roles/categories are picked from live Discord lists when the bot client is reachable;
 * otherwise raw IDs can be typed in. Saves straight to the shared guild config (no restart needed). */
const O8 = () => window.Orchard;

const CATEGORY_KEYS = [
  { key: 'support', label: 'Support ticket category' },
  { key: 'report', label: 'Report ticket category' },
  { key: 'billing', label: 'Billing ticket category' },
  { key: 'miscellaneous', label: 'Miscellaneous ticket category' },
  { key: 'bug_report', label: 'Bug report category' },
];
const CHANNEL_FIELDS = [
  { id: 'tsPanelChannel', key: 'panelChannelId', label: 'Ticket panel channel' },
  { id: 'tsTranscriptChannel', key: 'transcriptChannelId', label: 'Transcript channel' },
  { id: 'tsDefaultCategory', key: 'defaultCategoryId', label: 'Default category' },
];

const state = {
  loaded: false,
  loading: false,
  saving: false,
  dirty: false,
  guildId: null,
  options: null,
  config: null,
};

const $ = id => document.getElementById(id);
const SNOWFLAKE_RE = /^\d{5,25}$/;

function markDirty() { state.dirty = true; }
function markClean() { state.dirty = false; }

function showTsErrors(list) {
  const box = $('tsErrors'), ul = $('tsErrorList');
  if (!box || !ul) return;
  if (!list || !list.length) { box.hidden = true; ul.innerHTML = ''; return; }
  ul.innerHTML = list.map(e => `<li>${O8().escapeHtml(e)}</li>`).join('');
  box.hidden = false;
}

function fieldValue(selectId, manualId, discord) {
  const select = $(selectId), manual = $(manualId);
  const usingSelect = discord && select && select.offsetParent !== null;
  return usingSelect ? (select ? select.value : '') : (manual ? manual.value.trim() : '');
}
function setFieldValue(selectId, manualId, value, discord, options) {
  const select = $(selectId), manual = $(manualId);
  if (!select || !manual) return;
  if (discord) {
    select.classList.remove('hidden');
    manual.classList.add('hidden');
    fillSelect(select, options || [], value, '— Not set —');
  } else {
    select.classList.add('hidden');
    manual.classList.remove('hidden');
    manual.value = value || '';
  }
}

function fillSelect(select, items, currentId, emptyLabel) {
  const esc = O8().escapeHtml;
  const opts = [`<option value="">${esc(emptyLabel || '— Not set —')}</option>`];
  let found = false;
  for (const item of items) {
    if (item.id === currentId) found = true;
    opts.push(`<option value="${esc(item.id)}"${item.id === currentId ? ' selected' : ''}>${esc(item.name)}</option>`);
  }
  if (currentId && !found) {
    opts.push(`<option value="${esc(currentId)}" selected>${esc(currentId)} (not in list)</option>`);
  }
  select.innerHTML = opts.join('');
}

function renderHighStaff(config, options) {
  const list = $('tsHighStaffList'), manual = $('tsHighStaffInput');
  if (!list || !manual) return;
  const roles = (options && options.roles) || [];
  if (state.options && state.options.discord && roles.length) {
    list.classList.remove('hidden');
    manual.classList.add('hidden');
    const selected = new Set(config.highStaffRoleIds || []);
    list.innerHTML = roles.map(role => `<label><input type="checkbox" data-hrole="${O8().escapeHtml(role.id)}"${selected.has(role.id) ? ' checked' : ''}> ${O8().escapeHtml(role.name)}</label>`).join('');
  } else {
    list.classList.add('hidden');
    manual.classList.remove('hidden');
    manual.value = (config.highStaffRoleIds || []).join(', ');
  }
}

function gatherHighStaff() {
  const list = $('tsHighStaffList'), manual = $('tsHighStaffInput');
  if (manual && !manual.classList.contains('hidden')) {
    return manual.value.split(/[,\s]+/).map(x => x.trim()).filter(Boolean);
  }
  return [...(list ? list.querySelectorAll('input[data-hrole]:checked') : [])].map(input => input.dataset.hrole);
}

function renderCategoryFields() {
  const grid = $('tsCategoryGrid');
  if (grid && !grid.dataset.rendered) {
    grid.innerHTML = CATEGORY_KEYS.map(({ key, label }) => `
      <div class="field ts-field">
        <label for="tsCat_${key}">${label}</label>
        <select id="tsCat_${key}" data-cat-select="${key}"></select>
        <input type="text" id="tsCat_${key}Input" class="mono" data-cat-manual="${key}" autocomplete="off" spellcheck="false" placeholder="Category ID">
      </div>`).join('');
    grid.dataset.rendered = '1';
  }
}

function populate(config, options) {
  state.config = config;
  state.options = options;
  const pill = $('tsDiscordStatus');
  if (pill) {
    pill.textContent = options.discord ? '● Connected to Discord — pick from the lists' : '○ Discord unavailable — enter IDs manually';
    pill.classList.toggle('on', Boolean(options.discord));
  }
  for (const { id, key } of CHANNEL_FIELDS) {
    if (key === 'defaultCategoryId') {
      setFieldValue(id, id + 'Input', config[key], options.discord && options.categories.length, options.categories);
    } else {
      setFieldValue(id, id + 'Input', config[key], options.discord && options.textChannels.length, options.textChannels);
    }
  }
  renderCategoryFields();
  for (const { key } of CATEGORY_KEYS) {
    setFieldValue(`tsCat_${key}`, `tsCat_${key}Input`, (config.categoryIds || {})[key] || '', options.discord && options.categories.length, options.categories);
  }
  renderHighStaff(config, options);
}

function gather() {
  const discord = Boolean(state.options && state.options.discord);
  const config = {
    guildId: state.guildId,
    panelChannelId: fieldValue('tsPanelChannel', 'tsPanelChannelInput', discord && state.options.textChannels.length),
    transcriptChannelId: fieldValue('tsTranscriptChannel', 'tsTranscriptChannelInput', discord && state.options.textChannels.length),
    defaultCategoryId: fieldValue('tsDefaultCategory', 'tsDefaultCategoryInput', discord && state.options.categories.length),
    staffRoleId: fieldValue('tsStaffRole', 'tsStaffRoleInput', discord && state.options.roles.length),
    highStaffRoleIds: gatherHighStaff(),
    categoryIds: {},
  };
  for (const { key } of CATEGORY_KEYS) {
    config.categoryIds[key] = fieldValue(`tsCat_${key}`, `tsCat_${key}Input`, discord && state.options.categories.length);
  }
  return config;
}

function clientValidate(config) {
  const errors = [];
  const check = (value, label) => {
    if (value && !SNOWFLAKE_RE.test(value)) errors.push(`${label} must be a Discord ID (5–25 digits), or empty to clear it.`);
  };
  check(config.panelChannelId, 'Ticket panel channel');
  check(config.transcriptChannelId, 'Transcript channel');
  check(config.defaultCategoryId, 'Default category');
  check(config.staffRoleId, 'Staff role');
  for (const { key } of CATEGORY_KEYS) check(config.categoryIds[key], `"${key}" category`);
  for (const id of config.highStaffRoleIds) if (!SNOWFLAKE_RE.test(id)) errors.push('High staff role IDs must be Discord role IDs (5–25 digits).');
  return errors;
}

async function loadSettings(force) {
  if (state.loading) return;
  if (state.loaded && state.dirty && !force) return; // never clobber unsaved edits on auto-refresh
  state.loading = true;
  try {
    const data = await O8().api('/api/ticket-settings');
    state.guildId = data.guildId;
    state.options = data.options || { discord: false, textChannels: [], categories: [], roles: [] };
    populate(data.config || {}, state.options);
    showTsErrors(null);
    markClean();
    state.loaded = true;
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    showTsErrors([`Could not load ticket settings: ${err.message}`]);
    O8().toast(err.message, 'error');
  } finally {
    state.loading = false;
  }
}

async function saveSettings() {
  if (state.saving) return;
  const config = gather();
  const errors = clientValidate(config);
  if (errors.length) { showTsErrors(errors); O8().toast('Fix the highlighted problems before saving.', 'error'); return; }
  state.saving = true;
  const btn = $('tsSaveBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/ticket-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(config),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 422) {
      showTsErrors((body && body.errors) || ['Settings failed validation.']);
      O8().toast('Settings failed validation.', 'error');
      return;
    }
    if (!res.ok) {
      showTsErrors([(body && body.error) || `Save failed (${res.status})`]);
      O8().toast((body && body.error) || 'Save failed', 'error');
      return;
    }
    showTsErrors(null);
    markClean();
    state.dirty = false;
    populate(body.config || config, state.options || { discord: false, textChannels: [], categories: [], roles: [] });
    O8().toast('Ticket settings saved — applies immediately.', 'success');
  } catch (err) {
    showTsErrors([err.message]);
    O8().toast(err.message, 'error');
  } finally {
    state.saving = false;
    if (btn) btn.disabled = false;
  }
}

function onInput(event) {
  const t = event.target;
  if (!t.closest || !t.closest('#page-ticket-settings')) return;
  if (t.matches('select, input, textarea')) markDirty();
}
function onClick(event) {
  const t = event.target.closest ? event.target.closest('button') : null;
  if (!t) return;
  if (t.id === 'tsSaveBtn') { saveSettings(); return; }
  if (t.id === 'tsReloadBtn') {
    if (state.dirty && !window.confirm('Discard unsaved changes and reload from the server?')) return;
    loadSettings(true);
    return;
  }
  const navLink = t.closest('[data-nav-link]');
  if (navLink) {
    const target = navLink.getAttribute('data-nav-link');
    const navBtn = document.querySelector(`#nav [data-nav="${target}"]`);
    if (navBtn) navBtn.click();
  }
}

async function renderTicketSettings() {
  // Never rebuild the form under the user's hands (auto-refresh fires every few seconds).
  const active = document.activeElement;
  if (active && active.closest && active.closest('#page-ticket-settings')) return;
  await loadSettings(false);
  const faqEditor = window.renderFaqEditor;
  if (typeof faqEditor === 'function') await faqEditor();
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.getElementById('page-ticket-settings');
  if (!page) return;
  page.addEventListener('input', onInput);
  page.addEventListener('change', onInput);
  page.addEventListener('click', onClick);
  renderCategoryFields();
});

window.renderTicketSettings = renderTicketSettings;
