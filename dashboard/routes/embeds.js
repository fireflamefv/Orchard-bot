'use strict';
const express=require('express');
const {requireManagement}=require('../lib/managementAuth');
const {resolveGuildId}=require('../lib/panelResync');
const {discordOptions}=require('../lib/discordOptions');
const {asyncHandler}=require('../lib/http');
const embeds=require('../lib/embedBuilder');
module.exports=function(ctx={}) {
 const r=express.Router(); r.use(requireManagement()); r.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
 function guild(req,res) {const found=resolveGuildId(req.body?.guildId||req.query.guildId,ctx.client, req.managementGuildId); if(found.error){res.status(400).json({error:found.error});return null;} if(!ctx.client?.guilds?.cache?.has(found.guildId)){res.status(403).json({error:'Server is not available to this bot.'});return null;} return found.guildId;}
 r.get('/',asyncHandler(async(req,res)=>{const id=guild(req,res);if(!id)return;const options=await discordOptions(ctx.client,id,{force:req.query.refresh==='1'});res.json({guildId:id,channels:options.textChannels,...embeds.list(id)});}));
 r.post('/templates',asyncHandler(async(req,res)=>{const id=guild(req,res);if(!id)return;res.status(201).json({template:await embeds.mutate(id,'create',null,req.body?.name,req.body?.embed,req.managementUser)});}));
 r.put('/templates/:id',asyncHandler(async(req,res)=>{const id=guild(req,res);if(!id)return;res.json({template:await embeds.mutate(id,'update',req.params.id,req.body?.name,req.body?.embed,req.managementUser)});}));
 r.delete('/templates/:id',asyncHandler(async(req,res)=>{const id=guild(req,res);if(!id)return;await embeds.mutate(id,'delete',req.params.id,null,null,req.managementUser);res.json({ok:true});}));
 r.post('/send',asyncHandler(async(req,res)=>{const id=guild(req,res);if(!id)return;res.json({ok:true,...await embeds.send(ctx.client,id,req.body?.channelId,req.body?.embed,req.managementUser)});}));
 return r;
};
