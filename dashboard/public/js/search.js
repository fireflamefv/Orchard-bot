(function () {
'use strict';
/* Tiger Market — global search overlay: tickets, staff, applications and dashboard pages.
 * Everything is searched server-side; this module only renders and navigates. */
const O = () => window.Orchard;
const $ = id => document.getElementById(id);
const esc = value => O().escapeHtml(value);

const GROUPS = [
  { key: 'tickets', label: 'Tickets', singular: 'Ticket' },
  { key: 'staff', label: 'Staff', singular: 'Staff' },
  { key: 'applications', label: 'Applications', singular: 'Application' },
  { key: 'pages', label: 'Dashboard pages', singular: 'Dashboard' },
];
const STATUS_CHIP = {
  open: 'chip-green', closed: 'chip-red', pending: 'chip-amber',
  accepted: 'chip-green', denied: 'chip-red', cancelled: 'chip-red', AFK: 'chip-amber',
};

const state = { open: false, query: '', items: [], active: -1, timer: null, controller: null, loading: false };

function chip(status) {
  if (!status) return '';
  return `<span class="chip ${STATUS_CHIP[status] || 'chip-accent'}">${esc(status)}</span>`;
}

function resultButton(item, index) {
  return `<button class="search-result${index === state.active ? ' active' : ''}" type="button" role="option"
    aria-selected="${index === state.active}" data-index="${index}" data-kind="${esc(item.kind)}" data-id="${esc(item.id)}">
    <span class="search-result-main"><span class="search-result-title">${esc(item.title)}</span>
    ${item.subtitle ? `<span class="search-result-sub">${esc(item.subtitle)}</span>` : ''}</span>
    ${chip(item.status)}<span class="search-result-cat">${esc(item.kindLabel)}</span>
  </button>`;
}

function render() {
  const results = $('searchResults');
  const hint = $('searchHint');
  const input = $('searchInput');
  if (!results) return;

  if (state.loading) {
    results.innerHTML = '<div class="search-loading"><span class="spinner"></span>Searching…</div>';
    if (hint) hint.textContent = 'Searching…';
    if (input) input.setAttribute('aria-expanded', 'true');
    return;
  }
  if (!state.query) {
    results.innerHTML = '<div class="search-empty">Search tickets, staff, applications and dashboard pages.</div>';
    if (hint) hint.textContent = 'Type to search';
    state.items = [];
    if (input) input.setAttribute('aria-expanded', 'false');
    return;
  }
  if (!state.items.length) {
    results.innerHTML = `<div class="search-empty">${O().emptyState('🔍', 'No results', `Nothing matches “${esc(state.query)}”.`)}</div>`;
    if (hint) hint.textContent = 'No results';
    if (input) input.setAttribute('aria-expanded', 'true');
    return;
  }

  let index = 0;
  const sections = GROUPS.map(group => {
    const rows = state.items.filter(item => item.kind === group.key);
    if (!rows.length) return '';
    return `<div class="search-group"><div class="search-group-title">${esc(group.label)}</div>${rows.map(item => resultButton(item, index++)).join('')}</div>`;
  }).join('');
  results.innerHTML = sections;
  if (hint) hint.textContent = `${state.items.length} result${state.items.length === 1 ? '' : 's'}`;
  if (input) input.setAttribute('aria-expanded', 'true');
  results.querySelectorAll('.search-result').forEach(button => {
    button.addEventListener('click', () => open(Number(button.dataset.index)));
  });
}

function flatten(data) {
  const items = [];
  for (const group of GROUPS) {
    const rows = Array.isArray(data.groups?.[group.key]) ? data.groups[group.key] : [];
    for (const row of rows) items.push({ ...row, kind: group.key, kindLabel: group.singular });
  }
  return items;
}

async function runSearch(query) {
  if (state.controller) state.controller.abort();
  state.controller = new AbortController();
  state.loading = true;
  state.active = -1;
  render();
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { headers: { Accept: 'application/json' }, signal: state.controller.signal });
    const body = await res.json().catch(() => null);
    if (res.status === 401) { O().signedOut ? O().signedOut() : window.location.assign('/login'); return; }
    if (!res.ok) throw new Error((body && body.error) || `Search failed (${res.status})`);
    if (query !== state.query) return;
    state.items = flatten(body || {});
    state.active = state.items.length ? 0 : -1;
  } catch (err) {
    if (err.name === 'AbortError') return;
    state.items = [];
    const results = $('searchResults');
    if (results) results.innerHTML = `<div class="search-empty">${esc(err.message)}</div>`;
    if ($('searchHint')) $('searchHint').textContent = 'Search failed';
  } finally {
    state.loading = false;
    render();
  }
}

