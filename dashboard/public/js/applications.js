/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — Applications: the old Discord Control Panel’s applications section, on the web.
 * Saves channels/roles/embed text to the shared guild config and can post the picker panel
 * with the connected bot. Channel/role dropdowns list the cached Discord guild (REST fallback
 * server-side); when Discord is unavailable, raw IDs can be typed instead. */
const O8 = () => window.Orchard;

const FIELDS = [
  { id: 'appPanelChannel', manualId: 'appPanelChannelInput', hintId: 'appPanelChannelCurrent', items: 'textChannels', key: 'applicationPanelChannelId', label: 'Application panel channel' },
  { id: 'appReviewChannel', manualId: 'appReviewChannelInput', hintId: 'appReviewChannelCurrent', items: 'textChannels', key: 'applicationReviewChannelId', label: 'Staff review channel' },
  { id: 'appMediaReviewChannel', manualId: 'appMediaReviewChannelInput', hintId: 'appMediaReviewChannelCurrent', items: 'textChannels', key: 'mediaApplicationReviewChannelId', label: 'Media review channel' },
  { id: 'appStaffRole', manualId: 'appStaffRoleInput', hintId: 'appStaffRoleCurrent', items: 'roles', key: 'staffRoleId', label: 'Support Staff accepted role' },
  { id: 'appMediaRole', manualId: 'appMediaRoleInput', hintId: 'appMediaRoleCurrent', items: 'roles', key: 'mediaApplicationRoleId', label: 'Media accepted role' },
  { id: 'appBlacklistRole', manualId: 'appBlacklistRoleInput', hintId: 'appBlacklistRoleCurrent', items: 'roles', key: 'applicationBlacklistRoleId', label: 'Application blacklist role' },
];
const TEXT_FIELDS = [
  { id: 'appStaffText', key: 'staffPanelDescription', counter: 'appStaffTextCounter' },
  { id: 'appMediaText', key: 'mediaPanelDescription', counter: 'appMediaTextCounter' },
];
const OFFLINE = () => ({ discord: false, textChannels: [], categories: [], roles: [] });

const state = {
  loaded: false,
  loading: false,
  saving: false,
  posting: false,
  dirty: false,
  guildId: null,
  options: null,
  config: null,
  loadTimer: null,
};

const $ = id => document.getElementById(id);
const esc = value => O8().escapeHtml(value);
const SNOWFLAKE_RE = /^\d{5,25}$/;
const TEXT_MAX = 3500;
const SLOW_LOAD_MS = 8000;

function markDirty() { state.dirty = true; }
function markClean() { state.dirty = false; }

function showAppErrors(list) {
  const box = $('appErrors'), ul = $('appErrorList');
  if (!box || !ul) return;
  if (!list || !list.length) { box.hidden = true; ul.innerHTML = ''; return; }
  ul.innerHTML = list.map(e => `<li>${esc(e)}</li>`).join('');
  box.hidden = false;
}

function itemsFor(field) { return (state.options && state.options[field.items]) || []; }
function selectVisible(field) {
  const select = $(field.id);
  return Boolean(state.options && state.options.discord && itemsFor(field).length && select && select.offsetParent !== null);
}

function fieldValue(field) {
  const select = $(field.id), manual = $(field.manualId);
  return (select && selectVisible(field)) ? select.value : (manual ? manual.value.trim() : '');
}

function setPill(text, online) {
  const pill = $('appDiscordStatus');
  if (!pill) return;
  pill.textContent = text;
  pill.classList.toggle('on', Boolean(online));
}

