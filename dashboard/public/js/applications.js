'use strict';
/* Orchard — Applications (Ticket Settings sibling): the old Discord Control Panel’s
 * applications section, on the web. Saves channels/roles/embed text to the shared guild config
 * and can post the picker panel with the connected bot. */
const O8 = () => window.Orchard;

const FIELDS = [
  { id: 'appPanelChannel', key: 'applicationPanelChannelId', label: 'Application panel channel' },
  { id: 'appReviewChannel', key: 'applicationReviewChannelId', label: 'Staff review channel' },
  { id: 'appMediaReviewChannel', key: 'mediaApplicationReviewChannelId', label: 'Media review channel' },
  { id: 'appStaffRole', key: 'staffRoleId', label: 'Support Staff accepted role' },
  { id: 'appMediaRole', key: 'mediaApplicationRoleId', label: 'Media accepted role' },
];
const TEXT_FIELDS = [
  { id: 'appStaffText', key: 'staffPanelDescription', counter: 'appStaffTextCounter', label: 'Support Staff panel text' },
  { id: 'appMediaText', key: 'mediaPanelDescription', counter: 'appMediaTextCounter', label: 'Media panel text' },
];

const state = {
  loaded: false,
  loading: false,
  saving: false,
  posting: false,
  dirty: false,
  guildId: null,
  options: null,
  config: null,
};

const $ = id => document.getElementById(id);
const esc = value => O8().escapeHtml(value);
const SNOWFLAKE_RE = /^\d{5,25}$/;
const TEXT_MAX = 3500;

function markDirty() { state.dirty = true; }
function markClean() { state.dirty = false; }

function showAppErrors(list) {
  const box = $('appErrors'), ul = $('appErrorList');
  if (!box || !ul) return;
  if (!list || !list.length) { box.hidden = true; ul.innerHTML = ''; return; }
  ul.innerHTML = list.map(e => `<li>${esc(e)}</li>`).join('');
  box.hidden = false;
}

const usesSelect = (id) => {
  const select = $(id);
  return Boolean(state.options && state.options.discord && select && select.offsetParent !== null);
};

function fieldValue(selectId, manualId) {
  const select = $(selectId), manual = $(manualId);
  return (select && usesSelect(selectId)) ? select.value : (manual ? manual.value.trim() : '');
}

function setFieldValue(selectId, manualId, value, discord, items, emptyLabel) {
  const select = $(selectId), manual = $(manualId);
  if (!select || !manual) return;
  if (discord) {
    select.classList.remove('hidden');
    manual.classList.add('hidden');
    fillSelect(select, items || [], value, emptyLabel);
  } else {
    select.classList.add('hidden');
    manual.classList.remove('hidden');
    manual.value = value || '';
  }
}

function fillSelect(select, items, currentId, emptyLabel) {
  const opts = [`<option value="">${esc(emptyLabel || '— Not set —')}</option>`];
  let found = false;
  for (const item of items) {
    if (item.id === currentId) found = true;
    opts.push(`<option value="${esc(item.id)}"${item.id === currentId ? ' selected' : ''}>${esc(item.name)}</option>`);
  }
  if (currentId && !found) opts.push(`<option value="${esc(currentId)}" selected>${esc(currentId)} (not in list)</option>`);
  select.innerHTML = opts.join('');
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
  const pill = $('appDiscordStatus');
  if (pill) {
    pill.textContent = options.discord ? '● Connected to Discord — pick from the lists' : '○ Discord unavailable — enter IDs manually';
    pill.classList.toggle('on', Boolean(options.discord));
  }
  const channels = options.textChannels || [];
  const roles = options.roles || [];
  setFieldValue('appPanelChannel', 'appPanelChannelInput', config.applicationPanelChannelId, options.discord && channels.length, channels);
  setFieldValue('appReviewChannel', 'appReviewChannelInput', config.applicationReviewChannelId, options.discord && channels.length, channels);
  setFieldValue('appMediaReviewChannel', 'appMediaReviewChannelInput', config.mediaApplicationReviewChannelId, options.discord && channels.length, channels);
  setFieldValue('appStaffRole', 'appStaffRoleInput', config.staffRoleId, options.discord && roles.length, roles);
  setFieldValue('appMediaRole', 'appMediaRoleInput', config.mediaApplicationRoleId, options.discord && roles.length, roles);
  for (const { id, key, counter } of TEXT_FIELDS) {
    const t = $(id);
    if (t) { t.value = config[key] || ''; syncCounter(id, counter); }
  }
  renderForms(config.forms);
}

function gather() {
  return {
    guildId: state.guildId,
    applicationPanelChannelId: fieldValue('appPanelChannel', 'appPanelChannelInput'),
    applicationReviewChannelId: fieldValue('appReviewChannel', 'appReviewChannelInput'),
    mediaApplicationReviewChannelId: fieldValue('appMediaReviewChannel', 'appMediaReviewChannelInput'),
    staffRoleId: fieldValue('appStaffRole', 'appStaffRoleInput'),
    mediaApplicationRoleId: fieldValue('appMediaRole', 'appMediaRoleInput'),
    staffPanelDescription: ($('appStaffText') || {}).value || '',
    mediaPanelDescription: ($('appMediaText') || {}).value || '',
  };
}

function clientValidate(cfg) {
  const errors = [];
  const check = (value, label) => { if (value && !SNOWFLAKE_RE.test(value)) errors.push(`${label} must be a Discord ID (5–25 digits), or empty to clear it.`); };
  check(cfg.applicationPanelChannelId, 'Application panel channel');
  check(cfg.applicationReviewChannelId, 'Staff review channel');
  check(cfg.mediaApplicationReviewChannelId, 'Media review channel');
  check(cfg.staffRoleId, 'Support Staff accepted role');
  check(cfg.mediaApplicationRoleId, 'Media accepted role');
  if (cfg.staffPanelDescription.trim().length > TEXT_MAX) errors.push(`Support Staff panel text must be ${TEXT_MAX} characters or fewer.`);
  if (cfg.mediaPanelDescription.trim().length > TEXT_MAX) errors.push(`Media panel text must be ${TEXT_MAX} characters or fewer.`);
  return errors;
}

async function loadApplications(force) {
  if (state.loading) return;
  if (state.loaded && state.dirty && !force) return; // never clobber unsaved edits on auto-refresh
  state.loading = true;
  try {
    const data = await O8().api('/api/applications');
    state.guildId = data.guildId;
    state.options = data.options || { discord: false, textChannels: [], categories: [], roles: [] };
    populate(data.config || {}, state.options);
    showAppErrors(null);
    markClean();
    state.loaded = true;
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    showAppErrors([`Could not load applications: ${err.message}`]);
    O8().toast(err.message, 'error');
  } finally {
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
    populate(body.config || config, state.options || { discord: false, textChannels: [], roles: [] });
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
}

function onClick(event) {
  const t = event.target.closest ? event.target.closest('button') : null;
  if (!t || !t.closest || !t.closest('#page-applications')) return;
  if (t.id === 'appSaveBtn') return saveApplications();
  if (t.id === 'appReloadBtn') {
    if (state.dirty && !window.confirm('Discard unsaved changes and reload from the server?')) return;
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
  // Never rebuild the form under the user's hands (auto-refresh fires every few seconds).
  const active = document.activeElement;
  if (active && active.closest && active.closest('#page-applications')) return;
  await loadApplications(false);
}

window.renderApplications = renderApplications;
