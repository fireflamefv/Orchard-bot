'use strict';
// Staged: always verify Discord first, then select the verified server for legacy routes.
// A conflicting explicit guildId has already been rejected by authenticate.
function createDiscordDashboardGate(oauth){
 if(!oauth||typeof oauth.authenticate!=='function')throw new Error('Discord OAuth verifier is required');
 return [oauth.authenticate,(req,res,next)=>{
  if(!req.discordRoleAuth||!req.managementGuildId)return res.status(403).json({error:'Permission denied.'});
  req.query.guildId=req.managementGuildId;res.set('Cache-Control','no-store');next();
 }];
}
module.exports={createDiscordDashboardGate};
