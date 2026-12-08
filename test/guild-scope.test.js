'use strict';
const assert = require('node:assert/strict'),
  s = require('../dashboard/lib/guildScope');
const a = '800000000000000001',
  b = '800000000000000002',
  ta = { guildId: a, channelId: '12345' },
  tb = { guildId: b, channelId: '67890' },
  unknown = { channelId: '45678' };
assert.deepEqual(s.ticketsFor([ta, tb, unknown], a), [ta]);
assert.equal(s.ticketFor(tb, a), null);
assert.deepEqual(s.applicationsFor([{ guildId: a }, { guildId: b }, {}], a), [{ guildId: a }]);
const events = [
  { ticketId: '12345' },
  { ticketId: '67890' },
  { guildId: a },
  { guildId: b },
  { ticketId: '45678' },
  { details: `Guild ${a}` }
];
assert.deepEqual(s.eventsFor(events, [ta, tb, unknown], a), [events[0], events[2]]);
assert.deepEqual(Object.keys(s.configsFor({ [a]: {}, [b]: {} }, a)), [a]);
assert.throws(() => s.ticketsFor([ta], 'bad'), /Invalid/);
console.log('Staged server isolation helpers reject other and unknown guild data.');
