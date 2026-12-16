(function () {
'use strict';
/* Tiger Market — Application Panels: edit the “Select an application” embed (title, text, colour, banner,
 * footer and the dropdown options), preview it live, save it to the guild config and update the
 * panel message that is already in Discord. Nothing here starts an application; the bot does that. */
const O8 = () => window.Orchard;

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const state = {
  loading: false, saving: false, posting: false, deleting: false, loaded: false, dirty: false,
  guildId: null, panel: null, lastSaved: null, defaults: null, lastPosted: null, syncInfo: null,
};
const $ = id => document.getElementById(id);
const esc = value => O8().escapeHtml(value);
const clone = value => JSON.parse(JSON.stringify(value));
const isHttpUrl = value => {
  const url = String(value || '').trim();
  if (!url) return true;
  try { return /^https?:$/.test(new URL(url).protocol); } catch { return false; }
};

/** Small Discord-markdown renderer for the preview: escapes first, then applies the common marks. */
function markdownLite(value) {
  return esc(value || '')
    .replace(/```([\s\S]+?)```/g, '<code>$1</code>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<u>$1</u>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\n/g, '<br>');
}

function chipForLatency(at) {
  if (!at) return 'Not posted yet';
  const diff = Date.now() - Date.parse(at);
  if (!Number.isFinite(diff)) return 'Posted (time unknown)';
  if (diff < 60000) return 'Posted just now';
  if (diff < 3600000) return `Posted ${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `Posted ${Math.floor(diff / 3600000)}h ago`;
  return `Posted ${Math.floor(diff / 86400000)}d ago`;
}

function markDirty() {
  state.dirty = true;
  if ($('appPanelDirtyHint')) $('appPanelDirtyHint').hidden = false;
}
function markClean() {
  state.dirty = false;
  if ($('appPanelDirtyHint')) $('appPanelDirtyHint').hidden = true;
}

function showErrors(errors) {
  const box = $('appPanelErrors');
  const list = $('appPanelErrorList');
  if (!box || !list) return;
  if (!errors || !errors.length) { box.hidden = true; list.innerHTML = ''; return; }
  list.innerHTML = errors.map(error => `<li>${esc(error)}</li>`).join('');
  box.hidden = false;
}

/** Same rules the server enforces, so obvious mistakes are caught before a round trip. */
function collectErrors(panel) {
  const errors = [];
  if (!panel) return ['The panel has not loaded yet.'];
  if (!String(panel.title || '').trim()) errors.push('Panel title is required.');
  else if (String(panel.title).length > 256) errors.push('Panel title must be 256 characters or fewer.');
  const description = String(panel.description || '').trim();
  if (!description) errors.push('Panel description is required.');
  else if (description.length > 4096) errors.push('Panel description must be 4096 characters or fewer.');
  if (!COLOR_RE.test(String(panel.color || '').trim())) errors.push('Accent colour must be a hex value like #F06D0F.');
  const image = String(panel.imageUrl || '').trim();
  if (image && (!isHttpUrl(image) || image.length > 512)) errors.push('Banner image must be an http(s) URL of at most 512 characters.');
  if (String(panel.footer || '').length > 2048) errors.push('Footer text must be 2048 characters or fewer.');
  const footerIcon = String(panel.footerIconUrl || '').trim();
  if (footerIcon && (!isHttpUrl(footerIcon) || footerIcon.length > 512)) errors.push('Footer icon must be an http(s) URL of at most 512 characters.');
  if (footerIcon && !String(panel.footer || '').trim()) errors.push('Add footer text — Discord only shows a footer icon next to footer text.');
  const options = Array.isArray(panel.options) ? panel.options : [];
  if (!options.length) errors.push('The dropdown needs at least 1 application option.');
  options.forEach(option => {
    const name = String(option.label || '').trim() || option.value;
    if (!String(option.label || '').trim()) errors.push(`${name}: option label is required.`);
    if (String(option.label || '').length > 100) errors.push(`${name}: option label must be 100 characters or fewer.`);
    if (!String(option.description || '').trim()) errors.push(`${name}: dropdown description is required.`);
    if (String(option.description || '').length > 100) errors.push(`${name}: description must be 100 characters or fewer.`);
    if (String(option.emoji || '').length > 64) errors.push(`${name}: emoji must be 64 characters or fewer.`);
  });
  return errors;
}

/* ─────────── Form ─────────── */

function fillForm() {
  const panel = state.panel;
  if (!panel) return;
  if ($('appPanelTitle')) $('appPanelTitle').value = panel.title || '';
  if ($('appPanelDescription')) $('appPanelDescription').value = panel.description || '';
  if ($('appPanelImageUrl')) $('appPanelImageUrl').value = panel.imageUrl || '';
  if ($('appPanelFooter')) $('appPanelFooter').value = panel.footer || '';
  if ($('appPanelFooterIconUrl')) $('appPanelFooterIconUrl').value = panel.footerIconUrl || '';
  const color = COLOR_RE.test(panel.color || '') ? panel.color : '#F06D0F';
  if ($('appPanelColorText')) $('appPanelColorText').value = color.toUpperCase();
  if ($('appPanelColorPicker')) $('appPanelColorPicker').value = color.toLowerCase();
  const counter = $('appPanelDescCounter');
  if (counter) counter.textContent = String(String(panel.description || '').length);
  renderOptions();
}

function renderOptions() {
  const wrap = $('appPanelOptions');
  if (!wrap) return;
  const options = state.panel && Array.isArray(state.panel.options) ? state.panel.options : [];
  if (!options.length) {
    wrap.innerHTML = '<p class="field-hint" style="margin:0">This server has no application types configured.</p>';
    return;
  }
  wrap.innerHTML = options.map(option => `<div class="type-card" data-option="${esc(option.value)}">
    <div class="type-head">
      <input type="text" class="type-emoji" value="${esc(option.emoji || '📝')}" maxlength="64" data-ofield="emoji" aria-label="Emoji" title="Emoji shown in the dropdown">
      <input type="text" class="type-label-input" value="${esc(option.label || '')}" maxlength="100" data-ofield="label" placeholder="Option name" aria-label="Option label">
      <span class="muted-xs mono" title="Internal id — the bot opens this application">${esc(option.value)}</span>
    </div>
    <div class="field"><label>Dropdown description</label><input type="text" value="${esc(option.description || '')}" maxlength="100" data-ofield="description" placeholder="One line shown under the name in the dropdown"></div>
  </div>`).join('');
}

/* ─────────── Preview ─────────── */

function renderPreview() {
  const panel = state.panel || {};
  const embedEl = $('appPickerPreview');
  if (embedEl) {
    const color = COLOR_RE.test(panel.color || '') ? panel.color : '#F06D0F';
    const image = isHttpUrl(panel.imageUrl) && String(panel.imageUrl || '').trim()
      ? '<img class="de-image" alt="Banner" id="appPickerBanner">'
      : '';
    const footerIcon = panel.footer && isHttpUrl(panel.footerIconUrl) && String(panel.footerIconUrl || '').trim()
      ? '<img class="de-footer-icon" alt="" id="appPickerFooterIcon">' : '';
    embedEl.style.borderLeftColor = color;
    embedEl.innerHTML = `<div class="de-title">${esc(panel.title || 'Tiger Market Applications')}</div>`
      + `<div class="de-desc">${markdownLite(panel.description)}</div>`
      + image
      + (panel.footer ? `<div class="de-footer${footerIcon ? ' has-icon' : ''}">${footerIcon}${esc(panel.footer)}</div>` : '');
    const banner = $('appPickerBanner');
    if (banner) { banner.src = String(panel.imageUrl).trim(); banner.addEventListener('error', () => banner.remove()); }
    const footerImage = $('appPickerFooterIcon');
    if (footerImage) {
      footerImage.src = String(panel.footerIconUrl).trim();
      footerImage.addEventListener('error', () => {
        const parent = footerImage.parentElement;
        footerImage.remove();
        if (parent) parent.classList.remove('has-icon');
      });
    }
  }

  const choices = $('appPickerChoices');
  const options = Array.isArray(panel.options) ? panel.options : [];
  if (choices) {
    choices.innerHTML = options.length
      ? options.map(option => `<span class="picker-chip active" style="cursor:default" title="${esc(option.description || '')}">${esc(option.emoji || '📝')} ${esc(option.label || option.value)}</span>`).join('')
      : '<span class="field-hint" style="margin:0">No enabled application types.</span>';
  }

  const status = $('appPanelsStatus');
  if (status) {
    const posted = Boolean(state.lastPosted);
    status.textContent = chipForLatency(posted ? state.lastPosted.at : null);
    status.classList.toggle('chip-green', posted);
    status.classList.toggle('chip-accent', !posted);
  }
  const meta = $('appPanelsMeta');
  if (meta) {
    meta.innerHTML = state.lastPosted
      ? `Last posted in <strong>&lt;#${esc(state.lastPosted.channelId || '?')}&gt;</strong> — message <span class="mono">${esc(String(state.lastPosted.messageId))}</span>${state.lastPosted.at ? ` · ${esc(O8().fmtDateTime(state.lastPosted.at))}` : ''}.`
      : 'The panel has not been posted from this installation yet (or it was deleted). Press Post to send it.';
  }
  const del = $('appPanelsDeleteBtn');
  if (del) del.disabled = !state.lastPosted;
  const syncInfo = $('appPanelSyncInfo');
  if (syncInfo) syncInfo.textContent = state.syncInfo || 'not saved this session';
}

function renderAll() {
  fillForm();
  renderPreview();
}

/* ─────────── Load / save ─────────── */

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    const data = await O8().api('/api/applications/panel');
    state.guildId = data.guildId || state.guildId;
    state.panel = data.panel ? clone(data.panel) : null;
    state.lastSaved = state.panel ? clone(state.panel) : null;
    state.defaults = data.defaults ? clone(data.defaults) : null;
    state.lastPosted = data.lastPosted || null;
    state.loaded = true;
    markClean();
    showErrors(null);
    renderAll();
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    const embedEl = $('appPickerPreview');
    if (embedEl) embedEl.innerHTML = `<p class="muted-xs">Could not load the panel: ${esc(err.message)}</p>`;
    O8().toast(err.message, 'error');
  } finally {
    state.loading = false;
  }
}

