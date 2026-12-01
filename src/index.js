require("dotenv").config();

const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  ModalBuilder,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");
const {
  getGuild,
  setGuild,
  getOpenTicket,
  nextTicketNumber,
  saveTicket,
  getTicket,
  closeTicket,
} = require("./store");
const {
  DEFAULT_APPLICATIONS, getApplications, applicationPanel,
  handleApplicationInteraction, handleApplicationMessage,
} = require("./applications");
const {
  mainPanel: controlPanelMain,
  handleControlPanelInteraction,
  handleControlPanelModal,
  createOrUpdateControlPanel,
  customizationPanel,
  DEFAULT_TICKET_DESCRIPTION,
} = require("./controlPanel");
const { startFAQ, handleFAQInteraction, handleFAQModal } = require("./faq");
const analytics = require("../dashboard/lib/analytics");
const ticketSource = require("../dashboard/lib/ticketSource");
const { migrateActivityData } = require("../dashboard/lib/activity");
const { archiveTranscript } = require("./transcriptArchive");

if (!process.env.DISCORD_TOKEN) {
  throw new Error("DISCORD_TOKEN is required. Copy .env.example to .env first.");
}

const commands = [
  new SlashCommandBuilder()
    .setName("ticket")
    .setDescription("Manage the Orchard ticket system")
    .setDefaultMemberPermissions(null)
    .addSubcommand(sub => sub.setName("panel").setDescription("Post another ticket panel"))
    .addSubcommand(sub => sub.setName("transcript").setDescription("Download an HTML transcript of this ticket")),

  new SlashCommandBuilder()
    .setName("application")
    .setDescription("Manage Orchard applications")
    .setDefaultMemberPermissions(null)
    .addSubcommand(sub => sub.setName("panel").setDescription("Post the application panel"))
    .addSubcommand(sub => sub.setName("list").setDescription("List configured application types")),

  new SlashCommandBuilder().setName("close").setDescription("Close the current ticket"),
  new SlashCommandBuilder()
    .setName("closerequest")
    .setDescription("Request that the current ticket be closed")
    .addStringOption(option => option.setName("reason").setDescription("Optional reason for closing the ticket").setRequired(false)),
  new SlashCommandBuilder().setName("add").setDescription("Give a member access to the current ticket")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addUserOption(option => option.setName("member").setDescription("Member to add").setRequired(true)),
  new SlashCommandBuilder().setName("remove").setDescription("Remove a member from the current ticket")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addUserOption(option => option.setName("member").setDescription("Member to remove").setRequired(true)),

  new SlashCommandBuilder().setName("controlepannel").setDescription("Create or update the server Control Panel")
    .setDMPermission(false)
    .addStringOption(option => option.setName("action").setDescription("Optional Control Panel action").addChoices(
      { name: "Customize", value: "customize" },
      { name: "High Staff Roles", value: "highstaffroles" }
    )),

].map(command => command.toJSON());

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
});

function panel(config = {}) {
  const description = config.ticketPanelDescription || DEFAULT_TICKET_DESCRIPTION;
  return {
    embeds: [new EmbedBuilder().setColor(0xA435FF).setTitle("Orchard Client Support").setDescription(description).setFooter({ text: "Please open only one ticket at a time." })],
    components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("ticket:create").setPlaceholder("Select a ticket type").addOptions(
      { label: "Support Ticket", value: "support", description: "General support or server help", emoji: "🎫" },
      { label: "Report Ticket", value: "report", description: "Report a person or suspicious content", emoji: "🆘" },
      { label: "Billing Ticket", value: "billing", description: "Billing for Orchard Nitro and Orchard+", emoji: "💵" },
      { label: "Miscellaneous Ticket", value: "miscellaneous", description: "Questions that don't fit another category", emoji: "❓" },
      { label: "Bug Report", value: "bug_report", description: "Report an Orchard bug with proof", emoji: "🐛" },
    ))],
  };
}

