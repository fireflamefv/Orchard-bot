'use strict';
// Exercises the real ticket interaction listener with Discord I/O replaced by mocks.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const EventEmitter = require('node:events');
const Module = require('node:module');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-cooldown-bot-'));
process.env.ORCHARD_DATA_DIR = dir;
process.env.DISCORD_TOKEN = 'test-only-token';
const original = Module._load;
const discord = require('discord.js');
let client;
class MockClient extends EventEmitter { constructor() { super(); client = this; } login() { return Promise.resolve(); } destroy() {} }
Module._load = function (name, parent, main) { if (name === 'discord.js') return { ...discord, Client: MockClient }; return original.call(this, name, parent, main); };
const store = require('../src/store');
const cooldowns = require('../src/cooldowns');
require('../src/index');
Module._load = original;
const listener = client.listeners(discord.Events.InteractionCreate)[0];
const guildId = 'guild-test', uid = '800000000000000010';
let channelsCreated = 0;
function interaction({ modal = false, role = false } = {}) {
  const out = { reply: null, edit: null, modal: null };
  const obj = {
    client, guildId, user: { id: uid, username: 'tester', displayAvatarURL: () => null },
    member: { roles: role ? ['800000000000000777'] : [] },
    customId: modal ? 'ticket:form:support:123456789012345678' : 'ticket:create', values: ['support'],
    isModalSubmit: () => modal, isStringSelectMenu: () => !modal, isButton: () => false, isChatInputCommand: () => false,
    fields: { getTextInputValue: () => 'Need some help' },
    guild: { roles: { everyone: { id: '800000000000000001' } }, channels: { create: async () => { channelsCreated++; await new Promise(resolve => setTimeout(resolve, 15)); return { id: String(800000000000000998n + BigInt(channelsCreated)), send: async () => ({ pin: async () => {} }) }; } } },
    channel: null,
    reply: async payload => { out.reply = payload; obj.replied = true; },
    deferReply: async () => { obj.deferred = true; },
    editReply: async payload => { out.edit = payload; },
    showModal: async modalValue => { out.modal = modalValue; },
  };
  return { obj, out };
}
(async () => {
  const concurrent = [];
  for (let i = 0; i < 12; i++) {
    concurrent.push(store.saveTicket({ channelId: `concurrent-${i}`, guildId: 'other-guild', ownerId: `user-${i}`, status: 'closed' }));
    concurrent.push(store.nextTicketNumber('other-guild', 'support'));
  }
  concurrent.push(store.setGuild('other-guild', { staffRoleId: '800000000000000111' }));
  concurrent.push(store.saveApplication({ id: 'concurrent-application', guildId: 'other-guild', type: 'staff' }));
  const nums = await Promise.all(concurrent);
  assert.equal(new Set(nums.filter(Number.isInteger)).size, 12, 'concurrent ticket numbers remain unique');
  const data = await store.readData();
  for (let i = 0; i < 12; i++) assert.ok(data.tickets[`concurrent-${i}`]);
  assert.ok(data.applications['concurrent-application']);
  assert.equal(data.guilds['other-guild'].ticketCounters.support, 12);
  await store.setGuild(guildId, { staffRoleId: '800000000000000111' });
  await store.saveTicket({ channelId: '800000000000000123', guildId, ownerId: uid, type: 'support', status: 'closed', createdAt: new Date().toISOString() });
  await cooldowns.saveConfig(guildId, { enabled: true, globalSeconds: 3600, categorySeconds: {}, bypassRoleIds: ['800000000000000777'] });
  let test = interaction(); await listener(test.obj); assert.match(test.out.reply.content, /cooldown/i); assert.equal(channelsCreated, 0);
  test = interaction({ modal: true }); await listener(test.obj); assert.match(test.out.edit.content, /cooldown/i); assert.equal(channelsCreated, 0);
  test = interaction({ role: true }); await listener(test.obj); assert.ok(test.out.modal, 'bypass role opens modal');
  await cooldowns.clearMember(guildId, uid);
  test = interaction(); await listener(test.obj); assert.ok(test.out.modal, 'manual clear opens modal');
  test = interaction({ modal: true }); await listener(test.obj); assert.equal(channelsCreated, 1); assert.match(test.out.edit.content, /ticket is ready/i);
  test = interaction(); await listener(test.obj); assert.match(test.out.reply.content, /already have an open ticket/i);
  await store.closeTicket('800000000000000999');
  test = interaction(); await listener(test.obj); assert.match(test.out.reply.content, /cooldown/i, 'newly opened ticket establishes cooldown');
  const child = require('node:child_process').execFileSync(process.execPath, ['-e', "require('./src/cooldowns').check('guild-test','800000000000000010','support',{roles:[]}).then(x=>{if(!x)process.exit(2)})"], { cwd: path.resolve(__dirname, '..'), env: { ...process.env, ORCHARD_DATA_DIR: dir } });
  assert.ok(child, 'a fresh process enforces the persisted cooldown');
  await cooldowns.clearMember(guildId, uid);
  const first = interaction({ modal: true }), second = interaction({ modal: true });
  await Promise.all([listener(first.obj), listener(second.obj)]);
  assert.equal(channelsCreated, 2, 'concurrent submissions create exactly one further channel');
  assert.ok([first.out.reply?.content, second.out.reply?.content].some(v => /already being created/i.test(v || '')));
  const auto=require('../src/autoresponder'), rule={id:require('node:crypto').randomUUID(),enabled:true,trigger:'hello',wildcard:false,type:'text',text:'Hi {username}',embed:null,reactions:[],ignoredChannels:[],ignoredRoles:[],requiredRoles:[],cooldownSeconds:10};
  await auto.save('guild-test',{enabled:true,ignoredChannels:[],rules:[rule]},0,{id:'11111111-1111-4111-8111-111111111111',username:'admin'});
  let autoReply; const chan={id:'800000000000000888',permissionsFor:()=>({has:()=>true}),send:async value=>{autoReply=value;}};
  await client.listeners(discord.Events.MessageCreate)[0]({guildId:'guild-test',channelId:chan.id,content:'hello',author:{id:uid,username:'tester',bot:false},member:{roles:{cache:new Map()}},guild:{name:'Test',members:{me:{}}},channel:chan});
  assert.equal(autoReply.content,'Hi tester');assert.deepEqual(autoReply.allowedMentions,{parse:[]});
  console.log('Mocked Discord ticket selection, modal, bypass, clear, open-ticket restriction, cooldown and autoresponder listener checks passed.');
})().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => { fs.rmSync(dir, { recursive: true, force: true }); });