function describeLists() {
  const o = state.options || OFFLINE();
  const parts = [];
  if (o.textChannels.length) parts.push(`${o.textChannels.length} channel${o.textChannels.length === 1 ? '' : 's'}`);
  if (o.roles.length) parts.push(`${o.roles.length} role${o.roles.length === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

function renderForms(forms) {
  const box = $('appFormsList');
  if (!box) return;
  if (!Array.isArray(forms) || !forms.length) { box.innerHTML = '<p class="field-hint" style="margin:0">No forms loaded.</p>'; return; }
  box.innerHTML = forms.map(f => `<div class="app-form-row">
    <span class="app-form-emoji" aria-hidden="true">${esc(f.emoji || '📝')}</span>
    <div class="app-form-meta"><strong>${esc(f.name)}</strong><span class="muted-xs">${esc(f.description || '')}</span></div>
    <span class="app-form-count mono">${esc(String(f.questionCount))} questions</span>
  </div>`).join('');
}

function syncCounter(id, counterId) {
  const t = $(id), c = $(counterId);
  if (t && c) c.textContent = `${t.value.length} / ${TEXT_MAX}`;
}

function populate(config, options) {
  state.config = config;
  state.options = options;
  const online = Boolean(options.discord);
  setPill(online ? `● Connected to Discord — ${describeLists()}` : '○ Discord unavailable — enter IDs manually', online);
  for (const f of FIELDS) {
    O8().setMappedField({
      selectId: f.id, manualId: f.manualId, hintId: f.hintId,
      value: config[f.key] || '', discord: online && itemsFor(f).length > 0, items: itemsFor(f),
    });
  }
  for (const { id, key, counter } of TEXT_FIELDS) {
    const t = $(id);
    if (t) { t.value = config[key] || ''; syncCounter(id, counter); }
  }
  renderForms(config.forms);
}

function refreshHints() {
  for (const f of FIELDS) {
    O8().refreshMappedHint({
      selectId: f.id, manualId: f.manualId, hintId: f.hintId,
      discord: Boolean(state.options && state.options.discord) && itemsFor(f).length > 0, items: itemsFor(f),
    });
  }
}

function gather() {
  const out = { guildId: state.guildId, staffPanelDescription: ($('appStaffText') || {}).value || '', mediaPanelDescription: ($('appMediaText') || {}).value || '' };
  for (const f of FIELDS) out[f.key] = fieldValue(f);
  return out;
}

function clientValidate(cfg) {
  const errors = [];
  const check = (value, label) => { if (value && !SNOWFLAKE_RE.test(value)) errors.push(`${label} must be a Discord ID (5–25 digits), or empty to clear it.`); };
  for (const f of FIELDS) check(cfg[f.key], f.label);
  if (cfg.staffPanelDescription.trim().length > TEXT_MAX) errors.push(`Support Staff panel text must be ${TEXT_MAX} characters or fewer.`);
  if (cfg.mediaPanelDescription.trim().length > TEXT_MAX) errors.push(`Media panel text must be ${TEXT_MAX} characters or fewer.`);
  return errors;
}

async function loadApplications(force) {
  if (state.loading) return;
  if (state.loaded && state.dirty && !force) return; // never clobber unsaved edits on auto-refresh
  state.loading = true;
  setPill(force ? 'Refreshing from Discord…' : 'Loading saved settings…', false);
  clearTimeout(state.loadTimer);
  state.loadTimer = setTimeout(() => {
    if (state.loading) setPill('Still loading… Discord can be slow — the bot may be busy, or this host cannot reach it.', false);
  }, SLOW_LOAD_MS);
  try {
    const data = await O8().api(force ? '/api/applications?refresh=1' : '/api/applications');
    state.guildId = data.guildId;
    state.options = data.options || OFFLINE();
    populate(data.config || {}, state.options);
    showAppErrors(null);
    markClean();
    state.loaded = true;
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    showAppErrors([`Could not load applications: ${err.message}`, 'You can still edit the IDs manually and save.']);
    O8().toast(err.message, 'error');
    // Fall back to manual ID entry with whatever we have, so the page stays useful.
    populate(state.config || {}, OFFLINE());
  } finally {
    clearTimeout(state.loadTimer);
    state.loading = false;
  }
}

async function saveApplications() {
  if (state.saving) return;
  const config = gather();
  const errors = clientValidate(config);
  if (errors.length) { showAppErrors(errors); O8().toast('Fix the highlighted problems before saving.', 'error'); return; }
  state.saving = true;
  const btn = $('appSaveBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/applications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(config),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 422) {
      showAppErrors((body && body.errors) || ['Applications failed validation.']);
      O8().toast('Applications failed validation.', 'error');
      return;
    }
    if (!res.ok) {
      showAppErrors([(body && body.error) || `Save failed (${res.status})`]);
      O8().toast((body && body.error) || 'Save failed', 'error');
      return;
    }
    showAppErrors(null);
    markClean();
    state.dirty = false;
    const forms = (body.config && body.config.forms) || (state.config && state.config.forms);
    populate({ ...(body.config || config), forms }, state.options && state.options.discord ? state.options : OFFLINE());
    O8().toast('Applications saved — applies immediately.', 'success');
  } catch (err) {
    showAppErrors([err.message]);
    O8().toast(err.message, 'error');
  } finally {
    state.saving = false;
    if (btn) btn.disabled = false;
  }
}

async function postPanel() {
  if (state.posting) return;
  state.posting = true;
  const btn = $('appPostPanelBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/applications/panel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ guildId: state.guildId }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.ok === false) {
      O8().toast((body && body.error) || `Could not post the panel (${res.status})`, 'error');
      return;
    }
    O8().toast(`Application panel posted in #${body.channelName || 'the panel channel'}.`, 'success');
  } catch (err) {
    O8().toast(err.message, 'error');
  } finally {
    state.posting = false;
    if (btn) btn.disabled = false;
  }
}

function onInput(event) {
  const t = event.target;
  if (!t.closest || !t.closest('#page-applications')) return;
  if (t.matches('input, textarea, select')) markDirty();
  if (t.id === 'appStaffText') syncCounter('appStaffText', 'appStaffTextCounter');
  if (t.id === 'appMediaText') syncCounter('appMediaText', 'appMediaTextCounter');
  refreshHints();
}

function onClick(event) {
  const t = event.target.closest ? event.target.closest('button') : null;
  if (!t || !t.closest || !t.closest('#page-applications')) return;
  if (t.id === 'appSaveBtn') return saveApplications();
  if (t.id === 'appReloadBtn') {
    if (state.dirty && !window.confirm('Discard unsaved changes and reload from the server?')) return;
    state.loaded = false;
    return loadApplications(true);
  }
  if (t.id === 'appPostPanelBtn') {
    if (state.dirty) { O8().toast('Save your changes before posting the panel.', 'error'); return; }
    return postPanel();
  }
  const navLink = t.closest('[data-nav-link]');
  if (navLink) {
    const target = navLink.getAttribute('data-nav-link');
    const navBtn = document.querySelector(`#nav [data-nav="${target}"]`);
    if (navBtn) navBtn.click();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.getElementById('page-applications');
  if (!page) return;
  page.addEventListener('input', onInput);
  page.addEventListener('change', onInput);
  page.addEventListener('click', onClick);
});

async function renderApplications() {
  // Fetch once per page activation, or when the user clicks “Reload from Discord”.
  // The global auto-refresh never re-fetches (Discord lists are cached at bot startup).
  if (!state.loaded) await loadApplications(false);
}

window.renderApplications = renderApplications;
})();