const SYNC_TEXT = {
  updated: 'saved and the posted message was updated',
  'not-posted': 'saved — no panel posted yet',
  'no-discord': 'saved — Discord was unavailable',
  'no-channel': 'saved — the panel channel was not found',
  'no-message': 'saved — the posted message was not found',
};
const SYNC_TOAST = {
  updated: 'Panel saved and the posted message updated in Discord.',
  'not-posted': 'Panel saved. It applies the next time the panel is posted.',
  'no-discord': 'Panel saved. Discord is offline, so the posted message was not updated.',
  'no-channel': 'Panel saved, but the panel channel could not be found. Check Applications → Configuration.',
  'no-message': 'Panel saved, but the posted panel message was not found — post it again.',
};

async function save() {
  if (state.saving) return;
  if (!state.panel) { O8().toast('The panel has not loaded yet — press Refresh first.', 'error'); return; }
  const errors = collectErrors(state.panel);
  if (errors.length) { showErrors(errors); O8().toast('Fix the highlighted problems before saving.', 'error'); return; }
  state.saving = true;
  const btn = $('appPanelSaveBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/applications/panel', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ guildId: state.guildId, panel: state.panel }),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    if (res.status === 422) {
      showErrors((body && body.errors) || ['Panel failed validation.']);
      O8().toast('Panel failed validation.', 'error');
      return;
    }
    if (!res.ok || !body || body.ok === false) {
      const message = (body && body.error) || `Save failed (${res.status})`;
      showErrors([message]);
      O8().toast(message, 'error');
      return;
    }
    state.panel = body.panel ? clone(body.panel) : state.panel;
    state.lastSaved = state.panel ? clone(state.panel) : null;
    state.guildId = body.guildId || state.guildId;
    state.lastPosted = body.lastPosted || state.lastPosted;
    const sync = body.sync || {};
    state.syncInfo = `${new Date().toLocaleTimeString()} · ${SYNC_TEXT[sync.status] || sync.status || 'saved'}`;
    markClean();
    showErrors(null);
    renderAll();
    const message = SYNC_TOAST[sync.status] || (sync.error ? `Panel saved, but Discord said: ${sync.error}` : 'Panel saved.');
    O8().toast(message, sync.status === 'error' ? 'error' : 'success');
  } catch (err) {
    showErrors([err.message]);
    O8().toast(err.message, 'error');
  } finally {
    state.saving = false;
    if (btn) btn.disabled = false;
  }
}

