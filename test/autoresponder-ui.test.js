'use strict';
/* Autoresponder UI — jsdom against a mocked dashboard API.
 * Covers the Dyno-style flow: modal, counters, scopes, embed/component/reaction builders, saving,
 * and conflict handling. No browser and no Discord: this is a DOM-level regression test. */
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'dashboard/public/index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'dashboard/public/js/autoresponder.js'), 'utf8');

const stub = `
window.Orchard = {
  escapeHtml: v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  toast: (m, t) => { window.__toasts.push([m, t]); },
  fmtDateTime: v => v,
};
window.__toasts = [];
`;

const page = html.replace('</body>', () => `<script>${stub}</script>\n<script>${js}</script>\n</body>`);

const state = {
  revision: 1,
  config: { enabled: false, ignoredChannels: [], rules: [] },
  puts: [],
};

const dom = new JSDOM(page, {
  runScripts: 'dangerously',
  url: 'https://dashboard.test/',
  beforeParse(window) {
    window.fetch = async (url, options = {}) => {
      const u = String(url);
      const json = body => ({ ok: true, status: 200, json: async () => body });
      if (u.startsWith('/api/management-auth/admin-check')) return json({ ok: true, developer: true });
      if (u.startsWith('/api/autoresponder?') || u === '/api/autoresponder') {
        if ((options.method || 'GET') === 'PUT') {
          const body = JSON.parse(options.body);
          state.puts.push(body);
          state.revision += 1;
          state.config = body.config;
          return json({ ok: true, revision: state.revision, config: body.config, audit: [] });
        }
        return json({
          guildId: 'g1', revision: state.revision, config: state.config, audit: [],
          channels: [{ id: '100000000000000001', name: 'general' }, { id: '100000000000000002', name: 'support' }],
          roles: [{ id: '200000000000000001', name: 'Member' }, { id: '200000000000000002', name: 'Staff' }],
        });
      }
      if (u.startsWith('/api/embeds')) return json({ templates: [] });
      return json({});
    };
  },
});

const { window } = dom;
const { document } = window;
const $ = id => document.getElementById(id);
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const input = (el, value) => { el.value = value; el.dispatchEvent(new window.Event('input', { bubbles: true })); };
const change = el => el.dispatchEvent(new window.Event('change', { bubbles: true }));
const tick = () => new Promise(r => setTimeout(r, 30));
const assert = require('node:assert/strict');

