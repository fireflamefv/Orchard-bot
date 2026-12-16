'use strict';
/**
 * src/ticketPanels.js — data-driven ticket panel configuration (data/ticket-panels.json).
 *
 * Single ticket panel per guild. The legacy hardcoded ticket forms (previously in src/index.js)
 * migrate automatically into this file on first read — existing tickets, types, ids, channels
 * and transcripts are untouched.
 *
 * Panels are validated on every write. Bot reads this config at ticket-open time and when
 * rendering/editing the Discord panel message; the dashboard re-renders and edits the live
 * panel message after a successful save.
 */
const fs = require('fs/promises');
const path = require('path');
const {
  EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder,
  ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle, RadioGroupBuilder,
} = require('discord.js');

const dataDir = process.env.ORCHARD_DATA_DIR ? path.resolve(process.env.ORCHARD_DATA_DIR) : path.join(process.cwd(), 'data');
const PANELS_FILE = path.join(dataDir, 'ticket-panels.json');

const INPUT_TYPES = ['short', 'paragraph', 'dropdown', 'yesno'];
const MAX_TYPES = 25;            // String select menu option cap
const MAX_QUESTIONS = 5;         // Discord modal component cap
const MAX_DROPDOWN_OPTIONS = 25;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Legacy hardcoded configuration, copied verbatim as the migration default. */
const LEGACY_DEFAULT_PANEL = {
  title: 'Tiger Market Client Support',
  description: [
    '**🎫 Support Ticket**', '', '**Need help? Select the ticket type that best matches your request.**', '',
    '**💰 Billing Ticket**', 'For billing, purchases, payments, or other payment-related questions.', '',
    '**🚨 Report Ticket**', 'Use this to report:', '• Users claiming Tiger Market is malware', '• Unofficial YouTube videos promoting fake Tiger Market clients containing malware', '• Users asking to receive Tiger Market+, Booster Tiger Market, or other paid perks for free', '',
    '**❓ Miscellaneous Ticket**', "For questions or issues that don't fit into the other ticket categories.", '',
    '**🛠️ Support Ticket**', 'For general support, server help, or questions that require assistance.', '', '---', '',
    '### ⚠️ Before Opening a Ticket', '', '**Please choose the appropriate ticket type and TELL US WHY you are making the ticket.**', '',
    'Before opening a ticket, please check:', '<#1492282757059969035>', '<#1453587959298265262>', '',
    "**Please do not ask for a download if you cannot find the file in <#1453587959298265262>.**",
    "If the file isn't there, it means it is currently down for testing or updating.", '',
    '**Configs can be found in:**', '<#1512710879559553116>', '',
    'Please **do not open a ticket asking for configs** if they are already available there.', '',
    '**Please select the appropriate ticket type below to get started!**',
  ].join('\n'),
  color: '#F06D0F',
  imageUrl: '',
  footer: 'Please open only one ticket at a time.',
  footerIconUrl: '',
  types: [
    { id: 'support', label: 'Support Ticket', emoji: '🎫', description: 'General support or server help', modalTitle: 'Support Ticket', panelName: 'Support Panel', enabled: true, questions: [
      { id: 'details', label: 'What can we help you with?', inputType: 'paragraph', placeholder: 'Tell us what you need help with.', required: true, options: [] },
    ] },
    { id: 'report', label: 'Report Ticket', emoji: '🆘', description: 'Report a person or suspicious content', modalTitle: 'Report Ticket', panelName: 'Report Panel', enabled: true, questions: [
      { id: 'reported_username', label: "Username of the person you're reporting", inputType: 'short', placeholder: 'Username', required: true, options: [] },
      { id: 'reported_reason', label: 'What did they do?', inputType: 'paragraph', placeholder: 'Describe what happened.', required: true, options: [] },
    ] },
    { id: 'billing', label: 'Billing Ticket', emoji: '💵', description: 'Billing for Tiger Market Nitro and Tiger Market+', modalTitle: 'Billing Ticket', panelName: 'Billing Panel', enabled: true, questions: [
      { id: 'billing_issue', label: "What's your Billing issue?", inputType: 'paragraph', placeholder: 'Describe your billing issue.', required: true, options: [] },
    ] },
    { id: 'miscellaneous', label: 'Miscellaneous Ticket', emoji: '❓', description: "Questions that don't fit another category", modalTitle: 'Miscellaneous Ticket', panelName: 'Miscellaneous Panel', enabled: true, questions: [
      { id: 'details', label: 'What can we help you with?', inputType: 'paragraph', placeholder: 'Tell us what you need help with.', required: true, options: [] },
    ] },
    { id: 'bug_report', label: 'Bug Report', emoji: '🐛', description: 'Report a Tiger Market bug with proof', modalTitle: 'Bug Report', panelName: 'Bug Report Panel', enabled: true, questions: [
      { id: 'bug_details', label: 'Describe the bug and provide proof', inputType: 'paragraph', placeholder: 'Include your Tiger Market version, steps to reproduce, and proof.', required: true, options: [] },
    ] },
  ],
};

