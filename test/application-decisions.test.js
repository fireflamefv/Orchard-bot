'use strict';
/**
 * Accept / Deny from the dashboard — real router, mocked Discord client and store.
 *
 * The dashboard path and the review-channel buttons share `decideApplication`, so these tests
 * assert the effects that matter: the Discord role, the stored record, the edited review message
 * and the applicant's DM. No Discord connection is made.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.ORCHARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-app-decisions-'));

const express = require('express');
const store = require('../src/store');
const activity = require('../dashboard/lib/activity');

const GUILD = '850000000000000001';
const OTHER_GUILD = '850000000000000002';
const REVIEW_CHANNEL = '850000000000000010';
const REVIEW_MESSAGE = '850000000000000011';
const STAFF_ROLE = '850000000000000020';
const APPLICANT = '850000000000000030';
const MANAGER = '850000000000000090';
const PORT = 3831;

const calls = { roleAdds: [], messages: [], dms: [] };
let memberPresent = true;

const guild = {
  id: GUILD,
  members: {
    fetch: async userId => {
      if (!memberPresent || userId !== APPLICANT) return null;
      return { id: userId, roles: { add: async roleId => { calls.roleAdds.push(roleId); } } };
    },
  },
  channels: {
    cache: new Map([[
      REVIEW_CHANNEL,
      {
        id: REVIEW_CHANNEL,
        messages: {
          fetch: async messageId => (messageId === REVIEW_MESSAGE
            ? { id: messageId, embeds: [{ title: 'original application' }], edit: async payload => { calls.messages.push(payload); } }
            : null),
        },
      },
    ]]),
  },
};

const client = {
  guilds: { cache: new Map([[GUILD, guild]]) },
  users: {
    fetch: async userId => (userId === APPLICANT
      ? { id: userId, send: async payload => { calls.dms.push(payload); } }
      : null),
  },
};

function application(id, overrides = {}) {
  return {
    id,
    guildId: GUILD,
    userId: APPLICANT,
    username: 'applicant',
    type: 'staff',
    status: 'pending',
    createdAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
    answers: [{ question: 'Why?', value: 'Because' }],
    reviewChannelId: REVIEW_CHANNEL,
    reviewMessageId: REVIEW_MESSAGE,
    ...overrides,
  };
}

function buildApp(withSession) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (withSession) {
      req.discordRoleAuth = true;
      req.managementGuildId = GUILD;
      req.managementUser = { id: MANAGER, username: 'manager.one' };
    }
    next();
  });
  app.use('/api/applications', require('../dashboard/routes/applications')({ client }));
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message })); // eslint-disable-line no-unused-vars
  return app;
}

const post = (base, id, body) => fetch(`${base}/api/applications/submissions/${id}/decision`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body || {}),
});

(async () => {
  await store.setGuild(GUILD, {
    staffRoleId: STAFF_ROLE,
    applicationReviewChannelId: REVIEW_CHANNEL,
    applicationPanelChannelId: '850000000000000040',
  });
  await store.saveApplication(application('APP-ACCEPT'));
  await store.saveApplication(application('APP-DENY'));
  await store.saveApplication(application('APP-NOROLE', { type: 'media' }));
  await store.saveApplication(application('APP-NOMEMBER'));
  await store.saveApplication(application('APP-OTHER', { guildId: OTHER_GUILD, reviewChannelId: null, reviewMessageId: null }));

  const secure = await new Promise(resolve => { const s = buildApp(true).listen(PORT, '127.0.0.1', () => resolve(s)); });
  const open = await new Promise(resolve => { const s = buildApp(false).listen(PORT + 1, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${PORT}`;
  const anonBase = `http://127.0.0.1:${PORT + 1}`;

  try {
    // ── Authorization ───────────────────────────────────────────────────────
    assert.equal((await post(anonBase, 'APP-ACCEPT', { decision: 'accept' })).status, 401, 'no session is refused');
    assert.equal((await store.getApplication('APP-ACCEPT')).status, 'pending');

    // ── Validation ──────────────────────────────────────────────────────────
    assert.equal((await post(base, 'APP-ACCEPT', { decision: 'maybe' })).status, 422, 'unknown decision is refused');
    assert.equal((await post(base, 'APP-MISSING', { decision: 'accept' })).status, 404, 'unknown application is 404');
    assert.equal((await post(base, 'APP-OTHER', { decision: 'accept' })).status, 404, 'another server is 404');

    const tooLong = await post(base, 'APP-ACCEPT', { decision: 'accept', reason: 'x'.repeat(501) });
    assert.equal(tooLong.status, 422, 'over-long reason is refused');
    assert.equal((await store.getApplication('APP-ACCEPT')).status, 'pending', 'a refused request changes nothing');

    // ── Accept without a reason ─────────────────────────────────────────────
    const accepted = await post(base, 'APP-ACCEPT', { decision: 'accept' });
    assert.equal(accepted.status, 200);
    const acceptedBody = await accepted.json();
    assert.equal(acceptedBody.application.status, 'accepted');
    assert.deepEqual(calls.roleAdds, [STAFF_ROLE], 'the configured acceptance role is granted');
    const acceptedRecord = await store.getApplication('APP-ACCEPT');
    assert.equal(acceptedRecord.status, 'accepted');
    assert.equal(acceptedRecord.reviewedBy, MANAGER);
    assert.equal(acceptedRecord.reviewedVia, 'dashboard');
    assert.equal(acceptedRecord.reviewReason, null);
    assert.ok(acceptedRecord.reviewedAt, 'review timestamp is recorded');
    assert.equal(calls.messages.length, 1, 'the review message is updated');
    assert.match(calls.messages[0].content, /accepted/);
    assert.deepEqual(calls.messages[0].components, [], 'decision buttons are removed');
    const keptEmbed = calls.messages[0].embeds[0];
    assert.equal((keptEmbed.data || keptEmbed).title, 'original application', 'the submission embed is kept');
    assert.equal(calls.dms.length, 1, 'the applicant is told in DMs');

    // ── A second decision on the same application ──────────────────────────
    const again = await post(base, 'APP-ACCEPT', { decision: 'deny' });
    assert.equal(again.status, 409, 'an already-decided application cannot be reviewed again');
    assert.equal((await store.getApplication('APP-ACCEPT')).status, 'accepted', 'the original decision stands');
    assert.deepEqual(calls.roleAdds, [STAFF_ROLE], 'no role is granted twice');

    // ── Deny with a reason ─────────────────────────────────────────────────
    const denied = await post(base, 'APP-DENY', { decision: 'deny', reason: 'Answers were too short.' });
    assert.equal(denied.status, 200);
    const deniedRecord = await store.getApplication('APP-DENY');
    assert.equal(deniedRecord.status, 'denied');
    assert.equal(deniedRecord.reviewReason, 'Answers were too short.');
    assert.equal(calls.roleAdds.length, 1, 'denying grants no role');
    assert.match(calls.messages[1].content, /denied/);
    assert.match(calls.messages[1].content, /Answers were too short\./);
    const dmText = JSON.stringify(calls.dms[calls.dms.length - 1]);
    assert.match(dmText, /denied/);
    assert.match(dmText, /Answers were too short\./);

    // ── Accept when the role or the member is missing ──────────────────────
    const noRole = await post(base, 'APP-NOROLE', { decision: 'accept' });
    assert.equal(noRole.status, 422);
    assert.match((await noRole.json()).error, /acceptance role/i);
    assert.equal((await store.getApplication('APP-NOROLE')).status, 'pending', 'no role means no decision');

    memberPresent = false;
    const noMember = await post(base, 'APP-NOMEMBER', { decision: 'accept' });
    assert.equal(noMember.status, 422);
    assert.match((await noMember.json()).error, /could not find the applicant/i);
    assert.equal((await store.getApplication('APP-NOMEMBER')).status, 'pending');
    memberPresent = true;

    // ── Decisions are audited ──────────────────────────────────────────────
    const reviewed = activity.readActivity().filter(event => event.type === 'application_reviewed');
    assert.ok(reviewed.length >= 2, 'each decision is recorded in the activity log');
    const acceptedEvent = reviewed.find(event => event.details.includes('accepted'));
    assert.equal(acceptedEvent.actorId, MANAGER);
    assert.equal(acceptedEvent.actorName, 'manager.one');
    assert.match(acceptedEvent.details, /\(dashboard\)/);

    // ── Reason is trimmed ──────────────────────────────────────────────────
    await store.saveApplication(application('APP-TRIM'));
    await post(base, 'APP-TRIM', { decision: 'deny', reason: '  spaced out  ' });
    assert.equal((await store.getApplication('APP-TRIM')).reviewReason, 'spaced out');

    console.log('Dashboard application decisions: accept, deny, reasons, role grants, review message, DM, conflicts and refusals passed.');
  } finally {
    await new Promise(resolve => secure.close(resolve));
    await new Promise(resolve => open.close(resolve));
    fs.rmSync(process.env.ORCHARD_DATA_DIR, { recursive: true, force: true });
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
