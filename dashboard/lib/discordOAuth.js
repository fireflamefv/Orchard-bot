'use strict';
// Staged OAuth implementation. Not wired into the existing server until every API is guild-scoped.
const express=require('express'),crypto=require('node:crypto');
const managementRoles=require('../../src/managementRoles');
const SESSION='orchard_discord_session',STATE='orchard_oauth_state',TTL=8*3600000,STATE_TTL=5*60000;
const fail=(message,status=403)=>Object.assign(new Error(message),{status});
function createDiscordOAuth({client,clientId,clientSecret,redirectUri,fetchImpl=globalThis.fetch,roleStore=managementRoles}){
 const sessions=new Map(),pending=new Map();
 let redirect;try{redirect=new URL(redirectUri);}catch{throw Error('Invalid Discord OAuth redirect URI');}
 if(!clientId||!clientSecret||!['https:','http:'].includes(redirect.protocol)||redirect.username||redirect.password||redirect.hash||redirect.search||redirect.pathname!=='/api/management-auth/callback'||(redirect.protocol==='http:'&&!['127.0.0.1','localhost','[::1]'].includes(redirect.hostname)))throw Error('Discord OAuth configuration is invalid');
 const secure=redirect.protocol==='https:';
 function cookie(req,name){const match=String(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='));const x=match?.slice(name.length+1)||'';return /^[a-f0-9]{64}$/.test(x)?x:null;}
 function originOK(req){try{return new URL(req.get('origin')).origin===redirect.origin;}catch{return false;}}
 function requestSecure(req){return !secure||req.secure;}
 async function memberFor(guildId,userId){
  const guild=client?.guilds?.cache?.get(guildId);if(!guild||guild.id!==guildId||typeof guild.members?.fetch!=='function')return null;
  try{const member=await guild.members.fetch({user:userId,force:true});if(!member||member.id!==userId||member.guild?.id!==guildId)return null;const rec=roleStore.get(guildId),level=roleStore.level(rec,member,guild);return level?{level,record:rec}:null;}catch{return null;}
 }
 async function authenticate(req,res,next){
  if(!requestSecure(req))return res.status(403).json({error:'Permission denied.'});
  const key=cookie(req,SESSION),s=key&&sessions.get(key);if(!s||s.expires<=Date.now()){if(key)sessions.delete(key);return res.status(401).json({error:'Sign in with Discord.'});}
  if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!originOK(req))return res.status(403).json({error:'Permission denied.'});
  const explicitQuery=req.query?.guildId,explicitBody=req.body?.guildId;
  if((explicitQuery!==undefined&&explicitQuery!==s.guildId)||(explicitBody!==undefined&&explicitBody!==s.guildId))return res.status(403).json({error:'Permission denied.'});
  const auth=await memberFor(s.guildId,s.userId);if(!auth){sessions.delete(key);return res.status(403).json({error:'Permission denied.'});}
  req.managementUser={id:s.userId,username:s.username,role:'admin',isDeveloper:auth.level==='developer',guildId:s.guildId};req.managementGuildId=s.guildId;req.discordRoleAuth=true;next();
 }
 function developer(req,res,next){if(req.managementUser?.isDeveloper!==true)return res.status(403).json({error:'Permission denied.'});next();}
 const r=express.Router();r.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
 r.get('/start',(req,res)=>{
  if(!requestSecure(req))return res.status(403).send('HTTPS required.');
  const ids=client?.guilds?.cache?.keys?[...client.guilds.cache.keys()]:[];
  const guildId=req.query.guildId || (ids.length===1?ids[0]:null);if(!roleStore.validId(guildId)||!client?.guilds?.cache?.has(guildId))return res.status(400).send('Choose an available server.');
  for(const [k,v] of pending)if(v.expires<=Date.now())pending.delete(k);if(pending.size>=1000)return res.status(503).send('Sign-in unavailable.');
  const state=crypto.randomBytes(32).toString('hex'),verifier=crypto.randomBytes(32).toString('base64url'),challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
  pending.set(state,{guildId,verifier,expires:Date.now()+STATE_TTL});res.cookie(STATE,state,{httpOnly:true,sameSite:'lax',secure,path:'/api/management-auth/callback',maxAge:STATE_TTL});
  const p=new URLSearchParams({client_id:String(clientId),redirect_uri:redirect.href,response_type:'code',scope:'identify',state,code_challenge:challenge,code_challenge_method:'S256'});res.redirect('https://discord.com/oauth2/authorize?'+p);
 });
 r.get('/callback',async(req,res)=>{
  if(!requestSecure(req))return res.status(403).send('HTTPS required.');
  const state=typeof req.query.state==='string'?req.query.state:'',saved=pending.get(state);pending.delete(state);res.clearCookie(STATE,{httpOnly:true,sameSite:'lax',secure,path:'/api/management-auth/callback'});
  if(!saved||saved.expires<=Date.now()||cookie(req,STATE)!==state||typeof req.query.code!=='string'||req.query.code.length<1||req.query.code.length>512)return res.status(403).send('Sign-in expired or invalid. Start again.');
  try{
   const body=new URLSearchParams({client_id:String(clientId),client_secret:String(clientSecret),grant_type:'authorization_code',code:req.query.code,redirect_uri:redirect.href,code_verifier:saved.verifier});
   const response=await fetchImpl('https://discord.com/api/oauth2/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body,signal:AbortSignal.timeout(10000)});
   if(!response.ok)throw Error('Token exchange failed');const token=await response.json();if(typeof token.access_token!=='string'||!token.access_token||token.token_type?.toLowerCase()!=='bearer')throw Error('Invalid token');
   const profile=await fetchImpl('https://discord.com/api/users/@me',{headers:{Authorization:`Bearer ${token.access_token}`},signal:AbortSignal.timeout(10000)});if(!profile.ok)throw Error('Identity lookup failed');const user=await profile.json();
   if(!roleStore.validId(user.id)||typeof user.username!=='string'||!user.username||user.username.length>100)throw Error('Invalid identity');
   if(!await memberFor(saved.guildId,user.id))return res.status(403).send('Permission denied.');
   for(const [k,v] of sessions)if(v.expires<=Date.now())sessions.delete(k);if(sessions.size>=1000)return res.status(503).send('Sign-in unavailable.');
   const old=cookie(req,SESSION);if(old)sessions.delete(old);const key=crypto.randomBytes(32).toString('hex');sessions.set(key,{userId:user.id,username:user.username,guildId:saved.guildId,expires:Date.now()+TTL});
   res.cookie(SESSION,key,{httpOnly:true,sameSite:'lax',secure,path:'/',maxAge:TTL});res.redirect('/');
  }catch{res.status(503).send('Discord sign-in failed. Try again.');}
 });
 r.get('/session',authenticate,(req,res)=>res.json({user:req.managementUser}));
 r.get('/admin-check',authenticate,(req,res)=>res.json({authorized:true}));
 r.post('/logout',authenticate,(req,res)=>{sessions.delete(cookie(req,SESSION));res.clearCookie(SESSION,{httpOnly:true,sameSite:'lax',secure,path:'/'});res.json({ok:true});});
 return {router:r,authenticate,developer,clear:()=>{sessions.clear();pending.clear();}};
}
module.exports={createDiscordOAuth};
