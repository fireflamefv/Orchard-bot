'use strict';
/**
 * Autoresponder rules, stored per server in `autoresponder.json`.
 *
 * Writes are revision-checked so two dashboard sessions cannot overwrite each other. Triggering
 * message content is never persisted - only rule configuration and an audit trail of who saved it.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { PermissionFlagsBits, MessageFlags } = require('discord.js');
const { DATA_DIR } = require('../dashboard/lib/paths');
const { getStore } = require('../dashboard/lib/safe-json');
const embeds = require('../dashboard/lib/embedBuilder');

const FILE = path.join(DATA_DIR, 'autoresponder.json');
const GUILD_ID = /^[a-zA-Z0-9-]{1,64}$/;
const SNOWFLAKE = /^\d{5,25}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const RESPONSE_TYPES = ['text', 'embed', 'reaction', 'components'];
const MAX_RULES = 100;
const MAX_IDS = 100;
const MAX_TRIGGER = 200;

// Discord's Components V2 limits.
const MAX_COMPONENTS = 40;
const MAX_COMPONENT_TEXT = 4000;
const MAX_COMPONENT_IMAGES = 20;
const MAX_NODES_PER_LEVEL = 20;
const MAX_GALLERY_IMAGES = 10;
const MAX_LINK_BUTTONS = 5;

const MAX_COOLDOWNS = 10000;
const cooldowns = new Map();

function fail(message, statusCode = 422) {
  return Object.assign(new Error(message), { statusCode });
}

const empty = () => ({ enabled: false, ignoredChannels: [], rules: [] });

function isHttpUrl(value) {
  if (typeof value !== 'string' || !value || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

function parseComponentNodes(input, errors, prefix, depth = 0) {
  if (input == null) return [];
  if (!Array.isArray(input) || input.length > MAX_NODES_PER_LEVEL) {
    errors.push(`${prefix}: components must be an array of at most ${MAX_NODES_PER_LEVEL} items.`);
    return [];
  }

  const nodes = [];
  for (const [index, node] of input.entries()) {
    const tag = `${prefix} component ${index + 1}`;
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      errors.push(`${tag} is invalid.`);
      continue;
    }

    if (node.kind === 'text') {
      const content = typeof node.content === 'string' ? node.content : '';
      if (!content.trim() || content.length > 4000) {
        errors.push(`${tag} needs text of 1-4000 characters.`);
        continue;
      }
      nodes.push({ kind: 'text', content });
    } else if (node.kind === 'separator') {
      nodes.push({ kind: 'separator', divider: node.divider !== false });
    } else if (node.kind === 'media') {
      const urls = Array.isArray(node.urls)
        ? [...new Set(node.urls.filter(isHttpUrl))].slice(0, MAX_GALLERY_IMAGES)
        : [];
      if (!urls.length) {
        errors.push(`${tag} needs at least one HTTP(S) image URL (max ${MAX_GALLERY_IMAGES}).`);
        continue;
      }
      nodes.push({ kind: 'media', urls });
    } else if (node.kind === 'section') {
      const content = typeof node.content === 'string' ? node.content : '';
      if (!content.trim() || content.length > 4000) {
        errors.push(`${tag} needs text of 1-4000 characters.`);
        continue;
      }
      const thumbnail = isHttpUrl(node.thumbnail) ? node.thumbnail : '';
      if (node.thumbnail && !thumbnail) {
        errors.push(`${tag} thumbnail must be an HTTP(S) URL.`);
        continue;
      }
      nodes.push({ kind: 'section', content, ...(thumbnail ? { thumbnail } : {}) });
    } else if (node.kind === 'links') {
      const links = parseLinkButtons(node.links, errors, tag);
      if (!links) continue;
      nodes.push({ kind: 'links', links });
    } else if (node.kind === 'container') {
      if (depth >= 1) {
        errors.push(`${tag}: containers cannot be nested.`);
        continue;
      }
      const accent = typeof node.accent === 'string' && HEX_COLOR.test(node.accent) ? node.accent : '';
      const allowedInside = ['text', 'separator', 'media', 'links'];
      const children = parseComponentNodes(node.children, errors, tag, 1)
        .filter(child => allowedInside.includes(child.kind));
      if (!children.length) {
        errors.push(`${tag} needs at least one component inside.`);
        continue;
      }
      nodes.push({ kind: 'container', accent, children });
    } else {
      errors.push(`${tag} type is not supported.`);
    }
  }
  return nodes;
}

function parseLinkButtons(input, errors, tag) {
  const links = Array.isArray(input) ? input : [];
  const buttons = [];
  for (const link of links) {
    if (!link || typeof link !== 'object') {
      errors.push(`${tag} link is invalid.`);
      continue;
    }
    const label = typeof link.label === 'string' ? link.label.trim() : '';
    if (!label || label.length > 80) {
      errors.push(`${tag} link labels must be 1-80 characters.`);
      continue;
    }
    if (!isHttpUrl(link.url)) {
      errors.push(`${tag} link URLs must be HTTP(S).`);
      continue;
    }
    buttons.push({ label, url: link.url });
  }
  if (!buttons.length || buttons.length > MAX_LINK_BUTTONS) {
    errors.push(`${tag} needs 1-${MAX_LINK_BUTTONS} link buttons.`);
    return null;
  }
  return buttons.slice(0, MAX_LINK_BUTTONS);
}

function componentTotals(nodes) {
  const totals = { count: 0, text: 0, images: 0 };
  for (const node of nodes) {
    totals.count += 1;
    if (node.kind === 'text' || node.kind === 'section') {
      totals.text += node.content.length;
    } else if (node.kind === 'media') {
      totals.images += node.urls.length;
    } else if (node.kind === 'container') {
      const nested = componentTotals(node.children);
      totals.count += nested.count;
      totals.text += nested.text;
      totals.images += nested.images;
    }
  }
  return totals;
}

function idList(value, label, errors) {
  const list = value == null ? undefined : value;
  if (!Array.isArray(list) || list.length > MAX_IDS || list.some(item => typeof item !== 'string' || !SNOWFLAKE.test(item))) {
    errors.push(`${label} must contain at most ${MAX_IDS} Discord IDs.`);
    return [];
  }
  return [...new Set(list)];
}

function validateRule(rule, prefix, errors) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
    errors.push(`${prefix} is invalid.`);
    return null;
  }
  if (typeof rule.id !== 'string' || !UUID.test(rule.id)) errors.push(`${prefix} has an invalid or duplicate ID.`);
  if (typeof rule.enabled !== 'boolean' || typeof rule.wildcard !== 'boolean') {
    errors.push(`${prefix} requires valid enable and wildcard settings.`);
  }
  if (typeof rule.trigger !== 'string' || !rule.trigger.trim() || rule.trigger.length > MAX_TRIGGER) {
    errors.push(`${prefix} trigger must be 1-${MAX_TRIGGER} characters.`);
  }
  if (!RESPONSE_TYPES.includes(rule.type)) errors.push(`${prefix} response type is invalid.`);
  if (!Number.isInteger(rule.cooldownSeconds) || rule.cooldownSeconds < 0 || rule.cooldownSeconds > 86400) {
    errors.push(`${prefix} cooldown must be 0-86400 seconds.`);
  }

  const ignoredChannels = idList(rule.ignoredChannels, 'Rule ignored channels', errors);
  const allowedChannels = idList(rule.allowedChannels ?? [], 'Rule allowed channels', errors);
  const ignoredRoles = idList(rule.ignoredRoles, 'Rule ignored roles', errors);
  const requiredRoles = idList(rule.requiredRoles, 'Rule required roles', errors);

  const response = validateResponse(rule, prefix, errors);

  return {
    id: rule.id,
    enabled: rule.enabled,
    trigger: typeof rule.trigger === 'string' ? rule.trigger.trim() : '',
    wildcard: rule.wildcard,
    type: rule.type,
    text: response.text,
    embed: response.embed,
    reactions: response.reactions,
    components: response.components,
    allowedChannels,
    ignoredChannels,
    ignoredRoles,
    requiredRoles,
    cooldownSeconds: rule.cooldownSeconds,
  };
}

function validateResponse(rule, prefix, errors) {
  const response = { text: '', embed: null, reactions: [], components: [] };

  if (rule.type === 'text') {
    if (typeof rule.text !== 'string' || !rule.text.trim() || rule.text.length > 2000) {
      errors.push(`${prefix} needs response text within the Discord limit.`);
    } else {
      response.text = rule.text;
    }
    return response;
  }

  if (rule.type === 'components') {
    return validateComponentResponse(rule, prefix, errors, response);
  }

  if (rule.type === 'embed') {
    const checked = embeds.validate(rule.embed);
    if (checked.errors.length) errors.push(...checked.errors.map(error => `${prefix}: ${error}`));
    else response.embed = checked.value;
    return response;
  }

  if (rule.type === 'reaction') {
    const reactions = rule.reactions;
    const valid = Array.isArray(reactions) && reactions.length >= 1 && reactions.length <= 3
      && reactions.every(value => typeof value === 'string' && value.trim() && value.length <= 100 && !/[\r\n]/.test(value));
    if (!valid) errors.push(`${prefix} needs 1-3 emoji reactions.`);
    else response.reactions = reactions.map(value => value.trim());
  }
  return response;
}

function validateComponentResponse(rule, prefix, errors, response) {
  if (rule.text != null && typeof rule.text !== 'string') {
    errors.push(`${prefix} response text must be text.`);
  } else if (typeof rule.text === 'string' && rule.text.length > MAX_COMPONENT_TEXT) {
    errors.push(`${prefix} response text exceeds the Discord limit.`);
  }

  const nodes = parseComponentNodes(rule.components, errors, prefix);
  const totals = componentTotals(nodes);
  if (totals.count > MAX_COMPONENTS) {
    errors.push(`${prefix} has ${totals.count} components; Discord allows ${MAX_COMPONENTS}.`);
  }
  if (totals.text > MAX_COMPONENT_TEXT) {
    errors.push(`${prefix} component text totals ${totals.text} characters; Discord allows ${MAX_COMPONENT_TEXT}.`);
  }
  if (totals.images > MAX_COMPONENT_IMAGES) {
    errors.push(`${prefix} has ${totals.images} gallery images; Discord allows ${MAX_COMPONENT_IMAGES}.`);
  }
  if (!nodes.length && !(typeof rule.text === 'string' && rule.text.trim())) {
    errors.push(`${prefix} needs at least one component.`);
  }

  response.components = nodes;
  if (typeof rule.text === 'string' && rule.text.trim()) response.text = rule.text;
  return response;
}

function validate(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return { errors: ['Invalid settings.'] };

  const errors = [];
  if (typeof config.enabled !== 'boolean') errors.push('Enabled must be true or false.');
  const ignoredChannels = idList(config.ignoredChannels, 'Ignored channels', errors);

  const rules = [];
  if (!Array.isArray(config.rules) || config.rules.length > MAX_RULES) {
    errors.push(`Rules must be an array of at most ${MAX_RULES} rules.`);
  } else {
    const seen = new Set();
    config.rules.forEach((rule, index) => {
      const prefix = `Rule ${index + 1}`;
      const parsed = validateRule(rule, prefix, errors);
      if (!parsed) return;
      if (seen.has(parsed.id)) errors.push(`${prefix} has an invalid or duplicate ID.`);
      seen.add(parsed.id);
      rules.push(parsed);
    });
  }

  return { errors, value: { enabled: config.enabled, ignoredChannels, rules } };
}

function checkGuildId(guildId) {
  if (typeof guildId !== 'string' || !GUILD_ID.test(guildId) || guildId === 'constructor') {
    throw fail('Invalid server ID.');
  }
}

function checkDoc(doc) {
  if (!doc || doc.version !== 1 || !doc.guilds || typeof doc.guilds !== 'object' || Array.isArray(doc.guilds)) {
    throw Error('Invalid autoresponder storage');
  }
  for (const [guildId, entry] of Object.entries(doc.guilds)) {
    checkGuildId(guildId);
    const valid = entry
      && Number.isSafeInteger(entry.revision) && entry.revision >= 0
      && !validate(entry.config).errors.length
      && Array.isArray(entry.audit);
    if (!valid) throw Error('Invalid autoresponder storage');
  }
}

function storage() {
  const hasFile = fs.existsSync(FILE);
  if (!hasFile && fs.existsSync(`${FILE}.bak`)) {
    throw Error('Autoresponder storage missing; operator recovery required');
  }
  if (hasFile) {
    try {
      checkDoc(JSON.parse(fs.readFileSync(FILE, 'utf8')));
    } catch {
      throw Error('Autoresponder storage invalid; operator recovery required');
    }
    fs.chmodSync(FILE, 0o600);
    if (fs.existsSync(`${FILE}.bak`)) fs.chmodSync(`${FILE}.bak`, 0o600);
  }
  return getStore(FILE, { version: 1, guilds: {} }, { mode: 0o600 });
}

function read(guildId) {
  checkGuildId(guildId);
  const file = storage();
  const doc = JSON.parse(fs.readFileSync(file.filePath, 'utf8'));
  checkDoc(doc);
  return doc.guilds[guildId] || { revision: 0, config: empty(), audit: [] };
}

async function save(guildId, config, revision, actor) {
  checkGuildId(guildId);
  if (!actor?.id || !actor?.username) throw fail('Management identity required.', 401);
  if (!Number.isSafeInteger(revision) || revision < 0) throw fail('Invalid revision.');

  const checked = validate(config);
  if (checked.errors.length) throw fail(checked.errors.join(' '));

  let saved;
  await storage().update(doc => {
    checkDoc(doc);
    const previous = doc.guilds[guildId] || { revision: 0, config: empty(), audit: [] };
    if (previous.revision !== revision) throw fail('Settings changed in another session. Reload before saving.', 409);
    saved = {
      revision: previous.revision + 1,
      config: checked.value,
      audit: [...previous.audit, {
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        actor: { id: actor.id, username: actor.username },
        action: 'settings_saved',
      }],
    };
    doc.guilds[guildId] = saved;
    return doc;
  }, { strict: true });
  return saved;
}

function matches(rule, content) {
  const value = content.trim().toLocaleLowerCase('en-US');
  const trigger = rule.trigger.toLocaleLowerCase('en-US');
  if (trigger === '{*}') return true;
  return rule.wildcard ? value.includes(trigger) : value === trigger;
}

function memberRoleCache(message) {
  const cache = message.member?.roles?.cache;
  return cache && typeof cache.has === 'function' ? cache : null;
}

/** Channel-level exclusion; threads inherit the exclusion of their parent channel. */
function excluded(list, message) {
  return list.includes(message.channelId) || Boolean(message.channel?.parentId && list.includes(message.channel.parentId));
}

