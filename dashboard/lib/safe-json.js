'use strict';
/**
 * dashboard/lib/safe-json.js — atomic JSON persistence for NEW dashboard-owned data files
 * (ticket-activity.json, dashboard-settings.json). tickets.json is owned by src/store.js.
 *
 *  - Atomic writes: temp file + rename, with a .bak of the previous good state.
 *  - Serialised writes: per-file promise queue; concurrent writers cannot corrupt files.
 *  - Defensive reads: corrupt main file falls back to .bak; otherwise quarantines and returns defaults.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const stores = new Map();

class JsonStore {
  constructor(filePath, defaultValue, { mode } = {}) {
    this.filePath = filePath;
    this.defaultValue = defaultValue;
    this.fileMode = mode == null ? 0o666 : mode;
    this.restrictMode = mode != null;
    this.queue = Promise.resolve();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (!fs.existsSync(filePath)) this._writeNow(this._serialize(this.defaultValue));
  }

  _serialize(v) { return JSON.stringify(v, null, 2); }

  _writeNow(contents) {
    const dir = path.dirname(this.filePath);
    const tmp = path.join(dir, `.${path.basename(this.filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
    try { if (fs.existsSync(this.filePath)) { fs.copyFileSync(this.filePath, this.filePath + '.bak'); if (this.restrictMode) fs.chmodSync(this.filePath + '.bak', this.fileMode); } } catch { /* ok */ }
    try {
      const fd = fs.openSync(tmp, 'w', this.fileMode);
      try { fs.writeSync(fd, contents); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, this.filePath);
    } finally {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ok */ }
    }
  }

  readSync() {
    try {
      return JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    } catch (err) {
      const bak = this.filePath + '.bak';
      try {
        const parsed = JSON.parse(fs.readFileSync(bak, 'utf8'));
        console.warn(`[safe-json] ${path.basename(this.filePath)} corrupt (${err.message}); restored .bak`);
        return parsed;
      } catch {
        const quarantine = this.filePath + '.corrupt-' + Date.now();
        try { fs.renameSync(this.filePath, quarantine); } catch { /* ok */ }
        console.error(`[safe-json] ${path.basename(this.filePath)} unreadable; quarantined; using defaults`);
        this._writeNow(this._serialize(this.defaultValue));
        return JSON.parse(this._serialize(this.defaultValue));
      }
    }
  }

  writeSync(value) { this._writeNow(this._serialize(value)); }

  update(mutator, { strict = false } = {}) {
    const run = this.queue.then(() => {
      // Security-sensitive stores can fail closed rather than restoring an older backup.
      const current = strict ? JSON.parse(fs.readFileSync(this.filePath, 'utf8')) : this.readSync();
      const next = mutator(current);
      const value = next === undefined ? current : next;
      this._writeNow(this._serialize(value));
      return value;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

function getStore(filePath, defaultValue, options) {
  const key = path.resolve(filePath);
  if (!stores.has(key)) stores.set(key, new JsonStore(key, defaultValue, options));
  return stores.get(key);
}

module.exports = { getStore, JsonStore };
