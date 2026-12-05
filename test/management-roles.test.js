'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.ORCHARD_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'orchard-roles-'));
const roles=require('../src/managementRoles'),setup=require('../src/setupDevRole');
const guildId='800000000000000001',owner='800000000000000002',user='800000000000000003',dev='800000000000000004',manager='800000000000000005',replacement='800000000000000006';
let members=new Map([[owner,new Set()],[user,new Set()]]);const roleSet=new Set([dev,manager,replacement]);
const guild={id:guildId,ownerId:owner,members:{fetch:async ({user})=>({guild:{id:guildId},roles:{cache:members.get(user)||new Set()}})},roles:{fetch:async id=>roleSet.has(id)?{id,guild:{id:guildId}}:null}};
function interaction({uid=owner,kind='command',customId='',values=[]}={}){let output={};return {guildId,guild,user:{id:uid,username:'tester'},customId,values,isChatInputCommand:()=>kind==='command',commandName:'setupdevrole',isRoleSelectMenu:()=>kind==='select',isButton:()=>kind==='button',reply:async x=>{output.reply=x},update:async x=>{output.update=x},output};}
(async()=>{
 let i=interaction({uid:user});await setup.handle(i);assert.match(i.output.reply.content,/denied/i);assert.equal(roles.get(guildId),null);
 i=interaction();await setup.handle(i);const selectId=i.output.reply.components[0].components[0].data.custom_id;
 let attack=interaction({uid:user,kind:'select',customId:selectId,values:[dev]});await setup.handle(attack);assert.match(attack.output.reply.content,/denied/i);
 // A foreign user cannot invalidate an owner's pending request.
 const selection=selectId;
 let pick=interaction({kind:'select',customId:selection,values:[dev]});await setup.handle(pick);const confirmId=pick.output.update.components[0].components[0].data.custom_id;
 assert.equal(roles.get(guildId),null,'select alone does not change configuration');
 let yes=interaction({kind:'button',customId:confirmId});await setup.handle(yes);assert.equal(roles.get(guildId).developerRoleId,dev);
 i=interaction();await setup.handle(i);assert.match(i.output.reply.content,/denied/i,'server owner loses bootstrap privilege once configured');
 members.set(user,new Set([manager]));i=interaction({uid:user});await setup.handle(i);assert.match(i.output.reply.content,/denied/i,'management role cannot replace developer role');
 members.set(user,new Set([dev]));i=interaction({uid:user});await setup.handle(i);const sel=i.output.reply.components[0].components[0].data.custom_id;
 pick=interaction({uid:user,kind:'select',customId:sel,values:[replacement]});await setup.handle(pick);const replaceId=pick.output.update.components[0].components[0].data.custom_id;
 members.set(user,new Set());yes=interaction({uid:user,kind:'button',customId:replaceId});await setup.handle(yes);assert.match(yes.output.reply.content,/denied/i,'role rechecked at confirmation');assert.equal(roles.get(guildId).developerRoleId,dev);
 const before=roles.get(guildId);await roles.change(guildId,{developerRoleId:dev,managementRoleIds:[manager],expectedRevision:before.revision,actor:{id:owner,name:'owner'},action:'roles'});
 const m={guild:{id:guildId},roles:{cache:new Set([manager])}};assert.equal(roles.level(roles.get(guildId),m,guild),'manager');assert.equal(roles.level(roles.get(guildId),{...m,roles:{cache:new Set([dev])}},guild),'developer');assert.equal(roles.level(roles.get(guildId),{...m,guild:{id:'99999'}},guild),null);
 await assert.rejects(roles.change(guildId,{developerRoleId:replacement,managementRoleIds:[],expectedRevision:before.revision,actor:{id:owner,name:'owner'},action:'replace'}),/changed/);
 const file=path.join(process.env.ORCHARD_DATA_DIR,'management-roles.json');assert.equal(fs.statSync(file).mode&0o777,0o600);fs.writeFileSync(file,'{bad');assert.throws(()=>roles.get(guildId),/invalid/);
 console.log('Developer-role setup scaffold: authorization, confirmation, guild isolation and fail-closed storage tests passed.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(process.env.ORCHARD_DATA_DIR,{recursive:true,force:true}));
