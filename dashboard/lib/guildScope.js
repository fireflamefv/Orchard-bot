'use strict';
// Staged isolation helpers; legacy routes remain unmodified until every path is audited.
// Records without a trustworthy guild are intentionally unavailable, not assigned by guess.
const ID=/^\d{5,25}$/;
function validate(guildId){if(typeof guildId!=='string'||!ID.test(guildId))throw new Error('Invalid authorized server');}
function ticketsFor(tickets,guildId){validate(guildId);return tickets.filter(t=>t&&t.guildId===guildId);}
function applicationsFor(applications,guildId){validate(guildId);return applications.filter(a=>a&&a.guildId===guildId);}
function ticketFor(ticket,guildId){validate(guildId);return ticket&&ticket.guildId===guildId?ticket:null;}
function eventsFor(events,tickets,guildId){validate(guildId);const own=new Set(ticketsFor(tickets,guildId).map(t=>t.channelId).filter(x=>typeof x==='string'));return events.filter(e=>e&&(e.ticketId ? own.has(e.ticketId)&&(!e.guildId||e.guildId===guildId) : e.guildId===guildId));}
function configsFor(guilds,guildId){validate(guildId);return Object.prototype.hasOwnProperty.call(guilds||{},guildId)?{[guildId]:guilds[guildId]}:{};}
// Compatibility while OAuth integration is staged: only a trusted server-set property scopes.
function requestTickets(req,tickets){return req.managementGuildId?ticketsFor(tickets,req.managementGuildId):tickets;}
function requestEvents(req,events,tickets){return req.managementGuildId?eventsFor(events,tickets,req.managementGuildId):events;}
function requestTicket(req,ticket){return req.managementGuildId?ticketFor(ticket,req.managementGuildId):ticket;}
module.exports={ticketsFor,applicationsFor,ticketFor,eventsFor,configsFor,requestTickets,requestEvents,requestTicket};
