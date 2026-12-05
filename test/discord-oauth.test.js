'use strict';
const assert=require('node:assert/strict'),express=require('express');
const {createDiscordOAuth}=require('../dashboard/lib/discordOAuth');
const guildId='800000000000000001',userId='800000000000000002',dev='800000000000000003',manager='800000000000000004';
let granted=new Set([manager]),fetchCalls=[],userid=userId;
const guild={id:guildId,members:{fetch:async({user})=>({id:user,guild:{id:guildId},roles:{cache:granted}})}};
const client={guilds:{cache:new Map([[guildId,guild]])}};
const store={validId:s=>typeof s==='string'&&/^\d{5,25}$/.test(s),get:()=>({developerRoleId:dev,managementRoleIds:[manager]}),level:(r,m)=>m.roles.cache.has(r.developerRoleId)?'developer':r.managementRoleIds.some(x=>m.roles.cache.has(x))?'manager':null};
const fakeFetch=async(url,options)=>{fetchCalls.push({url,options});return url.endsWith('/token')?{ok:true,json:async()=>({access_token:'temporary-secret-token',token_type:'Bearer'})}:{ok:true,json:async()=>({id:userid,username:'tester'})};};
(async()=>{
 const app=express();app.use(express.json());const oauth=createDiscordOAuth({client,clientId:'123456',clientSecret:'never-output-me',redirectUri:'http://127.0.0.1:3828/api/management-auth/callback',fetchImpl:fakeFetch,roleStore:store});app.use('/api/management-auth',oauth.router);app.get('/protected',oauth.authenticate,(req,res)=>res.json(req.managementUser));app.post('/protected',oauth.authenticate,(req,res)=>res.json({ok:true}));app.get('/dev',oauth.authenticate,oauth.developer,(req,res)=>res.json({ok:true}));const server=await new Promise(resolve=>{const s=app.listen(3828,'127.0.0.1',()=>resolve(s));});const base='http://127.0.0.1:3828';
 try{
  const start=await fetch(base+'/api/management-auth/start?guildId='+guildId,{redirect:'manual'});assert.equal(start.status,302);const url=new URL(start.headers.get('location'));assert.equal(url.searchParams.get('scope'),'identify');assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.ok(!url.href.includes('never-output-me'));const state=url.searchParams.get('state'),stateCookie=start.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(base+'/api/management-auth/callback?state='+state+'&code=abc',{redirect:'manual'})).status,403,'state cookie required');
  const s2=await fetch(base+'/api/management-auth/start?guildId='+guildId,{redirect:'manual'}),u2=new URL(s2.headers.get('location')),c2=s2.headers.get('set-cookie').split(';')[0];
  const callback=await fetch(base+'/api/management-auth/callback?state='+u2.searchParams.get('state')+'&code=abc',{headers:{cookie:c2},redirect:'manual'});assert.equal(callback.status,302);assert.equal(callback.headers.get('location'),'/');const cookies=callback.headers.getSetCookie(),sess=cookies.find(v=>v.startsWith('orchard_discord_session=')).split(';')[0];
  assert.equal((await fetch(base+'/api/management-auth/callback?state='+u2.searchParams.get('state')+'&code=abc',{headers:{cookie:c2},redirect:'manual'})).status,403,'state one use');
  assert.equal((await fetch(base+'/protected',{headers:{cookie:sess}})).status,200);assert.equal((await fetch(base+'/protected?guildId=800000000000000999',{headers:{cookie:sess}})).status,403);assert.equal((await fetch(base+'/dev',{headers:{cookie:sess}})).status,403);
  assert.equal((await fetch(base+'/protected',{method:'POST',headers:{cookie:sess,origin:'https://evil.example','content-type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/protected',{method:'POST',headers:{cookie:sess,origin:base,'content-type':'application/json'},body:JSON.stringify({guildId:'800000000000000999'})})).status,403);
  granted=new Set([dev]);assert.equal((await fetch(base+'/dev',{headers:{cookie:sess}})).status,200);granted=new Set();assert.equal((await fetch(base+'/protected',{headers:{cookie:sess}})).status,403);granted=new Set([dev]);assert.equal((await fetch(base+'/protected',{headers:{cookie:sess}})).status,401,'revocation destroys session');
  assert.equal(fetchCalls.length,2);assert.ok(fetchCalls[0].options.body.get('code_verifier'));assert.ok(!JSON.stringify(fetchCalls[0].url).includes('never-output-me'));
  console.log('Staged Discord OAuth: PKCE/state, live roles, guild isolation, CSRF and revocation passed.');
 }finally{await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1});
