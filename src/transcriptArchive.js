'use strict';
/**
 * src/transcriptArchive.js — persist HTML transcripts to data/transcripts/ so the
 * dashboard can offer them for download later. Names are sanitised; writes are atomic.
 */
const fs = require('fs');
const path = require('path');
const paths = require('../dashboard/lib/paths');

function sanitizeFileName(name) {
  const base = path.basename(String(name || 'transcript.html'));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned.toLowerCase().endsWith('.html') ? cleaned : cleaned + '.html';
}

/** Write html to data/transcripts/<fileName>. Returns { file, fullPath }. */
function archiveTranscript(fileName, html) {
  const dir = paths.transcriptsDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = sanitizeFileName(fileName);
  const fullPath = path.join(dir, file);
  const tmp = fullPath + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, html, 'utf8');
    fs.renameSync(tmp, fullPath);
  } finally {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ok */ }
  }
  return { file, fullPath };
}

module.exports = { archiveTranscript, sanitizeFileName };
