'use strict';
// Dedicated fail-closed store: stale backups must never silently re-authorize a revoked role.
const fs=require('node:fs'),path=require('node:path');
const {DATA_DIR}=require('../dashboard/lib/paths');
const {getStore}=require('../dashboard/lib/safe-json');
const FILE=path.join(DATA_DIR,'management-roles.json'),LOCK=FILE+'.lock';
const ID=/^\d{5,25}$/;
const fail=(message,statusCode=422)=>Object.assign(new Error(message),{statusCode});
const validId=x=>typeof x==='string'&&ID.test(x);
function check(doc){
 if(!doc||doc.version!==1||!doc.guilds||typeof doc.guilds!=='object'||Array.isArray(doc.guilds))throw Error('Invalid management role storage');
 for(const [id,v] of Object.entries(doc.guilds))if(!validId(id)||!v||!validId(v.developerRoleId)||!Array.isArray(v.managementRoleIds)||v.managementRoleIds.length>100||v.managementRoleIds.some(x=>!validId(x))||new Set(v.managementRoleIds).size!==v.managementRoleIds.length||v.managementRoleIds.includes(id)||v.developerRoleId===id||!Number.isSafeInteger(v.revision)||v.revision<1||!Array.isArray(v.audit))throw Error('Invalid management role storage');
}
function store(){
 if(!fs.existsSync(FILE)&&fs.existsSync(FILE+'.bak'))throw Error('Management role storage missing; operator recovery required');
 if(fs.existsSync(FILE)){try{check(JSON.parse(fs.readFileSync(FILE,'utf8')));}catch{throw Error('Management role storage invalid; operator recovery required');}fs.chmodSync(FILE,0o600);if(fs.existsSync(FILE+'.bak'))fs.chmodSync(FILE+'.bak',0o600);}
 return getStore(FILE,{version:1,guilds:{}},{mode:0o600});
}
function get(guildId){if(!validId(guildId))throw fail('Invalid server ID.');if(!fs.existsSync(FILE)){if(fs.existsSync(FILE+'.bak'))throw Error('Management role storage missing; operator recovery required');return null;}const f=store(),doc=JSON.parse(fs.readFileSync(f.filePath,'utf8'));check(doc);return doc.guilds[guildId]||null;}
function roleIds(member){const c=member?.roles?.cache;if(c&&typeof c.has==='function')return {has:id=>c.has(id)};const r=member?.roles;if(Array.isArray(r))return {has:id=>r.includes(id)};return null;}
function level(record,member,guild){if(!record||!member||!guild||guild.id!==member.guild?.id&&member.guild?.id)return null;const roles=roleIds(member);if(!roles)return null;if(roles.has(record.developerRoleId))return 'developer';if(record.managementRoleIds.some(id=>roles.has(id)))return 'manager';return null;}
async function change(guildId,{developerRoleId,managementRoleIds,expectedRevision,actor,action}){
 if(!validId(guildId)||!validId(developerRoleId)||developerRoleId===guildId||!Array.isArray(managementRoleIds)||managementRoleIds.length>100||managementRoleIds.some(x=>!validId(x)||x===guildId)||new Set(managementRoleIds).size!==managementRoleIds.length||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||!actor||typeof actor.id!=='string'||typeof actor.name!=='string'||!['setup','replace','roles','recovery'].includes(action))throw fail('Invalid role configuration.');
 fs.mkdirSync(DATA_DIR,{recursive:true});let fd;try{fd=fs.openSync(LOCK,'wx',0o600);}catch(e){if(e.code==='EEXIST')throw fail('Role configuration is busy; try again.',409);throw e;}
 try{let result;await store().update(doc=>{check(doc);const prev=doc.guilds[guildId]||null;if((prev?.revision||0)!==expectedRevision)throw fail('Role configuration changed; restart setup.',409);const audit=[...(prev?.audit||[]),{action,actor:{id:actor.id,name:actor.name},at:new Date().toISOString()}].slice(-200);result={developerRoleId,managementRoleIds:[...managementRoleIds],revision:expectedRevision+1,audit};doc.guilds[guildId]=result;return doc;},{strict:true});return result;}
 finally{fs.closeSync(fd);fs.unlinkSync(LOCK);}
}
module.exports={get,level,change,validId};
