'use strict';
/** src/blacklist.js — shared, pure helpers for the blacklist checks.
 *  No Discord imports — everything here is unit-testable with plain objects. */

/** Normalise text for comparison: lowercase + collapse every whitespace run to one space, trimmed. */
function normalizeText(value) {
  return String(value == null ? '' : value).toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Normalise a stored phrase the same way. Returns '' when the phrase is unusable. */
function normalizePhrase(value) {
  return normalizeText(value).slice(0, 100);
}

/** Sanitise a phrase list from config/user input: strings only, normalised, deduped, capped. */
function cleanPhraseList(input, { maxPhrases = 50 } = {}) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(input)) return out;
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const phrase = normalizePhrase(raw);
    if (!phrase || seen.has(phrase)) continue;
    seen.add(phrase);
    out.push(phrase);
    if (out.length >= maxPhrases) break;
  }
  return out;
}

/** Find the first blacklisted phrase present in `text` (case-insensitive, whitespace-insensitive).
 *  Matching is a contiguous substring of the normalised text — i.e. the COMPLETE phrase must appear;
 *  its individual words are never split apart. Returns the matched phrase, or null when clean. */
function findMatchingPhrase(text, phrases) {
  const haystack = normalizeText(text);
  if (!haystack) return null;
  for (const raw of Array.isArray(phrases) ? phrases : []) {
    const phrase = normalizePhrase(raw);
    if (!phrase) continue;
    if (haystack.includes(phrase)) return phrase;
  }
  return null;
}

/** Join the member's free-text answers (short/paragraph questions) into the "reason" text.
 *  `getValue(question)` reads one answer; anything unreadable becomes ''.
 *  Dropdowns/yes-no carry no reason text and are excluded on purpose. */
function joinFreeTextAnswers(type, getValue) {
  const parts = [];
  for (const q of (type && Array.isArray(type.questions) ? type.questions : [])) {
    if (!q || (q.inputType !== 'short' && q.inputType !== 'paragraph')) continue;
    let value = '';
    try { value = String(getValue(q) || ''); } catch { value = ''; }
    if (value.trim()) parts.push(value.trim());
  }
  return parts.join('\n');
}

/** True when a member holds a role id. Discord hands us either a role cache (GuildMember) or a raw
 *  array of ids (uncached interaction member) — handle both, never throw on missing roles. */
function memberHasRole(member, roleId) {
  const wanted = String(roleId || '').trim();
  if (!wanted || !member) return false;
  try {
    const roles = member.roles;
    if (!roles) return false;
    if (Array.isArray(roles)) return roles.includes(wanted);
    if (roles.cache && typeof roles.cache.has === 'function') return roles.cache.has(wanted);
    if (typeof roles.has === 'function') return roles.has(wanted);
  } catch { /* fall through */ }
  return false;
}

/** Count reason strings for the "Top ticket reasons" card.
 *  Keys are normalised (case/whitespace); the display value keeps the first-seen original casing.
 *  Returns [{ reason, count }] sorted by count desc, then phrase asc, capped at `limit`. */
function countReasons(reasonTexts, { limit = 10 } = {}) {
  const counts = new Map();
  for (const raw of reasonTexts || []) {
    // One ticket can contain several lines of free text — count each line as the reason unit.
    for (const line of String(raw || '').split('\n')) {
      const key = normalizeText(line);
      if (key.length < 4) continue; // ignore noise like "yes"
      const entry = counts.get(key) || { reason: String(line).trim().slice(0, 160), count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
    .slice(0, Math.max(0, limit));
}

module.exports = { normalizeText, normalizePhrase, cleanPhraseList, findMatchingPhrase, joinFreeTextAnswers, memberHasRole, countReasons };