const DEFAULT_FOOTER = 'Please open only one ticket at a time.';

const clone = value => JSON.parse(JSON.stringify(value));
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asString = value => (typeof value === 'string' ? value : value == null ? '' : String(value));
const trim = value => asString(value).trim();

/** Build a fresh default panel (description prefers the legacy per-guild panel text when set). */
function defaultPanel(legacyDescription) {
  const panel = clone(LEGACY_DEFAULT_PANEL);
  if (trim(legacyDescription)) panel.description = trim(legacyDescription);
  return panel;
}

function validateQuestion(q, index, errors) {
  if (!isPlainObject(q)) { errors.push(`Question ${index + 1}: must be an object.`); return null; }
  const id = trim(q.id);
  const label = trim(q.label);
  const inputType = trim(q.inputType);
  const placeholder = trim(q.placeholder);
  const required = q.required !== false;
  if (!ID_RE.test(id)) errors.push(`Question ${index + 1}: invalid id "${id || '(empty)'}" — use lowercase letters, digits, _ or -, starting with a letter or digit.`);
  if (!label || label.length > 45) errors.push(`Question ${index + 1} ("${id || '?'}"): label is required and must be 45 characters or fewer (Discord modal limit).`);
  if (!INPUT_TYPES.includes(inputType)) errors.push(`Question "${label || id || index + 1}": answer type must be one of ${INPUT_TYPES.join(', ')}.`);
  if (placeholder.length > 100) errors.push(`Question "${label || id}": placeholder must be 100 characters or fewer.`);
  let options = [];
  if (inputType === 'dropdown') {
    const rawOptions = Array.isArray(q.options) ? q.options : [];
    options = rawOptions.map((o, i) => ({ label: trim(isPlainObject(o) ? o.label : o) })).filter(o => o.label);
    if (options.length < 1) errors.push(`Question "${label || id}": a dropdown question needs at least 1 option.`);
    if (options.length > MAX_DROPDOWN_OPTIONS) errors.push(`Question "${label || id}": a dropdown question can have at most ${MAX_DROPDOWN_OPTIONS} options.`);
    for (const o of options) {
      if (o.label.length > 100) errors.push(`Question "${label || id}": dropdown option labels must be 100 characters or fewer.`);
    }
    const seen = new Set();
    for (const o of options) {
      const key = o.label.toLowerCase();
      if (seen.has(key)) errors.push(`Question "${label || id}": duplicate dropdown option "${o.label}".`);
      seen.add(key);
    }
  }
  return { id, label, inputType, placeholder: (inputType === 'short' || inputType === 'paragraph' || inputType === 'dropdown') ? placeholder : '', required, options: inputType === 'dropdown' ? options : [] };
}

