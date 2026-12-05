'use strict';
// Staged router: mount only after the OAuth and guild-scoped dashboard guard are enabled.
const express=require('express');
const roleStore=require('../../src/managementRoles');
const {asyncHandler}=require('../lib/http');
module.exports=function({client,authenticate,developer}){
 if(typeof authenticate!=='function'||typeof developer!=='function')throw Error('Discord role authorization required');
 const router=express.Router();router.use(authenticate);router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
 async function available(guildId){const guild=client?.guilds?.cache?.get(guildId);if(!guild||typeof guild.roles?.fetch!=='function')throw Object.assign(Error('Server roles are unavailable.'),{statusCode:503});const list=await guild.roles.fetch().catch(()=>null);if(!list||typeof list.values!=='function')throw Object.assign(Error('Server roles are unavailable.'),{statusCode:503});return [...list.values()].filter(r=>r&&r.id!==guildId&&roleStore.validId(r.id)).map(r=>({id:r.id,name:String(r.name||r.id),managed:Boolean(r.managed)}));}
 router.get('/',asyncHandler(async(req,res)=>{const config=roleStore.get(req.managementGuildId);if(!config)return res.status(404).json({error:'Developer Role is not configured.'});const roles=await available(req.managementGuildId);res.json({guildId:req.managementGuildId,developerRoleId:config.developerRoleId,managementRoleIds:config.managementRoleIds,revision:config.revision,roles,isDeveloper:req.managementUser.isDeveloper===true});}));
 router.put('/',developer,asyncHandler(async(req,res,next)=>{
  const ids=req.body?.managementRoleIds,revision=req.body?.revision;
  if(!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).some(key=>!['guildId','managementRoleIds','revision'].includes(key)))return res.status(422).json({error:'Invalid role selection.'});
  if(!Array.isArray(ids)||ids.length>100||ids.some(id=>!roleStore.validId(id))||new Set(ids).size!==ids.length||!Number.isSafeInteger(revision))return res.status(422).json({error:'Invalid role selection.'});
  const config=roleStore.get(req.managementGuildId);if(!config)return res.status(404).json({error:'Developer Role is not configured.'});
  if(config.revision!==revision)return res.status(409).json({error:'Role settings changed; reload and try again.'});
  const roles=await available(req.managementGuildId),valid=new Set(roles.map(r=>r.id));if(ids.some(id=>!valid.has(id)))return res.status(422).json({error:'A selected role is unavailable in this server.'});
  // Fetching roles may take time; refresh authorization just before saving.
  req.roleUpdate={ids,revision,developerRoleId:config.developerRoleId};
  next();
 }),authenticate,developer,asyncHandler(async(req,res)=>{
  const result=await roleStore.change(req.managementGuildId,{developerRoleId:req.roleUpdate.developerRoleId,managementRoleIds:req.roleUpdate.ids,expectedRevision:req.roleUpdate.revision,actor:{id:req.managementUser.id,name:req.managementUser.username},action:'roles'});
  res.json({guildId:req.managementGuildId,developerRoleId:result.developerRoleId,managementRoleIds:result.managementRoleIds,revision:result.revision});
 }));return router;
};
