/* IIFE — module scope (top-level names never collide across classic scripts). */
(function () {
'use strict';
/* Orchard — FAQ editor (Ticket Settings page). Edits the FAQs members see before the ticket
 * form + the bug report guidelines. Category chips come from the enabled panel ticket types.
 * Saves straight to the shared guild config — applies immediately. */
const O8 = () => window.Orchard;

const state = {
  loaded: false,
  loading: false,
  saving: false,
  dirty: false,
  faqs: [],
  categories: [],
  guildId: null,
  baseline: null,
};

const $ = id => document.getElementById(id);
const esc = value => O8().escapeHtml(value);
const clone = value => JSON.parse(JSON.stringify(value));

function markDirty() { state.dirty = true; }
function moveItem(arr, from, to) {
  if (from < 0 || to < 0 || from >= arr.length || to >= arr.length) return;
  const [item] = arr.splice(from, 1);
  arr.splice(to, 0, item);
}
const newFaqId = () => 'faq_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function showFaqErrors(list) {
  const box = $('faqErrors'), ul = $('faqErrorList');
  if (!box || !ul) return;
  if (!list || !list.length) { box.hidden = true; ul.innerHTML = ''; return; }
  ul.innerHTML = list.map(e => `<li>${esc(e)}</li>`).join('');
  box.hidden = false;
}

async function loadFaqs(force) {
  if (state.loading) return;
  if (state.loaded && state.dirty && !force) return; // never clobber unsaved edits on auto-refresh
  state.loading = true;
  try {
    const data = await O8().api('/api/faqs');
    state.guildId = data.guildId;
    state.faqs = clone(data.faqs || []);
    state.categories = data.categories || [];
    const guidelines = $('faqGuidelines');
    if (guidelines) {
      guidelines.value = data.bugReportGuidelines || '';
      const counter = $('faqGuidelinesCounter');
      if (counter) counter.textContent = `${guidelines.value.length} / 4096`;
    }
    state.baseline = JSON.stringify({ faqs: state.faqs, bugReportGuidelines: data.bugReportGuidelines || '' });
    state.loaded = true;
    state.dirty = false;
    showFaqErrors(null);
    renderFaqList();
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    O8().toast('Could not load the FAQ: ' + err.message, 'error');
    const list = $('faqList');
    if (list) list.innerHTML = '<p class="field-hint" style="margin:0">Could not load the FAQ. Check the bot console, then reopen this page.</p>';
  } finally {
    state.loading = false;
  }
}

function renderFaqList() {
  const list = $('faqList');
  if (!list) return;
  const count = $('faqCount');
  if (count) count.textContent = `${state.faqs.length} FAQ entr${state.faqs.length === 1 ? 'y' : 'ies'}`;
  if (!state.faqs.length) {
    list.innerHTML = '<p class="field-hint" style="margin:0">No FAQ entries yet. Add your first one — members see these before the ticket form.</p>';
    return;
  }
  list.innerHTML = state.faqs.map((f, i) => {
    const chips = state.categories.map(c => {
      const active = (f.categories || []).includes(c.id);
      return `<button type="button" class="faq-chip${active ? ' active' : ''}" data-fcat="${esc(c.id)}" data-faq-index="${i}" aria-pressed="${active}">${esc(c.emoji || '🎫')} ${esc(c.label)}</button>`;
    }).join('');
    return `<div class="type-card faq-item${f.enabled === false ? ' type-disabled' : ''}" data-faq-index="${i}">
      <div class="type-head">
        <span class="muted-xs mono" title="Display order: ${esc(String(f.order ?? (i + 1) * 10))}">#${esc(String((i + 1) * 10))}</span>
        <input type="text" class="type-label-input" value="${esc(f.question)}" maxlength="100" data-ffield="question" placeholder="Question members see in the list" aria-label="Question">
        <label class="type-toggle"><input type="checkbox" data-ftoggle ${f.enabled === false ? '' : 'checked'}> Enabled</label>
        <button class="icon-btn-sm" type="button" data-fmove="up" title="Move up" aria-label="Move up">↑</button>
        <button class="icon-btn-sm" type="button" data-fmove="down" title="Move down" aria-label="Move down">↓</button>
        <button class="icon-btn-sm" type="button" data-fremove title="Delete FAQ" aria-label="Delete FAQ">✕</button>
      </div>
      <div class="field"><textarea rows="3" maxlength="4000" data-ffield="answer" placeholder="Answer members see when they pick this question">${esc(f.answer)}</textarea></div>
      <div class="field"><label>Shown for</label><div class="faq-chips">${chips || '<span class="field-hint" style="margin:0">No ticket types in the panel yet — add one on the Ticket Panel page.</span>'}</div></div>
    </div>`;
  }).join('');
}

function gather() {
  const guidelines = $('faqGuidelines');
  return {
    guildId: state.guildId,
    faqs: state.faqs.map((f, i) => ({
      id: f.id,
      question: String(f.question || '').trim(),
      answer: String(f.answer || '').trim(),
      categories: Array.isArray(f.categories) ? [...f.categories] : [],
      enabled: f.enabled !== false,
      order: (i + 1) * 10,
    })),
    bugReportGuidelines: guidelines ? guidelines.value : '',
  };
}

function clientValidate(payload) {
  const errors = [];
  payload.faqs.forEach((f, i) => {
    const name = f.question ? `“${f.question.slice(0, 40)}”` : `FAQ ${i + 1}`;
    if (!f.question) errors.push(`FAQ ${i + 1}: a question is required.`);
    else if (f.question.length > 100) errors.push(`${name}: question must be 100 characters or fewer.`);
    if (!f.answer) errors.push(`${name}: an answer is required.`);
  });
  if ((payload.bugReportGuidelines || '').length > 4096) errors.push('Bug report guidelines must be 4096 characters or fewer.');
  return errors;
}

async function saveFaqs() {
  if (state.saving) return;
  const payload = gather();
  const errors = clientValidate(payload);
  if (errors.length) { showFaqErrors(errors); O8().toast('Fix the highlighted FAQs before saving.', 'error'); return; }
  state.saving = true;
  const btn = $('faqSaveBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/faqs', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 422) {
      showFaqErrors((body && body.errors) || ['FAQ failed validation.']);
      O8().toast('FAQ failed validation.', 'error');
      return;
    }
    if (!res.ok) {
      showFaqErrors([(body && body.error) || `Save failed (${res.status})`]);
      O8().toast((body && body.error) || 'Save failed', 'error');
      return;
    }
    state.faqs = clone(body.faqs || []);
    const guidelines = $('faqGuidelines');
    if (guidelines) {
      guidelines.value = body.bugReportGuidelines || '';
      const counter = $('faqGuidelinesCounter');
      if (counter) counter.textContent = `${guidelines.value.length} / 4096`;
    }
    state.baseline = JSON.stringify({ faqs: state.faqs, bugReportGuidelines: body.bugReportGuidelines || '' });
    state.dirty = false;
    showFaqErrors(null);
    renderFaqList();
    O8().toast('FAQ saved — applies immediately.', 'success');
  } catch (err) {
    showFaqErrors([err.message]);
    O8().toast(err.message, 'error');
  } finally {
    state.saving = false;
    if (btn) btn.disabled = false;
  }
}

