'use strict';
/**
 * Ticket transcript rendering.
 *
 * A transcript is a single self-contained HTML file: no external assets, inline CSS, escaped
 * user content. `createTranscript` returns both the HTML and the raw messages because the ticket
 * close flow uses the messages to build the "users in transcript" embed fields.
 */

const TRANSCRIPT_STYLES = `
:root{color-scheme:dark;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
*{box-sizing:border-box}
body{margin:0;background:#12100e;color:#f2ede8}
.page{max-width:1100px;margin:0 auto;padding:28px 18px 48px}
.header{background:#1a1614;border:1px solid #332720;border-radius:14px;padding:24px;margin-bottom:18px}
.brand{color:#f8912e;font-size:13px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}
h1{margin:6px 0 18px;font-size:30px}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.meta-card{background:#221d19;border-radius:10px;padding:13px 14px}
.label{color:#aca298;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em}
.value{margin-top:4px;font-size:15px;word-break:break-word}
.section{background:#1a1614;border:1px solid #332720;border-radius:14px;padding:20px;margin-top:18px}
.section h2{margin:0 0 14px;font-size:19px}
.users{display:grid;gap:8px}
.user-row{display:flex;align-items:center;gap:10px;padding:9px 10px;background:#221d19;border-radius:9px}
.user-index{width:24px;color:#9c9186;text-align:right;font-weight:700}
.avatar{width:42px;height:42px;border-radius:50%;object-fit:cover;background:#2b241e;flex:0 0 auto}
.avatar.small{width:34px;height:34px}
.user-info{min-width:0}
.user-mention{color:#fb923c;font-weight:700}
.user-tag{color:#aca298;font-size:12px;margin-top:2px}
.messages{display:grid;gap:3px}
.message{display:flex;gap:12px;padding:13px 8px;border-bottom:1px solid #30261f}
.message:last-child{border-bottom:0}
.message-body{min-width:0;flex:1}
.message-header{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.display-name{font-weight:700}
.tag{color:#9c9186;font-size:12px}
time{color:#786f66;font-size:11px;margin-left:auto}
.message-content{margin-top:4px;color:#ebe4dd;line-height:1.5;overflow-wrap:anywhere}
.muted{color:#786f66}
.attachments{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}
.attachment{color:#fb923c;text-decoration:none;background:#221d19;border:1px solid #3a2f27;padding:6px 9px;border-radius:7px}
.footer{color:#786f66;text-align:center;margin-top:20px;font-size:12px}
@media(max-width:620px){.page{padding:14px 10px 30px}.header,.section{padding:15px}h1{font-size:24px}time{width:100%;margin-left:0}}
`.trim();

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (seconds || !parts.length) parts.push(`${seconds}s`);
  return parts.join(' ');
}

async function fetchTranscriptMessages(channel) {
  const messages = [];
  let before;
  do {
    const batch = await channel.messages.fetch({ limit: 100, before });
    messages.push(...batch.values());
    before = batch.last()?.id;
  } while (before);
  return messages.reverse();
}

function renderUserRow(user, index) {
  const tag = user.tag || user.username;
  const avatar = user.displayAvatarURL({ extension: 'png', size: 64 });
  return `<div class="user-row"><span class="user-index">${index + 1}</span>`
    + `<img class="avatar small" src="${escapeHtml(avatar)}" alt="">`
    + `<div class="user-info"><div class="user-mention">${escapeHtml(`<@${user.id}>`)}</div>`
    + `<div class="user-tag">${escapeHtml(tag)}</div></div></div>`;
}

function renderMessageRow(message) {
  const author = message.author?.tag || 'Unknown user';
  const displayName = message.member?.displayName || message.author?.globalName || message.author?.username || author;
  const avatar = message.author?.displayAvatarURL({ extension: 'png', size: 64 }) || '';
  const content = escapeHtml(message.cleanContent || '').replace(/\n/g, '<br>');
  const timestamp = message.createdAt.toLocaleString('en-NZ', { dateStyle: 'medium', timeStyle: 'medium' });
  const attachments = [...message.attachments.values()]
    .map(file => `<a class="attachment" href="${escapeHtml(file.url)}" target="_blank" rel="noopener noreferrer">`
      + `📎 ${escapeHtml(file.name || 'Attachment')}</a>`)
    .join('');

  return `<article class="message"><img class="avatar" src="${escapeHtml(avatar)}" alt="">`
    + '<div class="message-body"><div class="message-header">'
    + `<span class="display-name">${escapeHtml(displayName)}</span>`
    + `<span class="tag">${escapeHtml(author)}</span><time>${escapeHtml(timestamp)}</time></div>`
    + `<div class="message-content">${content || '<span class="muted">(no text)</span>'}</div>`
    + `${attachments ? `<div class='attachments'>${attachments}</div>` : ''}</div></article>`;
}

