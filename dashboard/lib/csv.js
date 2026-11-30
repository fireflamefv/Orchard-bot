'use strict';
/** dashboard/lib/csv.js — CSV serialisation with formula-injection protection. */
function escapeCell(value) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
function toCsv(rows, headers) {
  const lines = [headers.map(h => escapeCell(h.label)).join(',')];
  for (const row of rows) lines.push(headers.map(h => escapeCell(row[h.key])).join(','));
  return lines.join('\r\n') + '\r\n';
}
function stamp() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
module.exports = { toCsv, stamp, escapeCell };
