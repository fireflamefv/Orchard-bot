'use strict';
// Server-scoped rules. Management writes are atomic; message content is never stored.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {PermissionFlagsBits,MessageFlags}=require('discord.js');
const {DATA_DIR}=require('../dashboard/lib/paths');
const {getStore}=require('../dashboard/lib/safe-json');
const embeds=require('../dashboard/lib/embedBuilder');
const FILE=path.join(DATA_DIR,'autoresponder.json'), GUILD=/^[a-zA-Z0-9-]{1,64}$/, ID=/^\d{5,25}$/, UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(message,statusCode=422)=>Object.assign(new Error(message),{statusCode});
const empty=()=>({enabled:false,ignoredChannels:[],rules:[]});
const cooldowns=new Map(), MAX_COOLDOWNS=10000;
function guildCheck(g){if(typeof g!=='string'||!GUILD.test(g)||g==='constructor')throw fail('Invalid server ID.');}
function ids(v,label,errors){if(!Array.isArray(v)||v.length>100||v.some(x=>typeof x!=='string'||!ID.test(x))){errors.push(`${label} must contain at most 100 Discord IDs.`);return [];}return [...new Set(v)];}
function validate(config){
 const errors=[];if(!config||typeof config!=='object'||Array.isArray(config))return {errors:['Invalid settings.']};
 if(typeof config.enabled!=='boolean')errors.push('Enabled must be true or false.');
 const ignoredChannels=ids(config.ignoredChannels,'Ignored channels',errors),rules=[];
 if(!Array.isArray(config.rules)||config.rules.length>100)errors.push('Rules must be an array of at most 100 rules.');
 else {const seen=new Set();for(const [i,r] of config.rules.entries()){
  const prefix=`Rule ${i+1}`;if(!r||typeof r!=='object'||Array.isArray(r)){errors.push(`${prefix} is invalid.`);continue;}
  if(typeof r.id!=='string'||!UUID.test(r.id)||seen.has(r.id))errors.push(`${prefix} has an invalid or duplicate ID.`);else seen.add(r.id);
  if(typeof r.enabled!=='boolean'||typeof r.wildcard!=='boolean')errors.push(`${prefix} requires valid enable and wildcard settings.`);
  if(typeof r.trigger!=='string'||!r.trigger.trim()||r.trigger.length>200)errors.push(`${prefix} trigger must be 1–200 characters.`);
  if(!['text','embed','reaction','components'].includes(r.type))errors.push(`${prefix} response type is invalid.`);
  if(!Number.isInteger(r.cooldownSeconds)||r.cooldownSeconds<0||r.cooldownSeconds>86400)errors.push(`${prefix} cooldown must be 0–86400 seconds.`);
  const ignored=ids(r.ignoredChannels,'Rule ignored channels',errors),ignoredRoles=ids(r.ignoredRoles,'Rule ignored roles',errors),requiredRoles=ids(r.requiredRoles,'Rule required roles',errors);
  let text='',embed=null,reactions=[];
  if(r.type==='text'||r.type==='components'){
   if(typeof r.text!=='string'||!r.text.trim()||r.text.length>(r.type==='text'?2000:4000))errors.push(`${prefix} needs response text within the Discord limit.`);else text=r.text;
  }else if(r.type==='embed'){const checked=embeds.validate(r.embed);if(checked.errors.length)errors.push(...checked.errors.map(e=>`${prefix}: ${e}`));else embed=checked.value;}
  else if(r.type==='reaction'){
   if(!Array.isArray(r.reactions)||r.reactions.length<1||r.reactions.length>3||r.reactions.some(x=>typeof x!=='string'||x.length>100||!x.trim()||/[\r\n]/.test(x)))errors.push(`${prefix} needs 1–3 emoji reactions.`);else reactions=r.reactions.map(x=>x.trim());
  }
  rules.push({id:r.id,enabled:r.enabled,trigger:typeof r.trigger==='string'?r.trigger.trim():'',wildcard:r.wildcard,type:r.type,text,embed,reactions,ignoredChannels:ignored,ignoredRoles,requiredRoles,cooldownSeconds:r.cooldownSeconds});
 }}
 return {errors,value:{enabled:config.enabled,ignoredChannels,rules}};
}
function checkDoc(doc){if(!doc||doc.version!==1||!doc.guilds||typeof doc.guilds!=='object'||Array.isArray(doc.guilds))throw Error('Invalid autoresponder storage');for(const [g,v] of Object.entries(doc.guilds)){guildCheck(g);if(!v||!Number.isSafeInteger(v.revision)||v.revision<0||validate(v.config).errors.length||!Array.isArray(v.audit))throw Error('Invalid autoresponder storage');}}
function storage(){if(!fs.existsSync(FILE)&&fs.existsSync(FILE+'.bak'))throw Error('Autoresponder storage missing; operator recovery required');if(fs.existsSync(FILE)){try{checkDoc(JSON.parse(fs.readFileSync(FILE,'utf8')));}catch{throw Error('Autoresponder storage invalid; operator recovery required');}fs.chmodSync(FILE,0o600);if(fs.existsSync(FILE+'.bak'))fs.chmodSync(FILE+'.bak',0o600);}return getStore(FILE,{version:1,guilds:{}},{mode:0o600});}
function read(g){guildCheck(g);const f=storage();const doc=JSON.parse(fs.readFileSync(f.filePath,'utf8'));checkDoc(doc);return doc.guilds[g]||{revision:0,config:empty(),audit:[]};}
async function save(g,config,revision,actor){guildCheck(g);if(!actor?.id||!actor?.username)throw fail('Management identity required.',401);if(!Number.isSafeInteger(revision)||revision<0)throw fail('Invalid revision.');const checked=validate(config);if(checked.errors.length)throw fail(checked.errors.join(' '));let result;await storage().update(doc=>{checkDoc(doc);const old=doc.guilds[g]||{revision:0,config:empty(),audit:[]};if(old.revision!==revision)throw fail('Settings changed in another session. Reload before saving.',409);result={revision:old.revision+1,config:checked.value,audit:[...old.audit,{id:crypto.randomUUID(),at:new Date().toISOString(),actor:{id:actor.id,username:actor.username},action:'settings_saved'}]};doc.guilds[g]=result;return doc;},{strict:true});return result;}
function matches(rule,content){const value=content.trim().toLocaleLowerCase('en-US'),trigger=rule.trigger.toLocaleLowerCase('en-US');return trigger==='{*}'|| (rule.wildcard?value.includes(trigger):value===trigger);}
function roles(message){const cache=message.member?.roles?.cache;return cache&&typeof cache.has==='function'?cache:null;}
function excluded(list,m){return list.includes(m.channelId)||Boolean(m.channel?.parentId&&list.includes(m.channel.parentId));}
function render(text,m){
 const a=m.author,values={user:`<@${a.id}>`,username:a.username||'',server:m.guild?.name||'',channel:m.channel?.name||'',avatar:typeof a.displayAvatarURL==='function'?a.displayAvatarURL():''};
 const basics=text.replace(/\{(user|username|server|channel|avatar|everyone|here)\}/gi,(_,k)=>{k=k.toLowerCase();return k==='everyone'?'@everyone':k==='here'?'@here':values[k]||'';});
 return basics.replace(/\{([@&#])([^{}]{1,100})\}/g,(whole,kind,name)=>{
  const manager=kind==='@'?m.guild?.members:kind==='&'?m.guild?.roles:m.guild?.channels, cache=manager?.cache;
  if(!cache||typeof cache.values!=='function')return whole;
  const target=[...cache.values()].find(x=>x.id===name||String(kind==='@'?(x.user?.username||x.displayName||''):x.name||'').toLowerCase()===name.toLowerCase());
  if(!target||!ID.test(target.id||''))return whole;return kind==='@'?`<@${target.id}>`:kind==='&'?`<@&${target.id}>`:`<#${target.id}>`;
 });
}
function renderEmbed(e,m){const out={...e,fields:e.fields.map(f=>({...f,name:render(f.name,m),value:render(f.value,m)}))};for(const key of ['title','description','author','footer'])out[key]=render(out[key],m);const check=embeds.validate(out);if(check.errors.length)throw Error('Expanded embed exceeds Discord limits');return embeds.discordEmbed(check.value);}
async function handle(message,now=Date.now()){
 if(!message?.guildId||!message.channelId||!message.author||message.author.bot||message.webhookId||typeof message.content!=='string'||!message.content.trim())return {status:'ignored'};
 const {config}=read(message.guildId);if(!config.enabled||excluded(config.ignoredChannels,message))return {status:'ignored'};
 const memberRoles=roles(message);
 for(const rule of config.rules){
  if(!rule.enabled||!matches(rule,message.content)||excluded(rule.ignoredChannels,message))continue;
  if((rule.ignoredRoles.length||rule.requiredRoles.length)&&!memberRoles)continue;
  if(rule.ignoredRoles.some(id=>memberRoles.has(id))||(rule.requiredRoles.length&&!rule.requiredRoles.some(id=>memberRoles.has(id))))continue;
  const key=`${message.guildId}:${rule.id}:${message.author.id}`,until=cooldowns.get(key)||0;if(until>now)return {status:'cooldown',ruleId:rule.id};
  const channel=message.channel,me=message.guild?.members?.me;
  const permission=me&&channel?.permissionsFor?.(me), thread=typeof channel?.isThread==='function'&&channel.isThread();
  const required=[PermissionFlagsBits.ViewChannel];if(rule.type==='reaction')required.push(PermissionFlagsBits.AddReactions,PermissionFlagsBits.ReadMessageHistory);else {required.push(thread?PermissionFlagsBits.SendMessagesInThreads:PermissionFlagsBits.SendMessages);if(rule.type==='embed')required.push(PermissionFlagsBits.EmbedLinks);}
  if(!permission||!permission.has(required))return {status:'permissions',ruleId:rule.id};
  // Reserve before awaiting Discord to avoid concurrent duplicate responses.
  if(cooldowns.size>=MAX_COOLDOWNS){for(const [k,t] of cooldowns){if(t<=now)cooldowns.delete(k);}if(cooldowns.size>=MAX_COOLDOWNS)return {status:'capacity',ruleId:rule.id};}
  cooldowns.set(key,now+Math.max(1,rule.cooldownSeconds)*1000);
  try{
   if(rule.type==='reaction'){for(const e of rule.reactions)await message.react(e);}
   else if(rule.type==='embed')await channel.send({embeds:[renderEmbed(rule.embed,message)],allowedMentions:{parse:[]}});
   else if(rule.type==='components'){const text=render(rule.text,message);if(text.length>4000)throw Error('Expanded component exceeds limit');await channel.send({components:[{type:10,content:text}],flags:MessageFlags.IsComponentsV2,allowedMentions:{parse:[]}});}
   else {const text=render(rule.text,message);if(text.length>2000)throw Error('Expanded response exceeds limit');await channel.send({content:text,allowedMentions:{parse:[]}});}
   return {status:'sent',ruleId:rule.id};
  }catch(e){console.error('[autoresponder] Discord delivery failed:',String(e?.code||'unknown'));return {status:'failed',ruleId:rule.id};}
 }
 return {status:'no-match'};
}
module.exports={empty,validate,read,save,matches,render,handle};