function metaCard(label, value) {
  return `<div class="meta-card"><div class="label">${label}</div><div class="value">${value}</div></div>`;
}

function buildTranscriptHtml({ ticket, channel, messages, closedBy, panelName }) {
  const openedAt = new Date(ticket.createdAt);
  const closedAt = new Date();
  const ticketName = `closed-${String(ticket.number).padStart(4, '0')}`;

  const users = new Map();
  for (const message of messages) if (message.author) users.set(message.author.id, message.author);
  const botUser = channel.guild.members.me?.user;
  if (botUser) users.set(botUser.id, botUser);

  const userRows = [...users.values()].map(renderUserRow).join('');
  const messageRows = messages.map(renderMessageRow).join('');
  const closedByName = channel.guild.members.cache.get(closedBy)?.user?.tag || closedBy || 'Unknown user';

  const meta = [
    metaCard('Ticket Owner', `&lt;@${escapeHtml(ticket.ownerId)}&gt;`),
    metaCard('Ticket Name', escapeHtml(ticketName)),
    metaCard('Panel Name', escapeHtml(panelName || 'Support Panel')),
    metaCard('Messages', messages.length),
    metaCard('Opened', escapeHtml(openedAt.toLocaleString('en-NZ'))),
    metaCard('Closed By', escapeHtml(closedByName)),
    metaCard('Duration', escapeHtml(formatDuration(closedAt - openedAt))),
  ].join('');

  return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + `<title>Transcript - ${escapeHtml(ticketName)}</title><style>${TRANSCRIPT_STYLES}</style></head>`
    + `<body><div class="page"><header class="header"><div class="brand">Tiger Market Ticket Transcript</div>`
    + `<h1>${escapeHtml(ticketName)}</h1><div class="meta">${meta}</div></header>`
    + '<section class="section"><h2>Users in transcript</h2><div class="users">'
    + `${userRows || '<div class="muted">No users found.</div>'}</div></section>`
    + '<section class="section"><h2>Messages</h2><div class="messages">'
    + `${messageRows || '<div class="muted">No messages in this ticket.</div>'}</div></section>`
    + `<div class="footer">Generated by Tiger Market Ticket System • ${escapeHtml(closedAt.toISOString())}</div>`
    + '</div></body></html>';
}

async function createTranscript(channel, ticket, closedBy, panelName) {
  const messages = await fetchTranscriptMessages(channel);
  return {
    html: buildTranscriptHtml({ ticket, channel, messages, closedBy, panelName }),
    messages,
    fileName: `transcript-closed-${String(ticket.number).padStart(4, '0')}.html`,
  };
}

/** One line per participant, Discord-embed friendly ("3 <@id> - name"). */
function buildTranscriptUserList(messages, ticket, guild) {
  const users = new Map();
  const addUser = (user, messageCount = 0) => {
    if (!user) return;
    const existing = users.get(user.id);
    if (existing) existing.messageCount += messageCount;
    else users.set(user.id, { user, messageCount });
  };

  if (ticket.ownerId) {
    const owner = guild.members.cache.get(ticket.ownerId)?.user;
    if (owner) addUser(owner);
  }
  for (const message of messages) if (message.author) addUser(message.author, 1);
  if (guild.members.me?.user) addUser(guild.members.me.user);

  return [...users.values()].map(({ user, messageCount }) =>
    `${messageCount} <@${user.id}> - ${user.tag || user.username || user.id}`
  );
}

/** Split the participant list across embed fields, respecting the 1,024-character field limit. */
function buildDiscordUserFields(userList) {
  const fieldName = number => (number === 1 ? 'Users in transcript' : `Users in transcript (${number})`);
  if (!userList.length) return [{ name: fieldName(1), value: 'No users found.', inline: false }];

  const fields = [];
  let current = '';
  let fieldNumber = 1;
  for (const user of userList) {
    const next = current ? `${current}\n${user}` : user;
    if (next.length > 1024) {
      fields.push({ name: fieldName(fieldNumber), value: current, inline: false });
      fieldNumber += 1;
      current = user;
    } else {
      current = next;
    }
  }
  if (current) fields.push({ name: fieldName(fieldNumber), value: current, inline: false });
  return fields;
}

module.exports = {
  escapeHtml,
  formatDuration,
  fetchTranscriptMessages,
  buildTranscriptHtml,
  createTranscript,
  buildTranscriptUserList,
  buildDiscordUserFields,
};
