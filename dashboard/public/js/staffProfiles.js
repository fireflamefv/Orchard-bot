(function () {
'use strict';
const $ = id => document.getElementById(id);
const O = () => window.Orchard;
const esc = x => O().escapeHtml(x);
const state = { guild: '', id: null, loaded: false, loading: false, notes: [], editId: null, generation: 0 };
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
async function open(id) {
  state.id = id; state.generation++; const gen = state.generation;
  $('spDetail').hidden = true; $('spNotes').innerHTML = ''; $('spAudit').innerHTML = ''; state.editId = null; $('spText').value = ''; $('spCategory').value = ''; $('spNoteSave').textContent = 'Add note'; $('spCancelEdit').hidden = true;
  try {
    const base = `/api/staff-profiles/${encodeURIComponent(id)}`;
    const [profile, notes] = await Promise.all([request(base + query()), request(base + '/notes' + query())]);
    if (gen !== state.generation) return;
    renderProfile(profile.profile, profile.timezone); renderNotes(notes); $('spMessage').textContent = `Server ${profile.guildId}. Showing profile ${id}.`;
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