const ticketForms = {
  support: { title: "Support Ticket", panelName: "Support Panel", fields: [{ id: "details", label: "What can we help you with?", placeholder: "Tell us what you need help with." }] },
  report: { title: "Report Ticket", panelName: "Report Panel", fields: [
    { id: "reported_username", label: "Username of the person you're reporting", placeholder: "Username" },
    { id: "reported_reason", label: "What did they do?", placeholder: "Describe what happened." },
  ] },
  billing: { title: "Billing Ticket", panelName: "Billing Panel", fields: [{ id: "billing_issue", label: "What's your Billing issue?", placeholder: "Describe your billing issue." }] },
  miscellaneous: { title: "Miscellaneous Ticket", panelName: "Miscellaneous Panel", fields: [{ id: "details", label: "What can we help you with?", placeholder: "Tell us what you need help with." }] },
  bug_report: { title: "Bug Report", panelName: "Bug Report Panel", fields: [{ id: "bug_details", label: "Describe the bug and provide proof", placeholder: "Include your Orchard version, steps to reproduce, and proof." }] },
};
function ticketForm(topic) { return ticketForms[topic]; }
function isStaff(member, config) { return member.permissions.has(PermissionFlagsBits.ManageChannels) || member.roles.cache.has(config.staffRoleId); }
function isHighStaff(member, config, selectedRoleId = null) {
  const roleIds = Array.isArray(config?.highStaffRoleIds) && config.highStaffRoleIds.length
    ? config.highStaffRoleIds
    : (config?.highStaffRoleId ? [config.highStaffRoleId] : []);
  if (selectedRoleId) roleIds.push(selectedRoleId);
  return roleIds.some(roleId => member?.roles?.cache?.has(roleId));
}
async function requireHighStaffSetup(interaction, selectedRoleId = null) {
  const config = await getGuild(interaction.guildId);
  if (!isHighStaff(interaction.member, config, selectedRoleId)) {
    await interaction.reply({ content: "Only members with the configured High Staff Role can use setup commands or post panels.", ephemeral: true });
    return null;
  }
  return config || {};
}

async function requireTicket(interaction, config, allowOwner = true) {
  if (!config) { await interaction.reply({ content: "The ticket system has not been configured yet.", ephemeral: true }); return null; }
  const ticket = await getTicket(interaction.channelId);
  if (!ticket || ticket.status !== "open") { await interaction.reply({ content: "This command can only be used in an open ticket.", ephemeral: true }); return null; }
  if (!isStaff(interaction.member, config) && (!allowOwner || ticket.ownerId !== interaction.user.id)) {
    await interaction.reply({ content: "You do not have permission to do that here.", ephemeral: true }); return null;
  }
  return ticket;
}

const closeRequestLocks = new Set();
const ticketCreationLocks = new Set();

