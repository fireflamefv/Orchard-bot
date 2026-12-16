'use strict';
/**
 * src/applicationPanels.js — the "Select an application" picker embed.
 *
 * The ticket panel has its own store (ticket-panels.json); the application panel is a single
 * embed per server, so its overrides live on the guild config as `applicationPanel`:
 *
 *   applicationPanel: {
 *     title: 'Tiger Market Applications',
 *     description: '**Want to join…**',
 *     color: '#F06D0F',
 *     imageUrl: '',
 *     footer: 'Tiger Market Applications',
 *     footerIconUrl: '',
 *     options: { staff: { label, description, emoji }, media: { … } },
 *   }
 *
 * Every field is optional: resolvePanel() lays the stored overrides over the built-in defaults, so
 * a server that never opened the editor keeps exactly the panel it had before. Nothing here touches
 * the application forms themselves — only what the picker shows.
 */
const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');

const TITLE_MAX = 256;
const DESCRIPTION_MAX = 4096;
const FOOTER_MAX = 2048;
const IMAGE_MAX = 512;
const OPTION_TEXT_MAX = 100;
const EMOJI_MAX = 64;
const MAX_OPTIONS = 25;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const DEFAULT_TITLE = 'Tiger Market Applications';
const DEFAULT_COLOR = '#F06D0F';
const DEFAULT_FOOTER = 'Tiger Market Applications';

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** Only real strings are accepted: a number or object in the config is treated as "not set". */
const str = value => (typeof value === 'string' ? value.trim() : '');

function isHttpUrl(value) {
  const url = str(value);
  if (!url || url.length > IMAGE_MAX) return false;
  try { return /^https?:$/.test(new URL(url).protocol); } catch { return false; }
}

function colorInt(hex) { return Number.parseInt(String(hex || DEFAULT_COLOR).replace('#', ''), 16); }

/** Pick the stored option overrides for each default option; unknown or malformed entries fall back. */
function mergeOptions(defaultOptions, storedOptions) {
  const list = Array.isArray(defaultOptions) ? defaultOptions : [];
  const stored = isPlainObject(storedOptions) ? storedOptions : {};
  return list.slice(0, MAX_OPTIONS).map(option => {
    const override = isPlainObject(stored[option.value]) ? stored[option.value] : {};
    return {
      value: String(option.value),
      label: str(override.label) || option.label,
      description: str(override.description) || option.description,
      emoji: str(override.emoji) || option.emoji || '📝',
    };
  });
}

/**
 * The panel as Discord will see it: stored overrides over the defaults, with every value coerced
 * into Discord's limits. Never throws — a corrupt config renders the default panel.
 */
function resolvePanel(stored, defaults) {
  const base = isPlainObject(defaults) ? defaults : {};
  const source = isPlainObject(stored) ? stored : {};
  const image = str(source.imageUrl);
  const footerText = typeof source.footer === 'string' ? source.footer.trim().slice(0, FOOTER_MAX) : base.footer === undefined ? DEFAULT_FOOTER : str(base.footer).slice(0, FOOTER_MAX);
  const footerIcon = str(source.footerIconUrl);
  return {
    title: str(source.title).slice(0, TITLE_MAX) || base.title || DEFAULT_TITLE,
    description: str(source.description).slice(0, DESCRIPTION_MAX) || base.description || '',
    color: COLOR_RE.test(str(source.color)) ? str(source.color) : base.color || DEFAULT_COLOR,
    imageUrl: isHttpUrl(image) ? image : isHttpUrl(base.imageUrl) ? str(base.imageUrl) : '',
    // An explicit empty footer removes it; omitting the field keeps the default one.
    footer: footerText,
    // Discord renders a footer icon only next to footer text, so it is dropped with the text.
    footerIconUrl: footerText && isHttpUrl(footerIcon) ? footerIcon : '',
    options: mergeOptions(base.options, source.options),
  };
}

/**
 * Validate a full candidate from the dashboard. `defaults` supplies the known application types,
 * so an option can never invent a type the bot cannot open.
 * Returns { ok, errors, value } — value is the sanitised `applicationPanel` object to persist.
 */
