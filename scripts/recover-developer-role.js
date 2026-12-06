'use strict';
/**
 * scripts/recover-developer-role.js — trusted host-console recovery for a deleted or unheld
 * Developer Role.
 *
 * This is the ONLY recovery path when nobody holds the configured Developer Role (the role was
 * deleted in Discord, removed from its holder, or the stored configuration points at a role that
 * no longer exists). It runs on the host, uses the bot token from the process environment, and
 * verifies the replacement role against Discord before writing anything. It creates no owner or
 * staff bypass: the dashboard still requires a live Developer/Management role holder afterwards.
 *
 *   node scripts/recover-developer-role.js --status
 *   node scripts/recover-developer-role.js <SERVER_ID> <ROLE_ID> --confirm
 *
 * Notes:
 *   • The bot token is read from DISCORD_TOKEN (or .env); it is never accepted as an argument and
 *     never printed.
 *   • The bot must be a member of the server and able to read its role list.
 *   • Each change is audited in data/management-roles.json with actor "host-console:<user>".
 *   • Exit codes: 0 success, 1 failure, 2 usage/configuration error.
 */
// .env is a convenience only: recovery must still work when the module tree is minimal.
try { require('dotenv').config(); } catch { /* rely on the real environment */ }
const os = require('node:os');
const roles = require('../src/managementRoles');

const DISCORD_API = 'https://discord.com/api/v10';

function usage() {
  console.error([
    'Usage:',
    '  node scripts/recover-developer-role.js --status',
    '  node scripts/recover-developer-role.js SERVER_ID ROLE_ID --confirm',
    '',
    '  SERVER_ID  the Discord guild to repair',
    '  ROLE_ID    the role that should become the Developer Role',
    '  --confirm  required to write; without it nothing changes',
    '',
    '  DISCORD_TOKEN must be present in the host environment.',
  ].join('\n'));
}

function describe(record) {
  if (!record) return 'Developer Role: not configured (the Discord owner can run /setupdevrole)';
  return [
    `Developer Role: ${record.developerRoleId}`,
    `Management Roles: ${record.managementRoleIds.length ? record.managementRoleIds.join(', ') : '(none)'}`,
    `Revision: ${record.revision}`,
    `Last change: ${record.audit.length ? JSON.stringify(record.audit[record.audit.length - 1]) : '(none)'}`,
  ].join('\n');
}

async function fetchRoles(guildId, token, fetchImpl = globalThis.fetch) {
  let response;
  try {
    response = await fetchImpl(`${DISCORD_API}/guilds/${guildId}/roles`, {
      headers: { Authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw Object.assign(new Error('Could not contact Discord; no changes made.'), { code: 'NETWORK' });
  }
  if (response.status === 401) throw new Error('Discord rejected the bot token; no changes made.');
  if (response.status === 403 || response.status === 404) {
    throw new Error(`The bot cannot see server ${guildId} (HTTP ${response.status}); no changes made.`);
  }
  if (!response.ok) throw new Error(`Discord could not verify that server (HTTP ${response.status}); no changes made.`);
  const list = await response.json();
  if (!Array.isArray(list)) throw new Error('Discord returned an unexpected role list; no changes made.');
  return list;
}

async function main() {
  const args = process.argv.slice(2);
  const positional = args.filter(a => !a.startsWith('--'));
  const flags = new Set(args.filter(a => a.startsWith('--')));

  if (flags.has('--status')) {
    if (flags.size !== 1 || positional.length > 1) { usage(); process.exitCode = 2; return; }
    const guildId = positional[0];
    if (guildId && !roles.validId(guildId)) { console.error('SERVER_ID must be a Discord server ID.'); process.exitCode = 2; return; }
    if (guildId) {
      console.log(`Server ${guildId}`);
      console.log(describe(roles.get(guildId)));
    } else {
      const { DATA_DIR } = require('../dashboard/lib/paths');
      console.log(`Data directory: ${DATA_DIR}`);
      console.log('Pass SERVER_ID with --status to inspect one server.');
    }
    return;
  }

  const [guildId, roleId] = positional;
  if (!roles.validId(guildId) || !roles.validId(roleId) || guildId === roleId) { usage(); process.exitCode = 2; return; }
  if (flags.size !== 1 || !flags.has('--confirm')) {
    console.error('Refusing to change anything without --confirm.');
    usage();
    process.exitCode = 2;
    return;
  }

  const token = process.env.DISCORD_TOKEN;
  if (!token) { console.error('DISCORD_TOKEN is required in the host environment.'); process.exitCode = 2; return; }

  const result = await applyRecovery({ guildId, roleId, token });
  console.log(`Developer Role updated for server ${guildId} to ${result.roleName || roleId} (${roleId}).`);
  console.log('Ask a holder of that role to sign in at /login. Management Roles are unchanged.');
}

/**
 * Verify the replacement role against Discord, then atomically record it. Exported so the
 * behaviour can be tested without a network connection; the CLI always calls it with the real
 * bot token from the environment.
 */
async function applyRecovery({ guildId, roleId, token, fetchImpl = globalThis.fetch, actorName }) {
  if (!roles.validId(guildId) || !roles.validId(roleId) || guildId === roleId) throw new Error('Invalid server or role ID; no changes made.');
  if (!token) throw new Error('DISCORD_TOKEN is required in the host environment.');
  const list = await fetchRoles(guildId, token, fetchImpl);
  const target = list.find(r => r.id === roleId);
  if (!target) throw new Error('Replacement role was not found in that server; no changes made.');
  if (target.managed) {
    throw new Error('That role is managed by a Discord integration and members cannot be granted it manually; choose a normal role. No changes made.');
  }
  const current = roles.get(guildId);
  await roles.change(guildId, {
    developerRoleId: roleId,
    managementRoleIds: current?.managementRoleIds || [],
    expectedRevision: current?.revision || 0,
    actor: { id: 'host-console', name: actorName || os.userInfo().username || 'host-console' },
    action: 'recovery',
  });
  return { roleName: target.name, previous: current };
}

module.exports = { fetchRoles, applyRecovery, describe, main };

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
