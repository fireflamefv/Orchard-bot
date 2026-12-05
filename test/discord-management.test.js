'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.ORCHARD_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'orchard-interaction-auth-'));
const roles=require('../src/managementRoles'),auth=require('../src/discordManagement');
const gid='800000000000000001',user='800000000000000002',dev='800000000000000003',manager='800000000000000004';
let held=new Set([manager]);
const guild={id:gid,members:{fetch:async({user:id,force})=>{assert.equal(force,true);return{id,guild:{id:gid},roles:{cache:held}};}}};
const i={guild,guildId:gid,user:{id:user}};
(async()=>{assert.equal(await auth.level(i),null);await roles.change(gid,{developerRoleId:dev,managementRoleIds:[manager],expectedRevision:0,actor:{id:user,name:'tester'},action:'setup'});assert.equal(await auth.level(i),'manager');held=new Set([dev]);assert.equal(await auth.level(i),'developer');held=new Set();assert.equal(await auth.level(i),null);assert.equal(await auth.level({...i,guildId:'800000000000000099'}),null);guild.members.fetch=async()=>{throw Error('offline')};assert.equal(await auth.level(i),null);console.log('Staged interaction authorization uses fresh guild membership and fails closed.');})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(process.env.ORCHARD_DATA_DIR,{recursive:true,force:true}));
