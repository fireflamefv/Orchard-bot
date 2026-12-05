'use strict';
// Private note contents and their audit metadata are committed together in one atomic write.
// Never fall back to an old backup automatically: that could resurrect a deleted note.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DATA_DIR } = require('./paths');
const { getStore } = require('./safe-json');
const FILE = path.join(DATA_DIR, 'management-notes.json');
const ID = /^\d{5,25}$/;
const GUILD = /^[a-zA-Z0-9-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const initial = () => ({ version: 1, guilds: {} });
const fail = (message, statusCode = 422) => Object.assign(new Error(message), { statusCode });
function checkIds(guild, staff) {
  if (typeof guild !== 'string' || !GUILD.test(guild) || guild === 'constructor') throw fail('Invalid server ID.');
  if (typeof staff !== 'string' || !ID.test(staff)) throw fail('Invalid staff ID.');
}
function validActor(a) { return a && typeof a.id === 'string' && (UUID.test(a.id) || ID.test(a.id)) && typeof a.username === 'string' && a.username.length > 0 && a.username.length <= 100 && !/[\u0000-\u001f\u007f]/.test(a.username); }
function validTime(t) { return typeof t === 'string' && Number.isFinite(Date.parse(t)); }
function validCategory(c) { return typeof c === 'string' && c.length <= 40; }
function validHistory(h) { return h && typeof h.text === 'string' && h.text.length > 0 && h.text.length <= 2000 && validCategory(h.category) && validTime(h.updatedAt) && validActor(h.updatedBy); }
function checkDoc(doc) {
  if (!doc || doc.version !== 1 || !doc.guilds || typeof doc.guilds !== 'object' || Array.isArray(doc.guilds)) throw new Error('Invalid notes storage');
  for (const [guild, value] of Object.entries(doc.guilds)) {
    if (!GUILD.test(guild) || guild === 'constructor' || !value || !Array.isArray(value.notes) || !Array.isArray(value.audit)) throw new Error('Invalid notes storage');
    const ids = new Set();
    for (const n of value.notes) {
      if (!n || !UUID.test(n.id) || ids.has(n.id) || !ID.test(n.staffId) || typeof n.text !== 'string' || !n.text || n.text.length > 2000 || !validCategory(n.category) || !Array.isArray(n.history) || n.history.length > 100 || !n.history.every(validHistory) || !validActor(n.createdBy) || !validActor(n.updatedBy) || !validTime(n.createdAt) || !validTime(n.updatedAt)) throw new Error('Invalid notes storage');
      ids.add(n.id);
    }
    for (const a of value.audit) if (!a || !UUID.test(a.id) || !UUID.test(a.noteId) || !ID.test(a.staffId) || !['create', 'edit', 'delete'].includes(a.action) || !validActor(a.actor) || !validTime(a.at)) throw new Error('Invalid notes storage');
  }
}

function fileStore() {
  if (!fs.existsSync(FILE) && fs.existsSync(FILE + '.bak')) throw new Error('Notes storage is missing; operator recovery required');
  if (fs.existsSync(FILE)) {
    try { checkDoc(JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { throw new Error('Notes storage is unreadable or invalid; operator recovery required'); }
    fs.chmodSync(FILE, 0o600);
    if (fs.existsSync(FILE + '.bak')) fs.chmodSync(FILE + '.bak', 0o600);
  }
  return getStore(FILE, initial(), { mode: 0o600 });
}
function getDocument() {
  const s = fileStore();
  try { const doc = JSON.parse(fs.readFileSync(s.filePath, 'utf8')); checkDoc(doc); return doc; }
  catch { throw new Error('Notes storage is unreadable or invalid; operator recovery required'); }
}
function noteText(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000) throw fail('Note text is required and must be at most 2,000 characters.');
  return value.trim();
}
function categoryValue(value) {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || value.trim().length > 40) throw fail('Category must be text of at most 40 characters.');
  return value.trim();
}
function actorValue(actor) { const value = { id: actor.id, username: actor.username }; if (!validActor(value)) throw fail('Invalid management identity.', 401); return value; }
function guildData(doc, guild) { return doc.guilds[guild] || { notes: [], audit: [] }; }
function list(guild, staff) { checkIds(guild, staff); return guildData(getDocument(), guild).notes.filter(n => n.staffId === staff); }
function auditList(guild, staff) { checkIds(guild, staff); return guildData(getDocument(), guild).audit.filter(e => e.staffId === staff).slice().reverse(); }
async function mutate(guild, staff, action, noteId, input, actor) {
  checkIds(guild, staff);
  if (!actor || !actor.id || !actor.username) throw fail('Management identity required.', 401);
  if (!['create', 'edit', 'delete'].includes(action) || (action !== 'create' && !UUID.test(noteId || ''))) throw fail('Invalid note action or ID.');
  const text = action === 'delete' ? null : noteText(input && input.text);
  const category = action === 'delete' ? null : categoryValue(input && input.category);
  const s = fileStore(); let result;
  await s.update(doc => {
    checkDoc(doc); const group = guildData(doc, guild), now = new Date().toISOString(), by = actorValue(actor);
    if (action === 'create') {
      if (group.notes.filter(n => n.staffId === staff).length >= 200) throw fail('At most 200 notes per staff member.');
      result = { id: crypto.randomUUID(), staffId: staff, text, category, createdAt: now, createdBy: by, updatedAt: now, updatedBy: by, history: [] };
      group.notes.push(result);
    } else {
      const index = group.notes.findIndex(n => n.staffId === staff && n.id === noteId);
      if (index < 0) throw fail('Note not found.', 404);
      if (action === 'delete') { result = group.notes[index]; group.notes.splice(index, 1); }
      else {
        result = group.notes[index];
        if (result.history.length >= 100) throw fail('This note has reached its edit history limit; create another note.');
        result.history.push({ text: result.text, category: result.category, updatedAt: result.updatedAt, updatedBy: result.updatedBy });
        Object.assign(result, { text, category, updatedAt: now, updatedBy: by });
      }
    }
    group.audit.push({ id: crypto.randomUUID(), action, staffId: staff, noteId: result.id, actor: by, at: now });
    doc.guilds[guild] = group; return doc;
  }, { strict: true });
  return action === 'delete' ? null : result;
}
module.exports = { list, auditList, mutate };
