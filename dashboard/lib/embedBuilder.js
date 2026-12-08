'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { PermissionFlagsBits } = require('discord.js');
const { DATA_DIR } = require('./paths');
const { getStore } = require('./safe-json');
const FILE = path.join(DATA_DIR, 'embed-templates.json');
const GUILD = /^[a-zA-Z0-9-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SNOWFLAKE = /^\d{5,25}$/;
const fail = (message, statusCode = 422) => Object.assign(new Error(message), { statusCode });
const obj = x => x && typeof x === 'object' && !Array.isArray(x);
function validate(input) {
  const errors = [], out = {};
  if (!obj(input)) return { errors: ['Embed must be an object.'] };
  function text(key, max) {
    const value = input[key] == null ? '' : input[key];
    if (typeof value !== 'string' || value.length > max) { errors.push(`${key} must be text at most ${max} characters.`); return ''; }
    return value;
  }
  function url(key) {
    const v = text(key, 2048); if (!v) return '';
    try { const u = new URL(v); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw Error(); }
    catch { errors.push(`${key} must be a valid HTTP or HTTPS URL without credentials.`); }
    return v;
  }
  out.title = text('title', 256); out.description = text('description', 4096);
  if (out.title && !out.title.trim()) errors.push('Title cannot contain only whitespace.');
  if (out.description && !out.description.trim()) errors.push('Description cannot contain only whitespace.');
  out.url = url('url'); if (out.url && !out.title.trim()) errors.push('Title URL requires a title.');
  out.color = input.color == null ? '' : input.color;
  if (typeof out.color !== 'string' || (out.color && !/^#[0-9a-fA-F]{6}$/.test(out.color))) errors.push('Color must be a six-digit hex color like #a435ff.');
  out.author = text('author', 256); if (out.author && !out.author.trim()) errors.push('Author cannot contain only whitespace.'); out.authorUrl = url('authorUrl'); out.authorIcon = url('authorIcon');
  if ((out.authorUrl || out.authorIcon) && !out.author.trim()) errors.push('Author URL and icon require an author name.');
  out.footer = text('footer', 2048); if (out.footer && !out.footer.trim()) errors.push('Footer cannot contain only whitespace.'); out.footerIcon = url('footerIcon');
  if (out.footerIcon && !out.footer.trim()) errors.push('Footer icon requires footer text.');
  out.image = url('image'); out.thumbnail = url('thumbnail');
  const fields = input.fields == null ? [] : input.fields;
  out.fields = [];
  if (!Array.isArray(fields) || fields.length > 25) errors.push('Fields must be an array of at most 25 fields.');
  else fields.forEach((f, i) => {
    if (!obj(f) || typeof f.name !== 'string' || !f.name.trim() || f.name.length > 256 || typeof f.value !== 'string' || !f.value.trim() || f.value.length > 1024 || typeof f.inline !== 'boolean') errors.push(`Field ${i + 1} needs a name (1–256 characters), value (1–1024 characters), and inline setting.`);
    else out.fields.push({ name: f.name, value: f.value, inline: f.inline });
  });
  const size = out.title.length + out.description.length + out.author.length + out.footer.length + out.fields.reduce((n, f) => n + f.name.length + f.value.length, 0);
  if (size > 6000) errors.push('Combined embed text must be at most 6,000 characters.');
  if (!out.title.trim() && !out.description.trim() && !out.author.trim() && !out.footer.trim() && !out.image && !out.thumbnail && !out.fields.length) errors.push('Add visible embed content.');
  return { errors, value: out };
}
function discordEmbed(e) {
  const out = {};
  if (e.title) out.title = e.title; if (e.description) out.description = e.description; if (e.url) out.url = e.url;
  if (e.color) out.color = parseInt(e.color.slice(1), 16);
  if (e.author) { out.author = { name: e.author }; if (e.authorUrl) out.author.url = e.authorUrl; if (e.authorIcon) out.author.icon_url = e.authorIcon; }
  if (e.footer) { out.footer = { text: e.footer }; if (e.footerIcon) out.footer.icon_url = e.footerIcon; }
  if (e.image) out.image = { url: e.image }; if (e.thumbnail) out.thumbnail = { url: e.thumbnail };
  if (e.fields.length) out.fields = e.fields;
  return out;
}
function checkGuild(g) { if (typeof g !== 'string' || !GUILD.test(g) || g === 'constructor') throw fail('Invalid server ID.'); }
function checkDoc(doc) {
  if (!obj(doc) || doc.version !== 1 || !obj(doc.guilds)) throw Error('Invalid embed storage');
  for (const [g, group] of Object.entries(doc.guilds)) {
    checkGuild(g); if (!obj(group) || !Array.isArray(group.templates) || !Array.isArray(group.audit)) throw Error('Invalid embed storage');
    const ids = new Set();
    for (const t of group.templates) {
      if (!obj(t) || !UUID.test(t.id) || ids.has(t.id) || typeof t.name !== 'string' || !t.name.trim() || t.name.length > 80 || validate(t.embed).errors.length || !obj(t.createdBy) || !obj(t.updatedBy) || !Number.isFinite(Date.parse(t.createdAt)) || !Number.isFinite(Date.parse(t.updatedAt))) throw Error('Invalid embed storage');
      ids.add(t.id);
    }
    for (const a of group.audit) if (!obj(a) || !UUID.test(a.id) || !['create','update','delete','send'].includes(a.action) || !obj(a.actor) || typeof a.actor.id !== 'string' || typeof a.actor.username !== 'string' || !Number.isFinite(Date.parse(a.at)) || (a.action === 'send' && !['pending','sent','unconfirmed'].includes(a.status))) throw Error('Invalid embed storage');
  }
}
function storage() {
  if (!fs.existsSync(FILE) && fs.existsSync(FILE + '.bak')) throw Error('Embed storage missing; operator recovery required');
  if (fs.existsSync(FILE)) { try { checkDoc(JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch { throw Error('Embed storage invalid; operator recovery required'); } fs.chmodSync(FILE, 0o600); if (fs.existsSync(FILE+'.bak')) fs.chmodSync(FILE+'.bak', 0o600); }
  return getStore(FILE, {version:1,guilds:{}}, {mode:0o600});
}
function document() { const f=storage(); const doc=JSON.parse(fs.readFileSync(f.filePath,'utf8')); checkDoc(doc); return doc; }
function group(doc, g) { return doc.guilds[g] || (doc.guilds[g] = {templates:[],audit:[]}); }
function list(g) { checkGuild(g); const v=group(document(),g); return {templates:v.templates, audit:v.audit.slice(-100).reverse()}; }
function actor(a) { if (!a || typeof a.id !== 'string' || typeof a.username !== 'string') throw fail('Management identity required.',401); return {id:a.id,username:a.username}; }
async function mutate(g, action, id, name, embed, user) {
  checkGuild(g); const by=actor(user); if (action !== 'create' && !UUID.test(id || '')) throw fail('Invalid template ID.');
  let value;
  if (action !== 'delete') {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw fail('Template name must be 1–80 characters.');
    const checked=validate(embed); if (checked.errors.length) throw fail(checked.errors.join(' ')); value=checked.value; name=name.trim();
  }
  let result; await storage().update(doc=>{
    checkDoc(doc); const v=group(doc,g), now=new Date().toISOString();
    if (action === 'create') { if (v.templates.length >= 200) throw fail('At most 200 templates per server.'); result={id:crypto.randomUUID(),name,embed:value,createdAt:now,updatedAt:now,createdBy:by,updatedBy:by}; v.templates.push(result); }
    else { const index=v.templates.findIndex(t=>t.id===id); if (index<0) throw fail('Template not found.',404); result=v.templates[index]; if (action==='delete') v.templates.splice(index,1); else Object.assign(result,{name,embed:value,updatedAt:now,updatedBy:by}); }
    v.audit.push({id:crypto.randomUUID(),action,actor:by,at:now,templateId:result.id}); return doc;
  },{strict:true}); return result;
}
async function recordSend(g, user, channelId) {
  checkGuild(g); if (typeof channelId !== 'string' || !SNOWFLAKE.test(channelId)) throw fail('Enter a valid Discord channel ID.'); const by=actor(user); let id=crypto.randomUUID();
  await storage().update(doc=>{checkDoc(doc);group(doc,g).audit.push({id,action:'send',actor:by,at:new Date().toISOString(),channelId,status:'pending'});return doc;},{strict:true}); return id;
}
async function finishSend(g,id,status,messageId) {
  await storage().update(doc=>{checkDoc(doc); const a=group(doc,g).audit.find(e=>e.id===id); if (!a || a.status!=='pending') throw Error('Invalid send audit'); a.status=status; a.completedAt=new Date().toISOString(); if (messageId) a.messageId=messageId; return doc;},{strict:true});
}
async function send(client,g,channelId,embed,user) {
  checkGuild(g); if (typeof channelId !== 'string' || !SNOWFLAKE.test(channelId)) throw fail('Enter a valid Discord channel ID.');
  const checked=validate(embed); if (checked.errors.length) throw fail(checked.errors.join(' '));
  const guild=client?.guilds?.cache?.get(g); if (!guild) throw fail('Server is unavailable to the bot.');
  if (typeof guild.channels?.fetch !== 'function') throw fail('Channel lookup is unavailable.');
  const channel=await guild.channels.fetch(channelId).catch(()=>null);
  if (!channel || channel.guildId!==g || ![0,5].includes(channel.type) || typeof channel.send!=='function') throw fail('Channel must be an available server text or announcement channel.');
  const perms=guild.members?.me && channel.permissionsFor?.(guild.members.me);
  if (!perms || !perms.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.EmbedLinks])) throw fail('Bot needs View Channel, Send Messages and Embed Links in that channel.');
  const auditId=await recordSend(g,user,channelId); let message;
  try { message=await channel.send({embeds:[discordEmbed(checked.value)],allowedMentions:{parse:[]}}); }
  catch (e) { try { await finishSend(g,auditId,'unconfirmed'); } catch { /* the delivery error below is the one worth reporting */ } throw fail('Discord did not confirm delivery. Check the channel before retrying; the message may have been sent.'); }
  try { await finishSend(g,auditId,'sent',message?.id); } catch (e) { throw fail('Discord accepted the embed but the audit update failed. Check the channel before retrying.',503); }
  return {messageId:message?.id || null,auditId};
}
module.exports={validate,discordEmbed,list,mutate,send};
