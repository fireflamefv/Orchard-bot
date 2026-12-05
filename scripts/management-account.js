'use strict';
// Run on the bot host as a trusted operator. Password is read from stdin, never argv.
require('dotenv').config();
const os = require('node:os');
const accounts = require('../dashboard/lib/managementAccounts');
const { logActivity } = require('../dashboard/lib/activity');
async function audit(type, username, role) {
  let operator = 'host operator';
  try { operator = `host:${os.userInfo().username}`; } catch {}
  const event = await logActivity(type, { actorName: operator, targetName: username, details: role ? `Dashboard role: ${role}` : 'Dashboard account disabled' });
  if (!event) console.error('Warning: account audit event was not recorded (or was deduplicated).');
}
async function main() {
  const [, , action, username, role] = process.argv;
  if (action === 'list') {
    for (const a of accounts.readAccounts()) console.log(`${a.username}\t${a.role}\t${a.disabled ? 'disabled' : 'enabled'}`);
  } else if (action === 'disable' && username) {
    accounts.disableAccount(username); await audit('management_account_disabled', username); console.log('Account disabled; existing sessions will be rejected.');
  } else if (action === 'set' && username && role) {
    if (process.stdin.isTTY) throw new Error('Supply the password on stdin using a no-echo prompt; see README.');
    let input = ''; for await (const chunk of process.stdin) { input += chunk; if (input.length > 2048) throw new Error('Input too long'); }
    await accounts.putAccount(username, input.replace(/\r?\n$/, ''), role);
    await audit('management_account_updated', username, role);
    console.log('Account created or updated; existing sessions for this account are invalidated.');
  } else throw new Error('Usage: node scripts/management-account.js list | disable USERNAME | set USERNAME manager|admin (password on stdin)');
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
