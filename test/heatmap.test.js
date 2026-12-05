'use strict';
const assert = require('assert');
const h = require('../dashboard/lib/ticketHeatmap');
const records = [
 { guildId:'a', channelId:'1', status:'closed', createdAt:'2025-03-09T04:30:00Z', closedAt:'2025-03-10T03:30:00Z' },
 { guildId:'a', channelId:'2', status:'open', createdAt:'2025-03-09T07:30:00Z' },
 { guildId:'a', channelId:'3', status:'closed', createdAt:'2025-02-30T00:00:00Z', closedAt:'bad' },
 { guildId:'b', channelId:'4', createdAt:'2025-03-09T07:30:00Z' },
];
const c = h.collect(records, 'a', 'America/New_York');
assert.deepStrictEqual(c.coverage, {tickets:3, missingCreated:1, missingClosed:1});
assert.deepStrictEqual(c.events.map(e=>e.day), ['2025-03-08','2025-03-09','2025-03-09']);
const range = h.resolveRange({range:'custom',from:'2025-03-08',to:'2025-03-10'}, 'America/New_York', c.events);
const days = h.aggregate(c.events, range, 'America/New_York');
assert.deepStrictEqual(days.map(x=>[x.created,x.closed]), [[1,0],[1,1],[0,0]]);
assert.strictEqual(h.details(c.events, '2025-03-09','2025-03-09',0,1).total, 2);
assert.strictEqual(h.details(c.events, '2025-03-09','2025-03-09',1,1).events.length, 1);
assert.throws(() => h.resolveRange({range:'custom',from:'2025-02-30',to:'2025-03-01'}, 'UTC', []), /valid dates/);
assert.throws(() => h.checkRange('2020-01-01','2030-01-01'), /five years/);
assert.strictEqual(h.resolveRange({range:'last7'}, 'America/New_York', [], new Date('2025-03-10T03:30:00Z')).from, '2025-03-03');
assert.strictEqual(h.resolveRange({range:'all'}, 'UTC', []).from, null);
const skipped = h.aggregate([], {from:'2011-12-29',to:'2011-12-31'}, 'Pacific/Apia');
assert.deepStrictEqual(skipped.map(x=>x.exists), [true,false,true]);
const nz = h.collect([{guildId:'a',createdAt:'2025-04-05T13:30:00Z',closedAt:'2025-04-05T14:30:00Z'}], 'a', 'Pacific/Auckland');
assert.deepStrictEqual(nz.events.map(e=>e.day), ['2025-04-06','2025-04-06']);
console.log('Heatmap unit tests passed');