function revert() {
  if (!state.loaded) return;
  markClean();
  showErrors(null);
  state.panel = state.lastSaved ? clone(state.lastSaved) : state.panel;
  renderAll();
  O8().toast('Reverted to the last saved panel.', 'success');
}

function resetToDefaults() {
  if (!state.defaults) { O8().toast('The defaults have not loaded yet.', 'error'); return; }
  state.panel = {
    title: state.defaults.title,
    description: state.defaults.description,
    color: state.defaults.color || '#F06D0F',
    imageUrl: '',
    footer: state.defaults.footer,
    options: clone(state.defaults.options || []).map(option => ({
      value: option.value,
      label: option.label,
      description: option.description,
      emoji: option.emoji,
    })),
  };
  markDirty();
  showErrors(null);
  renderAll();
  O8().toast('Defaults loaded — save to apply them.', 'success');
}

async function postPanel() {
  if (state.posting) return;
  if (state.dirty) { O8().toast('Save your edits first so the posted panel matches.', 'error'); return; }
  state.posting = true;
  const btn = $('appPanelsPostBtn');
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
    await load();
  } catch (err) {
    O8().toast(err.message, 'error');
  } finally {
    state.posting = false;
    if (btn) btn.disabled = false;
  }
}

async function deletePanel() {
  if (state.deleting) return;
  if (!window.confirm('Delete the last posted application panel message from Discord? This cannot be undone.')) return;
  state.deleting = true;
  const btn = $('appPanelsDeleteBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/applications/panel/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ guildId: state.guildId }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.ok === false) {
      O8().toast((body && body.error) || `Could not delete the panel (${res.status})`, 'error');
      return;
    }
    O8().toast(body.note || 'Application panel deleted.', 'success');
    await load();
  } catch (err) {
    O8().toast(err.message, 'error');
  } finally {
    state.deleting = false;
    if (btn) btn.disabled = false;
  }
}

