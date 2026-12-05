'use strict';
// Trusted host-console recovery. Never accepts or prints the bot token as an argument.
require('dotenv').config();
const os=require('node:os');
const roles=require('../src/managementRoles');
async function main(){
 const [guildId,roleId,confirmation]=process.argv.slice(2);
 if(!roles.validId(guildId)||!roles.validId(roleId)||guildId===roleId||confirmation!=='--confirm'){console.error('Usage: node scripts/recover-developer-role.js SERVER_ID ROLE_ID --confirm');process.exitCode=2;return;}
 const token=process.env.DISCORD_TOKEN;if(!token){console.error('DISCORD_TOKEN is required in the host environment.');process.exitCode=2;return;}
 let response;try{response=await fetch(`https://discord.com/api/v10/guilds/${guildId}/roles`,{headers:{Authorization:`Bot ${token}`},signal:AbortSignal.timeout(10000)});}catch{throw Error('Could not contact Discord; no changes made.');}
 if(!response.ok)throw Error(`Discord could not verify that server (HTTP ${response.status}); no changes made.`);
 const list=await response.json();if(!Array.isArray(list)||!list.some(r=>r.id===roleId))throw Error('Replacement role was not found in that server; no changes made.');
 const current=roles.get(guildId);await roles.change(guildId,{developerRoleId:roleId,managementRoleIds:current?.managementRoleIds||[],expectedRevision:current?.revision||0,actor:{id:'host-console',name:os.userInfo().username},action:'recovery'});
 console.log(`Developer Role updated for server ${guildId}.`);
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
