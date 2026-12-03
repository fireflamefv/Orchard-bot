'use strict';
/**
 * scripts/preview-dashboard.js — run the REAL analytics website locally with DEMO data,
 * without starting the Discord bot and without touching data/.
 *
 *   npm run preview          → seeds a temp demo dataset, serves on 127.0.0.1:3100
 *   PREVIEW_PORT=4000 npm run preview
 *   PREVIEW_KEEP_DATA=1 npm run preview  → keep the temp dir (path printed on exit)
 *
 * The demo dataset is fabricated locally and is only for trying out the UI
 * (buttons, filters, exports, themes). It never reads or writes data/.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = process.env.ORCHARD_DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-preview-'));
process.env.ORCHARD_DATA_DIR = tmpDir;
process.env.DASHBOARD_NO_OPEN = process.env.DASHBOARD_NO_OPEN || 'false';

const store = require('../src/store');
const activity = require('../dashboard/lib/activity');

const PORT = Number.parseInt(process.env.PREVIEW_PORT || '3100', 10);
const rand = (seed => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)(42);
const pick = arr => arr[Math.floor(rand() * arr.length)];
const iso = d => d.toISOString();

async function seed() {
  const cats = ['support', 'report', 'billing', 'miscellaneous', 'bug_report'];
  const owners = ['Alex', 'Sam', 'Jordan', 'Priya', 'Chris', 'Alex'];
  const staff = [{ id: '800000000000000101', name: 'Staff One' }, { id: '800000000000000102', name: 'Staff Two' }, { id: '800000000000000103', name: 'Staff Three' }];
  const now = Date.now();
  let number = 100;
  for (let i = 0; i < 42; i++) {
    const created = new Date(now - Math.floor(rand() * 120) * 86400000 - Math.floor(rand() * 10) * 3600000);
    const closed = rand() > 0.35;
    const type = pick(cats);
    const assigned = staff.filter(() => rand() > 0.45);
    const msgs = {};
    let staffMessages = 0;
    for (const s of assigned) { const m = 1 + Math.floor(rand() * 6); msgs[s.id] = m; staffMessages += m; }
    const firstResponder = assigned[0] || null;
    const staffNames = Object.fromEntries(assigned.map(s => [s.id, s.name]));
    const names = Object.keys(staffNames).length;
    const totalMessages = staffMessages + 1 + Math.floor(rand() * 8);
    const t = {
      channelId: String(700000000000000000n + BigInt(i)),
      guildId: 'preview-guild', ownerId: String(900000000000000000n + BigInt(i)),
      ownerName: `${pick(owners)}${i}`, ownerAvatar: null,
      number: number++, type, panelName: 'Support Panel',
      status: closed ? 'closed' : 'open',
      createdAt: iso(created), lastActiveAt: iso(created),
      totalMessages, staffMessageCount: staffMessages, messagesByStaff: msgs,
      staffIds: names ? Object.keys(staffNames) : [], staffNames,
      firstResponseAt: firstResponder ? iso(new Date(created.getTime() + (2 + rand() * 45) * 60000)) : null,
      firstResponderId: firstResponder ? firstResponder.id : null,
      firstResponderName: firstResponder ? firstResponder.name : null,
      lastMessageAuthorId: (assigned.length && rand() > 0.5) ? assigned[assigned.length - 1].id : String(900000000000000000n + BigInt(i)),
      lastMessageAt: iso(new Date(created.getTime() + Math.floor(rand() * 20) * 3600000 + 600000)),
    };
    if (closed) {
      t.closedAt = iso(new Date(created.getTime() + (20 + rand() * 4000) * 60000));
      const closer = assigned[assigned.length - 1] || staff[Math.floor(rand() * staff.length)];
      t.closedBy = closer.id; t.closedByName = closer.name;
      if (!t.staffIds.includes(closer.id)) { t.staffIds.push(closer.id); t.staffNames[closer.id] = closer.name; }
      t.lastActiveAt = t.closedAt;
    }
    await store.saveTicket(t);
  }
  // A few logged events so Activity Logs and recent-activity panels have content.
  const tickets = (await store.readData()).tickets;
  for (const t of Object.values(tickets)) {
    await activity.logActivity('ticket_opened', { actorId: t.ownerId, actorName: t.ownerName, ticket: t, details: `Category: ${t.type}` });
    if (t.status === 'closed') await activity.logActivity('ticket_closed', { actorId: t.closedBy, actorName: t.closedByName, ticket: t });
  }
  await activity.logActivity('ticket_panel_created', { actorId: staff[0].id, actorName: staff[0].name, details: 'Panel posted in #tickets' });
  await activity.logActivity('faq_settings_changed', { actorId: staff[0].id, actorName: staff[0].name, details: 'FAQ updated: Support & Billing' });
  return Object.keys(tickets).length;
}

(async () => {
  const count = await seed();
  console.log(`Seeded ${count} demo tickets in ${tmpDir}`);
  const { startDashboard } = require('../dashboard/server');
  const fakeClient = {
    isReady: () => true,
    user: { tag: 'Orchard Preview#0001', username: 'Orchard Preview' },
    guilds: { cache: new Map([['preview-guild', {}]]) },
    uptime: 1000,
  };
  const result = await startDashboard({ client: fakeClient, port: PORT });
  if (!result.started) { console.error('Preview failed to start:', result.error); process.exit(1); }
  console.log(`\nAnalytics website (DEMO DATA) is running at http://127.0.0.1:${result.port}`);
  console.log('Press Ctrl+C to stop. Demo data is discarded unless PREVIEW_KEEP_DATA=1 is set.');
  const cleanup = () => { if (!process.env.PREVIEW_KEEP_DATA) fs.rmSync(tmpDir, { recursive: true, force: true }); process.exit(0); };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
})().catch(err => { console.error(err); process.exit(1); });
