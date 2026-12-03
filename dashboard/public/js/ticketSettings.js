/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Ticket Settings: web editor for the ticket system configuration.
 * Channels/roles/categories are picked from live Discord lists when the bot client is reachable;
 * otherwise raw IDs can be typed in. Saves straight to the shared guild config (applies immediately). */
const O8 = () => window.Orchard;

const CATEGORY_KEYS = [
  { key: 'support', label: 'Support ticket category' },
  { key: 'report', label: 'Report ticket category' },
  { key: 'billing', label: 'Billing ticket category' },
  { key: 'miscellaneous', label: 'Miscellaneous ticket category' },
  { key: 'bug_report', label: 'Bug report category' },
];
const CHANNEL_FIELDS = [
  { id: 'tsPanelChannel', key: 'panelChannelId', label: 'Ticket panel channel', hintId: 'tsPanelChannelCurrent' },
  { id: 'tsTranscriptChannel', key: 'transcriptChannelId', label: 'Transcript channel', hintId: 'tsTranscriptChannelCurrent' },
  { id: 'tsDefaultCategory', key: 'defaultCategoryId', label: 'Default category', hintId: 'tsDefaultCategoryCurrent' },
];

const state = {
  loaded: false,
  loading: false,
  saving: false,
  dirty: false,
  guildId: null,
  options: null,
  config: null,
  blacklistPhrases: [],
  loadTimer: null,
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
function setFieldValue(selectId, manualId, value, discord, options, hintId) {
  O8().setMappedField({ selectId, manualId, hintId: hintId || (selectId + 'Current'), value, discord, items: options, emptyLabel: '— Not set —' });
}

function phrasesFromConfig(config) {
  const list = Array.isArray(config && config.blacklistPhrases) ? config.blacklistPhrases : [];
  return list.filter(p => typeof p === 'string' && p.trim()).slice(0, 50);
}

function renderPhrases() {
  const listEl = $('tsPhraseList');
  if (!listEl) return;
  if (!state.blacklistPhrases.length) { listEl.innerHTML = '<p class="field-hint" style="margin:0">No blacklisted phrases yet.</p>'; return; }
  listEl.innerHTML = state.blacklistPhrases.map(phrase => `<span class="phrase-chip">${O8().escapeHtml(phrase)}<button type="button" data-remove-phrase="${O8().escapeHtml(phrase)}" title="Remove this phrase" aria-label="Remove ${O8().escapeHtml(phrase)}">✕</button></span>`).join('');
}

function addPhrase() {
  const input = $('tsPhraseInput');
  if (!input) return;
  const raw = input.value.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!raw) return;
  if (raw.length > 100) { O8().toast('Phrases must be 100 characters or fewer.', 'error'); return; }
  if (state.blacklistPhrases.length >= 50) { O8().toast('At most 50 blacklisted phrases.', 'error'); return; }
  if (state.blacklistPhrases.includes(raw)) { input.value = ''; return; }
  state.blacklistPhrases.push(raw);
  input.value = '';
  renderPhrases();
  markDirty();
}