function validateType(t, index, errors) {
  if (!isPlainObject(t)) { errors.push(`Ticket option ${index + 1}: must be an object.`); return null; }
  const id = trim(t.id);
  const label = trim(t.label);
  const emoji = trim(t.emoji) || '🎫';
  const description = trim(t.description);
  const modalTitle = trim(t.modalTitle) || label;
  const panelName = trim(t.panelName) || label;
  const enabled = t.enabled !== false;
  if (!ID_RE.test(id)) errors.push(`Ticket option ${index + 1}: invalid id "${id || '(empty)'}" — lowercase letters, digits, _ or -, max 32 chars.`);
  if (!label || label.length > 100) errors.push(`Ticket option "${id || index + 1}": label is required and must be 100 characters or fewer.`);
  if (emoji.length > 64) errors.push(`Ticket option "${label || id}": emoji must be 64 characters or fewer.`);
  if (!description || description.length > 100) errors.push(`Ticket option "${label || id}": dropdown description is required and must be 100 characters or fewer.`);
  if (modalTitle.length > 45) errors.push(`Ticket option "${label || id}": modal title must be 45 characters or fewer (Discord modal limit).`);
  if (panelName.length > 100) errors.push(`Ticket option "${label || id}": panel name must be 100 characters or fewer.`);
  const categoryId = trim(t.categoryId);
  if (categoryId && !/^\d{5,25}$/.test(categoryId)) errors.push(`Ticket option "${label || id}": category channel ID must be a Discord channel id (5–25 digits) or empty.`);
  const rawQuestions = Array.isArray(t.questions) ? t.questions : [];
  if (rawQuestions.length < 1) errors.push(`Ticket option "${label || id}": add at least 1 question.`);
  if (rawQuestions.length > MAX_QUESTIONS) errors.push(`Ticket option "${label || id}": at most ${MAX_QUESTIONS} questions (Discord modal limit).`);
  const seen = new Set();
  const questions = [];
  for (let i = 0; i < rawQuestions.length; i++) {
    const q = validateQuestion(rawQuestions[i], i, errors);
    if (!q) continue;
    if (seen.has(q.id)) errors.push(`Ticket option "${label || id}": duplicate question id "${q.id}".`);
    seen.add(q.id);
    questions.push(q);
  }
  return { id, label, emoji, description, modalTitle, panelName, enabled, categoryId, questions };
}

/**
 * Validate a full panel candidate. Returns { ok, errors, value } — value is the sanitised,
 * persistable panel when ok is true. Never throws.
 */
function validatePanel(input) {
  const errors = [];
  if (!isPlainObject(input)) return { ok: false, errors: ['Panel must be an object.'], value: null };
  const title = trim(input.title);
  const description = trim(input.description);
  const color = trim(input.color);
  const imageUrl = trim(input.imageUrl);
  const footer = trim(input.footer);
  const footerIconUrl = trim(input.footerIconUrl);
  if (!title || title.length > 256) errors.push('Panel title is required and must be 256 characters or fewer.');
  if (!description || description.length > 4096) errors.push('Panel description is required and must be 4096 characters or fewer (Discord embed limit).');
  if (!COLOR_RE.test(color)) errors.push('Panel colour must be a hex value like #F06D0F.');
  if (imageUrl) {
    if (imageUrl.length > 512) errors.push('Image URL must be 512 characters or fewer.');
    else { try { const u = new URL(imageUrl); if (!/^https?:$/.test(u.protocol)) errors.push('Image URL must start with http:// or https://.'); } catch { errors.push('Image URL is not a valid URL.'); } }
  }
  if (footer.length > 2048) errors.push('Footer text must be 2048 characters or fewer.');
  if (footerIconUrl) {
    if (footerIconUrl.length > 512) errors.push('Footer icon URL must be 512 characters or fewer.');
    else { try { const u = new URL(footerIconUrl); if (!/^https?:$/.test(u.protocol)) errors.push('Footer icon URL must start with http:// or https://.'); } catch { errors.push('Footer icon URL is not a valid URL.'); } }
  }
  const rawTypes = Array.isArray(input.types) ? input.types : [];
  if (rawTypes.length < 1) errors.push('Add at least 1 ticket option.');
  if (rawTypes.length > MAX_TYPES) errors.push(`At most ${MAX_TYPES} ticket options (Discord select menu limit).`);
  const seen = new Set();
  const types = [];
  for (let i = 0; i < rawTypes.length; i++) {
    const t = validateType(rawTypes[i], i, errors);
    if (!t) continue;
    if (seen.has(t.id)) errors.push(`Duplicate ticket option id "${t.id}".`);
    seen.add(t.id);
    types.push(t);
  }
  if (!types.some(t => t.enabled)) errors.push('At least 1 ticket option must be enabled.');
  if (errors.length) return { ok: false, errors, value: null };
  return { ok: true, errors: [], value: { title, description, color, imageUrl, footer: footer || DEFAULT_FOOTER, footerIconUrl, types } };
}

