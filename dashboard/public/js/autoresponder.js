/* Orchard — Auto Responder module (Dyno-style flow, dashboard styling) */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const O = () => window.Orchard;
const esc = v => O().escapeHtml(v);
const MAX_RULES = 10;
const MAX_COMPONENTS = 40, MAX_COMPONENT_TEXT = 4000, MAX_COMPONENT_IMAGES = 20;
const TYPE_LABEL = { text: 'Message', embed: 'Embed', components: 'Components V2', reaction: 'Reaction' };

const s = {
  guild: '', revision: 0, config: null, channels: [], roles: [], templates: [],
  generation: 0, loading: false, dirty: false,
  editing: null, draft: null, embedFields: [], comps: [], reactions: [], lastFocus: null,
};

const clone = value => (typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)));

function uuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const VARS = [
  ['{user}', 'The mention of the member who triggered the response.'],
  ['{avatar}', 'The avatar URL of that member.'],
  ['{username}', 'Their Discord username.'],
  ['{server}', 'The server name.'],
  ['{channel}', 'The channel name.'],
  ['{&role}', 'Mention a role by name — replace role with the role name.'],
  ['{#channel}', 'A channel link — replace channel with the channel name.'],
  ['{@username}', 'Mention a member by username.'],
  ['{everyone}', '@everyone'],
  ['{here}', '@here'],
];

const EMOJI = [
  ['👋', 'wave'], ['😀', 'grinning'], ['😃', 'smiley'], ['😄', 'smile'], ['😁', 'grin'], ['😆', 'laughing'],
  ['😅', 'sweat smile'], ['😂', 'joy'], ['🙂', 'slight smile'], ['🙃', 'upside down'], ['😉', 'wink'], ['😊', 'blush'],
  ['😇', 'innocent'], ['🥰', 'smiling hearts'], ['😍', 'heart eyes'], ['🤩', 'star struck'], ['😘', 'kiss'], ['😗', 'kissing'],
  ['😋', 'yum'], ['😛', 'tongue'], ['🤪', 'zany'], ['🤨', 'raised eyebrow'], ['🧐', 'monocle'], ['🤓', 'nerd'],
  ['😎', 'sunglasses'], ['🥳', 'party'], ['😏', 'smirk'], ['😒', 'unamused'], ['😞', 'disappointed'], ['😔', 'pensive'],
  ['😟', 'worried'], ['😕', 'confused'], ['🙁', 'frown'], ['😣', 'persevere'], ['😖', 'confounded'], ['😫', 'tired'],
  ['😢', 'cry'], ['😭', 'sob'], ['😤', 'triumph'], ['😠', 'angry'], ['😡', 'rage'], ['🤯', 'exploding head'],
  ['😳', 'flushed'], ['🥺', 'pleading'], ['😱', 'scream'], ['😨', 'fearful'], ['😰', 'anxious'], ['😥', 'sad relieved'],
  ['🤗', 'hugs'], ['🤔', 'thinking'], ['🤭', 'hand over mouth'], ['🤫', 'shush'], ['🤥', 'lying'], ['😶', 'no mouth'],
  ['😐', 'neutral'], ['😑', 'expressionless'], ['😬', 'grimace'], ['🙄', 'eye roll'], ['😯', 'hushed'], ['😴', 'sleeping'],
  ['🤤', 'drool'], ['😪', 'sleepy'], ['😵', 'dizzy'], ['🤐', 'zipper'], ['🥴', 'woozy'], ['🤢', 'nauseated'],
  ['🤮', 'vomit'], ['🤧', 'sneeze'], ['😷', 'mask'], ['🤒', 'thermometer'], ['🤕', 'bandage'], ['🤑', 'money mouth'],
  ['🤠', 'cowboy'], ['😈', 'smiling imp'], ['👿', 'imp'], ['👻', 'ghost'], ['💀', 'skull'], ['🤖', 'robot'],
  ['💩', 'poop'], ['😺', 'cat'], ['🙈', 'see no evil'], ['🙉', 'hear no evil'], ['🙊', 'speak no evil'],
  ['❤️', 'heart'], ['🧡', 'orange heart'], ['💛', 'yellow heart'], ['💚', 'green heart'], ['💙', 'blue heart'], ['💜', 'purple heart'],
  ['🖤', 'black heart'], ['🤍', 'white heart'], ['💔', 'broken heart'], ['💯', 'hundred'], ['🔥', 'fire'], ['✨', 'sparkles'],
  ['⭐', 'star'], ['🌟', 'glowing star'], ['✅', 'check'], ['☑️', 'checkbox'], ['❌', 'cross'], ['⚠️', 'warning'],
  ['❗', 'exclamation'], ['❓', 'question'], ['💡', 'bulb'], ['🎉', 'tada'], ['🎊', 'confetti'], ['🏆', 'trophy'],
  ['🎯', 'target'], ['🚀', 'rocket'], ['⚡', 'zap'], ['💥', 'boom'], ['👍', 'thumbs up'], ['👎', 'thumbs down'],
  ['👏', 'clap'], ['🙌', 'raised hands'], ['🙏', 'pray'], ['🤝', 'handshake'], ['💪', 'muscle'], ['👀', 'eyes'],
  ['🧠', 'brain'], ['🫡', 'salute'], ['🍊', 'orange'], ['🍋', 'lemon'], ['🍇', 'grapes'], ['🍓', 'strawberry'],
  ['🍕', 'pizza'], ['🍔', 'burger'], ['☕', 'coffee'], ['🍺', 'beer'], ['🎮', 'gamepad'], ['🎵', 'music'],
  ['📌', 'pin'], ['📎', 'paperclip'], ['🔗', 'link'], ['🔒', 'lock'], ['🔑', 'key'], ['🛠️', 'tools'],
  ['📢', 'loudspeaker'], ['📝', 'memo'], ['📅', 'calendar'], ['⏰', 'alarm'], ['🌙', 'moon'], ['☀️', 'sun'],
];

/* ─────────── Networking ─────────── */
async function request(url, opts) {
  const r = await fetch(url, opts);
  let body = {};
  try { body = await r.json(); } catch { body = {}; }
  if (!r.ok) { const e = new Error(body.error || `Request failed (${r.status})`); e.status = r.status; throw e; }
  return body;
}

function error(e) {
  $('arMessage').textContent = (e.status === 401 || e.status === 403)
    ? `${e.message} Sign in with Discord using an account that holds the Developer Role or a Management Role.`
    : e.message;
}