function renderReasons(stats) {
  const tbody = document.querySelector('#tsTopReasons tbody');
  const note = $('tsReasonsNote');
  if (!tbody) return;
  if (!stats) {
    tbody.innerHTML = '<tr class="empty-row"><td colspan="3">Could not compute statistics — check the bot console.</td></tr>';
    if (note) note.textContent = '';
    return;
  }
  const top = Array.isArray(stats.topReasons) ? stats.topReasons : [];
  tbody.innerHTML = top.length
    ? top.map((r, i) => `<tr><td>${i + 1}</td><td>${O8().escapeHtml(r.reason)}</td><td class="num">${O8().escapeHtml(O8().fmtNumber(r.count))}</td></tr>`).join('')
    : `<tr class="empty-row"><td colspan="3">${O8().emptyState('📭', 'No recorded reasons yet', 'Reasons are saved for tickets opened from now on.')}</td></tr>`;
  if (note) note.textContent = `Reasons are recorded for tickets opened from now on — ${O8().fmtNumber(stats.recorded)} of ${O8().fmtNumber(stats.total)} tickets have a recorded reason; ${O8().fmtNumber(stats.unrecorded)} older ticket${stats.unrecorded === 1 ? '' : 's'} can’t be counted (never estimated).`;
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
        <p class="field-hint ts-current" id="tsCatCurrent_${key}">Currently: Not set</p>
      </div>`).join('');
    grid.dataset.rendered = '1';
  }
}

function populate(config, options, reasonStats) {
  state.config = config;
  state.options = options;
  const pill = $('tsDiscordStatus');
  if (pill) {
    const parts = [];
    if (options.textChannels && options.textChannels.length) parts.push(`${options.textChannels.length} channels`);
    if (options.categories && options.categories.length) parts.push(`${options.categories.length} categories`);
    if (options.roles && options.roles.length) parts.push(`${options.roles.length} roles`);
    pill.textContent = options.discord ? `● Connected to Discord — ${parts.join(' · ')}` : '○ Discord unavailable — enter IDs manually';
    pill.classList.toggle('on', Boolean(options.discord));
  }
  for (const { id, key, hintId } of CHANNEL_FIELDS) {
    if (key === 'defaultCategoryId') {
      setFieldValue(id, id + 'Input', config[key], options.discord && options.categories.length, options.categories, hintId);
    } else {
      setFieldValue(id, id + 'Input', config[key], options.discord && options.textChannels.length, options.textChannels, hintId);
    }
  }
  renderCategoryFields();
  for (const { key } of CATEGORY_KEYS) {
    setFieldValue(`tsCat_${key}`, `tsCat_${key}Input`, (config.categoryIds || {})[key] || '', options.discord && options.categories.length, options.categories, `tsCatCurrent_${key}`);
  }
  setFieldValue('tsStaffRole', 'tsStaffRoleInput', config.staffRoleId || '', options.discord && options.roles.length, options.roles, 'tsStaffRoleCurrent');
  setFieldValue('tsBlacklistRole', 'tsBlacklistRoleInput', config.ticketBlacklistRoleId || '', options.discord && options.roles.length, options.roles, 'tsBlacklistRoleCurrent');
  state.blacklistPhrases = phrasesFromConfig(config);
  renderPhrases();
  renderReasons(reasonStats);
  renderHighStaff(config, options);
}

function refreshTsHints() {
  const o = state.options;
  const pairs = [
    ['tsPanelChannel', 'tsPanelChannelInput', 'tsPanelChannelCurrent', 'textChannels'],
    ['tsTranscriptChannel', 'tsTranscriptChannelInput', 'tsTranscriptChannelCurrent', 'textChannels'],
    ['tsDefaultCategory', 'tsDefaultCategoryInput', 'tsDefaultCategoryCurrent', 'categories'],
    ...['support', 'report', 'billing', 'miscellaneous', 'bug_report'].map(k => [`tsCat_${k}`, `tsCat_${k}Input`, `tsCatCurrent_${k}`, 'categories']),
    ['tsStaffRole', 'tsStaffRoleInput', 'tsStaffRoleCurrent', 'roles'],
    ['tsBlacklistRole', 'tsBlacklistRoleInput', 'tsBlacklistRoleCurrent', 'roles'],
  ];
  for (const [sel, man, hint, list] of pairs) {
    const items = (o && o[list]) || [];
    O8().refreshMappedHint({ selectId: sel, manualId: man, hintId: hint, discord: Boolean(o && o.discord) && items.length > 0, items });
  }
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
    ticketBlacklistRoleId: fieldValue('tsBlacklistRole', 'tsBlacklistRoleInput', discord && state.options.roles.length),
    blacklistPhrases: [...state.blacklistPhrases],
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
  if (config.ticketBlacklistRoleId && !SNOWFLAKE_RE.test(config.ticketBlacklistRoleId)) errors.push('Ticket blacklist role must be a Discord role ID (5–25 digits), or empty to disable it.');
  if ((config.blacklistPhrases || []).length > 50) errors.push('At most 50 blacklisted phrases.');
  for (const p of config.blacklistPhrases || []) if (p.length > 100) errors.push('Blacklist phrases must be 100 characters or fewer.');
  return errors;
}

const SLOW_LOAD_MS = 8000;

async function loadSettings(force) {
  if (state.loading) return;
  if (state.loaded && state.dirty && !force) return; // never clobber unsaved edits on auto-refresh
  state.loading = true;
  const pill = $('tsDiscordStatus');
  if (pill) {
    pill.textContent = force ? 'Refreshing from Discord…' : 'Loading saved settings…';
    pill.classList.remove('on');
  }
  clearTimeout(state.loadTimer);
  state.loadTimer = setTimeout(() => {
    const p = $('tsDiscordStatus');
    if (state.loading && p) p.textContent = 'Still loading… Discord can be slow — the bot may be busy, or this host cannot reach it.';
  }, SLOW_LOAD_MS);
  try {
    const data = await O8().api(force ? '/api/ticket-settings?refresh=1' : '/api/ticket-settings');
    state.guildId = data.guildId;
    state.options = data.options || { discord: false, textChannels: [], categories: [], roles: [] };
    populate(data.config || {}, state.options, data.reasonStats || null);
    showTsErrors(null);
    state.lastReasonStats = data.reasonStats || null;
    markClean();
    state.loaded = true;
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    showTsErrors([`Could not load ticket settings: ${err.message}`, 'You can still edit the IDs manually and save.']);
    O8().toast(err.message, 'error');
    // Fall back to manual ID entry with whatever we have, so the page stays useful.
    populate(state.config || { categoryIds: {} }, { discord: false, textChannels: [], categories: [], roles: [] }, null);
  } finally {
    clearTimeout(state.loadTimer);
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
    populate(body.config || config, state.options || { discord: false, textChannels: [], categories: [], roles: [] }, state.lastReasonStats || null);
    O8().toast('Ticket settings saved — applies immediately.', 'success');
  } catch (err) {
    showTsErrors([err.message]);
    O8().toast(err.message, 'error');
  } finally {
    state.saving = false;
    if (btn) btn.disabled = false;
  }
}

function onKeydown(event) {
  if (event.target && event.target.id === 'tsPhraseInput' && event.key === 'Enter') {
    event.preventDefault();
    addPhrase();
  }
}

function onInput(event) {
  const t = event.target;
  if (!t.closest || !t.closest('#page-ticket-settings')) return;
  if (t.matches('select, input, textarea')) markDirty();
  refreshTsHints();
}
function onClick(event) {
  const t = event.target.closest ? event.target.closest('button') : null;
  if (!t) return;
  if (t.id === 'tsSaveBtn') { saveSettings(); return; }
  if (t.id === 'tsPhraseAddBtn') { addPhrase(); return; }
  const removeBtn = t.closest('[data-remove-phrase]');
  if (removeBtn) {
    const phrase = removeBtn.dataset.removePhrase;
    state.blacklistPhrases = state.blacklistPhrases.filter(p => p !== phrase);
    renderPhrases();
    markDirty();
    return;
  }
  if (t.id === 'tsReloadBtn') {
    if (state.dirty && !window.confirm('Discard unsaved changes and reload from the server?')) return;
    state.loaded = false;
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
  // The page owns its data: fetch once per page activation, or when the user clicks
  // “Reload from Discord”. The global auto-refresh never re-fetches (Discord lists are
  // cached on the server at bot startup), so this is a no-op after the first load.
  if (!state.loaded) await loadSettings(false);
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.getElementById('page-ticket-settings');
  if (!page) return;
  page.addEventListener('input', onInput);
  page.addEventListener('change', onInput);
  page.addEventListener('click', onClick);
  page.addEventListener('keydown', onKeydown);
  renderCategoryFields();
});

window.renderTicketSettings = renderTicketSettings;
})();
