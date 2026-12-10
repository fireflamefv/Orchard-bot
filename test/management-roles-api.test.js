'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  express = require('express');
process.env.ORCHARD_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'orchard-role-api-'));
const roles = require('../src/managementRoles'),
  makeRouter = require('../dashboard/routes/managementRoles');
const gid = '800000000000000001',
  dev = '800000000000000002',
  m1 = '800000000000000003',
  m2 = '800000000000000004';
const list = new Map([
  [gid, { id: gid, name: '@everyone' }],
  [dev, { id: dev, name: 'Developer' }],
  [m1, { id: m1, name: 'Manager 1' }],
  [m2, { id: m2, name: 'Manager 2' }]
]);
let revokeOnFetch = false,
  revoked = false;
const client = {
  guilds: {
    cache: new Map([
      [
        gid,
        {
          roles: {
            fetch: async () => {
              if (revokeOnFetch) revoked = true;
              return list;
            }
          }
        }
      ]
    ])
  }
};
const auth = (req, res, next) => {
  if (!req.get('x-auth')) return res.status(401).end();
  req.managementGuildId = gid;
  req.managementUser = {
    id: '800000000000000101',
    username: 'dev',
    isDeveloper: req.get('x-auth') === 'developer' && !revoked
  };
  if (req.body?.guildId && req.body.guildId !== gid) return res.status(403).end();
  next();
};
const developer = (req, res, next) => (req.managementUser.isDeveloper ? next() : res.status(403).end());
(async () => {
  await roles.change(gid, {
    developerRoleId: dev,
    managementRoleIds: [m1],
    expectedRevision: 0,
    actor: { id: '800000000000000101', name: 'dev' },
    action: 'setup'
  });
  const app = express();
  app.use(express.json());
  app.use('/roles', makeRouter({ client, authenticate: auth, developer }));
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ error: err.message }));
  const server = await new Promise((resolve) => {
    const s = app.listen(3829, '127.0.0.1', () => resolve(s));
  });
  const base = 'http://127.0.0.1:3829/roles';
  try {
    assert.equal((await fetch(base)).status, 401);
    let r = await fetch(base, { headers: { 'x-auth': 'manager' } });
    const d = await r.json();
    assert.equal(d.developerRoleId, dev);
    assert.equal(d.roles.length, 3);
    const send = (header, body) =>
      fetch(base, {
        method: 'PUT',
        headers: { 'x-auth': header, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
    const body = { guildId: gid, revision: 1, managementRoleIds: [m1, m2] };
    assert.equal((await send('manager', body)).status, 403);
    assert.equal((await send('developer', { ...body, developerRoleId: m1 })).status, 422);
    assert.equal((await send('developer', { ...body, guildId: '800000000000000999' })).status, 403);
    assert.equal((await send('developer', { ...body, managementRoleIds: [gid] })).status, 422);
    revokeOnFetch = true;
    assert.equal((await send('developer', body)).status, 403, 'developer role revoked during role lookup');
    assert.equal(roles.get(gid).revision, 1);
    revokeOnFetch = false;
    revoked = false;
    assert.equal((await send('developer', body)).status, 200);
    assert.deepEqual(roles.get(gid).managementRoleIds, [m1, m2]);
    assert.equal(roles.get(gid).developerRoleId, dev);
    assert.equal((await send('developer', body)).status, 409);
    console.log('Staged role settings API enforces developer-only edits and protects developer role.');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(process.env.ORCHARD_DATA_DIR, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