const cache = new Map(); // guildId -> { at, panel }
const CACHE_TTL_MS = 5000;
function invalidatePanelCache(guildId) { if (guildId) cache.delete(guildId); else cache.clear(); }

async function readPanelsFile() {
  try {
    const raw = JSON.parse(await fs.readFile(PANELS_FILE, 'utf8'));
    return isPlainObject(raw) && isPlainObject(raw.guilds) ? raw : { version: 1, guilds: {} };
  } catch (err) {
    if (err.code === 'ENOENT') return { version: 1, guilds: {} };
    const backup = PANELS_FILE + '.bak';
    try {
      const raw = JSON.parse(await fs.readFile(backup, 'utf8'));
      console.error(`[ticketPanels] ${path.basename(PANELS_FILE)} was corrupt; restored from .bak`);
      return isPlainObject(raw) && isPlainObject(raw.guilds) ? raw : { version: 1, guilds: {} };
    } catch {
      console.error(`[ticketPanels] ${path.basename(PANELS_FILE)} unreadable (${err.message}); starting from defaults`);
      return { version: 1, guilds: {} };
    }
  }
}

async function writePanelsFile(doc) {
  const tmp = `${PANELS_FILE}.${process.pid}.${Date.now()}.tmp`;
  try { await fs.copyFile(PANELS_FILE, PANELS_FILE + '.bak'); } catch { /* no existing file yet */ }
  await fs.mkdir(path.dirname(PANELS_FILE), { recursive: true });
  await fs.writeFile(tmp, JSON.stringify(doc, null, 2));
  await fs.rename(tmp, PANELS_FILE);
}

function withStoreFields(panel, stored) {
  return { ...panel, panelMessageId: stored && stored.panelMessageId ? stored.panelMessageId : null, panelChannelId: stored && stored.panelChannelId ? stored.panelChannelId : null };
}

/** Read the panel for a guild; lazily migrates from the legacy hardcoded config on first use. */
async function getTicketPanel(guildId, legacyDescription) {
  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return clone(hit.panel);
  const doc = await readPanelsFile();
  const stored = doc.guilds[guildId];
  const validated = stored && Array.isArray(stored.types) ? validatePanel(stored) : { ok: false, value: null };
  let panel;
  if (validated.ok) {
    panel = withStoreFields(validated.value, stored);
  } else {
    panel = withStoreFields(defaultPanel(legacyDescription), stored);
    doc.guilds[guildId] = clone(panel);
    try { await writePanelsFile(doc); } catch (err) { console.error('[ticketPanels] initial migration write failed:', err.message); }
  }
  cache.set(guildId, { at: Date.now(), panel: clone(panel) });
  return panel;
}

/** Validate + persist a panel candidate. Returns { ok, errors, panel }. */
async function saveTicketPanel(guildId, input) {
  const { ok, errors, value } = validatePanel(input);
  if (!ok) return { ok: false, errors, panel: null };
  const doc = await readPanelsFile();
  const stored = doc.guilds[guildId] || {};
  doc.guilds[guildId] = { ...clone(value), panelMessageId: stored.panelMessageId || null, panelChannelId: stored.panelChannelId || null };
  await writePanelsFile(doc);
  invalidatePanelCache(guildId);
  return { ok: true, errors: [], panel: withStoreFields(value, stored) };
}

/** Remember where the live panel message lives (set by /ticket panel, post-ticket edits, resync). */
async function recordPanelMessage(guildId, channelId, messageId) {
  try {
    const doc = await readPanelsFile();
    const stored = doc.guilds[guildId];
    if (!stored) return false;
    stored.panelMessageId = messageId || null;
    stored.panelChannelId = channelId || stored.panelChannelId || null;
    doc.guilds[guildId] = stored;
    await writePanelsFile(doc);
    invalidatePanelCache(guildId);
    return true;
  } catch (err) { console.error('[ticketPanels] recordPanelMessage failed:', err.message); return false; }
}

