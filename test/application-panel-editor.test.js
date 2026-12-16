'use strict';
/**
 * Application panel editor — the picker embed members see before they start an application.
 *
 * Part one exercises the payload builder directly (defaults stay byte-identical for servers that
 * never edited the panel, edits win, Discord limits are enforced). Part two drives the real
 * dashboard router with a mocked Discord client and checks that saves persist to the guild config
 * and rewrite the message that is already posted.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-app-panel-'));
process.env.ORCHARD_DATA_DIR = dataDir;

const express = require('express');
const store = require('../src/store');
const applicationPanels = require('../src/applicationPanels');
const { applicationPanel, applicationPanelDefaults } = require('../src/applications');

const GUILD = '880000000000000001';
const CHANNEL = '880000000000000002';
const MESSAGE = '880000000000000003';
const PORT = 3834;

const toJson = value => (value && typeof value.toJSON === 'function' ? value.toJSON() : value);
const edits = [];
const postedMessage = {
  id: MESSAGE,
  edit: async payload => {
    edits.push({ embeds: (payload.embeds || []).map(toJson), components: (payload.components || []).map(toJson) });
    return true;
  },
};
const client = {
  isReady: () => true,
  user: { id: '880000000000000099' },
  guilds: {
    cache: new Map([[GUILD, { id: GUILD }]]),
    fetch: async () => ({
      channels: {
        fetch: async id => (id === CHANNEL
          ? { id: CHANNEL, isTextBased: () => true, messages: { fetch: async messageId => (messageId === MESSAGE ? postedMessage : null) } }
          : null),
      },
    }),
  },
};

function buildApp(withSession) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (withSession) {
      req.discordRoleAuth = true;
      req.managementGuildId = GUILD;
      req.managementUser = { id: '880000000000000090', username: 'manager.one' };
    }
    next();
  });
  app.use('/api/applications', require('../dashboard/routes/applications')({ client }));
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message })); // eslint-disable-line no-unused-vars
  return app;
}

const validPanel = () => ({
  title: 'Apply to Tiger Market',
  description: 'Pick the application you want to send.',
  color: '#00FF88',
  imageUrl: 'https://example.com/banner.png',
  footer: '',
  options: [
    { value: 'staff', label: 'Join the team', description: 'Support Staff application', emoji: '✨' },
    { value: 'media', label: 'Media rank', description: 'Media application', emoji: '📹' },
  ],
});

(async () => {
  // ── Payload builder ──────────────────────────────────────────────────────
  const defaults = applicationPanelDefaults({});
  assert.equal(defaults.title, 'Tiger Market Applications');
  assert.equal(defaults.footer, 'Tiger Market Applications');
  assert.deepEqual(defaults.options.map(option => option.value), ['staff', 'media'], 'both application types are offered');

  const untouched = applicationPanel({}).embeds[0].toJSON();
  assert.equal(untouched.color, 0xF06D0F, 'the default panel keeps the orange accent');
  assert.equal(untouched.title, 'Tiger Market Applications');
  assert.equal(untouched.footer.text, 'Tiger Market Applications');
  assert.match(untouched.description, /Select Support Staff below/, 'the legacy body is unchanged');
  assert.equal(applicationPanel({}).components[0].toJSON().components[0].custom_id, 'application:create');

  const legacy = applicationPanel({ applications: { staff: { panelDescription: 'Custom staff text' }, media: {} } });
  assert.match(legacy.embeds[0].toJSON().description, /Custom staff text/, 'the per-type panel text still feeds the default');

  const overridden = applicationPanels.resolvePanel(
    { title: 'Apply', description: 'Body', color: '#123456', footer: '', options: { staff: { label: 'Staff!' } } },
    defaults,
  );
  assert.equal(overridden.title, 'Apply');
  assert.equal(overridden.color, '#123456');
  assert.equal(overridden.footer, '', 'an empty footer removes it');
  assert.equal(overridden.options[0].label, 'Staff!');
  assert.equal(overridden.options[0].description, defaults.options[0].description, 'untouched fields keep their default');
  assert.equal(overridden.options[1].label, defaults.options[1].label);

  const corrupt = applicationPanels.resolvePanel({ color: 'blue', imageUrl: 'javascript:alert(1)', title: 42 }, defaults);
  assert.equal(corrupt.color, '#F06D0F', 'a corrupt colour falls back');
  assert.equal(corrupt.imageUrl, '', 'a non-http image is dropped');
  assert.equal(corrupt.title, 'Tiger Market Applications');

  assert.equal(applicationPanels.validatePanel(validPanel(), defaults).ok, true);
  const rejected = applicationPanels.validatePanel({ title: '', description: '', color: 'purple', imageUrl: 'ftp://x', options: [{ value: 'bogus', label: 'x' }] }, defaults);
  assert.equal(rejected.ok, false);
  assert.ok(rejected.errors.some(error => /title is required/i.test(error)));
  assert.ok(rejected.errors.some(error => /colour/i.test(error)));
  assert.ok(rejected.errors.some(error => /image URL/i.test(error)));
  assert.ok(rejected.errors.some(error => /Unknown application type/i.test(error)));
  assert.equal(applicationPanels.validatePanel({ ...validPanel(), options: [{ value: 'staff', label: 'x'.repeat(101), description: 'y' }] }, defaults).ok, false);

  // ── Routes ───────────────────────────────────────────────────────────────
  await store.setGuild(GUILD, {
    applicationPanelChannelId: CHANNEL,
    applicationPanelMessageId: MESSAGE,
    applicationPanelPostedAt: new Date().toISOString(),
    applicationReviewChannelId: '880000000000000011',
    mediaApplicationReviewChannelId: '880000000000000012',
    mediaApplicationRoleId: '880000000000000013',
  });

  const server = await new Promise(resolve => { const s = buildApp(true).listen(PORT, '127.0.0.1', () => resolve(s)); });
  const anon = await new Promise(resolve => { const s = buildApp(false).listen(PORT + 1, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${PORT}`;
  const call = async (method, url, body, root = base) => {
    const res = await fetch(root + url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  try {
    assert.equal((await call('GET', '/api/applications/panel', undefined, `http://127.0.0.1:${PORT + 1}`)).status, 401, 'the editor requires a dashboard session');

    const loaded = await call('GET', '/api/applications/panel');
    assert.equal(loaded.status, 200);
    assert.equal(loaded.body.panel.title, 'Tiger Market Applications');
    assert.equal(loaded.body.stored, null, 'nothing has been overridden yet');
    assert.ok(loaded.body.defaults.description.length > 0, 'the built-in text is shown as the starting point');
    assert.equal(loaded.body.lastPosted.messageId, MESSAGE);
    assert.match(loaded.body.embed.description, /Select Support Staff below/);

    const saved = await call('PUT', '/api/applications/panel', { panel: validPanel() });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.ok, true);
    assert.equal(saved.body.panel.title, 'Apply to Tiger Market');
    assert.equal(saved.body.sync.status, 'updated', 'the posted panel is rewritten');
    assert.equal(edited0(edits), 'Apply to Tiger Market');
    const editedEmbed = edits[0].embeds[0];
    assert.equal(editedEmbed.color, 0x00FF88);
    assert.equal(editedEmbed.description, 'Pick the application you want to send.');
    assert.equal(editedEmbed.footer, undefined, 'clearing the footer removes it from Discord');
    assert.equal(editedEmbed.image.url, 'https://example.com/banner.png');
    const options = edits[0].components[0].components[0].options;
    assert.equal(options[0].label, 'Join the team');
    assert.equal(options[0].description, 'Support Staff application');
    assert.deepEqual(options.map(option => option.value), ['staff', 'media']);

    // Footer icon: saved with the panel and written to the live embed's footer.
    const withIcon = await call('PUT', '/api/applications/panel', { panel: { ...validPanel(), footer: 'Tiger Market Applications', footerIconUrl: 'https://cdn.example.com/icon.png' } });
    assert.equal(withIcon.status, 200);
    const lastEdit = edits[edits.length - 1].embeds[0];
    assert.equal(lastEdit.footer.icon_url, 'https://cdn.example.com/icon.png');
    assert.equal(lastEdit.footer.text, 'Tiger Market Applications');

    const iconWithoutText = await call('PUT', '/api/applications/panel', { panel: { ...validPanel(), footer: '', footerIconUrl: 'https://cdn.example.com/icon.png' } });
    assert.equal(iconWithoutText.status, 422, 'an icon without footer text is refused');
    assert.ok(iconWithoutText.body.errors.some(error => /footer text/i.test(error)));

    const storedConfig = await store.getGuild(GUILD);
    assert.equal(storedConfig.applicationPanel.title, 'Apply to Tiger Market', 'edits persist in the guild config');
    assert.equal(storedConfig.applicationPanelMessageId, MESSAGE, 'the posted message record survives a save');

    const preview = await call('GET', '/api/applications/preview');
    assert.equal(preview.body.embed.title, 'Apply to Tiger Market', 'the older preview endpoint sees the edit too');
    assert.equal(preview.body.select.options[1].label, 'Media rank');

    const invalid = await call('PUT', '/api/applications/panel', { panel: { ...validPanel(), title: '', color: 'purple' } });
    assert.equal(invalid.status, 422);
    assert.ok(Array.isArray(invalid.body.errors) && invalid.body.errors.length >= 2);
    assert.equal((await store.getGuild(GUILD)).applicationPanel.title, 'Apply to Tiger Market', 'a rejected save changes nothing');

    const foreign = await call('PUT', '/api/applications/panel', { guildId: '880000000000000777', panel: validPanel() });
    assert.equal(foreign.status, 400, 'another server cannot be edited from this session');

    // The default description still follows Applications → Configuration until the panel body is overridden.
    const configured = { ...(await store.getGuild(GUILD)), applicationPanel: undefined };
    const withPanelText = applicationPanelDefaults({ ...configured, applications: { staff: { panelDescription: 'Staff blurb' } } });
    assert.match(withPanelText.description, /Staff blurb/);

    // Saving the defaults back clears the overrides.
    const restored = await call('PUT', '/api/applications/panel', { panel: defaults });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.panel.title, 'Tiger Market Applications');
    assert.equal(restored.body.panel.footer, 'Tiger Market Applications');
    assert.equal(restored.body.sync.status, 'updated');

    console.log('Application panel editor: default payload, overrides, validation, persistence and live message updates passed.');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => anon.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

function edited0(list) { return list[0] && list[0].embeds[0] ? list[0].embeds[0].title : null; }