function schedule(query) {
  state.query = query;
  clearTimeout(state.timer);
  if (!query) { state.items = []; state.active = -1; render(); return; }
  state.timer = setTimeout(() => runSearch(query), 180);
}

function move(delta) {
  if (!state.items.length) return;
  state.active = (state.active + delta + state.items.length) % state.items.length;
  const results = $('searchResults');
  if (!results) return;
  results.querySelectorAll('.search-result').forEach(button => {
    const active = Number(button.dataset.index) === state.active;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
    if (active) button.scrollIntoView({ block: 'nearest' });
  });
}

function navigate(item) {
  if (!item) return;
  close();
  if (item.kind === 'tickets') {
    O().showPage('history');
    if (typeof window.openTicketById === 'function') window.openTicketById(item.id);
    return;
  }
  if (item.kind === 'staff') {
    O().showPage('staff-profiles');
    if (typeof window.openStaffProfile === 'function') window.openStaffProfile(item.id);
    return;
  }
  if (item.kind === 'applications') {
    O().showPage('submissions');
    if (typeof window.openSubmissionById === 'function') window.openSubmissionById(item.id);
    return;
  }
  O().showPage(item.id);
}

function open(index) {
  navigate(state.items[index]);
}

function show() {
  const overlay = $('searchOverlay');
  if (!overlay) return;
  state.open = true;
  overlay.hidden = false;
  overlay.setAttribute('aria-hidden', 'false');
  document.body.classList.add('search-open');
  render();
  const input = $('searchInput');
  if (input) { input.value = state.query; input.focus(); input.select(); }
}

function close() {
  const overlay = $('searchOverlay');
  if (!overlay || !state.open) return;
  state.open = false;
  overlay.setAttribute('aria-hidden', 'true');
  overlay.classList.add('closing');
  document.body.classList.remove('search-open');
  setTimeout(() => { overlay.hidden = true; overlay.classList.remove('closing'); }, 140);
  if (state.controller) state.controller.abort();
}

document.addEventListener('DOMContentLoaded', () => {
  const trigger = $('searchOpen');
  const overlay = $('searchOverlay');
  const input = $('searchInput');
  const clearButton = $('searchClear');
  if (!overlay || !input) return;

  if (trigger) trigger.addEventListener('click', show);
  overlay.addEventListener('click', event => { if (event.target.closest('[data-search-close]')) close(); });
  document.addEventListener('keydown', event => {
    const key = String(event.key || '').toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === 'k') { event.preventDefault(); state.open ? close() : show(); return; }
    if (!state.open) return;
    if (key === 'escape') { event.preventDefault(); close(); return; }
    if (key === 'arrowdown') { event.preventDefault(); move(1); return; }
    if (key === 'arrowup') { event.preventDefault(); move(-1); return; }
    if (key === 'enter') { event.preventDefault(); open(state.active < 0 ? 0 : state.active); }
  });
  input.addEventListener('input', () => {
    const query = input.value.trim();
    if (clearButton) clearButton.hidden = !query;
    schedule(query);
  });
  if (clearButton) clearButton.addEventListener('click', () => {
    input.value = '';
    clearButton.hidden = true;
    schedule('');
    input.focus();
  });
});

window.openGlobalSearch = show;
})();