function channelAllowed(list, message) {
  return !list.length || excluded(list, message);
}

function render(text, message) {
  const author = message.author;
  const values = {
    user: `<@${author.id}>`,
    username: author.username || '',
    server: message.guild?.name || '',
    channel: message.channel?.name || '',
    avatar: typeof author.displayAvatarURL === 'function' ? author.displayAvatarURL() : '',
  };

  const withBasics = text.replace(/\{(user|username|server|channel|avatar|everyone|here)\}/gi, (whole, key) => {
    const name = key.toLowerCase();
    if (name === 'everyone') return '@everyone';
    if (name === 'here') return '@here';
    return values[name] || '';
  });

  return withBasics.replace(/\{([@&#])([^{}]{1,100})\}/g, (whole, kind, name) => {
    const manager = kind === '@' ? message.guild?.members : kind === '&' ? message.guild?.roles : message.guild?.channels;
    const cache = manager?.cache;
    if (!cache || typeof cache.values !== 'function') return whole;

    const wanted = name.toLowerCase();
    const target = [...cache.values()].find(entry => {
      if (entry.id === name) return true;
      const label = kind === '@' ? (entry.user?.username || entry.displayName || '') : (entry.name || '');
      return label.toLowerCase() === wanted;
    });
    if (!target || !SNOWFLAKE.test(target.id || '')) return whole;
    if (kind === '@') return `<@${target.id}>`;
    if (kind === '&') return `<@&${target.id}>`;
    return `<#${target.id}>`;
  });
}

function apiComponents(nodes, message) {
  return nodes.map(node => {
    if (node.kind === 'text') {
      const content = render(node.content, message);
      if (content.length > MAX_COMPONENT_TEXT) throw Error('Expanded component exceeds limit');
      return { type: 10, content };
    }
    if (node.kind === 'separator') return { type: 14, divider: node.divider !== false, spacing: 1 };
    if (node.kind === 'media') {
      return { type: 12, items: node.urls.slice(0, MAX_GALLERY_IMAGES).map(url => ({ media: { url } })) };
    }
    if (node.kind === 'section') {
      const content = render(node.content, message);
      if (content.length > MAX_COMPONENT_TEXT) throw Error('Expanded component exceeds limit');
      return {
        type: 9,
        components: [{ type: 10, content }],
        ...(node.thumbnail ? { accessory: { type: 11, media: { url: node.thumbnail } } } : {}),
      };
    }
    if (node.kind === 'links') {
      return { type: 1, components: node.links.map(link => ({ type: 2, style: 5, label: link.label, url: link.url })) };
    }
    if (node.kind === 'container') {
      return {
        type: 17,
        ...(node.accent ? { accent_color: parseInt(node.accent.slice(1), 16) } : {}),
        components: apiComponents(node.children, message),
      };
    }
    throw Error('Unsupported component');
  });
}

function renderEmbed(embed, message) {
  const expanded = {
    ...embed,
    fields: embed.fields.map(field => ({ ...field, name: render(field.name, message), value: render(field.value, message) })),
  };
  for (const key of ['title', 'description', 'author', 'footer']) expanded[key] = render(expanded[key], message);

  const checked = embeds.validate(expanded);
  if (checked.errors.length) throw Error('Expanded embed exceeds Discord limits');
  return embeds.discordEmbed(checked.value);
}

function requiredPermissions(rule, channel) {
  const permissions = [PermissionFlagsBits.ViewChannel];
  if (rule.type === 'reaction') {
    permissions.push(PermissionFlagsBits.AddReactions, PermissionFlagsBits.ReadMessageHistory);
    return permissions;
  }
  const isThread = typeof channel?.isThread === 'function' && channel.isThread();
  permissions.push(isThread ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages);
  if (rule.type === 'embed') permissions.push(PermissionFlagsBits.EmbedLinks);
  return permissions;
}

function ruleApplies(rule, message, roleCache) {
  if (!rule.enabled || !matches(rule, message.content)) return false;
  if (excluded(rule.ignoredChannels, message) || !channelAllowed(rule.allowedChannels || [], message)) return false;
  if ((rule.ignoredRoles.length || rule.requiredRoles.length) && !roleCache) return false;
  if (rule.ignoredRoles.some(id => roleCache.has(id))) return false;
  if (rule.requiredRoles.length && !rule.requiredRoles.some(id => roleCache.has(id))) return false;
  return true;
}

function reserveCooldown(key, seconds, now) {
  if (cooldowns.size >= MAX_COOLDOWNS) {
    for (const [otherKey, until] of cooldowns) if (until <= now) cooldowns.delete(otherKey);
    if (cooldowns.size >= MAX_COOLDOWNS) return false;
  }
  cooldowns.set(key, now + Math.max(1, seconds) * 1000);
  return true;
}

async function deliver(rule, message, channel) {
  if (rule.type === 'reaction') {
    for (const emoji of rule.reactions) await message.react(emoji);
    return;
  }
  if (rule.type === 'embed') {
    await channel.send({ embeds: [renderEmbed(rule.embed, message)], allowedMentions: { parse: [] } });
    return;
  }
  if (rule.type === 'components') {
    const components = rule.components?.length
      ? apiComponents(rule.components, message)
      : [{ type: 10, content: render(rule.text, message) }];
    await channel.send({ components, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
    return;
  }
  const text = render(rule.text, message);
  if (text.length > 2000) throw Error('Expanded response exceeds limit');
  await channel.send({ content: text, allowedMentions: { parse: [] } });
}

async function handle(message, now = Date.now()) {
  const ignorable = !message?.guildId || !message.channelId || !message.author || message.author.bot
    || message.webhookId || typeof message.content !== 'string' || !message.content.trim();
  if (ignorable) return { status: 'ignored' };

  const { config } = read(message.guildId);
  if (!config.enabled || excluded(config.ignoredChannels, message)) return { status: 'ignored' };

  const roleCache = memberRoleCache(message);
  for (const rule of config.rules) {
    if (!ruleApplies(rule, message, roleCache)) continue;

    const cooldownKey = `${message.guildId}:${rule.id}:${message.author.id}`;
    if ((cooldowns.get(cooldownKey) || 0) > now) return { status: 'cooldown', ruleId: rule.id };

    const channel = message.channel;
    const botMember = message.guild?.members?.me;
    const permissions = botMember && channel?.permissionsFor?.(botMember);
    if (!permissions || !permissions.has(requiredPermissions(rule, channel))) {
      return { status: 'permissions', ruleId: rule.id };
    }

    // Reserve the cooldown before awaiting Discord so concurrent messages cannot both reply.
    if (!reserveCooldown(cooldownKey, rule.cooldownSeconds, now)) return { status: 'capacity', ruleId: rule.id };

    try {
      await deliver(rule, message, channel);
      return { status: 'sent', ruleId: rule.id };
    } catch (error) {
      console.error('[autoresponder] Discord delivery failed:', String(error?.code || 'unknown'));
      return { status: 'failed', ruleId: rule.id };
    }
  }
  return { status: 'no-match' };
}

module.exports = { empty, validate, read, save, matches, render, handle, componentTotals };