/* ─────────── Page state ─────────── */
function clear() {
  s.generation += 1; s.guild = ''; s.config = null; s.revision = 0; s.templates = [];
  s.channels = []; s.roles = []; s.dirty = false;
  $('arList').innerHTML = ''; $('arAudit').innerHTML = ''; $('arChannels').innerHTML = '';
  $('arExcluded').value = ''; $('arCount').textContent = '(0/10)';
  closeModal(true);
  setDirty(false);
}

function setDirty(value) {
  s.dirty = value;
  $('arSave').disabled = !value;
  $('arDirty').hidden = !value;
}

function setEnabledUI(on) {
  $('arEnabled').checked = on;
  const label = $('arStateLabel');
  label.textContent = on ? 'Enabled' : 'Disabled';
  label.classList.toggle('on', on);
}

function ruleCountLabel() {
  const n = s.config ? s.config.rules.length : 0;
  $('arCount').textContent = `(${n}/${MAX_RULES})`;
  $('arNew').disabled = n >= MAX_RULES;
  $('arNew').textContent = n >= MAX_RULES ? 'Response limit reached' : 'Add Response';
}

function audit(rows) {
  $('arAudit').innerHTML = rows.length
    ? rows.map(a => `<div class="field-hint">${esc(O().fmtDateTime(a.at))} · ${esc(a.actor.username)} saved autoresponder settings</div>`).join('')
    : '<p class="field-hint">No changes recorded.</p>';
}

function renderChannelChecks() {
  const selected = s.config ? s.config.ignoredChannels : [];
  $('arChannels').innerHTML = s.channels.map(c =>
    `<label><input type="checkbox" data-channel="${esc(c.id)}" ${selected.includes(c.id) ? 'checked' : ''}> #${esc(c.name)}</label>`).join('');
}

function renderList() {
  const rules = s.config ? s.config.rules : [];
  if (!rules.length) {
    $('arList').innerHTML = '<div class="ar-empty"><strong>There are no auto responses.</strong><p>Press “Add Response” to create your first one.</p></div>';
    return;
  }
  $('arList').innerHTML = rules.map((r, i) => {
    const scope = [];
    if (r.allowedChannels?.length) scope.push(`<span class="chip">${r.allowedChannels.length} allowed channel${r.allowedChannels.length === 1 ? '' : 's'}</span>`);
    if (r.ignoredChannels?.length) scope.push(`<span class="chip">${r.ignoredChannels.length} ignored channel${r.ignoredChannels.length === 1 ? '' : 's'}</span>`);
    if (r.requiredRoles?.length) scope.push(`<span class="chip">${r.requiredRoles.length} allowed role${r.requiredRoles.length === 1 ? '' : 's'}</span>`);
    if (r.ignoredRoles?.length) scope.push(`<span class="chip">${r.ignoredRoles.length} ignored role${r.ignoredRoles.length === 1 ? '' : 's'}</span>`);
    if (r.wildcard) scope.push('<span class="chip chip-amber">Wildcard</span>');
    if (r.cooldownSeconds > 0) scope.push(`<span class="chip">${esc(r.cooldownSeconds)}s cooldown</span>`);
    if (!r.enabled) scope.push('<span class="chip chip-red">Disabled</span>');
    return `<div class="ar-card ${r.enabled ? '' : 'off'}">
      <div class="ar-card-top">
        <span class="ar-card-trigger">${esc(r.trigger)}</span>
        <span class="chip chip-purple">${esc(TYPE_LABEL[r.type] || r.type)}</span>
      </div>
      <div class="ar-card-meta">${scope.join('')}</div>
      <div class="ar-card-preview">${esc(summary(r))}</div>
      <div class="ar-card-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-act="edit" data-index="${i}">Edit</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="up" data-index="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="down" data-index="${i}" ${i === rules.length - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="copy" data-index="${i}">Duplicate</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="delete" data-index="${i}">Remove</button>
      </div>
    </div>`;
  }).join('');
}

function summary(r) {
  if (r.type === 'reaction') return `Reacts with ${(r.reactions || []).join(' ')}`;
  if (r.type === 'embed') {
    const e = r.embed || {};
    return e.title || e.description || e.author || e.footer || 'Embed response';
  }
  if (r.type === 'components') {
    if (r.text && r.text.trim()) return r.text;
    const first = (r.components || []).map(n => n.content).find(Boolean);
    return first || 'Components V2 response';
  }
  return r.text || '';
}

function render() {
  const cfg = s.config;
  if (!cfg) return;
  setEnabledUI(cfg.enabled);
  ruleCountLabel();
  renderList();
  renderChannelChecks();
}

/* ─────────── Loading ─────────── */
async function load(force = false) {
  if (s.loading || (!force && s.config)) return;
  s.loading = true;
  const gen = ++s.generation;
  try {
    const params = new URLSearchParams({ refresh: force ? '1' : '0' });
    const guild = $('arGuild').value.trim();
    if (guild) params.set('guildId', guild);
    const data = await request('/api/autoresponder?' + params);
    const templates = await request('/api/embeds?' + new URLSearchParams({ guildId: data.guildId }));
    if (gen !== s.generation) return;
    s.guild = data.guildId;
    s.revision = data.revision;
    s.config = data.config;
    s.channels = data.channels || [];
    s.roles = data.roles || [];
    s.templates = templates.templates || [];
    $('arExcluded').value = data.config.ignoredChannels.join(', ');
    $('arTemplate').innerHTML = '<option value="">Choose a saved template</option>'
      + s.templates.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    $('arMessage').textContent = `${s.config.rules.length} response${s.config.rules.length === 1 ? '' : 's'} · revision ${data.revision}. Changes are not live until you save.`;
    setDirty(false);
    render();
  } catch (e) {
    if (gen === s.generation) { clear(); error(e); }
  } finally {
    s.loading = false;
  }
}

/* ─────────── Modal plumbing ─────────── */
function showModalError(message) {
  const box = $('arModalError');
  box.textContent = message;
  box.hidden = !message;
}

