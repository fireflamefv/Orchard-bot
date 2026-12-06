'use strict';
const crypto=require('node:crypto');
const {ActionRowBuilder,RoleSelectMenuBuilder,ButtonBuilder,ButtonStyle}=require('discord.js');
const roles=require('./managementRoles');
const pending=new Map(),TTL=5*60*1000;
function deny(i){return i.reply({content:'Permission denied.',ephemeral:true});}
async function authorized(i,record){
 if(!i.guild||!i.guildId||!i.user?.id)return false;
 if(!record)return i.guild.ownerId===i.user.id;
 try{const member=await i.guild.members.fetch({user:i.user.id,force:true});return roles.level(record,member,i.guild)==='developer';}catch{return false;}
}
async function handle(i){
 const command=i.isChatInputCommand?.()&&i.commandName==='setupdevrole', select=i.isRoleSelectMenu?.()&&i.customId.startsWith('devsetup:select:'), confirm=i.isButton?.()&&i.customId.startsWith('devsetup:confirm:'), cancel=i.isButton?.()&&i.customId.startsWith('devsetup:cancel:');
 if(!command&&!select&&!confirm&&!cancel)return false;
 if(!i.guildId||!i.guild){await deny(i);return true;}
 if(command){
  const record=roles.get(i.guildId);if(!await authorized(i,record)){await deny(i);return true;}
  for(const [k,v] of pending)if(v.expires<Date.now())pending.delete(k);
  if(pending.size>=1000){await i.reply({content:'Setup is busy; try again later.',ephemeral:true});return true;}
  const nonce=crypto.randomBytes(12).toString('hex');pending.set(nonce,{userId:i.user.id,guildId:i.guildId,revision:record?.revision||0,roleId:null,expires:Date.now()+TTL});
  const menu=new RoleSelectMenuBuilder().setCustomId(`devsetup:select:${nonce}`).setPlaceholder('Choose the Developer Role').setMinValues(1).setMaxValues(1);
  await i.reply({content:'Choose the Developer Role. You will be asked to confirm.',components:[new ActionRowBuilder().addComponents(menu)],ephemeral:true});return true;
 }
 const nonce=i.customId.split(':')[2],draft=pending.get(nonce);
 if(!draft||draft.expires<Date.now()){pending.delete(nonce);await deny(i);return true;}
 if(draft.guildId!==i.guildId||draft.userId!==i.user?.id){await deny(i);return true;}
 const record=roles.get(i.guildId);if((record?.revision||0)!==draft.revision||!await authorized(i,record)){pending.delete(nonce);await deny(i);return true;}
 if(cancel){pending.delete(nonce);await i.update({content:'Setup cancelled.',components:[]});return true;}
 if(select){
  const id=i.values?.[0];if(!roles.validId(id)||id===i.guildId){await i.reply({content:'Choose a valid server role other than @everyone.',ephemeral:true});return true;}
  const role=await i.guild.roles.fetch(id).catch(()=>null);if(!role||role.guild?.id!==i.guildId){await i.reply({content:'Role is unavailable.',ephemeral:true});return true;}
  draft.roleId=id;const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`devsetup:confirm:${nonce}`).setLabel('Confirm Developer Role').setStyle(ButtonStyle.Danger),new ButtonBuilder().setCustomId(`devsetup:cancel:${nonce}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary));
  await i.update({content:`Confirm Developer Role <@&${id}>. ${record?'This replaces the current role.':'This grants full management access.'}`,components:[row],allowedMentions:{parse:[]}});return true;
 }
 if(!draft.roleId){await deny(i);return true;}
 const role=await i.guild.roles.fetch(draft.roleId).catch(()=>null);if(!role||role.guild?.id!==i.guildId){pending.delete(nonce);await i.update({content:'Role is unavailable. Run setup again.',components:[]});return true;}
 // Re-check authorization with fresh guild membership immediately before persisting.
 if(!await authorized(i,record)){pending.delete(nonce);await deny(i);return true;}
 pending.delete(nonce);
 try{
  await roles.change(i.guildId,{developerRoleId:draft.roleId,managementRoleIds:record?.managementRoleIds||[],expectedRevision:draft.revision,actor:{id:i.user.id,name:i.user.username||i.user.id},action:record?'replace':'setup'});
 }catch(error){
  const message=error?.statusCode===409?'Role settings changed while you were choosing. Run /setupdevrole again.':'Could not save the Developer Role. Check the bot log and try again.';
  if(error?.statusCode!==409)console.error('[setupdevrole] save failed:',error.message);
  await i.update({content:message,components:[]}).catch(()=>{});
  return true;
 }
 await i.update({content:'Developer Role saved. Only its holders and Management Role holders can use the dashboard now.',components:[]});return true;
}
module.exports={handle};