function closeRequestMessage(ticket, reason) {
  const description = [
    `<@${ticket.closeRequest.requesterId}> has requested to close this ticket.`,
    reason ? `\n**Reason**\n${reason}` : null,
    "\nPlease accept or deny using the buttons below.",
  ].filter(Boolean).join("\n");

  const embed = new EmbedBuilder()
    .setColor(0xA435FF)
    .setTitle("Close Request")
    .setDescription(description);

  if (reason) {
    embed.setDescription(`<@${ticket.closeRequest.requesterId}> has requested to close this ticket.`)
      .addFields({ name: "Reason", value: reason, inline: false })
      .setDescription(`<@${ticket.closeRequest.requesterId}> has requested to close this ticket.\n\nPlease accept or deny using the buttons below.`);
  }

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("ticket:close-request:accept").setLabel("Accept & Close").setStyle(ButtonStyle.Success).setEmoji("✅"),
      new ButtonBuilder().setCustomId("ticket:close-request:deny").setLabel("Deny & Keep Open").setStyle(ButtonStyle.Danger).setEmoji("❌"),
    )],
  };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;").replace(/'/g, "&#039;");
}
function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400), hours = Math.floor((totalSeconds % 86400) / 3600), minutes = Math.floor((totalSeconds % 3600) / 60), seconds = totalSeconds % 60;
  const parts = []; if (days) parts.push(`${days}d`); if (hours) parts.push(`${hours}h`); if (minutes) parts.push(`${minutes}m`); if (seconds || !parts.length) parts.push(`${seconds}s`); return parts.join(" ");
}
async function fetchTranscriptMessages(channel) {
  const messages = []; let before;
  do { const batch = await channel.messages.fetch({ limit: 100, before }); messages.push(...batch.values()); before = batch.last()?.id; } while (before);
  return messages.reverse();
}
function buildTranscriptHtml({ ticket, channel, messages, closedBy }) {
  const form = ticketForm(ticket.type) || { title: ticket.type, panelName: "Support Panel" };
  const openedAt = new Date(ticket.createdAt), closedAt = new Date(), uniqueUsers = new Map();
  for (const message of messages) if (message.author) uniqueUsers.set(message.author.id, message.author);
  if (channel.guild.members.me?.user) uniqueUsers.set(channel.guild.members.me.user.id, channel.guild.members.me.user);
  const users = [...uniqueUsers.values()], ticketName = `closed-${String(ticket.number).padStart(4, "0")}`;
  const userRows = users.map((user, index) => {
    const tag = user.tag || user.username, mention = `<@${user.id}>`, avatar = user.displayAvatarURL({ extension: "png", size: 64 });
    return `<div class="user-row"><span class="user-index">${index + 1}</span><img class="avatar small" src="${escapeHtml(avatar)}" alt=""><div class="user-info"><div class="user-mention">${escapeHtml(mention)}</div><div class="user-tag">${escapeHtml(tag)}</div></div></div>`;
  }).join("");
  const messageRows = messages.map(message => {
    const author = message.author?.tag || "Unknown user", displayName = message.member?.displayName || message.author?.globalName || message.author?.username || author;
    const avatar = message.author?.displayAvatarURL({ extension: "png", size: 64 }) || "", content = escapeHtml(message.cleanContent || "").replace(/\n/g, "<br>");
    const timestamp = message.createdAt.toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "medium" });
    const attachments = [...message.attachments.values()].map(file => `<a class="attachment" href="${escapeHtml(file.url)}" target="_blank" rel="noopener noreferrer">📎 ${escapeHtml(file.name || "Attachment")}</a>`).join("");
    return `<article class="message"><img class="avatar" src="${escapeHtml(avatar)}" alt=""><div class="message-body"><div class="message-header"><span class="display-name">${escapeHtml(displayName)}</span><span class="tag">${escapeHtml(author)}</span><time>${escapeHtml(timestamp)}</time></div><div class="message-content">${content || "<span class=\"muted\">(no text)</span>"}</div>${attachments ? `<div class="attachments">${attachments}</div>` : ""}</div></article>`;
  }).join("");
  const closedByUser = channel.guild.members.cache.get(closedBy)?.user, closedByName = closedByUser?.tag || closedBy || "Unknown user";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Transcript - ${escapeHtml(ticketName)}</title><style>:root{color-scheme:dark;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;background:#17181c;color:#f2f3f5}.page{max-width:1100px;margin:0 auto;padding:28px 18px 48px}.header{background:#24262b;border:1px solid #353840;border-radius:14px;padding:24px;margin-bottom:18px}.brand{color:#8ea8ff;font-size:13px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}h1{margin:6px 0 18px;font-size:30px}.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}.meta-card{background:#1c1e22;border-radius:10px;padding:13px 14px}.label{color:#a7abb4;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em}.value{margin-top:4px;font-size:15px;word-break:break-word}.section{background:#24262b;border:1px solid #353840;border-radius:14px;padding:20px;margin-top:18px}.section h2{margin:0 0 14px;font-size:19px}.users{display:grid;gap:8px}.user-row{display:flex;align-items:center;gap:10px;padding:9px 10px;background:#1c1e22;border-radius:9px}.user-index{width:24px;color:#9ca0aa;text-align:right;font-weight:700}.avatar{width:42px;height:42px;border-radius:50%;object-fit:cover;background:#303238;flex:0 0 auto}.avatar.small{width:34px;height:34px}.user-info{min-width:0}.user-mention{color:#9db5ff;font-weight:700}.user-tag{color:#a7abb4;font-size:12px;margin-top:2px}.messages{display:grid;gap:3px}.message{display:flex;gap:12px;padding:13px 8px;border-bottom:1px solid #34363d}.message:last-child{border-bottom:0}.message-body{min-width:0;flex:1}.message-header{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.display-name{font-weight:700}.tag{color:#8f939d;font-size:12px}time{color:#777b85;font-size:11px;margin-left:auto}.message-content{margin-top:4px;color:#e5e7eb;line-height:1.5;overflow-wrap:anywhere}.muted{color:#777b85}.attachments{display:flex;flex-wrap:wrap;gap:7px;margin-top:8px}.attachment{color:#9db5ff;text-decoration:none;background:#1b1d22;border:1px solid #383b44;padding:6px 9px;border-radius:7px}.footer{color:#777b85;text-align:center;margin-top:20px;font-size:12px}@media(max-width:620px){.page{padding:14px 10px 30px}.header,.section{padding:15px}h1{font-size:24px}time{width:100%;margin-left:0}}</style></head><body><div class="page"><header class="header"><div class="brand">Orchard Ticket Transcript</div><h1>${escapeHtml(ticketName)}</h1><div class="meta"><div class="meta-card"><div class="label">Ticket Owner</div><div class="value">&lt;@${escapeHtml(ticket.ownerId)}&gt;</div></div><div class="meta-card"><div class="label">Ticket Name</div><div class="value">${escapeHtml(ticketName)}</div></div><div class="meta-card"><div class="label">Panel Name</div><div class="value">${escapeHtml(form.panelName)}</div></div><div class="meta-card"><div class="label">Messages</div><div class="value">${messages.length}</div></div><div class="meta-card"><div class="label">Opened</div><div class="value">${escapeHtml(openedAt.toLocaleString("en-NZ"))}</div></div><div class="meta-card"><div class="label">Closed By</div><div class="value">${escapeHtml(closedByName)}</div></div><div class="meta-card"><div class="label">Duration</div><div class="value">${escapeHtml(formatDuration(closedAt-openedAt))}</div></div></div></header><section class="section"><h2>Users in transcript</h2><div class="users">${userRows || "<div class=\"muted\">No users found.</div>"}</div></section><section class="section"><h2>Messages</h2><div class="messages">${messageRows || "<div class=\"muted\">No messages in this ticket.</div>"}</div></section><div class="footer">Generated by Orchard Ticket System • ${escapeHtml(closedAt.toISOString())}</div></div></body></html>`;
}
async function createTranscript(channel, ticket, closedBy) { const messages = await fetchTranscriptMessages(channel); return { html: buildTranscriptHtml({ ticket, channel, messages, closedBy }), messages, fileName: `transcript-closed-${String(ticket.number).padStart(4, "0")}.html` }; }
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

  for (const message of messages) {
    if (message.author) addUser(message.author, 1);
  }

  if (guild.members.me?.user) addUser(guild.members.me.user);

  return [...users.values()].map(({ user, messageCount }) =>
    `${messageCount} <@${user.id}> - ${user.tag || user.username || user.id}`
  );
}
function buildDiscordUserFields(userList) {
  if (!userList.length) return [{ name: "Users in transcript", value: "No users found.", inline: false }];
  const fields = []; let current = "", fieldNumber = 1;
  for (const user of userList) { const next = current ? `${current}\n${user}` : user; if (next.length > 1024) { fields.push({ name: fieldNumber === 1 ? "Users in transcript" : `Users in transcript (${fieldNumber})`, value: current, inline: false }); fieldNumber += 1; current = user; } else current = next; }
  if (current) fields.push({ name: fieldNumber === 1 ? "Users in transcript" : `Users in transcript (${fieldNumber})`, value: current, inline: false });
  return fields;
}
async function closeTicketChannel(channel, config, closedBy) {
  const closedByMember = channel.guild.members.cache.get(closedBy) || await channel.guild.members.fetch(closedBy).catch(() => null);
  const closedByName = closedByMember?.user?.username || null;
  const ticket = await closeTicket(channel.id, closedBy, closedByName); if (!ticket) return null;
  let transcriptError = null, transcriptData = null;
  try { transcriptData = await createTranscript(channel, ticket, closedBy); } catch (error) { transcriptError = error; console.error("[tickets] transcript generation failed:", error); }
  // Archive a local copy so the dashboard can offer downloads even after the archive channel message expires.
  if (transcriptData) {
    try {
      const archived = archiveTranscript(`transcript-closed-${String(ticket.number).padStart(4, "0")}-${channel.id}.html`, transcriptData.html);
      try { await analytics.recordTranscriptGenerated(ticket, archived.file, closedBy, closedByName); } catch (e) { console.error("[analytics] transcript log failed:", e); }
    } catch (error) {
      transcriptError = error;
      console.error("[tickets] transcript archive failed:", error);
      try { await analytics.recordTranscriptFailed(ticket, error); } catch (e) { console.error("[analytics] transcript-fail log failed:", e); }
    }
  } else if (transcriptError) {
    try { await analytics.recordTranscriptFailed(ticket, transcriptError); } catch (e) { console.error("[analytics] transcript-fail log failed:", e); }
  }
  const transcriptFile = transcriptData ? new AttachmentBuilder(Buffer.from(transcriptData.html, "utf8"), { name: transcriptData.fileName }) : null;
  if (config.transcriptChannelId && transcriptFile) {
    const logChannel = await channel.guild.channels.fetch(config.transcriptChannelId).catch(() => null);
    if (logChannel?.isTextBased()) {
      const uploaded = await logChannel.send({ files: [transcriptFile] }), attachment = uploaded.attachments.first();
      const form = ticketForm(ticket.type) || { title: ticket.type, panelName: "Support Panel" }, ticketName = `closed-${String(ticket.number).padStart(4, "0")}`, owner = `<@${ticket.ownerId}>`;
      const userFields = buildDiscordUserFields(buildTranscriptUserList(transcriptData.messages, ticket, channel.guild));
      const directButton = attachment?.url ? new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel("Direct Link").setStyle(ButtonStyle.Link).setURL(attachment.url).setEmoji("📎")) : null;
      const logMessage = await logChannel.send({ embeds: [new EmbedBuilder().setColor(0xA435FF).setAuthor({ name: channel.guild.members.me?.user?.tag || "Orchard Ticket System", iconURL: channel.guild.members.me?.user?.displayAvatarURL({ extension: "png" }) }).setTitle("Ticket Closed").addFields(
        { name: "Ticket Owner", value: owner, inline: false }, { name: "Ticket Name", value: ticketName, inline: false }, { name: "Panel Name", value: form.panelName, inline: false }, { name: "Direct Transcript", value: "Use Button", inline: false }, ...userFields,
      ).setTimestamp().setFooter({ text: `${form.title} • ${ticketName}` })], components: directButton ? [directButton] : [] });
      if (attachment && !directButton) await logMessage.edit({ components: [] }).catch(() => {});
    }
  }
  try { await analytics.recordTicketClosed(ticket, closedBy, closedByName); } catch (error) { console.error("[analytics] recordTicketClosed failed:", error); }
  await channel.send({ content: "This ticket has been closed. The channel will be deleted in 10 seconds." }).catch(() => {});
  setTimeout(() => channel.delete("Ticket closed").catch(() => {}), 10_000); return ticket;
}

