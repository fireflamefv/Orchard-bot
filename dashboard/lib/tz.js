'use strict';
/** dashboard/lib/tz.js — timezone-aware date helpers (UTC storage, tz-aware buckets). */

function assertTimeZone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date()); return true; } catch { return false; }
}
function partsInTz(date, timeZone) {
  const dtf = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const out = {};
  for (const p of dtf.formatToParts(date)) if (p.type !== 'literal') out[p.type] = Number.parseInt(p.value, 10);
  if (out.hour === 24) out.hour = 0;
  return out;
}
function tzOffsetMs(date, timeZone) {
  const p = partsInTz(date, timeZone);
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUTC - Math.floor(date.getTime() / 1000) * 1000;
}
function midnightUtc(y, m, d, timeZone) {
  let guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  for (let i = 0; i < 3; i++) {
    const offset = tzOffsetMs(new Date(guess), timeZone);
    const next = Date.UTC(y, m - 1, d, 0, 0, 0) - offset;
    if (next === guess) break;
    guess = next;
  }
  return guess;
}
function startOfTodayUtc(timeZone, now = new Date()) {
  const p = partsInTz(now, timeZone);
  return midnightUtc(p.year, p.month, p.day, timeZone);
}
const pad = n => String(n).padStart(2, '0');
function dayKey(date, timeZone) { const p = partsInTz(date, timeZone); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; }
function monthKey(date, timeZone) { const p = partsInTz(date, timeZone); return `${p.year}-${pad(p.month)}`; }
function hourKey(date, timeZone) { const p = partsInTz(date, timeZone); return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:00`; }
function isoWeekKey(date, timeZone) {
  const p = partsInTz(date, timeZone);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${pad(weekNo)}`;
}
module.exports = { assertTimeZone, partsInTz, midnightUtc, startOfTodayUtc, dayKey, monthKey, hourKey, isoWeekKey };