(async () => {
  await window.renderAutoresponder();
  await tick();

  assert.match($('arMessage').textContent, /0 responses/);
  assert.match($('arList').textContent, /There are no auto responses/);
  assert.match($('arCount').textContent, /\(0\/10\)/);
  assert.equal($('arSave').disabled, true);

  // ── Message response ───────────────────────────────────────────────────
  click($('arNew'));
  assert.equal($('arModal').hidden, false, 'modal opens');
  input($('arTrigger'), 'Help');
  assert.equal($('arTriggerLen').textContent, '4 Characters');
  input($('arText'), 'LALALA');
  assert.equal($('arTextLen').textContent, '6 Characters');
  assert.equal($('arTextArea').hidden, false);

  // scope selectors: open allowed channels, tick #general
  click($('arAllowedChannels').querySelector('.ar-multi-btn'));
  const box = $('arAllowedChannels').querySelector('input[value="100000000000000001"]');
  box.checked = true;
  box.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal($('arAllowedChannels').querySelector('.ar-multi-label').textContent, '#general');

  click($('arWildcard'));
  $('arWildcard').checked = true;
  change($('arWildcard'));

  click($('arModalSave'));
  assert.equal($('arModal').hidden, true, 'modal closes on save');
  assert.match($('arList').textContent, /Help/);
  assert.equal($('arSave').disabled, false, 'dirty');
  assert.match($('arCount').textContent, /\(1\/10\)/);

  // ── Save to server ─────────────────────────────────────────────────────
  click($('arSave'));
  await tick();
  assert.equal(state.puts.length, 1);
  const rule = state.puts[0].config.rules[0];
  assert.equal(rule.trigger, 'Help');
  assert.equal(rule.text, 'LALALA');
  assert.deepEqual(rule.allowedChannels, ['100000000000000001']);
  assert.equal(rule.wildcard, true);
  assert.equal($('arSave').disabled, true, 'clean after save');
  assert.equal(window.__toasts.at(-1)[0], 'Autoresponder settings saved.');
  assert.equal(window.__toasts.at(-1)[1], 'success');

  // ── Embed response ─────────────────────────────────────────────────────
  click($('arNew'));
  click(document.querySelector('.ar-type[data-type="embed"]'));
  assert.equal($('arEmbedArea').hidden, false);
  assert.equal($('arTextArea').hidden, true);
  input($('arTrigger'), 'rules');
  input($('arEmbedTitle'), 'lala');
  input($('arEmbedDescription'), 'ALALALALA');
  assert.match($('arEmbedPreview').innerHTML, /lala/);
  assert.match($('arEmbedPreview').innerHTML, /ar-dc-embed/);
  click($('arFieldAdd'));
  input($('arFieldList').querySelector('[data-field-name="0"]'), 'Field A');
  input($('arFieldList').querySelector('[data-field-value="0"]'), 'Value A');
  click($('arEmbedSave'));
  assert.match($('arEmbedStatus').textContent, /Saved/);
  click($('arModalSave'));
  assert.match($('arList').textContent, /rules/);
  assert.match($('arList').textContent, /Embed/);

  // ── Components V2 ──────────────────────────────────────────────────────
  click($('arNew'));
  click(document.querySelector('.ar-type[data-type="components"]'));
  assert.equal($('arComponentsArea').hidden, false);
  input($('arTrigger'), 'panel');
  click(document.querySelector('[data-add-node="text"]'));
  input($('arCompList').querySelector('textarea'), 'Hello {user}');
  assert.match($('arCompText').textContent, /^11\/4000$|^12\/4000$/);
  click(document.querySelector('[data-add-node="links"]'));
  const linkInputs = $('arCompList').querySelectorAll('input[placeholder="Label"]');
  input(linkInputs[0], 'Docs');
  input($('arCompList').querySelector('input[placeholder="https://…"]'), 'https://example.com');
  click(document.querySelector('[data-add-node="container"]'));
  assert.match($('arCompPreview').innerHTML, /ar-dc-container/);
  click(document.querySelector('[data-add-node="separator"]'));
  assert.match($('arCompPreview').innerHTML, /ar-dc-sep/);
  assert.match($('arCompCount').textContent, /^5\/40$/);
  // remove a node
  click($('arCompList').querySelector('[data-comp-remove="3"]'));
  assert.match($('arCompCount').textContent, /^4\/40$/);
  click($('arCompSave'));
  assert.match($('arCompStatus').textContent, /Saved/);
  click($('arModalSave'));
  assert.match($('arList').textContent, /Components V2/);

  // ── Reaction response ──────────────────────────────────────────────────
  click($('arNew'));
  click(document.querySelector('.ar-type[data-type="reaction"]'));
  assert.equal($('arReactionArea').hidden, false);
  input($('arTrigger'), 'wave');
  click($('arEmojiToggle'));
  assert.equal($('arEmojiPanel').hidden, false);
  input($('arEmojiSearch'), 'wave');
  assert.match($('arEmojiGrid').textContent, /👋/);
  click($('arEmojiGrid').querySelector('[data-emoji]'));
  assert.match($('arReactionChips').textContent, /👋/);
  assert.equal($('arReactionLen').textContent, '1/3');
  click($('arEmojiGrid').querySelector('[data-emoji]')); // duplicate ignored
  assert.equal($('arReactionLen').textContent, '1/3');
  // 3rd/4th
  click($('arEmojiToggle'));
  input($('arEmojiSearch'), '');
  const buttons = $('arEmojiGrid').querySelectorAll('[data-emoji]');
  click(buttons[13]); click(buttons[26]); click(buttons[40]);
  assert.equal($('arReactionLen').textContent, '3/3');
  assert.match($('arModalError').textContent, /at most three/);

  // validation: empty trigger
  input($('arTrigger'), '');
  click($('arModalSave'));
  assert.match($('arModalError').textContent, /trigger is required/i);
  input($('arTrigger'), 'wave');
  click($('arModalSave'));
  assert.equal($('arModal').hidden, true);

  // ── Reorder, duplicate, delete ─────────────────────────────────────────
  const before = $('arList').querySelectorAll('.ar-card').length;
  click($('arList').querySelector('[data-act="copy"][data-index="0"]'));
  assert.equal($('arList').querySelectorAll('.ar-card').length, before + 1);
  window.confirm = () => true;
  click($('arList').querySelector('[data-act="delete"][data-index="1"]'));
  assert.equal($('arList').querySelectorAll('.ar-card').length, before);

  // ── Enable toggle + module save ────────────────────────────────────────
  const toggle = $('arEnabled');
  toggle.checked = true;
  change(toggle);
  assert.equal($('arStateLabel').textContent, 'Enabled');
  assert.equal($('arSave').disabled, false);
  click($('arSave'));
  await tick();
  assert.equal(state.puts.at(-1).config.enabled, true);
  const saved = state.puts.at(-1).config.rules;
  assert.ok(saved.some(r => r.type === 'embed' && r.embed.title === 'lala'));
  const comp = saved.find(r => r.type === 'components');
  assert.ok(comp.components.length >= 3);
  assert.equal(comp.components[0].kind, 'text');
  assert.ok(saved.some(r => r.type === 'reaction' && r.reactions.length === 3));

  // ── 409 conflict surfaces ──────────────────────────────────────────────
  window.fetch = async () => ({ ok: false, status: 409, json: async () => ({ error: 'Settings changed in another session. Reload before saving.' }) });
  $('arEnabled').checked = false; change($('arEnabled'));
  click($('arSave'));
  await tick();
  assert.match($('arMessage').textContent, /changed in another session/);

  // ── Legacy Components V2 rule (text only) opens as a text component ────
  state.config.rules.push({
    id: '99999999-9999-4999-8999-999999999999', enabled: true, trigger: 'legacy', wildcard: false, type: 'components',
    text: 'Old style component text', embed: null, reactions: [], allowedChannels: [], ignoredChannels: [],
    requiredRoles: [], ignoredRoles: [], cooldownSeconds: 0,
  });
  window.fetch = async (url, options = {}) => {
    const u = String(url);
    const json = body => ({ ok: true, status: 200, json: async () => body });
    if (u.startsWith('/api/management-auth/admin-check')) return json({ ok: true });
    if (u.startsWith('/api/autoresponder?')) return json({ guildId: 'g1', revision: state.revision, config: state.config, audit: [], channels: [], roles: [] });
    if (u.startsWith('/api/embeds')) return json({ templates: [] });
    return json({});
  };
  window.confirm = () => true;
  click($('arLoad'));
  await tick();
  const legacyIndex = state.config.rules.length - 1;
  click($('arList').querySelector(`[data-act="edit"][data-index="${legacyIndex}"]`));
  const seeded = $('arCompList').querySelector('textarea');
  assert.equal(seeded.value, 'Old style component text', 'legacy text becomes a text component');
  click(document.querySelector('#arModal [data-ar-close]'));

  console.log('Autoresponder UI (jsdom, mocked API): modal flow, counters, scopes, embed/component/reaction builders, save + conflict handling.');
})().catch(err => { console.error(err); process.exitCode = 1; });
