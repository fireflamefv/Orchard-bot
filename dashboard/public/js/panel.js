(function () {
'use strict';
/* Tiger Market — Ticket Panel editor (edit panel embed, ticket options, questions; live Discord-style preview; save → validate → persist → resync) */
const O8 = () => window.Orchard;

const QUESTION_TYPES = [
  { id: 'short', label: 'Short answer' },
  { id: 'paragraph', label: 'Paragraph' },
  { id: 'dropdown', label: 'Dropdown' },
  { id: 'yesno', label: 'Yes / No' },
];
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MAX_TYPES = 25, MAX_QUESTIONS = 5, MAX_OPTIONS = 25;

const state = {
  loaded: false,
  loading: false,
  saving: false,
  dirty: false,
  panel: null,
  guildId: null,
  baseline: null,
  syncInfo: null,
  previewTypeId: null,
};

const clone = value => JSON.parse(JSON.stringify(value));
const esc = value => O8().escapeHtml(value);
const isHttpUrl = value => /^https?:\/\//i.test(String(value || '').trim());

function markDirty() {
  state.dirty = true;
  const hint = document.getElementById('panelDirtyHint');
  if (hint) hint.hidden = false;
}
function markClean() {
  state.dirty = false;
  const hint = document.getElementById('panelDirtyHint');
  if (hint) hint.hidden = true;
}

// Validation (mirrors server-side rules for fast feedback)
function collectErrors(panel) {
  const errors = [];
  if (!panel) return ['Panel is not loaded.'];
  if (!String(panel.title || '').trim()) errors.push('Panel title is required.');
  if (String(panel.title || '').length > 256) errors.push('Panel title must be 256 characters or fewer.');
  const desc = String(panel.description || '').trim();
  if (!desc) errors.push('Panel description is required.');
  if (desc.length > 4096) errors.push('Panel description must be 4096 characters or fewer.');
  if (!COLOR_RE.test(String(panel.color || '').trim())) errors.push('Accent colour must be a hex value like #F06D0F.');
  const img = String(panel.imageUrl || '').trim();
  if (img && (!isHttpUrl(img) || img.length > 512)) errors.push('Banner image must be an http(s) URL of at most 512 characters.');
  if (String(panel.footer || '').length > 2048) errors.push('Footer must be 2048 characters or fewer.');
  const footerIcon = String(panel.footerIconUrl || '').trim();
  if (footerIcon && (!isHttpUrl(footerIcon) || footerIcon.length > 512)) errors.push('Footer icon must be an http(s) URL of at most 512 characters.');
  const types = Array.isArray(panel.types) ? panel.types : [];
  if (types.length < 1) errors.push('Add at least 1 ticket option.');
  const seen = new Set();
  types.forEach((t, i) => {
    const name = String(t.label || '').trim() || `Option ${i + 1}`;
    if (!String(t.id || '').trim()) errors.push(`${name}: internal id is missing.`);
    if (!String(t.label || '').trim()) errors.push(`Option ${i + 1}: name is required.`);
    if (!String(t.description || '').trim()) errors.push(`${name}: dropdown description is required (Discord shows it under the name).`);
    if (String(t.description || '').length > 100) errors.push(`${name}: description must be 100 characters or fewer.`);
    if (t.enabled !== false && seen.has(t.id)) errors.push(`Duplicate internal id "${t.id}".`);
    seen.add(t.id);
    const questions = Array.isArray(t.questions) ? t.questions : [];
    if (questions.length < 1) errors.push(`${name}: add at least 1 question.`);
    if (questions.length > MAX_QUESTIONS) errors.push(`${name}: at most ${MAX_QUESTIONS} questions (Discord modal limit).`);
    const qSeen = new Set();
    questions.forEach((q, j) => {
      const qName = String(q.label || '').trim() || `Question ${j + 1}`;
      if (!String(q.id || '').trim()) errors.push(`${name} · question ${j + 1}: internal id is missing.`);
      if (!String(q.label || '').trim()) errors.push(`${name} · question ${j + 1}: question text is required.`);
      if (String(q.label || '').length > 45) errors.push(`${name} · "${qName}": question text must be 45 characters or fewer (Discord modal limit).`);
      if (qSeen.has(q.id)) errors.push(`${name}: duplicate question id "${q.id}".`);
      qSeen.add(q.id);
      if (q.inputType === 'dropdown') {
        const opts = (Array.isArray(q.options) ? q.options : []).filter(o => String(o && o.label || '').trim());
        if (opts.length < 1) errors.push(`${name} · "${qName}": a dropdown needs at least 1 option (one per line).`);
        if (opts.length > MAX_OPTIONS) errors.push(`${name} · "${qName}": at most ${MAX_OPTIONS} dropdown options.`);
      }
    });
  });
  if (types.length && !types.some(t => t.enabled !== false)) errors.push('At least 1 ticket option must be enabled.');
  return errors;
}

function showErrors(list) {
  const box = document.getElementById('panelErrors');
  const ul = document.getElementById('panelErrorList');
  if (!box || !ul) return;
  if (!list || !list.length) { box.hidden = true; ul.innerHTML = ''; return; }
  ul.innerHTML = list.map(e => `<li>${esc(e)}</li>`).join('');
  box.hidden = false;
}
function enabledTypes() {
  return (state.panel?.types || []).filter(t => t.enabled !== false);
}
function currentPreviewType() {
  const enabled = enabledTypes();
  if (!enabled.length) return null;
  return enabled.find(t => t.id === state.previewTypeId) || enabled[0];
}
function newQuestionId() { return 'q_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function newTypeId() { return 'type_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

function moveItem(arr, from, to) {
  if (from < 0 || to < 0 || from >= arr.length || to >= arr.length) return;
  const [item] = arr.splice(from, 1);
  arr.splice(to, 0, item);
}
function renderStaticFields() {
  const p = state.panel;
  document.getElementById('panelTitle').value = p.title || '';
  document.getElementById('panelDescription').value = p.description || '';
  document.getElementById('panelDescCounter').textContent = String((p.description || '').length);
  document.getElementById('panelColorText').value = p.color || '#F06D0F';
  const picker = document.getElementById('panelColorPicker');
  picker.value = COLOR_RE.test(p.color || '') ? p.color.toLowerCase() : '#f06d0f';
  document.getElementById('panelImageUrl').value = p.imageUrl || '';
  document.getElementById('panelFooter').value = p.footer || '';
  document.getElementById('panelFooterIconUrl').value = p.footerIconUrl || '';
  const sync = document.getElementById('panelSyncInfo');
  if (sync) sync.textContent = state.syncInfo || 'not synced this session';
}

function renderTypes() {
  const wrap = document.getElementById('panelTypes');
  if (!wrap || !state.panel) return;
  document.getElementById('panelTypeCount').textContent = String(state.panel.types.length);
  if (!state.panel.types.length) {
    wrap.innerHTML = '<div class="empty-state"><h3>No ticket options yet</h3><div>Add your first option — members pick from these in the panel dropdown.</div></div>';
    return;
  }
  wrap.innerHTML = state.panel.types.map((t, i) => {
    const questions = Array.isArray(t.questions) ? t.questions : [];
    const qHtml = questions.map((q, j) => questionRowHtml(t, i, q, j, questions.length)).join('');
    return `<div class="type-card${t.enabled === false ? ' type-disabled' : ''}" data-type-index="${i}">
      <div class="type-head">
        <input type="text" class="type-emoji" value="${esc(t.emoji || '🎫')}" maxlength="64" data-tfield="emoji" aria-label="Emoji" title="Emoji shown in the dropdown">
        <input type="text" class="type-label-input" value="${esc(t.label || '')}" maxlength="100" data-tfield="label" placeholder="Option name (e.g. Support Ticket)" aria-label="Option name">
        <label class="type-toggle"><input type="checkbox" data-tenable ${t.enabled === false ? '' : 'checked'}> Enabled</label>
        <span class="muted-xs mono" title="Internal id — used for category mapping, stays stable">${esc(t.id)}</span>
        <button class="icon-btn-sm" type="button" data-move-type="up" title="Move up" aria-label="Move up">↑</button>
        <button class="icon-btn-sm" type="button" data-move-type="down" title="Move down" aria-label="Move down">↓</button>
        <button class="icon-btn-sm" type="button" data-remove-type title="Remove option" aria-label="Remove option">✕</button>
      </div>
      <div class="field"><label>Dropdown description</label><input type="text" value="${esc(t.description || '')}" maxlength="100" data-tfield="description" placeholder="One line shown under the name in the dropdown"></div>
      <div class="type-secondary">
        <div class="field"><label>Modal title <span class="muted-xs">(defaults to the name)</span></label><input type="text" value="${esc(t.modalTitle || '')}" maxlength="45" data-tfield="modalTitle" placeholder="${esc(t.label || 'Ticket')}"></div>
        <div class="field"><label>Archive panel name</label><input type="text" value="${esc(t.panelName || '')}" maxlength="100" data-tfield="panelName" placeholder="${esc(t.label || 'Ticket')}"></div>
      </div>
      <div class="type-secondary">
        <div class="field"><label>Category channel ID <span class="muted-xs">(optional)</span></label><input type="text" value="${esc(t.categoryId || '')}" maxlength="32" data-tfield="categoryId" placeholder="Overrides the guild default category" class="mono"></div>
      </div>
      <div class="questions">
        <div class="questions-head"><h3>Questions (${questions.length}/${MAX_QUESTIONS})</h3><button class="btn btn-ghost btn-sm" type="button" data-add-q ${questions.length >= MAX_QUESTIONS ? 'disabled' : ''}>+ Add question</button></div>
        ${qHtml || '<p class="field-hint">No questions yet — members get an empty form with no way to describe their issue.</p>'}
      </div>
    </div>`;
  }).join('');
}

function questionRowHtml(t, i, q, j, total) {
  const typeOptions = QUESTION_TYPES.map(qt => `<option value="${qt.id}" ${q.inputType === qt.id ? 'selected' : ''}>${qt.label}</option>`).join('');
  const isText = q.inputType === 'short' || q.inputType === 'paragraph';
  const placeholderField = isText ? `<input type="text" value="${esc(q.placeholder || '')}" maxlength="100" data-qfield="placeholder" placeholder="Placeholder text (optional)" aria-label="Placeholder">` : '';
  const optionsField = q.inputType === 'dropdown'
    ? `<textarea rows="${Math.min(6, Math.max(2, (q.options || []).length + 1))}" data-qoptions placeholder="One option per line">${esc((q.options || []).map(o => o.label).join('\n'))}</textarea>`
    : '';
  const extra = placeholderField || optionsField ? `<div class="q-extra">${placeholderField}${optionsField}</div>` : '';
  return `<div class="q-card" data-question-index="${j}">
    <input type="text" value="${esc(q.label || '')}" maxlength="45" data-qfield="label" placeholder="Question (e.g. What can we help you with?)" aria-label="Question">
    <select data-qfield="inputType" aria-label="Answer type">${typeOptions}</select>
    <label class="q-req" title="Required answers must be filled in before the ticket can be created"><input type="checkbox" data-qrequired ${q.required === false ? '' : 'checked'}> Required</label>
    <span style="display:flex;gap:6px;align-items:center">
      <button class="icon-btn-sm" type="button" data-move-q="up" title="Move up" aria-label="Move question up">↑</button>
      <button class="icon-btn-sm" type="button" data-move-q="down" title="Move down" aria-label="Move question down">↓</button>
      <button class="icon-btn-sm" type="button" data-remove-q title="Remove question" aria-label="Remove question">✕</button>
    </span>
    ${extra}
  </div>`;
}

function markdownLite(src) {
  let out = esc(src || '');
  out = out.replace(/^###\s*(.+)$/gm, '<span class="de-h">$1</span>');
  out = out.replace(/^##\s*(.+)$/gm, '<span class="de-h">$1</span>');
  out = out.replace(/^#\s*(.+)$/gm, '<span class="de-h">$1</span>');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/&lt;#(\d{5,25})&gt;/g, '<span class="de-channel">#channel</span>');
  return out;
}

function renderPreview() {
  const p = state.panel;
  if (!p) {
    const embed = document.getElementById('discordPanelPreview');
    if (embed) { embed.style.borderLeftColor = '#3f3f46'; embed.innerHTML = '<div class="de-empty">Panel failed to load.<br>See the error banner above, then press Retry.</div>'; }
    const modal = document.getElementById('discordModalPreview');
    if (modal) modal.innerHTML = '<p class="muted-xs">Nothing to preview until the panel loads.</p>';
    const tabs = document.getElementById('previewTypeTabs');
    if (tabs) tabs.innerHTML = '';
    return;
  }
  const color = COLOR_RE.test(p.color || '') ? p.color : '#F06D0F';
  const embed = document.getElementById('discordPanelPreview');
  if (embed) {
    const img = isHttpUrl(p.imageUrl) ? `<img class="de-image" alt="Banner" id="deBanner">` : '';
    const footerIcon = isHttpUrl(p.footerIconUrl) && String(p.footerIconUrl || '').trim()
      ? '<img class="de-footer-icon" alt="" id="deFooterIcon">' : '';
    embed.style.borderLeftColor = color;
    embed.innerHTML = `<div class="de-title">${esc(p.title || 'Untitled panel')}</div><div class="de-desc">${markdownLite(p.description)}</div>${img}<div class="de-footer${footerIcon ? ' has-icon' : ''}">${footerIcon}${esc(p.footer || '')}</div>`;
    const banner = document.getElementById('deBanner');
    if (banner) { banner.src = p.imageUrl; banner.addEventListener('error', () => banner.remove()); }
    const footerImage = document.getElementById('deFooterIcon');
    if (footerImage) {
      footerImage.src = String(p.footerIconUrl).trim();
      footerImage.addEventListener('error', () => {
        const parent = footerImage.parentElement;
        footerImage.remove();
        if (parent) parent.classList.remove('has-icon');
      });
    }
  }
  renderModalPreview();
  renderPreviewTabs();
}

function renderPreviewTabs() {
  const tabs = document.getElementById('previewTypeTabs');
  if (!tabs) return;
  const enabled = enabledTypes();
  if (!enabled.some(t => t.id === state.previewTypeId)) state.previewTypeId = enabled[0] && enabled[0].id;
  tabs.innerHTML = enabled.map(t => `<button type="button" class="preview-tab${t.id === state.previewTypeId ? ' active' : ''}" data-preview-type="${esc(t.id)}">${esc(t.emoji || '🎫')} ${esc(t.label || t.id)}</button>`).join('');
}

function renderModalPreview() {
  const modal = document.getElementById('discordModalPreview');
  if (!modal) return;
  const t = currentPreviewType();
  if (!t) { modal.innerHTML = '<p class="muted-xs">Enable at least one ticket option to preview its form.</p>'; return; }
  const fields = (t.questions || []).map(q => {
    const req = q.required === false ? '' : ' <span class="d-req">*</span>';
    const label = `<span class="d-label">${esc(q.label || 'Question')}${req}</span>`;
    if (q.inputType === 'dropdown') {
      const first = (q.options || []).find(o => String(o && o.label || '').trim());
      return `${label}<div class="d-input" style="display:flex;justify-content:space-between;align-items:center"><span>${esc(first ? first.label : (q.placeholder || 'Select an option…'))}</span><span class="d-select-caret">▾</span></div>`;
    }
    if (q.inputType === 'yesno') {
      return `${label}<div class="d-radio"><span><i class="d-dot"></i>Yes</span><span><i class="d-dot"></i>No</span></div>`;
    }
    const tall = q.inputType === 'paragraph';
    return `${label}<div class="d-input${tall ? ' tall' : ''}">${esc(q.placeholder || '')}</div>`;
  }).join('');
  modal.innerHTML = `<h3>${esc(t.modalTitle || t.label || 'Ticket')}</h3>${fields || '<p class="muted-xs">No questions yet.</p>'}`;
}

function renderAll() {
  renderStaticFields();
  renderTypes();
  renderPreview();
}
function showLoadError(message) {
  const banner = document.getElementById('panelLoadError');
  const text = document.getElementById('panelLoadErrorText');
  if (!banner || !text) return;
  text.textContent = message;
  banner.hidden = false;
}
function hideLoadError() {
  const banner = document.getElementById('panelLoadError');
  if (banner) banner.hidden = true;
}

async function loadPanel() {
  state.loading = true;
  try {
    const data = await O8().api('/api/panels');
    state.guildId = data.guildId;
    state.panel = clone(data.panel);
    // ensure editor-only stability: keep unknown fields out of the working copy
    state.baseline = JSON.stringify(state.panel);
    state.loaded = true;
    markClean();
    hideLoadError();
    renderAll();
    showErrors(null);
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    const message = `Could not load the panel config: ${err.message}. Check the bot console and that the dashboard was redeployed after the latest update.`;
    showLoadError(message);
    showErrors([message]);
    O8().toast(err.message, 'error');
    if (!state.panel) {
      document.getElementById('panelTypes').innerHTML = '<div class="empty-state"><h3>Panel config unavailable</h3><div>Fix the error above and press Retry.</div></div>';
      renderPreview();
    }
  } finally {
    state.loading = false;
  }
}

async function savePanel() {
  if (!state.panel) { O8().toast('The panel has not loaded yet — press Retry first.', 'error'); return; }
  if (state.saving) return;
  const errors = collectErrors(state.panel);
  if (errors.length) { showErrors(errors); O8().toast('Fix the highlighted problems before saving.', 'error'); return; }
  state.saving = true;
  const btn = document.getElementById('panelSaveBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/panels', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ...state.panel, guildId: state.guildId }),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 422) {
      showErrors(body?.errors || ['Panel failed validation.']);
      O8().toast('Panel failed validation.', 'error');
      return;
    }
    if (!res.ok) {
      const message = body?.error || `Save failed (${res.status})`;
      showErrors([message]);
      O8().toast(message, 'error');
      return;
    }
    state.panel = clone(body.panel);
    state.guildId = body.guildId || state.guildId;
    state.baseline = JSON.stringify(state.panel);
    const sync = body.sync || {};
    state.syncInfo = `${new Date().toLocaleTimeString()} · ${sync.message || sync.status || 'saved'}`;
    markClean();
    showErrors(null);
    renderAll();
    if (sync.status === 'edited' || sync.status === 'reposted') O8().toast(sync.message || 'Panel saved and Discord updated.', 'success');
    else O8().toast(sync.message || 'Panel saved, but the Discord panel was not updated.', 'error');
  } catch (err) {
    showErrors([err.message]);
    O8().toast(err.message, 'error');
  } finally {
    state.saving = false;
    if (btn) btn.disabled = false;
  }
}

function revertPanel() {
  if (!state.baseline) return;
  state.panel = JSON.parse(state.baseline);
  markClean();
  showErrors(null);
  renderAll();
  O8().toast('Reverted to the last saved panel.', 'success');
}

async function repostPanel() {
  const ok = window.confirm('Repost the panel?\n\nThe stored panel message will be deleted (if reachable) and a fresh panel will be posted in the configured panel channel.');
  if (!ok) return;
  const btn = document.getElementById('panelRepostBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/panels/repost', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ guildId: state.guildId }),
    });
    const body = await res.json().catch(() => null);
    const sync = body && body.sync ? body.sync : {};
    if (!res.ok || !body.ok) {
      O8().toast(sync.message || `Repost failed (${res.status})`, 'error');
      return;
    }
    state.syncInfo = `${new Date().toLocaleTimeString()} · ${sync.message || 'panel reposted'}`;
    renderStaticFields();
    O8().toast(sync.message || 'Panel reposted.', 'success');
  } catch (err) {
    O8().toast(err.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}


// Live panels (scan / make active / delete)
function renderLivePanels(data) {
  const tracked = document.getElementById('livePanelsTracked');
  const list = document.getElementById('livePanelsList');
  if (tracked) tracked.textContent = data.trackedMessageId || 'none';
  if (!list) return;
  if (data.error && (!data.panels || !data.panels.length)) {
    list.innerHTML = `<p class="field-hint" style="margin:0">Could not scan: ${esc(data.error)}</p>`;
    return;
  }
  if (!data.panels.length) {
    list.innerHTML = '<p class="field-hint" style="margin:0">No panel messages found in the panel channel. Use <strong>Repost panel</strong> or <code>/ticket panel</code> to post one.</p>';
    return;
  }
  list.innerHTML = data.panels.map(p => {
    const date = p.createdAt ? new Date(p.createdAt).toLocaleString() : 'unknown date';
    return `<div class="live-panel-row${p.active ? ' is-active' : ''}">
      <div class="live-panel-meta">
        <div class="live-panel-id">${esc(p.id)}${p.active ? ' <span class="active-badge">Active</span>' : ''}</div>
        <div class="live-panel-date">posted ${esc(date)} · <a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">jump to message ↗</a></div>
      </div>
      <div class="live-panel-actions">
        ${p.active ? '' : `<button class="btn btn-ghost btn-sm" type="button" data-live-action="make-active" data-message-id="${esc(p.id)}">Make active</button>`}
        <button class="btn btn-danger btn-sm" type="button" data-live-action="delete" data-message-id="${esc(p.id)}">Delete</button>
      </div>
    </div>`;
  }).join('');
}

async function scanLivePanels() {
  const btn = document.getElementById('livePanelsScanBtn');
  if (btn) btn.disabled = true;
  const list = document.getElementById('livePanelsList');
  if (list) list.innerHTML = '<p class="field-hint" style="margin:0">Scanning the panel channel…</p>';
  try {
    const data = await O8().api('/api/panels/live');
    renderLivePanels(data);
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    if (list) list.innerHTML = `<p class="field-hint" style="margin:0">Could not scan: ${esc(err.message)}</p>`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function actOnLivePanel(action, messageId) {
  if (action === 'delete' && !window.confirm('Delete this panel message from Discord?')) return;
  try {
    const res = await fetch('/api/panels/live/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ guildId: state.guildId, messageId, action }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !(body && body.ok)) {
      O8().toast((body && body.error) || `Action failed (${res.status})`, 'error');
      return;
    }
    O8().toast(body.message || 'Done.', 'success');
    await scanLivePanels();
  } catch (err) {
    O8().toast(err.message, 'error');
  }
}
function closestTypeCard(target) { return target.closest ? target.closest('[data-type-index]') : null; }
function typeIndexOf(target) {
  const card = closestTypeCard(target);
  return card ? Number.parseInt(card.dataset.typeIndex, 10) : -1;
}
function questionIndexOf(target) {
  const row = target.closest ? target.closest('[data-question-index]') : null;
  return row ? Number.parseInt(row.dataset.questionIndex, 10) : -1;
}

function onInput(event) {
  if (!state.panel) return;
  const t = event.target;
  if (t.id === 'panelTitle') { state.panel.title = t.value; }
  else if (t.id === 'panelDescription') { state.panel.description = t.value; const c = document.getElementById('panelDescCounter'); if (c) c.textContent = String(t.value.length); }
  else if (t.id === 'panelImageUrl') { state.panel.imageUrl = t.value; }
  else if (t.id === 'panelFooter') { state.panel.footer = t.value; }
  else if (t.id === 'panelFooterIconUrl') { state.panel.footerIconUrl = t.value; }
  else if (t.id === 'panelColorText') {
    state.panel.color = t.value.trim();
    if (COLOR_RE.test(state.panel.color)) { const picker = document.getElementById('panelColorPicker'); picker.value = state.panel.color.toLowerCase(); }
  } else if (t.id === 'panelColorPicker') {
    state.panel.color = t.value.toUpperCase();
    document.getElementById('panelColorText').value = state.panel.color;
  } else if (t.dataset && t.dataset.tfield) {
    const i = typeIndexOf(t); if (i < 0) return;
    state.panel.types[i][t.dataset.tfield] = t.value;
  } else if (t.dataset && t.dataset.qfield) {
    const i = typeIndexOf(t), j = questionIndexOf(t); if (i < 0 || j < 0) return;
    state.panel.types[i].questions[j][t.dataset.qfield] = t.value;
    if (t.dataset.qfield === 'inputType') renderTypes();
  } else if (t.dataset && 'qoptions' in t.dataset) {
    const i = typeIndexOf(t), j = questionIndexOf(t); if (i < 0 || j < 0) return;
    state.panel.types[i].questions[j].options = t.value.split('\n').map(line => ({ label: line.trim() })).filter(o => o.label);
  } else {
    return; // not an editor field
  }
  markDirty();
  renderPreview();
}

function onChange(event) {
  if (!state.panel) return;
  const t = event.target;
  const i = typeIndexOf(t);
  if (t.dataset && 'tenable' in t.dataset && i >= 0) {
    state.panel.types[i].enabled = t.checked;
    markDirty(); renderTypes(); renderPreview();
    return;
  }
  if (t.dataset && 'qrequired' in t.dataset && i >= 0) {
    const j = questionIndexOf(t); if (j >= 0) state.panel.types[i].questions[j].required = t.checked;
    markDirty(); renderPreview();
    return;
  }
  if (t.dataset && t.dataset.qfield === 'inputType') { onInput(event); return; }
}

function onClick(event) {
  const t = event.target.closest ? event.target.closest('button') : null;
  if (!t || !t.closest('#page-panel')) return;
  const i = typeIndexOf(t);

  if (t.id === 'panelSaveBtn') return savePanel();
  if (t.id === 'panelRevertBtn') return revertPanel();
  if (t.id === 'panelRepostBtn') return repostPanel();
  if (t.id === 'panelLoadRetryBtn') { hideLoadError(); return loadPanel(); }
  if (t.id === 'livePanelsScanBtn') return scanLivePanels();
  const liveAction = t.dataset && t.dataset.liveAction;
  if (liveAction) return actOnLivePanel(liveAction, t.dataset.messageId);
  if (t.id === 'panelAddTypeBtn') {
    if (state.panel.types.length >= MAX_TYPES) { O8().toast(`At most ${MAX_TYPES} options (Discord select menu limit).`, 'error'); return; }
    state.panel.types.push({ id: newTypeId(), label: 'New option', emoji: '🎟️', description: 'Describe this option', modalTitle: '', panelName: '', categoryId: '', enabled: true,
      questions: [{ id: newQuestionId(), label: 'What can we help you with?', inputType: 'paragraph', placeholder: 'Tell us what you need help with.', required: true, options: [] }] });
    markDirty(); renderTypes(); renderPreview();
    document.getElementById('panelTypes').lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  if (t.dataset.previewType) { state.previewTypeId = t.dataset.previewType; renderPreviewTabs(); renderModalPreview(); return; }

  if (!state.panel || i < 0) return;
  const types = state.panel.types;

  if (t.dataset.moveType) { moveItem(types, i, i + (t.dataset.moveType === 'up' ? -1 : 1)); markDirty(); renderTypes(); renderPreview(); return; }
  if ('removeType' in t.dataset) {
    if (window.confirm(`Remove option "${types[i].label || types[i].id}"? Its questions are removed too.`)) { types.splice(i, 1); markDirty(); renderTypes(); renderPreview(); }
    return;
  }
  if ('addQ' in t.dataset) {
    const q = types[i].questions;
    if (q.length >= MAX_QUESTIONS) { O8().toast(`At most ${MAX_QUESTIONS} questions (Discord modal limit).`, 'error'); return; }
    q.push({ id: newQuestionId(), label: '', inputType: 'paragraph', placeholder: '', required: true, options: [] });
    markDirty(); renderTypes(); renderPreview();
    return;
  }
  const j = questionIndexOf(t);
  if ('moveQ' in t.dataset && j >= 0) { moveItem(types[i].questions, j, j + (t.dataset.moveQ === 'up' ? -1 : 1)); markDirty(); renderTypes(); renderPreview(); return; }
  if ('removeQ' in t.dataset && j >= 0) { types[i].questions.splice(j, 1); markDirty(); renderTypes(); renderPreview(); }
}

async function renderPanel() {
  // Auto-refresh must never clobber unsaved edits.
  if (state.loaded && state.dirty) return;
  if (state.loading) return;
  await loadPanel();
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.getElementById('page-panel');
  if (!page) return;
  page.addEventListener('input', onInput);
  page.addEventListener('change', onChange);
  page.addEventListener('click', onClick);
});

window.renderPanel = renderPanel;
})();