function onClick(event) {
  const t = event.target.closest ? event.target.closest('button') : null;
  if (!t || !t.closest('#faqCard')) return;
  if (t.id === 'faqAddBtn') {
    state.faqs.push({ id: newFaqId(), question: '', answer: '', categories: [], enabled: true, order: (state.faqs.length + 1) * 10 });
    markDirty();
    renderFaqList();
    const list = $('faqList');
    const last = list && list.lastElementChild;
    if (last && last.scrollIntoView) last.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return;
  }
  if (t.id === 'faqSaveBtn') return saveFaqs();
  if (t.id === 'faqRevertBtn') {
    if (!state.baseline) return;
    const baseline = JSON.parse(state.baseline);
    state.faqs = clone(baseline.faqs || []);
    const guidelines = $('faqGuidelines');
    if (guidelines) {
      guidelines.value = baseline.bugReportGuidelines || '';
      const counter = $('faqGuidelinesCounter');
      if (counter) counter.textContent = `${guidelines.value.length} / 4096`;
    }
    state.dirty = false;
    showFaqErrors(null);
    renderFaqList();
    O8().toast('Reverted to the last saved FAQ.', 'success');
    return;
  }
  const item = t.closest('[data-faq-index]');
  const i = item ? Number.parseInt(item.dataset.faqIndex, 10) : -1;
  if (t.dataset.fmove && i >= 0) { moveItem(state.faqs, i, i + (t.dataset.fmove === 'up' ? -1 : 1)); markDirty(); renderFaqList(); return; }
  if ('fremove' in t.dataset && i >= 0) {
    if (window.confirm(`Delete “${state.faqs[i].question || 'this FAQ'}”?`)) { state.faqs.splice(i, 1); markDirty(); renderFaqList(); }
    return;
  }
  if (t.dataset.fcat !== undefined && i >= 0) {
    const cats = Array.isArray(state.faqs[i].categories) ? state.faqs[i].categories : [];
    const idx = cats.indexOf(t.dataset.fcat);
    if (idx >= 0) cats.splice(idx, 1); else cats.push(t.dataset.fcat);
    state.faqs[i].categories = cats;
    t.classList.toggle('active', idx < 0);
    t.setAttribute('aria-pressed', String(idx < 0));
    markDirty();
  }
}

function onInput(event) {
  const t = event.target;
  if (t.id === 'faqGuidelines') {
    const counter = $('faqGuidelinesCounter');
    if (counter) counter.textContent = `${t.value.length} / 4096`;
    markDirty();
    return;
  }
  const item = t.closest ? t.closest('[data-faq-index]') : null;
  const i = item ? Number.parseInt(item.dataset.faqIndex, 10) : -1;
  if (i < 0) return;
  if (t.dataset.ffield === 'question') state.faqs[i].question = t.value;
  else if (t.dataset.ffield === 'answer') state.faqs[i].answer = t.value;
  else return;
  markDirty();
}

function onChange(event) {
  const t = event.target;
  if (!(t.dataset && 'ftoggle' in t.dataset)) return;
  const item = t.closest ? t.closest('[data-faq-index]') : null;
  if (!item) return;
  const i = Number.parseInt(item.dataset.faqIndex, 10);
  if (i >= 0) { state.faqs[i].enabled = t.checked; markDirty(); renderFaqList(); }
}

document.addEventListener('DOMContentLoaded', () => {
  const card = document.getElementById('faqCard');
  if (!card) return;
  card.addEventListener('click', onClick);
  card.addEventListener('input', onInput);
  card.addEventListener('change', onChange);
});

window.renderFaqEditor = function renderFaqEditor() {
  return loadFaqs(false);
};
})();
