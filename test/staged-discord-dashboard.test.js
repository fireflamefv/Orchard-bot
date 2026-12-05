'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),express=require('express');
process.env.ORCHARD_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'orchard-discord-dashboard-'));
const store=require('../src/store'),roles=require('../src/managementRoles'),{createDiscordOAuth}=require('../dashboard/lib/discordOAuth'),{createDiscordDashboardGate}=require('../dashboard/lib/discordDashboardGate');
const a='800000000000000001',b='800000000000000002',user='800000000000000003',dev='800000000000000004',mgr='800000000000000005',newRole='800000000000000006',ta='800000000000000011',tb='800000000000000012';
let userRoles=new Set([mgr]);const list=new Map([[dev,{id:dev,name:'Dev'}],[mgr,{id:mgr,name:'Manager'}],[newRole,{id:newRole,name:'Other'}]]);
const guild={id:a,name:'A',members:{fetch:async({user:id})=>({id,guild:{id:a},roles:{cache:userRoles}})},roles:{fetch:async()=>list}};
const client={isReady:()=>true,guilds:{cache:new Map([[a,guild],[b,{id:b}]])}};
(async()=>{
 await roles.change(a,{developerRoleId:dev,managementRoleIds:[mgr],expectedRevision:0,actor:{id:user,name:'dev'},action:'setup'});
 await store.saveTicket({channelId:ta,guildId:a,ownerId:user,ownerName:'Mine',number:1,status:'open',type:'support',createdAt:new Date().toISOString()});
 await store.saveTicket({channelId:tb,guildId:b,ownerId:user,ownerName:'OtherGuildSecret',number:2,status:'open',type:'support',createdAt:new Date().toISOString()});
 const app=express();app.use(express.json());const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});const base=`http://127.0.0.1:${server.address().port}`;
 const fake=async url=>url.endsWith('/token')?{ok:true,json:async()=>({access_token:'mock',token_type:'Bearer'})}:{ok:true,json:async()=>({id:user,username:'tester'})};
 const oauth=createDiscordOAuth({client,clientId:'12345',clientSecret:'test-only',redirectUri:base+'/api/management-auth/callback',fetchImpl:fake});app.use('/api/management-auth',oauth.router);app.use('/api',...createDiscordDashboardGate(oauth));
 app.use('/api/management-roles',require('../dashboard/routes/managementRoles')({client,authenticate:oauth.authenticate,developer:oauth.developer}));
 app.use('/api/history',require('../dashboard/routes/history')({client}));app.use('/api/heatmap',require('../dashboard/routes/heatmap')({client}));app.use('/api/cooldowns',require('../dashboard/routes/cooldowns')({client}));
 app.use((e,req,res,next)=>res.status(e.statusCode||500).json({error:e.message}));
 async function login(){const start=await fetch(base+'/api/management-auth/start?guildId='+a,{redirect:'manual'});const state=new URL(start.headers.get('location')).searchParams.get('state'),cookie=start.headers.get('set-cookie').split(';')[0];const cb=await fetch(base+'/api/management-auth/callback?state='+state+'&code=abc',{redirect:'manual',headers:{cookie}});assert.equal(cb.status,302);return cb.headers.getSetCookie().find(x=>x.startsWith('orchard_discord_session=')).split(';')[0];}
 try{
  assert.equal((await fetch(base+'/api/history')).status,401);let cookie=await login();let result=await fetch(base+'/api/history?range=all',{headers:{cookie}});assert.equal(result.status,200);assert.ok(!(await result.text()).includes('OtherGuildSecret'));
  assert.equal((await fetch(base+'/api/history/'+tb,{headers:{cookie}})).status,404);assert.equal((await fetch(base+'/api/heatmap?guildId='+b,{headers:{cookie}})).status,403);assert.equal((await fetch(base+'/api/cooldowns',{headers:{cookie}})).status,200,'manager has full management access');
  const body={guildId:a,revision:1,managementRoleIds:[mgr,newRole]},send=()=>fetch(base+'/api/management-roles',{method:'PUT',headers:{cookie,origin:base,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await send()).status,403);userRoles=new Set([dev]);assert.equal((await send()).status,200);assert.equal(roles.get(a).developerRoleId,dev);userRoles=new Set();assert.equal((await fetch(base+'/api/history',{headers:{cookie}})).status,403);
  console.log('Staged Discord session, management permission, role editing and cross-server route integration passed.');
 }finally{await new Promise(resolve=>server.close(resolve));fs.rmSync(process.env.ORCHARD_DATA_DIR,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
