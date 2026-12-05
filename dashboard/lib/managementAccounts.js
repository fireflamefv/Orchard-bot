'use strict';
// Management identities are separate from the existing shared dashboard token.
// A damaged credential file fails closed: a backup is never silently restored,
// because doing so could resurrect a revoked account.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { DATA_DIR } = require('./paths');
const scrypt = promisify(crypto.scrypt);
const FILE = path.join(DATA_DIR, 'management-accounts.json');
const USERNAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,39}$/;
const ROLES = new Set(['manager', 'admin']);

function readAccounts() {
  let raw;
  try { raw = fs.readFileSync(FILE, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') { if (fs.existsSync(FILE + '.bak')) throw new Error('Management account storage is missing; operator recovery required'); return []; } throw e; }
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('Management account storage is unreadable'); }
  if (!data || data.version !== 1 || !Array.isArray(data.accounts) || data.accounts.some(a => !a || typeof a.id !== 'string' || !USERNAME.test(a.username) || !ROLES.has(a.role) || !/^[a-f0-9]{32}$/.test(a.salt) || !/^[a-f0-9]{128}$/.test(a.hash) || typeof a.disabled !== 'boolean' || !Number.isSafeInteger(a.revision))) throw new Error('Management account storage is invalid');
  return data.accounts;
}
function lock() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const name = FILE + '.lock';
  const fd = fs.openSync(name, 'wx', 0o600);
  return () => { fs.closeSync(fd); fs.unlinkSync(name); };
}
function writeAccounts(accounts) {
  const tmp = FILE + '.' + crypto.randomBytes(12).toString('hex') + '.tmp';
  try {
    // Restrict permissions even when a previous file predates this implementation.
    if (fs.existsSync(FILE)) { fs.copyFileSync(FILE, FILE + '.bak'); fs.chmodSync(FILE + '.bak', 0o600); }
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify({ version: 1, accounts }, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, FILE);
  } finally { try { fs.unlinkSync(tmp); } catch {} }
}
async function putAccount(username, password, role) {
  if (!USERNAME.test(username || '')) throw new Error('Username must be 3–40 letters, numbers, dots, underscores or hyphens');
  if (!ROLES.has(role)) throw new Error('Role must be manager or admin');
  if (typeof password !== 'string' || password.length < 16 || Buffer.byteLength(password) > 1024) throw new Error('Password must be at least 16 characters and at most 1024 bytes');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scrypt(password, Buffer.from(salt, 'hex'), 64)).toString('hex');
  const unlock = lock();
  try {
    const accounts = readAccounts();
    const existing = accounts.find(a => a.username.toLowerCase() === username.toLowerCase());
    if (existing) Object.assign(existing, { username, role, salt, hash, disabled: false, revision: existing.revision + 1 });
    else accounts.push({ id: crypto.randomUUID(), username, role, salt, hash, disabled: false, revision: 1 });
    writeAccounts(accounts);
  } finally { unlock(); }
}
function disableAccount(username) {
  const unlock = lock();
  try {
    const accounts = readAccounts();
    const account = accounts.find(a => a.username.toLowerCase() === String(username).toLowerCase());
    if (!account) throw new Error('Account not found');
    account.disabled = true; account.revision++;
    writeAccounts(accounts);
  } finally { unlock(); }
}
async function verify(username, password) {
  if (typeof username !== 'string' || username.length > 40 || typeof password !== 'string' || Buffer.byteLength(password) > 1024) return null;
  const account = readAccounts().find(a => a.username.toLowerCase() === username.toLowerCase());
  // Derive even for unknown users to reduce timing-based username enumeration.
  const salt = account ? Buffer.from(account.salt, 'hex') : Buffer.alloc(16);
  const hash = await scrypt(password, salt, 64);
  const expected = account ? Buffer.from(account.hash, 'hex') : Buffer.alloc(64);
  if (!crypto.timingSafeEqual(hash, expected) || !account || account.disabled) return null;
  return { id: account.id, username: account.username, role: account.role, revision: account.revision };
}
function lookup(id) {
  const a = readAccounts().find(item => item.id === id && !item.disabled);
  return a ? { id: a.id, username: a.username, role: a.role, revision: a.revision } : null;
}
module.exports = { readAccounts, putAccount, disableAccount, verify, lookup };