function openModal(index) {
  const base = index == null
    ? { id: uuid(), enabled: true, trigger: '', wildcard: false, type: 'text', text: '', embed: null, reactions: [], components: [], allowedChannels: [], ignoredChannels: [], ignoredRoles: [], requiredRoles: [], cooldownSeconds: 10 }
    : clone(s.config.rules[index]);
  s.editing = index == null ? null : index;
  s.draft = base;
  s.embedFields = (base.embed?.fields || []).map(f => ({ ...f }));
  s.comps = clone(base.components || []);
  // Older rules stored a Components V2 rule as plain text; open it as a text component so editing
  // does not silently drop the response.
  if (base.type === 'components' && !s.comps.length && String(base.text || '').trim()) s.comps = [{ kind: 'text', content: base.text }];
  s.reactions = [...(base.reactions || [])];
  s.lastFocus = null;

  $('arModalTitle').textContent = index == null ? 'Add Response' : 'Edit Response';
  $('arModalSave').textContent = index == null ? 'Add Response' : 'Save Response';
  showModalError('');
  $('arTrigger').value = base.trigger;
  $('arWildcard').checked = base.wildcard;
  $('arRuleEnabled').checked = base.enabled;
  $('arCooldown').value = base.cooldownSeconds;
  $('arText').value = base.text || '';
  $('arReactionInput').value = '';
  $('arEmbedStatus').textContent = '';
  $('arCompStatus').textContent = '';
  $('arEmojiPanel').hidden = true;
  $('arEmojiSearch').value = '';
  renderEmojiGrid('');
  fillEmbedInputs(base.embed);
  setType(base.type);
  renderReactions();
  renderFields();
  renderComponents();
  buildMulti('arAllowedChannels', base.allowedChannels);
  fillMultiValues();
  updateCounters();
  $('arModal').hidden = false;
  const panel = $('arModal').querySelector('.modal-panel');
  if (panel) panel.scrollTop = 0;
  $('arTrigger').focus();
}

function closeModal() {
  $('arModal').hidden = true;
  s.editing = null; s.draft = null; s.embedFields = []; s.comps = []; s.reactions = [];
  $('arEmojiPanel').hidden = true;
}

function setType(type) {
  s.draft.type = type;
  document.querySelectorAll('.ar-type').forEach(btn => btn.setAttribute('aria-checked', String(btn.dataset.type === type)));
  $('arTextArea').hidden = type !== 'text';
  $('arEmbedArea').hidden = type !== 'embed';
  $('arComponentsArea').hidden = type !== 'components';
  $('arReactionArea').hidden = type !== 'reaction';
  if (type === 'text') $('arText').maxLength = 2000;
  if (type === 'embed') renderEmbedPreview();
  if (type === 'components') { renderComponents(); renderCompPreview(); }
}

/* ─────────── Live counters ─────────── */
function updateCounters() {
  const trigger = $('arTrigger').value.length;
  $('arTriggerLen').textContent = `${trigger} Character${trigger === 1 ? '' : 's'}`;
  const text = $('arText').value.length;
  $('arTextLen').textContent = `${text} Character${text === 1 ? '' : 's'}`;
  $('arReactionLen').textContent = `${s.reactions.length}/3`;
}

/* ─────────── Multi-select ─────────── */
const multi = {};

function multiItems(kind) {
  const items = kind === 'channels' ? s.channels : s.roles;
  return items.map(x => ({ id: x.id, label: kind === 'channels' ? `#${x.name}` : `@${x.name}` }));
}

function fillMultiValues() {
  if (!s.draft) return;
  setMulti('arAllowedChannels', s.draft.allowedChannels, 'channels');
  setMulti('arIgnoredChannels', s.draft.ignoredChannels, 'channels');
  setMulti('arAllowedRoles', s.draft.requiredRoles, 'roles');
  setMulti('arIgnoredRoles', s.draft.ignoredRoles, 'roles');
}

function buildMulti(id, selected) {
  const root = $(id);
  const kind = root.dataset.multi;
  multi[id] = { kind, selected: [...(selected || [])], items: multiItems(kind) };
  root.innerHTML = `<button type="button" class="ar-multi-btn" aria-haspopup="listbox" aria-expanded="false">
      <span class="ar-multi-label"></span><span aria-hidden="true">▾</span>
    </button>
    <div class="ar-multi-panel" hidden>
      <input class="ar-multi-search" type="search" placeholder="Search" aria-label="Search">
      <div class="ar-multi-list" role="listbox" aria-multiselectable="true"></div>
      <button type="button" class="ar-multi-clear">Clear selection</button>
    </div>`;
  paintMulti(id);
}

function paintMulti(id) {
  const m = multi[id];
  if (!m) return;
  const root = $(id);
  const label = root.querySelector('.ar-multi-label');
  const btn = root.querySelector('.ar-multi-btn');
  const names = m.selected.map(v => (m.items.find(i => i.id === v)?.label || `…${String(v).slice(-4)}`));
  label.textContent = names.length ? (names.length <= 2 ? names.join(', ') : `${names.length} selected`) : 'Select…';
  btn.classList.toggle('has-value', names.length > 0);
  root.querySelector('.ar-multi-list').innerHTML = m.items.map(item => `
    <label class="ar-multi-item"><input type="checkbox" value="${esc(item.id)}" ${m.selected.includes(item.id) ? 'checked' : ''}>
    <span>${esc(item.label)}</span></label>`).join('') || '<p class="field-hint">No options available. Paste IDs instead.</p>';
}

function setMulti(id, values, kind) {
  const root = $(id);
  if (!multi[id] || multi[id].kind !== kind) buildMulti(id, values);
  else { multi[id].selected = [...(values || [])]; paintMulti(id); }
}

/* ─────────── Embed editor ─────────── */
function fillEmbedInputs(embed) {
  const e = embed || {};
  $('arEmbedTitle').value = e.title || '';
  $('arEmbedUrl').value = e.url || '';
  $('arEmbedDescription').value = e.description || '';
  $('arColor').value = e.color || '';
  $('arColorPick').value = /^#[0-9a-fA-F]{6}$/.test(e.color || '') ? e.color : '#a435ff';
  $('arAuthor').value = e.author || '';
  $('arAuthorUrl').value = e.authorUrl || '';
  $('arAuthorIcon').value = e.authorIcon || '';
  $('arEmbedImage').value = e.image || '';
  $('arEmbedThumb').value = e.thumbnail || '';
  $('arFooter').value = e.footer || '';
  $('arFooterIcon').value = e.footerIcon || '';
  paintSwatch();
}

function readEmbed() {
  const url = key => $(key).value.trim();
  return {
    title: $('arEmbedTitle').value,
    url: url('arEmbedUrl'),
    description: $('arEmbedDescription').value,
    color: url('arColor'),
    author: $('arAuthor').value,
    authorUrl: url('arAuthorUrl'),
    authorIcon: url('arAuthorIcon'),
    image: url('arEmbedImage'),
    thumbnail: url('arEmbedThumb'),
    footer: $('arFooter').value,
    footerIcon: url('arFooterIcon'),
    fields: s.embedFields.filter(f => f.name.trim() && f.value.trim()).map(f => ({ name: f.name, value: f.value, inline: Boolean(f.inline) })),
  };
}