client.once(Events.ClientReady, async readyClient => {
  // Analytics data migrations (idempotent, additive — never deletes ticket data).
  try {
    await ticketSource.migrateTicketAnalytics();
    migrateActivityData();
    console.log("[migration] ticket analytics data OK");
  } catch (error) {
    console.error("[migration] analytics migration failed (bot continues):", error);
  }
  try {
    const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
    const route = process.env.GUILD_ID
      ? Routes.applicationGuildCommands(readyClient.user.id, process.env.GUILD_ID)
      : Routes.applicationCommands(readyClient.user.id);
    // Replace the command set on every startup so Discord always has the current definitions.
    await rest.put(route, { body: commands });
    console.log(`Registered ${commands.length} slash commands ${process.env.GUILD_ID ? `to guild ${process.env.GUILD_ID}` : "globally"}`);
  } catch (error) {
    console.error("[commands] failed to register slash commands (bot and dashboard continue):", error);
  }
  console.log(`Ready as ${readyClient.user.tag}`);
  // Local analytics website (127.0.0.1 only). Never let dashboard failure affect the bot.
  try {
    const { startDashboard } = require("../dashboard/server");
    // DASHBOARD_PORT wins; otherwise fall back to SERVER_PORT (Pterodactyl/shared hosting) then 3000.
    const fromServerPort = !process.env.DASHBOARD_PORT && process.env.SERVER_PORT ? String(process.env.SERVER_PORT).trim() : null;
    const rawPort = process.env.DASHBOARD_PORT || fromServerPort || "3000";
    const parsed = Number.parseInt(rawPort, 10);
    const port = Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : 3000;
    if (fromServerPort) console.log(`[dashboard] DASHBOARD_PORT not set — using SERVER_PORT=${port} provided by the hosting panel`);
    const result = await startDashboard({ client, port });
    if (result.started) {
      console.log(`Analytics website: http://127.0.0.1:${result.port} (localhost only)`);
    } else {
      console.error(`Analytics website NOT started: ${result.error}`);
      console.error("The bot keeps running. Set DASHBOARD_PORT in .env to a free port and restart the bot to re-enable the website.");
    }
  } catch (error) {
    console.error("Analytics website failed to start (bot still running):", error);
  }
});

