'use strict';
/**
 * dashboard/lib/guildScope.js — strict server isolation helpers.
 *
 * Every protected request carries exactly one authorized guild (`req.managementGuildId`), set by
 * the Discord OAuth verifier. Records without a trustworthy guild are intentionally unavailable,
 * never assigned by guess. When no authorized guild is present the helpers return nothing rather
 * than everything, so a routing mistake cannot leak cross-server data.
 */
const ID = /^\d{5,25}$/;

function validate(guildId) {
  if (typeof guildId !== 'string' || !ID.test(guildId)) throw new Error('Invalid authorized server');
}
function ticketsFor(tickets, guildId) { validate(guildId); return tickets.filter(t => t && t.guildId === guildId); }
function applicationsFor(applications, guildId) { validate(guildId); return applications.filter(a => a && a.guildId === guildId); }
function ticketFor(ticket, guildId) { validate(guildId); return ticket && ticket.guildId === guildId ? ticket : null; }
function eventsFor(events, tickets, guildId) {
  validate(guildId);
  const own = new Set(ticketsFor(tickets, guildId).map(t => t.channelId).filter(x => typeof x === 'string'));
  return events.filter(e => e && (e.ticketId ? own.has(e.ticketId) && (!e.guildId || e.guildId === guildId) : e.guildId === guildId));
}
function configsFor(guilds, guildId) {
  validate(guildId);
  return Object.prototype.hasOwnProperty.call(guilds || {}, guildId) ? { [guildId]: guilds[guildId] } : {};
}

const scoped = req => (typeof req?.managementGuildId === 'string' && ID.test(req.managementGuildId) ? req.managementGuildId : null);

// Fail closed: no authorized guild means no records, not every record.
function requestTickets(req, tickets) { const id = scoped(req); return id ? ticketsFor(tickets, id) : []; }
function requestEvents(req, events, tickets) { const id = scoped(req); return id ? eventsFor(events, tickets, id) : []; }
function requestTicket(req, ticket) { const id = scoped(req); return id ? ticketFor(ticket, id) : null; }

module.exports = {
  ticketsFor, applicationsFor, ticketFor, eventsFor, configsFor,
  requestTickets, requestEvents, requestTicket, scoped,
  validGuildId: x => typeof x === 'string' && ID.test(x),
};
