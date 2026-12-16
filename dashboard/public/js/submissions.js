(function () {
'use strict';
/* Tiger Market — Submissions: every application members have submitted, with the same
 * Accept / Deny (and optional reason) the review-channel buttons offer. */
const O8 = () => window.Orchard;

const state = {
  loaded: false,
  loading: false,
  deciding: false,
  openId: null,
  page: 1,
  status: 'all',
  type: 'all',
  search: '',
  searchTimer: null,
  guildId: null,
};
const $ = id => document.getElementById(id);
const esc = value => O8().escapeHtml(value);

const STATUS_CHIP = {
  pending: '<span class="chip chip-amber">Pending review</span>',
  accepted: '<span class="chip chip-green">Accepted</span>',
  denied: '<span class="chip chip-red">Denied</span>',
  cancelled: '<span class="chip chip-red">Cancelled</span>',
};
const statusChip = s => STATUS_CHIP[s] || `<span class="chip chip-accent">${esc(String(s || 'Unknown'))}</span>`;
const typeLabel = t => (t === 'media' ? 'Media Rank' : t === 'staff' ? 'Support Staff' : esc(String(t || '?')));

function accentTile(label, value, accent, sub) {
  return `<div class="stat-tile" style="--tile-accent: var(--${accent})"><div class="stat-tile-label">${esc(label)}</div><div class="stat-tile-value">${esc(String(value))}</div><div class="stat-tile-sub">${sub}</div></div>`;
}

function renderTiles(counts) {
  const el = $('subTiles');
  if (!el) return;
  el.innerHTML = [
    accentTile('Pending review', counts.pending, 'amber', 'Awaiting an Accept or Deny decision'),
    accentTile('Accepted', counts.accepted, 'green', 'Offered the role'),
    accentTile('Denied', counts.denied, 'red', 'Not accepted'),
    accentTile('Cancelled', counts.cancelled, 'accent-strong', 'Started & abandoned or timed out'),
  ].join('');
}

function renderPagination(el, page, pages, onPage) {
  if (pages <= 1) { el.innerHTML = `<span class="muted">Page ${page} of 1</span>`; return; }
  const items = [];
  const push = p => items.push(`<button class="page-btn${p === page ? ' active' : ''}" data-page="${p}">${p}</button>`);
  items.push(`<button class="page-btn" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>‹ Prev</button>`);
  const windowStart = Math.max(1, Math.min(page - 2, pages - 4));
  const windowEnd = Math.min(pages, windowStart + 4);
  for (let p = windowStart; p <= windowEnd; p++) push(p);
  items.push(`<button class="page-btn" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next ›</button>`);
  el.innerHTML = items.join('');
  el.querySelectorAll('[data-page]').forEach(btn => btn.addEventListener('click', () => {
    const p = Number.parseInt(btn.dataset.page, 10);
    if (Number.isInteger(p) && p >= 1 && p <= pages) onPage(p);
  }));
}

function buildQuery() {
  const p = new URLSearchParams();
  p.set('page', String(state.page));
  p.set('pageSize', '12');
  if (state.status !== 'all') p.set('status', state.status);
  if (state.type !== 'all') p.set('type', state.type);
  if (state.search) p.set('search', state.search);
  return p.toString();
}

async function loadSubmissions() {
  if (state.loading) return;
  state.loading = true;
  const tbody = document.querySelector('#subTable tbody');
  const count = $('subCount');
  if (tbody) tbody.innerHTML = '<tr class="loading-row"><td colspan="7"><span class="spinner"></span>Loading applications…</td></tr>';
  try {
    const data = await O8().api(`/api/applications/submissions?${buildQuery()}`);
    state.guildId = data.guildId;
    renderTiles(data.counts);
    if (count) count.textContent = `· ${data.total} result${data.total === 1 ? '' : 's'}`;
    if (!data.items.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="7">${O8().emptyState('📭', 'No applications', state.search || state.status !== 'all' || state.type !== 'all' ? 'Nothing matches the current filters.' : 'Members have not submitted any applications yet.')}</td></tr>`;
    } else {
      tbody.innerHTML = data.items.map(a => `<tr>
        <td><div class="mono cell-id">${esc(a.id)}</div></td>
        <td><div class="staff-cell">${O8().avatarHtml(a.avatarUrl, a.username, 30)}<div><div class="staff-name">${esc(a.username)}</div><div class="staff-id">${esc(a.userId)}</div></div></div></td>
        <td>${esc(typeLabel(a.type))}</td>
        <td>${statusChip(a.status)}</td>
        <td>${a.questionTotal == null ? esc(String(a.answerCount)) : `${a.answerCount} / ${a.questionTotal}`}</td>
        <td>${esc(O8().fmtDateTime(a.createdAt))}</td>
        <td><button class="link-btn" data-view="${esc(a.id)}">View →</button></td>
      </tr>`).join('');
      tbody.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => openSubmission(btn.dataset.view)));
    }
    renderPagination($('subPagination'), data.page, data.pages, p => { state.page = p; loadSubmissions(); });
    state.loaded = true;
  } catch (err) {
    if (err.status === 401) { window.location.assign('/login?next=' + encodeURIComponent(window.location.pathname)); return; }
    if (tbody) tbody.innerHTML = `<tr class="empty-row"><td colspan="7">${O8().emptyState('⚠️', 'Could not load applications', err.message)}</td></tr>`;
    O8().toast(err.message, 'error');
  } finally {
    state.loading = false;
  }
}

async function openSubmission(id) {
  const modal = $('submissionModal');
  const body = $('submissionModalBody');
  const title = $('submissionModalTitle');
  if (!modal || !body) return;
  state.openId = id;
  modal.hidden = false;
  modal.setAttribute('aria-hidden', 'false');
  title.textContent = id;
  body.innerHTML = '<div class="skeleton skeleton-block"></div>';
  let data;
  try { data = await O8().api(`/api/applications/submissions/${encodeURIComponent(id)}`); }
  catch (err) { body.innerHTML = `<div class="empty-state"><h3>Could not load</h3><div>${esc(err.message)}</div></div>`; O8().toast(err.message, 'error'); return; }
  const a = data.application;
  title.textContent = `${typeLabel(a.type)} · ${a.username}`;
  const viaLabel = a.reviewedVia === 'dashboard' ? 'dashboard' : a.reviewedVia === 'discord' ? 'Discord' : '';
  const reviewed = a.reviewedAt
    ? `<div class="info-item"><div class="info-label">Reviewed</div><div class="info-value">${esc(O8().fmtDateTime(a.reviewedAt))}${a.reviewedBy ? ` · <span class="mono" title="${esc(a.reviewedBy)}">${esc(a.reviewedByName || a.reviewedBy)}</span>` : ''}${viaLabel ? ` · via ${esc(viaLabel)}` : ''}${a.reviewReason ? `<br><span class="muted">Reason: ${esc(a.reviewReason)}</span>` : ''}</div></div>`
    : '';
  const timeline = [
    a.createdAt && `Created ${esc(O8().fmtDateTime(a.createdAt))}`,
    a.startedAt && `Started ${esc(O8().fmtDateTime(a.startedAt))}`,
    a.completedAt && `Submitted ${esc(O8().fmtDateTime(a.completedAt))}`,
    a.cancelledAt && `Cancelled ${esc(O8().fmtDateTime(a.cancelledAt))}`,
    a.timedOutAt && `Timed out ${esc(O8().fmtDateTime(a.timedOutAt))}`,
  ].filter(Boolean).join(' · ');
  const answers = Array.isArray(a.answers) ? a.answers : [];
  const qa = answers.length
    ? answers.map((ans, i) => `<div class="submission-qa"><div class="submission-q">${i + 1}. ${esc(ans.question || '')}</div><div class="submission-a">${esc(ans.value || '—')}</div></div>`).join('')
    : '<p class="field-hint" style="margin:0">No answers recorded — the applicant never finished the form.</p>';
  body.innerHTML = `
    <div class="staff-drawer-head">${O8().avatarHtml(a.avatarUrl, a.username, 64)}
      <div><div class="staff-drawer-name">${esc(a.username)} <span class="mono muted">${esc(a.userId)}</span></div>
        <div class="muted-xs mono" style="margin-top:2px">${esc(a.id)}</div>${statusChip(a.status)}</div>
    </div>
    <div class="detail-grid" style="margin-top:14px">
      <div class="info-item"><div class="info-label">Type</div><div class="info-value">${esc(typeLabel(a.type))}</div></div>
      <div class="info-item"><div class="info-label">Answers</div><div class="info-value">${a.questionTotal == null ? esc(String(a.answerCount)) : `${a.answerCount} / ${a.questionTotal}`}</div></div>
      ${reviewed}
    </div>
    <p class="field-hint" style="margin:12px 0">${timeline}</p>
    <h3 class="drawer-section-title">Answers</h3>
    <div class="submission-answers">${qa}</div>
    ${a.status === 'pending' ? decisionPanel() : ''}`;
}

function decisionPanel() {
  return `
    <h3 class="drawer-section-title">Decision</h3>
    <div class="decision-panel">
      <div class="field">
        <label for="subDecisionReason">Reason <span class="muted">(optional)</span></label>
        <textarea id="subDecisionReason" rows="2" maxlength="500" placeholder="Included in the Discord message and the applicant's DM"></textarea>
      </div>
      <div class="decision-actions">
        <button class="btn btn-success" type="button" data-decision="accept">Accept application</button>
        <button class="btn btn-danger" type="button" data-decision="deny">Deny application</button>
      </div>
      <p class="field-hint">Accepting gives the applicant the configured acceptance role. A decision cannot be undone from here.</p>
    </div>`;
}

async function decide(id, decision) {
  if (state.deciding) return;
  const reasonEl = $('subDecisionReason');
  const reason = reasonEl ? reasonEl.value.trim() : '';
  const verb = decision === 'accept' ? 'Accept' : 'Deny';
  if (!window.confirm(`${verb} this application?${reason ? ' Your reason is included with the decision.' : ''} This cannot be undone.`)) return;

  const buttons = [...document.querySelectorAll('#submissionModal [data-decision]')];
  state.deciding = true;
  buttons.forEach(b => { b.disabled = true; });
  try {
    await O8().apiPost(`/api/applications/submissions/${encodeURIComponent(id)}/decision`, { decision, reason });
    O8().toast(decision === 'accept' ? 'Application accepted.' : 'Application denied.', 'success');
    state.deciding = false;
    await openSubmission(id);
    loadSubmissions();
  } catch (err) {
    O8().toast(err.message, 'error');
    state.deciding = false;
    buttons.forEach(b => { b.disabled = false; });
  }
}

function closeModal() {
  const modal = $('submissionModal');
  state.openId = null;
  if (modal) { modal.hidden = true; modal.setAttribute('aria-hidden', 'true'); }
}

function onClick(event) {
  const t = event.target.closest ? event.target.closest('button') : null;
  if (t && (t.id === 'subCloseModal' || (t.closest && t.closest('#submissionModal') && t.hasAttribute('data-close-modal')))) { closeModal(); return; }
  if (!t || !t.closest('#page-submissions')) return;
  const seg = t.closest('[data-sstatus]');
  if (seg) {
    state.status = seg.dataset.sstatus;
    state.page = 1;
    document.querySelectorAll('#subStatusSeg .seg-btn').forEach(b => { b.classList.toggle('active', b === seg); b.setAttribute('aria-pressed', String(b === seg)); });
    return loadSubmissions();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const page = document.getElementById('page-submissions');
  if (page) page.addEventListener('click', onClick);
  const search = $('subSearch');
  if (search) search.addEventListener('input', () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => { state.search = search.value.trim(); state.page = 1; loadSubmissions(); }, 250);
  });
  const type = $('subType');
  if (type) type.addEventListener('change', () => { state.type = type.value; state.page = 1; loadSubmissions(); });
  document.addEventListener('click', ev => {
    const btn = ev.target.closest ? ev.target.closest('#submissionModal [data-decision]') : null;
    if (btn && state.openId) decide(state.openId, btn.dataset.decision);
  });
  document.addEventListener('click', ev => { if (ev.target.closest && ev.target.closest('[data-close-modal]') && ev.target.closest('#submissionModal')) closeModal(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeModal(); });
});

async function renderSubmissions() {
  const active = document.activeElement;
  if (active && active.closest && active.closest('#page-submissions')) return;
  await loadSubmissions();
}

window.renderSubmissions = renderSubmissions;
window.openSubmissionById = openSubmission;
})();