client.on(Events.MessageCreate, async message => {
  try {
    await handleApplicationMessage(message);
  } catch (error) {
    console.error("Message handling error:", error);
  }
  // Analytics (additive): count messages in open ticket channels, record first staff response.
  try {
    if (message.guildId && message.channelId && !message.author?.bot) {
      const ticket = await getTicket(message.channelId);
      if (ticket && ticket.status === "open") {
        const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
        await analytics.recordTicketMessage(ticket, message, member);
      }
    }
  } catch (error) {
    console.error("Ticket analytics message error:", error);
  }
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    const faqModalHandled = await handleFAQModal(interaction);
    if (faqModalHandled) return;
    const controlPanelModalHandled = await handleControlPanelModal(interaction);
    if (controlPanelModalHandled) return;
    const faqHandled = await handleFAQInteraction(interaction, ticketForm);
    if (faqHandled) return;
    const controlPanelHandled = await handleControlPanelInteraction(interaction);
    if (controlPanelHandled) return;
    const applicationHandled = await handleApplicationInteraction(interaction); if (applicationHandled) return;

    if (interaction.isStringSelectMenu() && interaction.customId === "ticket:create") {
      const config = await getGuild(interaction.guildId); if (!config) return interaction.reply({ content: "The ticket system has not been configured yet.", ephemeral: true });
      const existing = await getOpenTicket(interaction.guildId, interaction.user.id); if (existing) return interaction.reply({ content: `You already have an open ticket: <#${existing.channelId}>.`, ephemeral: true });
      const topic = interaction.values[0], form = ticketForm(topic); if (!form) return interaction.reply({ content: "That ticket type is unavailable.", ephemeral: true });
      return startFAQ(interaction, topic);
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith("ticket:form:")) {
      const [, , topic, panelMessageId] = interaction.customId.split(":"), form = ticketForm(topic), config = await getGuild(interaction.guildId);
      if (!form || !config) return interaction.reply({ content: "The ticket system has not been configured yet.", ephemeral: true });
      const lockKey = interaction.guildId + ":" + interaction.user.id;
      if (ticketCreationLocks.has(lockKey)) return interaction.reply({ content: "Your ticket is already being created. Please wait a moment.", ephemeral: true });
      ticketCreationLocks.add(lockKey);
      try {
        const existing = await getOpenTicket(interaction.guildId, interaction.user.id);
        if (existing) return interaction.reply({ content: `You already have an open ticket: <#${existing.channelId}>.`, ephemeral: true });
        await interaction.deferReply({ ephemeral: true });
        const number = await nextTicketNumber(interaction.guildId, topic), answers = form.fields.map(field => ({ name: field.label, value: "`" + interaction.fields.getTextInputValue(field.id) + "`" }));
        const channel = await interaction.guild.channels.create({ name: `${topic}-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 90), type: ChannelType.GuildText, parent: config.categoryIds?.[topic] || config.categoryId, topic: `Ticket ${number} - ${form.title} | owner:${interaction.user.id} | type:${topic}`, permissionOverwrites: [
          { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
          ...(config.staffRoleId ? [{ id: config.staffRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }] : []),
        ] });
        const createdAt = new Date().toISOString();
        const ownerAvatar = (() => { try { return interaction.user.displayAvatarURL({ extension: "png", size: 128 }); } catch { return null; } })();
        const ticket = await saveTicket({ channelId: channel.id, guildId: interaction.guildId, ownerId: interaction.user.id, ownerName: interaction.user.username, ownerAvatar, number, type: topic, panelName: form.panelName, status: "open", createdAt, lastActiveAt: createdAt });
        try { await analytics.recordTicketOpened(ticket, interaction.user); } catch (error) { console.error("[analytics] recordTicketOpened failed:", error); }
        if (panelMessageId && interaction.channel?.isTextBased()) { const panelMessage = await interaction.channel.messages.fetch(panelMessageId).catch(() => null); if (panelMessage) await panelMessage.edit(panel(config)).catch(() => {}); }
        const openingMessage = await channel.send({ content: `<@${interaction.user.id}> ${config.staffRoleId ? `<@&${config.staffRoleId}>` : ""}`, embeds: [
          new EmbedBuilder().setColor(0xA435FF).setTitle(`Ticket ${number} - ${form.title}`).setDescription(`Thanks for opening a **${topic}** ticket. A staff member will be with you as soon as possible.`),
          new EmbedBuilder().setColor(0xA435FF).setTitle("Submitted ticket details").addFields(answers).setFooter({ text: "Pinned for staff." }),
        ], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("ticket:close").setLabel("Close ticket").setStyle(ButtonStyle.Danger).setEmoji("🔒"))] });
        await openingMessage.pin().catch(() => {});
        return interaction.editReply({ content: `Your ticket is ready: ${channel}` });
      } finally {
        ticketCreationLocks.delete(lockKey);
      }
    }

    if (interaction.isButton() && interaction.customId === "ticket:close") {
      const config = await getGuild(interaction.guildId), ticket = await requireTicket(interaction, config, true); if (!ticket) return;
      return interaction.reply({ content: "Close this ticket? This will save an HTML transcript when a transcript channel is configured.", ephemeral: true, components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("ticket:confirm-close").setLabel("Confirm close").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("ticket:cancel-close").setLabel("Keep open").setStyle(ButtonStyle.Secondary),
      )] });
    }
    if (interaction.isButton() && interaction.customId === "ticket:cancel-close") {
      const config = await getGuild(interaction.guildId);
      const ticket = await getTicket(interaction.channelId);
      if (!ticket) return interaction.update({ content: "This ticket could not be found.", components: [] });
      ticket.status = "open";
      ticket.closeRequest = null;
      delete ticket.closedAt;
      await saveTicket(ticket);
      return interaction.update({ content: "Ticket left open.", components: [] });
    }
    if (interaction.isButton() && interaction.customId === "ticket:confirm-close") {
      const config = await getGuild(interaction.guildId), ticket = await requireTicket(interaction, config, true); if (!ticket) return;
      await interaction.update({ content: "Closing ticket…", components: [] }); return closeTicketChannel(interaction.channel, config, interaction.user.id);
    }

    if (interaction.isButton() && (interaction.customId === "ticket:close-request:accept" || interaction.customId === "ticket:close-request:deny")) {
      await interaction.deferReply({ ephemeral: true });
      const config = await getGuild(interaction.guildId);
      const ticket = await requireTicket(interaction, config, false);
      if (!ticket) return;
      if (!isStaff(interaction.member, config)) return interaction.editReply({ content: "Only staff can manage close requests." });
      if (!ticket.closeRequest) return interaction.editReply({ content: "This close request is no longer active." });

      if (interaction.customId === "ticket:close-request:deny") {
        ticket.status = "open";
        ticket.closeRequest = null;
        delete ticket.closedAt;
        await saveTicket(ticket);
        try { await analytics.recordCloseRequestDenied(ticket, interaction.user); } catch (error) { console.error("[analytics] deny log failed:", error); }
        await interaction.message.edit({ content: "Close request denied. The ticket will remain open.", embeds: [], components: [] }).catch(() => {});
        return interaction.editReply({ content: "Close request denied. The ticket will remain open." });
      }

      ticket.closeRequest = null;
      await saveTicket(ticket);
      try { await analytics.recordCloseRequestAccepted(ticket, interaction.user); } catch (error) { console.error("[analytics] accept log failed:", error); }
      await interaction.message.edit({ content: "Close request accepted. Closing ticket…", embeds: [], components: [] }).catch(() => {});
      await interaction.editReply({ content: "Close request accepted. Closing ticket…" });
      return closeTicketChannel(interaction.channel, config, interaction.user.id);
    }

    if (!interaction.isChatInputCommand()) return;

    const standaloneCommands = ["close", "closerequest", "add", "remove", "controlepannel"];
    if (interaction.commandName !== "ticket" && interaction.commandName !== "application" && !standaloneCommands.includes(interaction.commandName)) return;

    if (interaction.commandName === "controlepannel") {
      const action = interaction.options.getString("action");
      if (action === "highstaffroles") {
        const config = await getGuild(interaction.guildId);
        if (interaction.user.id !== "1538048089502261258" && !isHighStaff(interaction.member, config)) {
          return interaction.reply({ content: "Only members with one of the configured High Staff Roles can change the High Staff Roles.", ephemeral: true });
        }
        const currentRoles = Array.isArray(config?.highStaffRoleIds) && config.highStaffRoleIds.length
          ? config.highStaffRoleIds
          : (config?.highStaffRoleId ? [config.highStaffRoleId] : []);
        const menu = new (require("discord.js").RoleSelectMenuBuilder)()
          .setCustomId("cp:select-highstaffroles")
          .setPlaceholder("Select High Staff Roles")
          .setMinValues(1)
          .setMaxValues(10);
        return interaction.reply({
          content: "Select all roles that should be allowed to edit the Control Panel." + (currentRoles.length ? "\n\nCurrent: " + currentRoles.map(id => "<@&" + id + ">").join(", ") : ""),
          components: [new ActionRowBuilder().addComponents(menu)],
          ephemeral: true
        });
      }
      const result = await createOrUpdateControlPanel(interaction);
      if (result.error) return interaction.reply({ content: result.error, ephemeral: true });
      if (interaction.options.getString("action") === "customize") {
        const config = await getGuild(interaction.guildId);
        await result.message.edit(customizationPanel(config));
        return interaction.reply({ content: "Control Panel customization opened.", ephemeral: true });
      }
      return interaction.reply({ content: result.recreated ? "Control Panel created." : "Control Panel updated.", ephemeral: true });
    }

    if (interaction.commandName === "application") {
      const subcommand = interaction.options.getSubcommand();
      const config = await getGuild(interaction.guildId);
      if (!config?.applicationReviewChannelId || !config.mediaApplicationReviewChannelId || !config.mediaApplicationRoleId)
        return interaction.reply({ content: "Open /controlepannel first.", ephemeral: true });
      if (subcommand === "panel") {
        if (!isHighStaff(interaction.member, config)) return interaction.reply({ content: "Only members with the configured High Staff Role can post the application panel.", ephemeral: true });
        const panelChannel = await interaction.guild.channels.fetch(config.applicationPanelChannelId).catch(() => null);
        if (!panelChannel?.isTextBased()) return interaction.reply({ content: "The configured application panel channel could not be found. Update it in the Control Panel.", ephemeral: true });
        await panelChannel.send(applicationPanel(config));
        return interaction.reply({ content: `Application panel posted in ${panelChannel}.`, ephemeral: true });
      }
      return interaction.reply({ content: "Configured applications: " + Object.values(getApplications(config)).map(form => form.name).join(", "), ephemeral: true });
    }

    const subcommand = interaction.commandName === "ticket" ? interaction.options.getSubcommand() : interaction.commandName;
    const config = await getGuild(interaction.guildId); if (!config) return interaction.reply({ content: "Open /controlepannel first.", ephemeral: true });
    if (subcommand === "panel") {
      if (!isHighStaff(interaction.member, config)) return interaction.reply({ content: "Only members with the configured High Staff Role can post the ticket panel.", ephemeral: true });
      const panelChannel = await interaction.guild.channels.fetch(config.panelChannelId).catch(() => null);
      if (!panelChannel?.isTextBased()) return interaction.reply({ content: "The configured ticket panel channel could not be found. Update it in the Control Panel.", ephemeral: true });
      await panelChannel.send(panel(config));
      try { await analytics.recordPanelCreated(panelChannel, interaction.user); } catch (error) { console.error("[analytics] panel log failed:", error); }
      return interaction.reply({ content: `Ticket panel posted in ${panelChannel}.`, ephemeral: true });
    }

    if (subcommand === "closerequest") {
      if (!interaction.inGuild()) return interaction.reply({ content: "This command can only be used in a ticket channel.", ephemeral: true });
      if (!isStaff(interaction.member, config)) return interaction.reply({ content: "Only staff can use /closerequest.", ephemeral: true });
      const ticket = await getTicket(interaction.channelId);
      if (!ticket || ticket.status !== "open") return interaction.reply({ content: "This command can only be used in an open ticket.", ephemeral: true });
      if (ticket.closeRequest) return interaction.reply({ content: "There is already an active close request for this ticket.", ephemeral: true });
      if (closeRequestLocks.has(interaction.channelId)) return interaction.reply({ content: "There is already an active close request for this ticket.", ephemeral: true });

      closeRequestLocks.add(interaction.channelId);
      await interaction.deferReply({ ephemeral: true });
      const reason = interaction.options.getString("reason")?.trim() || null;
      ticket.closeRequest = { requesterId: interaction.user.id, reason, messageId: null, createdAt: new Date().toISOString() };
      try {
        await saveTicket(ticket);
        try { await analytics.recordCloseRequestSubmitted(ticket, interaction.user, reason); } catch (error) { console.error("[analytics] close request log failed:", error); }
        const message = await interaction.channel.send({ content: `<@${ticket.ownerId}>`, ...closeRequestMessage(ticket, reason) });
        ticket.closeRequest.messageId = message.id;
        await saveTicket(ticket);
        return interaction.editReply({ content: "Close request sent." });
      } catch (error) {
        ticket.closeRequest = null;
        await saveTicket(ticket).catch(() => {});
        throw error;
      } finally {
        closeRequestLocks.delete(interaction.channelId);
      }
    }

    const ticket = await requireTicket(interaction, config, subcommand === "close" || subcommand === "transcript"); if (!ticket) return;
    if (subcommand === "close") {
      await interaction.deferReply();
      const currentTicket = await getTicket(interaction.channelId);
      if (!currentTicket || currentTicket.status !== "open") {
        return interaction.editReply({ content: "This command can only be used in an open ticket." });
      }
      await interaction.editReply({ content: "Closing ticket…" });
      return closeTicketChannel(interaction.channel, config, interaction.user.id);
    }
    if (subcommand === "transcript") {
      await interaction.deferReply({ ephemeral: true }); const transcriptData = await createTranscript(interaction.channel, ticket, interaction.user.id);
      try {
        const archived = archiveTranscript(`transcript-manual-${String(ticket.number).padStart(4, "0")}-${interaction.channelId}.html`, transcriptData.html);
        try { await analytics.recordTranscriptGenerated(ticket, archived.file, interaction.user.id, interaction.user.username); } catch (error) { console.error("[analytics] transcript log failed:", error); }
      } catch (error) { console.error("[tickets] manual transcript archive failed:", error); }
      return interaction.editReply({ files: [new AttachmentBuilder(Buffer.from(transcriptData.html, "utf8"), { name: transcriptData.fileName })] });
    }
    const member = interaction.options.getMember("member"); if (!member || member.user.bot) return interaction.reply({ content: "Choose a human server member.", ephemeral: true });
    const targetRole = (await analytics.isStaffMember(member, interaction.guildId)) ? "staff" : "member";
    if (subcommand === "add") { await interaction.channel.permissionOverwrites.edit(member.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }); try { await analytics.recordMemberDelta(ticket, interaction.user, member.user, targetRole, "added"); } catch (error) { console.error("[analytics] add log failed:", error); } return interaction.reply({ content: `Added ${member} to this ticket.` }); }
    if (subcommand === "remove") { if (member.id === ticket.ownerId) return interaction.reply({ content: "The ticket owner cannot be removed.", ephemeral: true }); await interaction.channel.permissionOverwrites.delete(member.id); try { await analytics.recordMemberDelta(ticket, interaction.user, member.user, targetRole, "removed"); } catch (error) { console.error("[analytics] remove log failed:", error); } return interaction.reply({ content: `Removed ${member} from this ticket.` }); }
  } catch (error) {
    console.error(error);
    const payload = { content: "Something went wrong. Check the bot console and its channel permissions.", ephemeral: true };
    if (interaction.deferred) await interaction.editReply(payload).catch(() => {}); else if (!interaction.replied) await interaction.reply(payload).catch(() => {});
  }
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received — shutting down…`);
  try {
    const { stopDashboard } = require("../dashboard/server");
    await stopDashboard();
    console.log("Analytics website stopped.");
  } catch (error) {
    console.error("Error stopping analytics website:", error);
  }
  try { client.destroy(); } catch (error) { console.error("Error destroying client:", error); }
  process.exit(0);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", error => { console.error("Unhandled rejection:", error); });
process.on("uncaughtException", error => { console.error("Uncaught exception:", error); shutdown("uncaughtException").catch(() => process.exit(1)); });

client.login(process.env.DISCORD_TOKEN).catch(error => {
  console.error("Discord login failed:", error?.message || error);
  if (/disallowed intents/i.test(String(error?.message || ""))) {
    console.error("Enable the Message Content Intent in the Discord Developer Portal (Bot → Privileged Gateway Intents).");
  }
  process.exit(1);
});