function validatePanel(input, defaults) {
  const errors = [];
  if (!isPlainObject(input)) return { ok: false, errors: ['Panel must be an object.'], value: null };

  const title = str(input.title);
  const description = str(input.description);
  const color = str(input.color);
  const imageUrl = str(input.imageUrl);
  const footer = str(input.footer);
  const footerIconUrl = str(input.footerIconUrl);

  if (!title) errors.push('Panel title is required.');
  else if (title.length > TITLE_MAX) errors.push(`Panel title must be ${TITLE_MAX} characters or fewer.`);
  if (!description) errors.push('Panel description is required.');
  else if (description.length > DESCRIPTION_MAX) errors.push(`Panel description must be ${DESCRIPTION_MAX} characters or fewer (Discord embed limit).`);
  if (!COLOR_RE.test(color)) errors.push('Panel colour must be a hex value like #F06D0F.');
  if (imageUrl) {
    if (imageUrl.length > IMAGE_MAX) errors.push(`Banner image URL must be ${IMAGE_MAX} characters or fewer.`);
    else if (!isHttpUrl(imageUrl)) errors.push('Banner image URL must start with http:// or https://.');
  }
  if (footer.length > FOOTER_MAX) errors.push(`Footer text must be ${FOOTER_MAX} characters or fewer.`);
  if (footerIconUrl) {
    if (footerIconUrl.length > IMAGE_MAX) errors.push(`Footer icon URL must be ${IMAGE_MAX} characters or fewer.`);
    else if (!isHttpUrl(footerIconUrl)) errors.push('Footer icon URL must start with http:// or https://.');
    else if (!footer) errors.push('Add footer text — Discord only shows a footer icon next to footer text.');
  }

  const known = new Map((Array.isArray(defaults && defaults.options) ? defaults.options : []).map(option => [String(option.value), option]));
  const rawOptions = Array.isArray(input.options) ? input.options : [];
  const options = {};
  const seen = new Set();
  for (const raw of rawOptions) {
    if (!isPlainObject(raw)) { errors.push('Each dropdown option must be an object.'); continue; }
    const value = str(raw.value);
    const fallback = known.get(value);
    if (!fallback) { errors.push(`Unknown application type "${value || '(empty)'}" in the dropdown.`); continue; }
    if (seen.has(value)) { errors.push(`Duplicate dropdown option "${value}".`); continue; }
    seen.add(value);
    const label = str(raw.label) || fallback.label;
    const optionDescription = str(raw.description) || fallback.description || 'Submit an application.';
    const emoji = str(raw.emoji) || fallback.emoji || '📝';
    if (label.length > OPTION_TEXT_MAX) errors.push(`${fallback.label}: option label must be ${OPTION_TEXT_MAX} characters or fewer.`);
    if (optionDescription.length > OPTION_TEXT_MAX) errors.push(`${fallback.label}: option description must be ${OPTION_TEXT_MAX} characters or fewer.`);
    if (emoji.length > EMOJI_MAX) errors.push(`${fallback.label}: emoji must be ${EMOJI_MAX} characters or fewer.`);
    options[value] = { label, description: optionDescription, emoji };
  }
  if (!Object.keys(options).length) errors.push('The dropdown needs at least 1 application option.');

  if (errors.length) return { ok: false, errors, value: null };
  return {
    ok: true,
    errors: [],
    value: { title, description, color, imageUrl, footer, footerIconUrl, options },
  };
}

/** The Discord payload: one embed plus the "application:create" picker. */
function buildPanelPayload(panel) {
  const resolved = isPlainObject(panel) ? panel : resolvePanel(null, null);
  const embed = new EmbedBuilder().setColor(colorInt(resolved.color)).setTitle(resolved.title).setDescription(resolved.description);
  if (resolved.footer) embed.setFooter(resolved.footerIconUrl ? { text: resolved.footer, iconURL: resolved.footerIconUrl } : { text: resolved.footer });
  if (resolved.imageUrl) embed.setImage(resolved.imageUrl);
  const options = (Array.isArray(resolved.options) ? resolved.options : []).filter(option => str(option.label));
  const components = options.length
    ? [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId('application:create')
        .setPlaceholder('Select an application')
        .addOptions(options.slice(0, MAX_OPTIONS).map(option => ({
          label: String(option.label).slice(0, OPTION_TEXT_MAX),
          value: String(option.value),
          description: (str(option.description) || 'Submit an application.').slice(0, OPTION_TEXT_MAX),
          emoji: option.emoji || '📝',
        }))))]
    : [];
  return { embeds: [embed], components };
}

module.exports = {
  DEFAULT_TITLE, DEFAULT_COLOR, DEFAULT_FOOTER,
  resolvePanel, validatePanel, buildPanelPayload,
};