function paintSwatch() {
  const color = $('arColor').value.trim();
  $('arColorSwatch').style.background = /^#[0-9a-fA-F]{6}$/.test(color) ? color : 'var(--surface-3)';
}

function renderFields() {
  $('arFieldList').innerHTML = s.embedFields.map((f, i) => `
    <div class="ar-field-row" data-field="${i}">
      <input data-field-name="${i}" maxlength="256" placeholder="Field name" value="${esc(f.name)}">
      <textarea data-field-value="${i}" maxlength="1024" rows="1" placeholder="Field value">${esc(f.value)}</textarea>
      <label class="ar-check" title="Inline"><input type="checkbox" data-field-inline="${i}" ${f.inline ? 'checked' : ''}> inline</label>
      <button type="button" class="icon-btn-sm" data-field-remove="${i}" aria-label="Remove field">✕</button>
    </div>`).join('') || '<p class="field-hint">No fields yet.</p>';
  const add = $('arFieldAdd');
  add.disabled = s.embedFields.length >= 25;
}

function sampleText(value) {
  return String(value || '')
    .replace(/\{user\}/gi, '@Example')
    .replace(/\{username\}/gi, 'Example')
    .replace(/\{server\}/gi, 'This server')
    .replace(/\{channel\}/gi, 'general')
    .replace(/\{avatar\}/gi, '')
    .replace(/\{everyone\}/gi, '@everyone')
    .replace(/\{here\}/gi, '@here')
    .replace(/\{[@&#][^{}]{1,100}\}/g, '…');
}

function dcHead() {
  return `<div class="ar-dc-head"><span class="ar-dc-avatar">🍊</span><span class="ar-dc-name">Orchard</span><span class="ar-dc-bot">BOT</span><span class="ar-dc-time">Today</span></div>`;
}

function renderEmbedPreview() {
  const e = readEmbed();
  const parts = [];
  if (e.author) parts.push(`<div class="ar-dc-embed-author">${e.authorIcon ? `<img class="ar-dc-embed-thumb" src="${esc(e.authorIcon)}" alt="">` : ''}${esc(sampleText(e.author))}</div>`);
  if (e.title) parts.push(`<div class="ar-dc-embed-title">${esc(sampleText(e.title))}</div>`);
  if (e.description) parts.push(`<div class="ar-dc-embed-desc">${esc(sampleText(e.description))}</div>`);
  if (e.fields.length) {
    parts.push(`<div class="ar-dc-embed-fields">${e.fields.map(f => `<div class="ar-dc-embed-field ${f.inline ? 'inline' : ''}"><strong>${esc(sampleText(f.name))}</strong><span>${esc(sampleText(f.value))}</span></div>`).join('')}</div>`);
  }
  if (e.image) parts.push(`<img class="ar-dc-embed-img" src="${esc(e.image)}" alt="">`);
  if (e.thumbnail) parts.push(`<img class="ar-dc-embed-thumb" src="${esc(e.thumbnail)}" alt="">`);
  if (e.footer) parts.push(`<div class="ar-dc-embed-footer">${esc(sampleText(e.footer))}</div>`);
  const color = /^#[0-9a-fA-F]{6}$/.test(e.color) ? e.color : '#a435ff';
  $('arEmbedPreview').innerHTML = dcHead() + (parts.length
    ? `<div class="ar-dc-embed" style="border-left-color:${color}">${parts.join('')}</div>`
    : '<p class="ar-dc-empty">Add a title, description or other content to preview the embed.</p>');
}

/* ─────────── Components V2 builder ─────────── */
function blankNode(kind) {
  if (kind === 'text') return { kind, content: '' };
  if (kind === 'separator') return { kind, divider: true };
  if (kind === 'media') return { kind, urls: [''] };
  if (kind === 'section') return { kind, content: '', thumbnail: '' };
  if (kind === 'links') return { kind, links: [{ label: '', url: '' }] };
  return { kind: 'container', accent: '#a435ff', children: [{ kind: 'text', content: '' }] };
}

function locate(path) {
  const tokens = String(path).split('.');
  let list = s.comps;
  for (let k = 0; k < tokens.length; k += 1) {
    const token = tokens[k];
    if (token === 'children') {
      const parent = list[Number(tokens[k - 1])];
      if (!parent) return null;
      list = parent.children;
      continue;
    }
    const index = Number(token);
    if (!Number.isInteger(index)) return null;
    if (k === tokens.length - 1) return { list, index, node: list[index] };
  }
  return null;
}

function compNodeHTML(node, path, isChild) {
  const head = (title) => `<div class="ar-node-head"><span class="ar-node-title">${title}</span>
    <div class="ar-node-actions">
      <button type="button" class="icon-btn-sm" data-comp-move="up" data-path="${path}" aria-label="Move up">↑</button>
      <button type="button" class="icon-btn-sm" data-comp-move="down" data-path="${path}" aria-label="Move down">↓</button>
      <button type="button" class="icon-btn-sm" data-comp-remove="${path}" aria-label="Remove component">✕</button>
    </div></div>`;
  if (node.kind === 'text') {
    return `<div class="ar-node">${head('Text')}<div class="ar-node-body">
      <textarea rows="3" maxlength="4000" data-comp-field="content" data-path="${path}" placeholder="Text supports Markdown and variables">${esc(node.content)}</textarea>
    </div></div>`;
  }
  if (node.kind === 'separator') {
    return `<div class="ar-node">${head('Separator')}<div class="ar-node-body">
      <label class="ar-check"><input type="checkbox" data-comp-field="divider" data-path="${path}" ${node.divider ? 'checked' : ''}> <span>Show a visible divider</span></label>
    </div></div>`;
  }
  if (node.kind === 'media') {
    return `<div class="ar-node">${head('Media Gallery')}<div class="ar-node-body">
      ${node.urls.map((url, i) => `<div class="ar-url-row">
        <input data-comp-url="${i}" data-path="${path}" value="${esc(url)}" placeholder="https://… (image URL)">
        <button type="button" class="icon-btn-sm" data-url-remove="${i}" data-path="${path}" aria-label="Remove image">✕</button></div>`).join('')}
      <button type="button" class="btn btn-ghost btn-sm" data-url-add="${path}">Add image</button>
    </div></div>`;
  }
  if (node.kind === 'section') {
    return `<div class="ar-node">${head('Section')}<div class="ar-node-body">
      <textarea rows="3" maxlength="4000" data-comp-field="content" data-path="${path}" placeholder="Section text">${esc(node.content)}</textarea>
      <input data-comp-field="thumbnail" data-path="${path}" value="${esc(node.thumbnail || '')}" placeholder="Thumbnail URL (optional)">
    </div></div>`;
  }
  if (node.kind === 'links') {
    return `<div class="ar-node">${head('Link Buttons')}<div class="ar-node-body">
      ${node.links.map((l, i) => `<div class="ar-field-row" style="grid-template-columns:1fr 2fr auto">
        <input data-link-label="${i}" data-path="${path}" value="${esc(l.label)}" maxlength="80" placeholder="Label">
        <input data-link-url="${i}" data-path="${path}" value="${esc(l.url)}" placeholder="https://…">
        <button type="button" class="icon-btn-sm" data-link-remove="${i}" data-path="${path}" aria-label="Remove link">✕</button></div>`).join('')}
      <button type="button" class="btn btn-ghost btn-sm" data-link-add="${path}">Add link</button>
      <p class="field-hint">Up to five buttons. Discord only allows HTTP(S) links.</p>
    </div></div>`;
  }
  return `<div class="ar-node">${head('Container')}<div class="ar-node-body">
    <div class="ar-color-row"><span class="ar-label">Accent</span>
      <input type="color" data-comp-field="accent" data-path="${path}" value="${/^#[0-9a-fA-F]{6}$/.test(node.accent) ? node.accent : '#a435ff'}">
      <span class="ar-swatch" style="background:${esc(node.accent || '#a435ff')}"></span>
      <span class="field-hint">Groups the components below in a coloured card.</span>
    </div>
    <div class="ar-child-list">
      ${(node.children || []).map((child, i) => compNodeHTML(child, `${path}.children.${i}`, true)).join('') || '<p class="field-hint">This container is empty.</p>'}
    </div>
    <div class="ar-add-row">
      <span class="ar-label">Add inside:</span>
      <button type="button" class="btn btn-ghost btn-sm" data-child-add="text" data-path="${path}">Text</button>
      <button type="button" class="btn btn-ghost btn-sm" data-child-add="separator" data-path="${path}">Separator</button>
      <button type="button" class="btn btn-ghost btn-sm" data-child-add="media" data-path="${path}">Media Gallery</button>
      <button type="button" class="btn btn-ghost btn-sm" data-child-add="links" data-path="${path}">Link Buttons</button>
    </div>
  </div></div>`;
}

function renderComponents() {
  $('arCompList').innerHTML = s.comps.length
    ? s.comps.map((node, i) => compNodeHTML(node, String(i), false)).join('')
    : '<p class="field-hint">No components yet. Add text, a section, a media gallery, a separator or link buttons.</p>';
  paintCounters();
}

function paintCounters() {
  const totals = { count: 0, text: 0, images: 0 };
  const walk = (nodes) => nodes.forEach(node => {
    totals.count += 1;
    if (node.kind === 'text' || node.kind === 'section') totals.text += String(node.content || '').length;
    if (node.kind === 'media') totals.images += (node.urls || []).filter(Boolean).length;
    if (node.kind === 'container') walk(node.children || []);
  });
  walk(s.comps);
  const paint = (el, value, max) => { el.textContent = `${value}/${max}`; el.classList.toggle('over', value > max); };
  paint($('arCompCount'), totals.count, MAX_COMPONENTS);
  paint($('arCompText'), totals.text, MAX_COMPONENT_TEXT);
  paint($('arCompImages'), totals.images, MAX_COMPONENT_IMAGES);
}

function previewNode(node) {
  if (node.kind === 'text') return `<div class="ar-dc-text">${esc(sampleText(node.content))}</div>`;
  if (node.kind === 'separator') return node.divider ? '<hr class="ar-dc-sep">' : '<div style="height:8px"></div>';
  if (node.kind === 'media') return `<div class="ar-dc-media">${(node.urls || []).filter(Boolean).map(u => `<img src="${esc(u)}" alt="" loading="lazy">`).join('')}</div>`;
  if (node.kind === 'section') return `${node.thumbnail ? `<img class="ar-dc-embed-thumb" src="${esc(node.thumbnail)}" alt="">` : ''}<div class="ar-dc-text">${esc(sampleText(node.content))}</div>`;
  if (node.kind === 'links') return `<div class="ar-dc-links">${(node.links || []).filter(l => l.label).map(l => `<span class="ar-dc-link">${esc(l.label)}</span>`).join('')}</div>`;
  const color = /^#[0-9a-fA-F]{6}$/.test(node.accent || '') ? node.accent : '#a435ff';
  return `<div class="ar-dc-container" style="border-left-color:${color}">${(node.children || []).map(previewNode).join('') || '<span class="ar-dc-empty">Empty container</span>'}</div>`;
}

function renderCompPreview() {
  const body = s.comps.length
    ? s.comps.map(previewNode).join('')
    : '<p class="ar-dc-empty">Add a component to preview the message.</p>';
  $('arCompPreview').innerHTML = dcHead() + body;
}

/* ─────────── Reactions ─────────── */
function renderReactions() {
  $('arReactionChips').innerHTML = s.reactions.map((emoji, i) =>
    `<span class="ar-chip">${esc(emoji)}<button type="button" data-reaction-remove="${i}" aria-label="Remove ${esc(emoji)}">✕</button></span>`).join('')
    || '<p class="field-hint">No reactions yet — pick up to three.</p>';
  updateCounters();
}

function renderEmojiGrid(filter) {
  const q = filter.trim().toLowerCase();
  const list = q ? EMOJI.filter(([e, name]) => name.includes(q) || e === q) : EMOJI;
  $('arEmojiGrid').innerHTML = list.map(([emoji, name]) =>
    `<button type="button" class="ar-emoji-btn" data-emoji="${esc(emoji)}" title="${esc(name)}" aria-label="${esc(name)}">${emoji}</button>`).join('')
    || '<p class="field-hint">No emoji match that search.</p>';
}

function addReaction(emoji) {
  const value = String(emoji || '').trim();
  if (!value) return;
  if (s.reactions.includes(value)) return;
  if (s.reactions.length >= 3) { showModalError('A reaction response can use at most three emoji.'); return; }
  s.reactions.push(value);
  showModalError('');
  renderReactions();
}

/* ─────────── Collect + save ─────────── */
function collect() {
  const errors = [];
  const trigger = $('arTrigger').value.trim();
  if (!trigger) errors.push('A trigger is required.');
  if (trigger.length > 200) errors.push('Triggers are limited to 200 characters.');
  const cooldownSeconds = Number($('arCooldown').value);
  if (!Number.isInteger(cooldownSeconds) || cooldownSeconds < 0 || cooldownSeconds > 86400) errors.push('Cooldown must be a whole number between 0 and 86,400 seconds.');

  const rule = {
    id: s.draft.id,
    enabled: $('arRuleEnabled').checked,
    trigger,
    wildcard: $('arWildcard').checked,
    type: s.draft.type,
    text: '',
    embed: null,
    reactions: [],
    components: [],
    allowedChannels: [...multi.arAllowedChannels.selected],
    ignoredChannels: [...multi.arIgnoredChannels.selected],
    requiredRoles: [...multi.arAllowedRoles.selected],
    ignoredRoles: [...multi.arIgnoredRoles.selected],
    cooldownSeconds: Number.isInteger(cooldownSeconds) ? cooldownSeconds : 10,
  };

  if (rule.type === 'text') {
    const text = $('arText').value;
    if (!text.trim()) errors.push('Write the message the bot should send.');
    if (text.length > 2000) errors.push('Messages are limited to 2,000 characters.');
    rule.text = text;
  } else if (rule.type === 'components') {
    const totals = countComps();
    if (!s.comps.length) errors.push('Add at least one component.');
    if (totals.count > MAX_COMPONENTS) errors.push(`Discord allows at most ${MAX_COMPONENTS} components.`);
    if (totals.text > MAX_COMPONENT_TEXT) errors.push(`Component text is limited to ${MAX_COMPONENT_TEXT} characters.`);
    if (totals.images > MAX_COMPONENT_IMAGES) errors.push(`Media galleries are limited to ${MAX_COMPONENT_IMAGES} images.`);
    s.comps.forEach((node, i) => {
      if ((node.kind === 'text' || node.kind === 'section') && !String(node.content || '').trim()) errors.push(`Component ${i + 1} needs text.`);
      if (node.kind === 'media' && !(node.urls || []).some(Boolean)) errors.push(`Component ${i + 1} needs at least one image URL.`);
      if (node.kind === 'links' && !(node.links || []).some(l => l.label.trim() && l.url.trim())) errors.push(`Component ${i + 1} needs at least one link with a label and URL.`);
    });
    rule.components = s.comps;
  } else if (rule.type === 'embed') {
    const embed = readEmbed();
    const urlKeys = [['url', embed.url], ['authorUrl', embed.authorUrl], ['authorIcon', embed.authorIcon], ['image', embed.image], ['thumbnail', embed.thumbnail], ['footerIcon', embed.footerIcon]];
    for (const [key, value] of urlKeys) {
      if (!value) continue;
      try { const u = new URL(value); if (!['http:', 'https:'].includes(u.protocol)) throw Error(); }
      catch { errors.push(`${key} must be a valid http(s) URL.`); }
    }
    if (embed.color && !/^#[0-9a-fA-F]{6}$/.test(embed.color)) errors.push('Colour must be a six-digit hex value like #a435ff.');
    if (embed.url && !embed.title.trim()) errors.push('A title URL needs a title.');
    if (!embed.title.trim() && !embed.description.trim() && !embed.author.trim() && !embed.footer.trim() && !embed.image && !embed.thumbnail && !embed.fields.length) {
      errors.push('Add some embed content first.');
    }
    rule.embed = embed;
  } else {
    if (!s.reactions.length) errors.push('Pick at least one emoji.');
    if (s.reactions.length > 3) errors.push('Use at most three emoji.');
    rule.reactions = [...s.reactions];
  }
  return { errors, rule };
}

function countComps() {
  const totals = { count: 0, text: 0, images: 0 };
  const walk = (nodes) => nodes.forEach(node => {
    totals.count += 1;
    if (node.kind === 'text' || node.kind === 'section') totals.text += String(node.content || '').length;
    if (node.kind === 'media') totals.images += (node.urls || []).filter(Boolean).length;
    if (node.kind === 'container') walk(node.children || []);
  });
  walk(s.comps);
  return totals;
}

function saveModal() {
  const { errors, rule } = collect();
  if (errors.length) { showModalError(errors[0]); return; }
  showModalError('');
  if (s.editing == null) {
    if (s.config.rules.length >= MAX_RULES) { showModalError(`This module keeps at most ${MAX_RULES} responses.`); return; }
    s.config.rules.push(rule);
  } else {
    s.config.rules[s.editing] = rule;
  }
  closeModal(true);
  render();
  setDirty(true);
  $('arMessage').textContent = `${s.editing == null ? 'Response added' : 'Response updated'} in the draft. Press “Save changes” to make it live.`;
}

async function saveSettings() {
  if (!s.config) return;
  const btn = $('arSave');
  const gen = s.generation;
  btn.disabled = true;
  try {
    const config = {
      enabled: $('arEnabled').checked,
      ignoredChannels: [...new Set($('arExcluded').value.split(/[\s,]+/).filter(Boolean))],
      rules: s.config.rules,
    };
    const data = await request('/api/autoresponder', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guildId: s.guild, revision: s.revision, config }),
    });
    if (gen !== s.generation) return;
    s.revision = data.revision;
    s.config = data.config;
    setDirty(false);
    render();
    audit(data.audit);
    $('arMessage').textContent = `Saved · revision ${data.revision}. The module is ${data.config.enabled ? 'live' : 'disabled'}.`;
    O().toast('Autoresponder settings saved.', 'success');
  } catch (e) {
    if (gen === s.generation) {
      if (e.status === 401 || e.status === 403) clear();
      error(e);
      O().toast(e.message, 'error');
    }
  } finally {
    if (gen === s.generation) btn.disabled = !s.dirty;
  }
}

/* ─────────── Event wiring ─────────── */
function insertAtFocus(text) {
  const el = s.lastFocus;
  if (!el) return;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, start) + text + el.value.slice(end);
  el.selectionStart = el.selectionEnd = start + text.length;
  el.focus();
  if (el.id === 'arText') updateCounters();
  if (el.id === 'arEmbedDescription' || el.id === 'arEmbedTitle') renderEmbedPreview();
  if (el.dataset && el.dataset.path) { paintCounters(); renderCompPreview(); }
}

