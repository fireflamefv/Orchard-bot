(function () {
'use strict';
const $ = id => document.getElementById(id);
const O = () => window.Orchard;
const esc = x => O().escapeHtml(x);
const state = { guild: '', id: null, loaded: false, loading: false, notes: [], editId: null, generation: 0, timezone: 'UTC', timeline: { items: [], page: 1, category: 'all', range: '30d', total: 0, pages: 1, hasMore: false, counts: {} } };
async function request(path, options) {
  const res = await fetch(path, options); const body = await res.json();
  if (!res.ok) { const e = new Error(body.error || 'Request failed'); e.status = res.status; throw e; }
  return body;
}
function query() { return state.guild ? `?guildId=${encodeURIComponent(state.guild)}` : ''; }
function wipe() {
  state.generation++; state.loaded = false; state.notes = []; state.editId = null;
  $('spDetail').hidden = true; $('spDirectory').innerHTML = ''; $('spOverview').innerHTML = ''; $('spStats').innerHTML = ''; $('spHistory').innerHTML = ''; $('spNotes').innerHTML = ''; $('spAudit').innerHTML = '';
  $('spText').value = ''; $('spCategory').value = ''; $('spNoteSave').textContent = 'Add note'; $('spCancelEdit').hidden = true;
  state.timeline = { items: [], page: 1, category: 'all', range: '30d', total: 0, pages: 1, hasMore: false, counts: {} };
  if ($('spTimeline')) $('spTimeline').innerHTML = '';
  if ($('spTimelineMore')) $('spTimelineMore').hidden = true;
}
function error(e) { $('spMessage').textContent = (e.status === 401 || e.status === 403) ? `${e.message} Sign in with Discord using an account that holds the Developer Role or a Management Role.` : e.message; }
async function directory(force = false) {
  if (state.loading || (state.loaded && !force)) return;
  state.loading = true; const gen = state.generation;
  try {
    const data = await request('/api/staff-profiles' + query());
    if (gen !== state.generation) return;
    state.guild = data.guildId;
    $('spDirectory').innerHTML = data.staff.length ? data.staff.map(s => `<button class="btn btn-ghost btn-sm" type="button" data-open-profile="${esc(s.id)}">${esc(s.username || 'No data')} · ${esc(s.id)}</button>`).join(' ') : '<p class="field-hint">No recorded staff participants in this server.</p>';
    $('spMessage').textContent = `Server ${data.guildId}. Select a staff member.`; state.loaded = true;
  } catch (e) { if (gen === state.generation) { wipe(); error(e); } }
  finally { state.loading = false; }
}
function renderProfile(p, timezone) {
  const date = value => value ? esc(O().fmtDateTime(value, timezone)) : 'No data';
  const value = v => v == null ? 'No data' : esc(O().fmtNumber(v));
  const duration = v => v == null ? 'No data' : esc(O().fmtDuration(v));
  const roles = p.currentStaffRoles == null ? 'No data' : (p.currentStaffRoles.length ? p.currentStaffRoles.map(r => esc(r.name)).join(', ') : 'No matching staff roles recorded in Discord');
  $('spOverview').innerHTML = `<div class="staff-drawer-head">${O().avatarHtml(p.avatar, p.username || 'No data', 64)}<div><div class="staff-drawer-name">${esc(p.username || 'No data')}</div><div class="staff-id">${esc(p.id)}</div></div></div><div class="detail-grid"><div class="info-item"><div class="info-label">Current staff roles</div><div class="info-value">${roles}</div></div><div class="info-item"><div class="info-label">Earliest recorded timestamp</div><div class="info-value">${date(p.firstRecordedAt)}</div></div><div class="info-item"><div class="info-label">Last individually recorded activity</div><div class="info-value">${date(p.lastActivityAt)}</div></div></div><p class="field-hint">Only timestamps attributable to this person are shown; older participation may have no timestamp.</p>`;
  const cells = [['Participated', value(p.participated)], ['Handled', value(p.handled)], ['Closed', value(p.closed)], ['Solo', value(p.solo)], ['Ticket messages', value(p.messages)], ['Avg first response', duration(p.avgFirstResponseMs)], ['Avg handling time', duration(p.avgHandlingMs)]];
  $('spStats').innerHTML = `<div class="detail-grid">${cells.map(([label, val]) => `<div class="info-item"><div class="info-label">${esc(label)}</div><div class="info-value">${val}</div></div>`).join('')}</div><p class="field-hint">Recorded participation = recorded staff IDs or staff-message authors. Handled = participation, first response or closure; closed = recorded closer. Solo uses recorded participants only. Average handling is ticket opening-to-close for tickets this person closed, not personal work time. Historical tracking gaps can make counts incomplete; existing ticket tracking may include a ticket closer in staff IDs even when their staff status was not recorded.</p>`;
  $('spHistory').innerHTML = p.history.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Ticket creation month (${esc(timezone)})</th><th>Participated</th><th>Handled</th><th>Closed</th></tr></thead><tbody>${p.history.map(x => `<tr><td>${esc(x.month)}</td><td>${value(x.participated)}</td><td>${value(x.handled)}</td><td>${value(x.closed)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="field-hint">No data</p>';
  $('spDetail').hidden = false;
}
function renderNotes(data) {
  state.notes = data.notes;
  const date = v => esc(O().fmtDateTime(v));
  $('spNotes').innerHTML = data.notes.length ? data.notes.map(n => `<div class="info-item" style="margin-top:18px"><div><strong>${esc(n.category || 'Note')}</strong> <span class="field-hint">Created by ${esc(n.createdBy.username)} · ${date(n.createdAt)}; updated by ${esc(n.updatedBy.username)} · ${date(n.updatedAt)}</span></div><p style="white-space:pre-wrap">${esc(n.text)}</p><button class="btn btn-ghost btn-sm" type="button" data-note-edit="${esc(n.id)}">Edit</button> <button class="btn btn-ghost btn-sm" type="button" data-note-delete="${esc(n.id)}">Delete</button>${n.history.length ? `<details><summary>Previous versions (${n.history.length})</summary>${n.history.slice().reverse().map(h => `<div><p class="field-hint">${esc(h.updatedBy.username)} · ${date(h.updatedAt)} · ${esc(h.category || 'Note')}</p><p style="white-space:pre-wrap">${esc(h.text)}</p></div>`).join('')}</details>` : ''}</div>`).join('') : '<p class="field-hint">No management notes.</p>';
  $('spAudit').innerHTML = data.audit.length ? data.audit.map(e => `<div class="activity-item"><div class="activity-main"><div class="activity-action">${esc(e.actor.username)} ${esc(({ create: 'created', edit: 'edited', delete: 'deleted' })[e.action] || e.action)} a note</div><div class="activity-meta">${date(e.at)} · ${esc(e.noteId)}</div></div></div>`).join('') : '<p class="field-hint">No management actions recorded.</p>';
}
const TIMELINE_ICONS = {
  tickets: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.4a2.4 2.4 0 0 0 0 5.2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.4a2.4 2.4 0 0 0 0-5.2V7Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  afk: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M20.5 12.5A8.5 8.5 0 1 1 11.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M12 8v4l2.5 1.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  applications: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M7 3.5h7l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20V5A1.5 1.5 0 0 1 7.5 3.5Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M14 3.5V8h4.5" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  management: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="1.6"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
};
const TIMELINE_LABELS = { tickets: 'Tickets', afk: 'AFK', applications: 'Applications', management: 'Management' };

function timelineRelated(item) {
  if (item.ticketId) {
    const label = item.ticketNumber != null ? `Ticket #${item.ticketNumber}` : 'Ticket';
    return `<button class="timeline-related" type="button" data-timeline-ticket="${esc(item.ticketId)}">${esc(label)}</button>`;
  }
  if (item.applicationId) {
    return `<button class="timeline-related" type="button" data-timeline-application="${esc(item.applicationId)}">Application</button>`;
  }
  return '';
}

function timelineItem(item) {
  return `<div class="timeline-item">
    <span class="timeline-icon cat-${esc(item.category)}">${TIMELINE_ICONS[item.category] || ''}</span>
    <div class="timeline-body">
      <div class="timeline-title">${esc(item.title)} ${timelineRelated(item)}</div>
      ${item.description ? `<div class="timeline-desc">${esc(item.description)}</div>` : ''}
      <div class="timeline-meta">${esc(O().fmtDateTime(item.at, state.timezone))} · ${esc(TIMELINE_LABELS[item.category] || item.category)}</div>
    </div>
  </div>`;
}

function renderTimeline() {
  const host = $('spTimeline');
  const more = $('spTimelineMore');
  if (!host) return;
  if (!state.timeline.items.length) {
    host.innerHTML = `<p class="field-hint" style="margin:0">${esc('No recorded activity in this range.')}</p>`;
  } else {
    host.innerHTML = state.timeline.items.map(timelineItem).join('');
  }
  const counts = state.timeline.counts || {};
  document.querySelectorAll('[data-cat-count]').forEach(span => {
    const value = counts[span.dataset.catCount];
    span.textContent = Number.isFinite(value) ? String(value) : '';
  });
  if (more) {
    more.hidden = !state.timeline.hasMore;
    more.textContent = `Load more (${state.timeline.total - state.timeline.items.length} remaining)`;
  }
}

async function loadTimeline(reset) {
  if (!state.id) return;
  const host = $('spTimeline');
  if (reset) {
    state.timeline.page = 1;
    state.timeline.items = [];
    if (host) host.innerHTML = '<div class="skeleton skeleton-block"></div>';
  }
  const page = reset ? 1 : state.timeline.page + 1;
  const params = new URLSearchParams({ category: state.timeline.category, range: state.timeline.range, page: String(page), pageSize: '25' });
  const id = state.id, gen = state.generation;
  try {
    const data = await request(`/api/staff-profiles/${encodeURIComponent(id)}/timeline?${params.toString()}`);
    if (gen !== state.generation || id !== state.id) return;
    state.timeline.page = data.page;
    state.timeline.total = data.total;
    state.timeline.pages = data.pages;
    state.timeline.hasMore = Boolean(data.hasMore);
    state.timeline.counts = data.counts || {};
    state.timeline.items = reset ? data.items : state.timeline.items.concat(data.items);
    renderTimeline();
  } catch (e) {
    if (gen !== state.generation) return;
    if (host) host.innerHTML = `<p class="field-hint" style="margin:0">${esc(e.message)}</p>`;
  }
}

async function open(id) {
  state.id = id; state.generation++; const gen = state.generation;
  $('spDetail').hidden = true; $('spNotes').innerHTML = ''; $('spAudit').innerHTML = ''; state.editId = null; $('spText').value = ''; $('spCategory').value = ''; $('spNoteSave').textContent = 'Add note'; $('spCancelEdit').hidden = true;
  try {
    const base = `/api/staff-profiles/${encodeURIComponent(id)}`;
    const [profile, notes] = await Promise.all([request(base + query()), request(base + '/notes' + query())]);
    if (gen !== state.generation) return;
    state.timezone = profile.timezone || 'UTC';
    renderProfile(profile.profile, profile.timezone); renderNotes(notes); state.timeline = { ...state.timeline, items: [], page: 1, total: 0, hasMore: false }; renderTimeline(); loadTimeline(true); $('spMessage').textContent = `Server ${profile.guildId}. Showing profile ${id}.`;
  } catch (e) { if (gen === state.generation) error(e); }
}
function resetEdit() { state.editId = null; $('spText').value = ''; $('spCategory').value = ''; $('spNoteSave').textContent = 'Add note'; $('spCancelEdit').hidden = true; }
async function save(e) {
  e.preventDefault(); const button = $('spNoteSave'); button.disabled = true; const id = state.id, gen = state.generation;
  const path = `/api/staff-profiles/${encodeURIComponent(id)}/notes` + (state.editId ? `/${encodeURIComponent(state.editId)}` : '');
  try {
    await request(path, { method: state.editId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ guildId: state.guild, text: $('spText').value, category: $('spCategory').value }) });
    if (gen !== state.generation) return; resetEdit(); await open(id); O().toast('Management note saved.', 'success');
  } catch (err) { error(err); } finally { button.disabled = false; }
}
async function remove(id) {
  if (!confirm('Delete this note and its version history?')) return;
  const staffId = state.id, gen = state.generation;
  try {
    await request(`/api/staff-profiles/${encodeURIComponent(staffId)}/notes/${encodeURIComponent(id)}` + query(), { method: 'DELETE' });
    if (gen !== state.generation) return; resetEdit(); await open(staffId); O().toast('Management note deleted.', 'success');
  } catch (err) { error(err); }
}
document.addEventListener('DOMContentLoaded', () => {
  $('spLoad').addEventListener('click', async () => { wipe(); state.guild = $('spGuild').value.trim(); state.id = null; await directory(true); });
  $('spDirectory').addEventListener('click', e => { const btn = e.target.closest('[data-open-profile]'); if (btn) open(btn.dataset.openProfile); });
  $('spNoteForm').addEventListener('submit', save); $('spCancelEdit').addEventListener('click', resetEdit);
  $('spNotes').addEventListener('click', e => {
    const edit = e.target.closest('[data-note-edit]'), del = e.target.closest('[data-note-delete]');
    if (edit) { const note = state.notes.find(n => n.id === edit.dataset.noteEdit); if (note) { state.editId = note.id; $('spText').value = note.text; $('spCategory').value = note.category || ''; $('spNoteSave').textContent = 'Save edit'; $('spCancelEdit').hidden = false; $('spText').focus(); } }
    if (del) remove(del.dataset.noteDelete);
  });
  const categories = $('spTimelineCategories');
  if (categories) categories.addEventListener('click', event => {
    const button = event.target.closest('[data-sp-cat]');
    if (!button) return;
    state.timeline.category = button.dataset.spCat;
    categories.querySelectorAll('[data-sp-cat]').forEach(b => { b.classList.toggle('active', b === button); b.setAttribute('aria-pressed', String(b === button)); });
    loadTimeline(true);
  });
  const ranges = $('spTimelineRange');
  if (ranges) ranges.addEventListener('click', event => {
    const button = event.target.closest('[data-sp-range]');
    if (!button) return;
    state.timeline.range = button.dataset.spRange;
    ranges.querySelectorAll('[data-sp-range]').forEach(b => { b.classList.toggle('active', b === button); b.setAttribute('aria-pressed', String(b === button)); });
    loadTimeline(true);
  });
  const more = $('spTimelineMore');
  if (more) more.addEventListener('click', () => loadTimeline(false));
  const timeline = $('spTimeline');
  if (timeline) timeline.addEventListener('click', event => {
    const ticket = event.target.closest('[data-timeline-ticket]');
    if (ticket) {
      if (typeof window.openTicketById === 'function') window.openTicketById(ticket.dataset.timelineTicket);
      else if (O().showPage) O().showPage('history');
      return;
    }
    const application = event.target.closest('[data-timeline-application]');
    if (application) {
      if (typeof window.openSubmissionById === 'function') window.openSubmissionById(application.dataset.timelineApplication);
      else if (O().showPage) O().showPage('submissions');
    }
  });
  document.addEventListener('management-session-changed', e => { if (!e.detail.signedIn) { wipe(); $('spMessage').textContent = 'Sign in with Discord using an account that holds the Developer Role or a Management Role.'; } });
});
window.openStaffProfile = (id, guildId) => {
  if (guildId && state.guild !== guildId) { state.guild = guildId; $('spGuild').value = guildId; state.loaded = false; }
  state.id = id; state.generation++; $('spDetail').hidden = true;
  document.querySelector('[data-nav="staff-profiles"]').click();
};
window.renderStaffProfiles = async () => {
  try {
    await request('/api/management-auth/session');
    await directory();
    if (state.id && $('spDetail').hidden && state.loaded) await open(state.id);
  } catch (e) { wipe(); error(e); }
};
})();