/* ─────────── Wiring ─────────── */

function setField(field, value) {
  if (!state.panel) return;
  state.panel[field] = value;
  markDirty();
  renderPreview();
}

function onInput(event) {
  const target = event.target;
  if (!target || !target.closest('#page-app-panels')) return;

  if (target.id === 'appPanelDescription') {
    if ($('appPanelDescCounter')) $('appPanelDescCounter').textContent = String(target.value.length);
    return setField('description', target.value);
  }
  if (target.id === 'appPanelColorPicker') {
    if ($('appPanelColorText')) $('appPanelColorText').value = target.value.toUpperCase();
    return setField('color', target.value);
  }
  if (target.id === 'appPanelColorText') {
    const value = target.value.trim();
    if (COLOR_RE.test(value) && $('appPanelColorPicker')) $('appPanelColorPicker').value = value.toLowerCase();
    return setField('color', value);
  }
  const field = ({ appPanelTitle: 'title', appPanelImageUrl: 'imageUrl', appPanelFooter: 'footer', appPanelFooterIconUrl: 'footerIconUrl' })[target.id];
  if (field) return setField(field, target.value);

  const optionRow = target.closest('[data-option]');
  const optionField = target.dataset.ofield;
  if (optionRow && optionField && state.panel) {
    const option = (state.panel.options || []).find(item => item.value === optionRow.dataset.option);
    if (option) {
      option[optionField] = target.value;
      markDirty();
      renderPreview();
    }
  }
}

function onClick(event) {
  const target = event.target.closest ? event.target.closest('button') : null;
  if (!target || !target.closest('#page-app-panels')) return;
  if (target.id === 'appPanelSaveBtn') return save();
  if (target.id === 'appPanelRevertBtn') return revert();
  if (target.id === 'appPanelResetBtn') return resetToDefaults();
  if (target.id === 'appPanelsPostBtn') return postPanel();
  if (target.id === 'appPanelsDeleteBtn') return deletePanel();
  if (target.id === 'appPanelsReloadBtn') return load();
  const navLink = target.closest('[data-nav-link]');
  if (navLink) {
    const navBtn = document.querySelector(`#nav [data-nav="${navLink.getAttribute('data-nav-link')}"]`);
    if (navBtn) navBtn.click();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.getElementById('page-app-panels');
  if (!page) return;
  page.addEventListener('click', onClick);
  page.addEventListener('input', onInput);
  window.addEventListener('beforeunload', event => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });
});

async function renderAppPanels() {
  const active = document.activeElement;
  if (active && active.closest && active.closest('#page-app-panels') && state.loaded) return;
  await load();
}

window.renderAppPanels = renderAppPanels;
})();