function colorInt(hex) { return Number.parseInt(String(hex || '#F06D0F').replace('#', ''), 16); }

/** The ticket panel message payload (embed + one String select menu). */
function buildPanelPayload(panel) {
  const enabled = panel.types.filter(t => t.enabled);
  const embed = new EmbedBuilder()
    .setColor(colorInt(panel.color))
    .setTitle(panel.title)
    .setDescription(panel.description)
    .setFooter(panel.footerIconUrl ? { text: panel.footer || DEFAULT_FOOTER, iconURL: panel.footerIconUrl } : { text: panel.footer || DEFAULT_FOOTER });
  if (panel.imageUrl) embed.setImage(panel.imageUrl);
  const menu = new StringSelectMenuBuilder()
    .setCustomId('ticket:create')
    .setPlaceholder('Select a ticket type')
    .addOptions(enabled.map(t => ({ label: t.label.slice(0, 100), value: t.id, description: t.description.slice(0, 100), emoji: t.emoji || '🎫' })));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}

/** The v2 (Label components) modal for one ticket type. */
function buildTicketModal(panel, type, panelMessageId) {
  const modal = new ModalBuilder().setCustomId(`ticket:form:${type.id}:${panelMessageId || ''}`).setTitle((type.modalTitle || type.label).slice(0, 45));
  for (const q of type.questions.slice(0, MAX_QUESTIONS)) {
    const label = new LabelBuilder().setLabel(q.label.slice(0, 45));
    if (q.inputType === 'short' || q.inputType === 'paragraph') {
      const input = new TextInputBuilder()
        .setCustomId(q.id)
        .setStyle(q.inputType === 'short' ? TextInputStyle.Short : TextInputStyle.Paragraph)
        .setRequired(q.required !== false)
        .setMaxLength(4000);
      if (q.placeholder) input.setPlaceholder(q.placeholder.slice(0, 100));
      label.setTextInputComponent(input);
    } else if (q.inputType === 'dropdown') {
      label.setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(q.id)
          .setPlaceholder((q.placeholder || 'Select an option…').slice(0, 100))
          .setRequired(q.required !== false)
          .addOptions(q.options.map((o, i) => ({ label: o.label.slice(0, 100), value: `opt_${i}` }))),
      );
    } else if (q.inputType === 'yesno') {
      label.setRadioGroupComponent(
        new RadioGroupBuilder()
          .setCustomId(q.id)
          .setRequired(q.required !== false)
          .addOptions({ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }),
      );
    }
    modal.addLabelComponents(label);
  }
  return modal;
}

const safeField = fn => { try { return fn(); } catch { return undefined; } };

/** Human-readable answers for the submitted modal, per question type. */
function answersFromSubmission(interaction, type) {
  return (type.questions || []).map(q => {
    let value = '—';
    if (q.inputType === 'dropdown') {
      const vals = safeField(() => interaction.fields.getStringSelectValues(q.id)) || [];
      value = vals.map(v => { const idx = Number.parseInt(String(v).replace(/^opt_/, ''), 10); return (q.options[idx] && q.options[idx].label) || String(v); }).join(', ') || '—';
    } else if (q.inputType === 'yesno') {
      const v = safeField(() => interaction.fields.getRadioGroup(q.id, false));
      value = v == null ? '—' : (v === 'yes' ? 'Yes' : 'No');
    } else {
      const v = safeField(() => interaction.fields.getTextInputValue(q.id));
      value = v == null || String(v).length === 0
        ? '—'
        : String(v);
    }
    return { name: q.label.slice(0, 256), value: String(value).slice(0, 1024) || '—' };
  });
}

module.exports = {
  INPUT_TYPES, MAX_QUESTIONS, MAX_TYPES, MAX_DROPDOWN_OPTIONS, PANELS_FILE,
  defaultPanel, validatePanel, getTicketPanel, saveTicketPanel, recordPanelMessage,
  buildPanelPayload, buildTicketModal, answersFromSubmission, invalidatePanelCache,
};