document.addEventListener('DOMContentLoaded', () => {
  /* Toolbar */
  $('arLoad').addEventListener('click', () => {
    if (s.dirty && !confirm('Reload from the server and discard unsaved changes?')) return;
    s.config = null;
    load(true);
  });
  $('arSave').addEventListener('click', saveSettings);
  $('arNew').addEventListener('click', () => {
    if (!s.config) return;
    if (s.config.rules.length >= MAX_RULES) { O().toast(`At most ${MAX_RULES} responses.`, 'error'); return; }
    openModal(null);
  });
  $('arEnabled').addEventListener('change', event => {
    if (!s.config) return;
    s.config.enabled = event.target.checked;
    setEnabledUI(event.target.checked);
    setDirty(true);
  });

  /* List actions */
  $('arList').addEventListener('click', event => {
    const btn = event.target.closest('[data-act]');
    if (!btn) return;
    const index = Number(btn.dataset.index);
    const action = btn.dataset.act;
    if (action === 'edit') { openModal(index); return; }
    if (action === 'delete') {
      if (!confirm('Remove this response from the draft?')) return;
      s.config.rules.splice(index, 1);
    } else if (action === 'copy') {
      if (s.config.rules.length >= MAX_RULES) { O().toast(`At most ${MAX_RULES} responses.`, 'error'); return; }
      const copy = clone(s.config.rules[index]);
      copy.id = uuid();
      copy.trigger = `${copy.trigger} copy`.slice(0, 200);
      s.config.rules.splice(index + 1, 0, copy);
    } else {
      const target = index + (action === 'up' ? -1 : 1);
      if (target < 0 || target >= s.config.rules.length) return;
      [s.config.rules[index], s.config.rules[target]] = [s.config.rules[target], s.config.rules[index]];
    }
    render();
    setDirty(true);
  });

  /* Module-wide excluded channels */
  $('arExcluded').addEventListener('change', () => { renderChannelChecks(); setDirty(true); });
  $('arChannels').addEventListener('change', event => {
    const id = event.target.dataset.channel;
    if (!id) return;
    const ids = new Set($('arExcluded').value.split(/[\s,]+/).filter(Boolean));
    if (event.target.checked) ids.add(id); else ids.delete(id);
    $('arExcluded').value = [...ids].join(', ');
    setDirty(true);
  });

  /* Modal */
  document.querySelectorAll('[data-ar-close]').forEach(el => el.addEventListener('click', () => closeModal(true)));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !$('arModal').hidden) closeModal(true);
  });
  $('arModalSave').addEventListener('click', saveModal);
  $('arTrigger').addEventListener('input', updateCounters);
  $('arText').addEventListener('input', updateCounters);
  $('arModal').addEventListener('focusin', event => {
    const el = event.target;
    if (el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && ['text', 'search', ''].includes(el.type)))) s.lastFocus = el;
  });

  document.querySelectorAll('.ar-type').forEach(btn => btn.addEventListener('click', () => setType(btn.dataset.type)));

  /* Embed editor */
  $('arColorBtn').addEventListener('click', () => $('arColorPick').click());
  $('arColorPick').addEventListener('input', e => { $('arColor').value = e.target.value; paintSwatch(); renderEmbedPreview(); });
  $('arColor').addEventListener('input', () => { paintSwatch(); renderEmbedPreview(); });
  ['arEmbedTitle', 'arEmbedUrl', 'arEmbedDescription', 'arAuthor', 'arAuthorUrl', 'arAuthorIcon', 'arEmbedImage', 'arEmbedThumb', 'arFooter', 'arFooterIcon']
    .forEach(id => $(id).addEventListener('input', renderEmbedPreview));
  $('arFieldAdd').addEventListener('click', () => {
    if (s.embedFields.length >= 25) return;
    s.embedFields.push({ name: '', value: '', inline: false });
    renderFields();
  });
  $('arFieldList').addEventListener('input', event => {
    const nameIndex = event.target.dataset.fieldName;
    const valueIndex = event.target.dataset.fieldValue;
    const inlineIndex = event.target.dataset.fieldInline;
    if (nameIndex != null) s.embedFields[Number(nameIndex)].name = event.target.value;
    else if (valueIndex != null) s.embedFields[Number(valueIndex)].value = event.target.value;
    else if (inlineIndex != null) s.embedFields[Number(inlineIndex)].inline = event.target.checked;
    else return;
    renderEmbedPreview();
  });
  $('arFieldList').addEventListener('click', event => {
    const btn = event.target.closest('[data-field-remove]');
    if (!btn) return;
    s.embedFields.splice(Number(btn.dataset.fieldRemove), 1);
    renderFields();
    renderEmbedPreview();
  });
  $('arEmbedSave').addEventListener('click', () => {
    const embed = readEmbed();
    if (embed.color && !/^#[0-9a-fA-F]{6}$/.test(embed.color)) { $('arEmbedStatus').textContent = 'Colour must be #rrggbb.'; return; }
    $('arEmbedStatus').textContent = `Saved — press “${$('arModalSave').textContent}” to keep it.`;
    renderEmbedPreview();
  });
  $('arUseTemplate').addEventListener('click', () => {
    const chosen = s.templates.find(t => t.id === $('arTemplate').value);
    if (!chosen) { $('arEmbedStatus').textContent = 'Choose a saved template first.'; return; }
    fillEmbedInputs(clone(chosen.embed));
    s.embedFields = (chosen.embed?.fields || []).map(f => ({ ...f }));
    renderFields();
    renderEmbedPreview();
    $('arEmbedStatus').textContent = `Loaded “${chosen.name}”. Later template edits do not update this response.`;
  });

  /* Components builder */
  $('arCompList').addEventListener('input', event => {
    const path = event.target.dataset.path;
    if (!path) return;
    const found = locate(path);
    if (!found) return;
    const node = found.node;
    const field = event.target.dataset.compField;
    if (field === 'content' || field === 'thumbnail') node[field] = event.target.value;
    else if (field === 'divider') node.divider = event.target.checked;
    else if (field === 'accent') node.accent = event.target.value;
    else if (event.target.dataset.compUrl != null) node.urls[Number(event.target.dataset.compUrl)] = event.target.value;
    else if (event.target.dataset.linkLabel != null) node.links[Number(event.target.dataset.linkLabel)].label = event.target.value;
    else if (event.target.dataset.linkUrl != null) node.links[Number(event.target.dataset.linkUrl)].url = event.target.value;
    else return;
    paintCounters();
    renderCompPreview();
  });
  const compClick = event => {
    const target = event.target.closest('button');
    if (!target) return;
    let handled = true;
    if (target.dataset.addNode) {
      if (countComps().count >= MAX_COMPONENTS) { $('arCompStatus').textContent = `At most ${MAX_COMPONENTS} components.`; return; }
      s.comps.push(blankNode(target.dataset.addNode));
      renderComponents(); renderCompPreview();
    } else if (target.dataset.childAdd) {
      const found = locate(target.dataset.path);
      if (!found) return;
      found.node.children.push(blankNode(target.dataset.childAdd));
      renderComponents(); renderCompPreview();
    } else if (target.dataset.compRemove) {
      const found = locate(target.dataset.compRemove);
      if (!found) return;
      found.list.splice(found.index, 1);
      renderComponents(); renderCompPreview();
    } else if (target.dataset.compMove) {
      const found = locate(target.dataset.path);
      if (!found) return;
      const next = found.index + (target.dataset.compMove === 'up' ? -1 : 1);
      if (next < 0 || next >= found.list.length) return;
      [found.list[found.index], found.list[next]] = [found.list[next], found.list[found.index]];
      renderComponents(); renderCompPreview();
    } else if (target.dataset.urlAdd) {
      const found = locate(target.dataset.urlAdd);
      if (!found) return;
      if (found.node.urls.length >= 10) { $('arCompStatus').textContent = 'A gallery holds at most 10 images.'; return; }
      found.node.urls.push('');
      renderComponents(); renderCompPreview();
    } else if (target.dataset.urlRemove != null) {
      const found = locate(target.dataset.path);
      if (!found) return;
      found.node.urls.splice(Number(target.dataset.urlRemove), 1);
      if (!found.node.urls.length) found.node.urls.push('');
      renderComponents(); renderCompPreview();
    } else if (target.dataset.linkAdd) {
      const found = locate(target.dataset.linkAdd);
      if (!found) return;
      if (found.node.links.length >= 5) { $('arCompStatus').textContent = 'At most five link buttons.'; return; }
      found.node.links.push({ label: '', url: '' });
      renderComponents(); renderCompPreview();
    } else if (target.dataset.linkRemove != null) {
      const found = locate(target.dataset.path);
      if (!found) return;
      found.node.links.splice(Number(target.dataset.linkRemove), 1);
      if (!found.node.links.length) found.node.links.push({ label: '', url: '' });
      renderComponents(); renderCompPreview();
    } else handled = false;
    if (handled) paintCounters();
  };
  $('arCompList').addEventListener('click', compClick);
  $('arCompAdd').addEventListener('click', compClick);
  $('arCompSave').addEventListener('click', () => {
    const totals = countComps();
    if (!s.comps.length) { $('arCompStatus').textContent = 'Add at least one component.'; return; }
    if (totals.count > MAX_COMPONENTS || totals.text > MAX_COMPONENT_TEXT || totals.images > MAX_COMPONENT_IMAGES) {
      $('arCompStatus').textContent = 'Over a Discord limit — trim the components.';
      return;
    }
    $('arCompStatus').textContent = `Saved — press “${$('arModalSave').textContent}” to keep it.`;
    renderCompPreview();
  });

  /* Reactions */
  $('arReactionChips').addEventListener('click', event => {
    const btn = event.target.closest('[data-reaction-remove]');
    if (!btn) return;
    s.reactions.splice(Number(btn.dataset.reactionRemove), 1);
    renderReactions();
  });
  $('arEmojiToggle').addEventListener('click', () => {
    const panel = $('arEmojiPanel');
    panel.hidden = !panel.hidden;
    $('arEmojiToggle').setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) $('arEmojiSearch').focus();
  });
  $('arEmojiSearch').addEventListener('input', event => renderEmojiGrid(event.target.value));
  $('arEmojiGrid').addEventListener('click', event => {
    const btn = event.target.closest('[data-emoji]');
    if (!btn) return;
    addReaction(btn.dataset.emoji);
  });
  $('arReactionInput').addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addReaction(event.target.value);
    event.target.value = '';
  });

  /* Multi-selects */
  document.querySelectorAll('.ar-multi').forEach(root => {
    root.addEventListener('click', event => {
      const id = root.id;
      const store = multi[id];
      if (!store) return;
      const btn = event.target.closest('.ar-multi-btn');
      if (btn) {
        const panel = root.querySelector('.ar-multi-panel');
        panel.hidden = !panel.hidden;
        btn.setAttribute('aria-expanded', String(!panel.hidden));
        if (!panel.hidden) root.querySelector('.ar-multi-search').focus();
        return;
      }
      const clear = event.target.closest('.ar-multi-clear');
      if (clear) { store.selected = []; paintMulti(id); applyMultiToDraft(id); return; }
    });
    root.addEventListener('change', event => {
      if (!event.target.matches('.ar-multi-list input[type="checkbox"]')) return;
      const store = multi[root.id];
      const value = event.target.value;
      if (event.target.checked) { if (!store.selected.includes(value)) store.selected.push(value); }
      else store.selected = store.selected.filter(v => v !== value);
      paintMulti(root.id);
      applyMultiToDraft(root.id);
    });
    root.addEventListener('input', event => {
      if (!event.target.matches('.ar-multi-search')) return;
      const q = event.target.value.trim().toLowerCase();
      const list = root.querySelector('.ar-multi-list');
      const store = multi[root.id];
      list.querySelectorAll('.ar-multi-item').forEach(item => {
        item.hidden = Boolean(q) && !item.textContent.toLowerCase().includes(q);
      });
    });
  });
  document.addEventListener('click', event => {
    document.querySelectorAll('.ar-multi').forEach(root => {
      if (root.contains(event.target)) return;
      const panel = root.querySelector('.ar-multi-panel');
      if (panel && !panel.hidden) {
        panel.hidden = true;
        root.querySelector('.ar-multi-btn').setAttribute('aria-expanded', 'false');
      }
    });
  });

  /* Wildcard / advanced */
  $('arWildcard').addEventListener('change', () => { if (s.draft) s.draft.wildcard = $('arWildcard').checked; });

  /* Variables */
  $('arVarList').innerHTML = VARS.map(([code, description]) =>
    `<button type="button" class="ar-var" data-var="${esc(code)}"><code>${esc(code)}</code><span>${esc(description)}</span></button>`).join('');
  $('arVarList').addEventListener('click', event => {
    const btn = event.target.closest('[data-var]');
    if (!btn) return;
    if (!s.lastFocus) { O().toast('Click a text box first, then insert a variable.', 'error'); return; }
    insertAtFocus(btn.dataset.var);
  });

  document.addEventListener('management-session-changed', event => {
    if (!event.detail.signedIn) {
      clear();
      $('arMessage').textContent = 'Sign in with Discord using an account that holds the Developer Role or a Management Role.';
    }
  });
});

function applyMultiToDraft(id) {
  if (!s.draft) return;
  const values = [...multi[id].selected];
  if (id === 'arAllowedChannels') s.draft.allowedChannels = values;
  else if (id === 'arIgnoredChannels') s.draft.ignoredChannels = values;
  else if (id === 'arAllowedRoles') s.draft.requiredRoles = values;
  else if (id === 'arIgnoredRoles') s.draft.ignoredRoles = values;
}

window.renderAutoresponder = async () => {
  try {
    await request('/api/management-auth/admin-check');
    await load();
  } catch (e) {
    clear();
    error(e);
  }
};
})();
