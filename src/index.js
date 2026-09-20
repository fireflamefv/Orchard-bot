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
  getOpenApplication,
  saveApplication,
  getApplication,
  updateApplication,
} = require("./store");
const {
  DEFAULT_APPLICATIONS, getApplications, getApplicationForm, applicationPanel,
  applicationReviewMessage, buildDecisionMessage, buildApplicationModal, canReviewApplication,
} = require("./applications");

if (!process.env.DISCORD_TOKEN) {
  throw new Error("DISCORD_TOKEN is required. Copy .env.example to .env first.");
}

const commands = [
  new SlashCommandBuilder()
    .setName("ticket")
    .setDescription("Manage the Orchard ticket system")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand(sub => sub
      .setName("setup")
      .setDescription("Configure and publish the ticket panel")
      .addRoleOption(option => option
        .setName("staff_role")
        .setDescription("Role that can view every ticket")
        .setRequired(true))
      .addChannelOption(option => option
        .setName("category")
        .setDescription("Default category for new tickets")
        .addChannelTypes(ChannelType.GuildCategory)
        .setRequired(true))
      .addChannelOption(option => option
        .setName("panel_channel")
        .setDescription("Channel for the public panel")
        .addChannelTypes(ChannelType.GuildText)
        .setRequired(true))
      .addChannelOption(option => option
        .setName("transcript_channel")
        .setDescription("Optional private channel for transcripts")
        .addChannelTypes(ChannelType.GuildText)))
    .addSubcommand(sub => sub
      .setName("panel")
      .setDescription("Post another ticket panel"))
    .addSubcommand(sub => sub
      .setName("transcript")
      .setDescription("Download an HTML transcript of this ticket")),

  new SlashCommandBuilder()
    .setName("application")
    .setDescription("Manage Orchard applications")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand(sub => sub.setName("setup").setDescription("Configure the application system")
      .addRoleOption(option => option.setName("staff_role").setDescription("Role allowed to review applications").setRequired(true))
      .addChannelOption(option => option.setName("review_channel").setDescription("Channel where applications are sent for review").addChannelTypes(ChannelType.GuildText).setRequired(true))
      .addChannelOption(option => option.setName("panel_channel").setDescription("Channel where the application panel is posted").addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand(sub => sub.setName("panel").setDescription("Post the application panel"))
    .addSubcommand(sub => sub.setName("list").setDescription("List configured application types")),

  new SlashCommandBuilder()
    .setName("close")
    .setDescription("Close the current ticket"),

  new SlashCommandBuilder()
    .setName("add")
    .setDescription("Give a member access to the current ticket")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addUserOption(option => option
      .setName("member")
      .setDescription("Member to add")
      .setRequired(true)),

  new SlashCommandBuilder()
    .setName("remove")
    .setDescription("Remove a member from the current ticket")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addUserOption(option => option
      .setName("member")
      .setDescription("Member to remove")
      .setRequired(true)),

  new SlashCommandBuilder()
    .setName("setup")
    .setDescription("Configure an individual ticket category")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption(option => option
      .setName("ticket_type")
      .setDescription("Ticket type to configure")
      .setRequired(true)
      .addChoices(
        { name: "Support Ticket", value: "support" },
        { name: "Report Ticket", value: "report" },
        { name: "Billing Ticket", value: "billing" },
        { name: "Miscellaneous Ticket", value: "miscellaneous" },
      ))
    .addChannelOption(option => option
      .setName("category")
      .setDescription("Category where this ticket type should be created")
      .addChannelTypes(ChannelType.GuildCategory)
      .setRequired(true)),
].map(command => command.toJSON());

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

function panel() {
  return {
    embeds: [new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("Orchard Client Support")
      .setDescription([
        "**🎫 Support Ticket**",
        "",
        "**Need help? Select the ticket type that best matches your request.**",
        "",
        "**💰 Billing Ticket**",
        "For billing, purchases, payments, or other payment-related questions.",
        "",
        "**🚨 Report Ticket**",
        "Use this to report:",
        "• Users claiming Orchard is malware",
        "• Unofficial YouTube videos promoting fake Orchard clients containing malware",
        "• Users asking to receive Orchard+, Booster Orchard, or other paid perks for free",
        "",
        "**❓ Miscellaneous Ticket**",
        "For questions or issues that don't fit into the other ticket categories.",
        "",
        "**🛠️ Support Ticket**",
        "For general support, server help, or questions that require assistance.",
        "",
        "---",
        "",
        "### ⚠️ Before Opening a Ticket",
        "",
        "**Please choose the appropriate ticket type and TELL US WHY you are making the ticket.**",
        "",
        "Before opening a ticket, please check:",
        "<#1492282757059969035>",
        "<#1453587959298265262>",
        "",
        "**Please do not ask for a download if you cannot find the file in <#1453587959298265262>.**",
        "If the file isn't there, it means it is currently down for testing or updating.",
        "",
        "**Configs can be found in:**",
        "<#1512710879559553116>",
        "",
        "Please **do not open a ticket asking for configs** if they are already available there.",
        "",
        "**Please select the appropriate ticket type below to get started!**",
      ].join("\n"))
      .setFooter({ text: "Please open only one ticket at a time." })],
    components: [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("ticket:create")
        .setPlaceholder("Select a ticket type")
        .addOptions(
          { label: "Support Ticket", value: "support", description: "General support or server help", emoji: "🎫" },
          { label: "Report Ticket", value: "report", description: "Report a person or suspicious content", emoji: "🆘" },
          { label: "Billing Ticket", value: "billing", description: "Billing for Orchard Nitro and Orchard+", emoji: "💵" },
          { label: "Miscellaneous Ticket", value: "miscellaneous", description: "Questions that don't fit another category", emoji: "❓" },
        ),
    )],
  };
}

const ticketForms = {
  support: {
    title: "Support Ticket",
    panelName: "Support Panel",
    fields: [{
      id: "details",
      label: "What can we help you with?",
      placeholder: "Tell us what you need help with.",
    }],
  },
  report: {
    title: "Report Ticket",
    panelName: "Report Panel",
    fields: [
      {
        id: "reported_username",
        label: "Username of the person you're reporting",
        placeholder: "Username",
      },
      {
        id: "reported_reason",
        label: "What did they do?",
        placeholder: "Describe what happened.",
      },
    ],
  },
  billing: {
    title: "Billing Ticket",
    panelName: "Billing Panel",
    fields: [{
      id: "billing_issue",
      label: "What's your Billing issue?",
      placeholder: "Describe your billing issue.",
    }],
  },
  miscellaneous: {
    title: "Miscellaneous Ticket",
    panelName: "Miscellaneous Panel",
    fields: [{
      id: "details",
      label: "What can we help you with?",
      placeholder: "Tell us what you need help with.",
    }],
  },
};

function ticketForm(topic) {
  return ticketForms[topic];
}

function isStaff(member, config) {
  return member.permissions.has(PermissionFlagsBits.ManageChannels)
    || member.roles.cache.has(config.staffRoleId);
}

async function requireTicket(interaction, config, allowOwner = true) {
  if (!config) {
    await interaction.reply({
      content: "The ticket system has not been configured yet.",
      ephemeral: true,
    });
    return null;
  }

  const ticket = await getTicket(interaction.channelId);
  if (!ticket || ticket.status !== "open") {
    await interaction.reply({
      content: "This command can only be used in an open ticket.",
      ephemeral: true,
    });
    return null;
  }

  if (!isStaff(interaction.member, config)
    && (!allowOwner || ticket.ownerId !== interaction.user.id)) {
    await interaction.reply({
      content: "You do not have permission to do that here.",
      ephemeral: true,
    });
    return null;
  }

  return ticket;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");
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
  return parts.join(" ");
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

function buildTranscriptHtml({ ticket, channel, messages, closedBy }) {
  const form = ticketForm(ticket.type) || {
    title: ticket.type,
    panelName: "Support Panel",
  };
  const openedAt = new Date(ticket.createdAt);
  const closedAt = new Date();
  const uniqueUsers = new Map();

  for (const message of messages) {
    if (message.author) uniqueUsers.set(message.author.id, message.author);
  }
  if (channel.guild.members.me?.user) {
    uniqueUsers.set(channel.guild.members.me.user.id, channel.guild.members.me.user);
  }

  const users = [...uniqueUsers.values()];
  const ticketName = `closed-${String(ticket.number).padStart(4, "0")}`;

  const userRows = users.map((user, index) => {
    const tag = user.tag || user.username;
    const mention = `<@${user.id}>`;
    const avatar = user.displayAvatarURL({ extension: "png", size: 64 });
    return `
      <div class="user-row">
        <span class="user-index">${index + 1}</span>
        <img class="avatar small" src="${escapeHtml(avatar)}" alt="">
        <div class="user-info">
          <div class="user-mention">${escapeHtml(mention)}</div>
          <div class="user-tag">${escapeHtml(tag)}</div>
        </div>
      </div>`;
  }).join("");

  const messageRows = messages.map(message => {
    const author = message.author?.tag || "Unknown user";
    const displayName = message.member?.displayName || message.author?.globalName || message.author?.username || author;
    const avatar = message.author?.displayAvatarURL({ extension: "png", size: 64 }) || "";
    const content = escapeHtml(message.cleanContent || "").replace(/\n/g, "<br>");
    const timestamp = message.createdAt.toLocaleString("en-NZ", {
      dateStyle: "medium",
      timeStyle: "medium",
    });
    const attachments = [...message.attachments.values()].map(file => `
      <a class="attachment" href="${escapeHtml(file.url)}" target="_blank" rel="noopener noreferrer">
        📎 ${escapeHtml(file.name || "Attachment")}
      </a>`).join("");

    return `
      <article class="message">
        <img class="avatar" src="${escapeHtml(avatar)}" alt="">
        <div class="message-body">
          <div class="message-header">
            <span class="display-name">${escapeHtml(displayName)}</span>
            <span class="tag">${escapeHtml(author)}</span>
            <time>${escapeHtml(timestamp)}</time>
          </div>
          <div class="message-content">${content || "<span class=\"muted\">(no text)</span>"}</div>
          ${attachments ? `<div class="attachments">${attachments}</div>` : ""}
        </div>
      </article>`;
  }).join("");

  const closedByUser = channel.guild.members.cache.get(closedBy)?.user;
  const closedByName = closedByUser?.tag || closedBy || "Unknown user";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Transcript - ${escapeHtml(ticketName)}</title>
<style>
  :root { color-scheme: dark; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #17181c; color: #f2f3f5; }
  .page { max-width: 1100px; margin: 0 auto; padding: 28px 18px 48px; }
  .header { background: #24262b; border: 1px solid #353840; border-radius: 14px; padding: 24px; margin-bottom: 18px; }
  .brand { color: #8ea8ff; font-size: 13px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
  h1 { margin: 6px 0 18px; font-size: 30px; }
  .meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
  .meta-card { background: #1c1e22; border-radius: 10px; padding: 13px 14px; }
  .label { color: #a7abb4; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; }
  .value { margin-top: 4px; font-size: 15px; word-break: break-word; }
  .section { background: #24262b; border: 1px solid #353840; border-radius: 14px; padding: 20px; margin-top: 18px; }
  .section h2 { margin: 0 0 14px; font-size: 19px; }
  .users { display: grid; gap: 8px; }
  .user-row { display: flex; align-items: center; gap: 10px; padding: 9px 10px; background: #1c1e22; border-radius: 9px; }
  .user-index { width: 24px; color: #9ca0aa; text-align: right; font-weight: 700; }
  .avatar { width: 42px; height: 42px; border-radius: 50%; object-fit: cover; background: #303238; flex: 0 0 auto; }
  .avatar.small { width: 34px; height: 34px; }
  .user-info { min-width: 0; }
  .user-mention { color: #9db5ff; font-weight: 700; }
  .user-tag { color: #a7abb4; font-size: 12px; margin-top: 2px; }
  .messages { display: grid; gap: 3px; }
  .message { display: flex; gap: 12px; padding: 13px 8px; border-bottom: 1px solid #34363d; }
  .message:last-child { border-bottom: 0; }
  .message-body { min-width: 0; flex: 1; }
  .message-header { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
  .display-name { font-weight: 700; }
  .tag { color: #8f939d; font-size: 12px; }
  time { color: #777b85; font-size: 11px; margin-left: auto; }
  .message-content { margin-top: 4px; color: #e5e7eb; line-height: 1.5; overflow-wrap: anywhere; }
  .muted { color: #777b85; }
  .attachments { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 8px; }
  .attachment { color: #9db5ff; text-decoration: none; background: #1b1d22; border: 1px solid #383b44; padding: 6px 9px; border-radius: 7px; }
  .attachment:hover { text-decoration: underline; }
  .footer { color: #777b85; text-align: center; margin-top: 20px; font-size: 12px; }
  @media (max-width: 620px) { .page { padding: 14px 10px 30px; } .header, .section { padding: 15px; } h1 { font-size: 24px; } time { width: 100%; margin-left: 0; } }
</style>
</head>
<body>
<div class="page">
  <header class="header">
    <div class="brand">Orchard Ticket Transcript</div>
    <h1>${escapeHtml(ticketName)}</h1>
    <div class="meta">
      <div class="meta-card"><div class="label">Ticket Owner</div><div class="value">&lt;@${escapeHtml(ticket.ownerId)}&gt;</div></div>
      <div class="meta-card"><div class="label">Ticket Name</div><div class="value">${escapeHtml(ticketName)}</div></div>
      <div class="meta-card"><div class="label">Panel Name</div><div class="value">${escapeHtml(form.panelName)}</div></div>
      <div class="meta-card"><div class="label">Messages</div><div class="value">${messages.length}</div></div>
      <div class="meta-card"><div class="label">Opened</div><div class="value">${escapeHtml(openedAt.toLocaleString("en-NZ"))}</div></div>
      <div class="meta-card"><div class="label">Closed By</div><div class="value">${escapeHtml(closedByName)}</div></div>
      <div class="meta-card"><div class="label">Duration</div><div class="value">${escapeHtml(formatDuration(closedAt - openedAt))}</div></div>
    </div>
  </header>

  <section class="section">
    <h2>Users in transcript</h2>
    <div class="users">${userRows || "<div class=\"muted\">No users found.</div>"}</div>
  </section>

  <section class="section">
    <h2>Messages</h2>
    <div class="messages">${messageRows || "<div class=\"muted\">No messages in this ticket.</div>"}</div>
  </section>

  <div class="footer">Generated by Orchard Ticket System • ${escapeHtml(closedAt.toISOString())}</div>
</div>
</body>
</html>`;
}

async function createTranscript(channel, ticket, closedBy) {
  const messages = await fetchTranscriptMessages(channel);
  const html = buildTranscriptHtml({ ticket, channel, messages, closedBy });
  const ticketName = `closed-${String(ticket.number).padStart(4, "0")}`;
  return {
    html,
    messages,
    fileName: `transcript-${ticketName}.html`,
  };
}

function buildTranscriptUserList(messages, ticket, guild) {
  const users = new Map();

  if (ticket.ownerId) {
    const owner = guild.members.cache.get(ticket.ownerId)?.user;
    if (owner) users.set(owner.id, owner);
  }

  for (const message of messages) {
    if (message.author) users.set(message.author.id, message.author);
  }

  if (guild.members.me?.user) {
    users.set(guild.members.me.user.id, guild.members.me.user);
  }

  return [...users.values()].map((user, index) => {
    const tag = user.tag || user.username || user.id;
    return `${index + 1} - <@${user.id}> - ${tag}`;
  });
}

function buildDiscordUserFields(userList) {
  if (!userList.length) {
    return [{ name: "Users in transcript", value: "No users found.", inline: false }];
  }

  const fields = [];
  let current = "";
  let fieldNumber = 1;

  for (const user of userList) {
    const next = current ? `${current}\n${user}` : user;
    if (next.length > 1024) {
      fields.push({
        name: fieldNumber === 1 ? "Users in transcript" : `Users in transcript (${fieldNumber})`,
        value: current,
        inline: false,
      });
      fieldNumber += 1;
      current = user;
    } else {
      current = next;
    }
  }

  if (current) {
    fields.push({
      name: fieldNumber === 1 ? "Users in transcript" : `Users in transcript (${fieldNumber})`,
      value: current,
      inline: false,
    });
  }

  return fields;
}

async function closeTicketChannel(channel, config, closedBy) {
  const ticket = await closeTicket(channel.id);
  if (!ticket) return null;

  const transcriptData = await createTranscript(channel, ticket, closedBy);
  const transcriptFile = new AttachmentBuilder(
    Buffer.from(transcriptData.html, "utf8"),
    { name: transcriptData.fileName },
  );

  if (config.transcriptChannelId) {
    const logChannel = await channel.guild.channels
      .fetch(config.transcriptChannelId)
      .catch(() => null);

    if (logChannel?.isTextBased()) {
      const uploaded = await logChannel.send({
        files: [transcriptFile],
      });
      const attachment = uploaded.attachments.first();

      const form = ticketForm(ticket.type) || { title: ticket.type, panelName: "Support Panel" };
      const ticketName = `closed-${String(ticket.number).padStart(4, "0")}`;
      const owner = `<@${ticket.ownerId}>`;
      const userFields = buildDiscordUserFields(
        buildTranscriptUserList(transcriptData.messages, ticket, channel.guild),
      );
      const directButton = attachment?.url
        ? new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setLabel("Direct Link")
            .setStyle(ButtonStyle.Link)
            .setURL(attachment.url)
            .setEmoji("📎"),
        )
        : null;

      const logMessage = await logChannel.send({
        embeds: [new EmbedBuilder()
          .setColor(0x57f287)
          .setAuthor({
            name: channel.guild.members.me?.user?.tag || "Orchard Ticket System",
            iconURL: channel.guild.members.me?.user?.displayAvatarURL({ extension: "png" }),
          })
          .setTitle("Ticket Closed")
          .addFields(
            { name: "Ticket Owner", value: owner, inline: false },
            { name: "Ticket Name", value: ticketName, inline: false },
            { name: "Panel Name", value: form.panelName, inline: false },
            { name: "Direct Transcript", value: "Use Button", inline: false },
            ...userFields,
          )
          .setTimestamp()
          .setFooter({ text: `${form.title} • ${ticketName}` })],
        components: directButton ? [directButton] : [],
      });

      if (attachment && !directButton) {
        await logMessage.edit({ components: [] }).catch(() => {});
      }
    }
  }

  await channel.send({
    content: "This ticket has been closed. The channel will be deleted in 10 seconds.",
  });
  setTimeout(() => channel.delete("Ticket closed").catch(() => {}), 10_000);
  return ticket;
}

client.once(Events.ClientReady, async readyClient => {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const route = process.env.GUILD_ID
    ? Routes.applicationGuildCommands(readyClient.user.id, process.env.GUILD_ID)
    : Routes.applicationCommands(readyClient.user.id);
  await rest.put(route, { body: commands });
  console.log(`Ready as ${readyClient.user.tag}`);
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isStringSelectMenu() && interaction.customId === "application:create") {
      const config = await getGuild(interaction.guildId);
      if (!config?.applicationReviewChannelId) return interaction.reply({ content: "The application system has not been configured yet.", ephemeral: true });
      const type = interaction.values[0];
      const form = getApplicationForm(config, type);
      if (!form) return interaction.reply({ content: "That application type is unavailable.", ephemeral: true });
      const existing = await getOpenApplication(interaction.guildId, interaction.user.id);
      if (existing) return interaction.reply({ content: "You already have an application under review: **" + existing.id + "**.", ephemeral: true });
      return interaction.showModal(buildApplicationModal(type, form));
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith("application:form:")) {
      const [, , type] = interaction.customId.split(":");
      const config = await getGuild(interaction.guildId);
      const form = getApplicationForm(config, type);
      if (!config?.applicationReviewChannelId || !form) return interaction.reply({ content: "The application system has not been configured yet.", ephemeral: true });
      const existing = await getOpenApplication(interaction.guildId, interaction.user.id);
      if (existing) return interaction.reply({ content: "You already have an application under review: **" + existing.id + "**.", ephemeral: true });
      await interaction.deferReply({ ephemeral: true });
      const id = "APP-" + Date.now().toString(36).toUpperCase() + "-" + interaction.user.id.slice(-4);
      const application = { id, guildId: interaction.guildId, userId: interaction.user.id, type, status: "pending", createdAt: new Date().toISOString(),
        answers: form.questions.slice(0, 5).map(question => ({ question: question.label, value: interaction.fields.getTextInputValue(question.id) })) };
      const reviewChannel = await interaction.guild.channels.fetch(config.applicationReviewChannelId).catch(() => null);
      if (!reviewChannel?.isTextBased()) return interaction.editReply({ content: "The configured application review channel could not be found." });
      const reviewMessage = await reviewChannel.send(applicationReviewMessage(application, form));
      await saveApplication({ ...application, reviewChannelId: reviewChannel.id, reviewMessageId: reviewMessage.id });
      return interaction.editReply({ content: "Your **" + form.name + "** has been submitted. Your application ID is **" + id + "**." });
    }

    if (interaction.isButton() && interaction.customId.startsWith("application:")) {
      const [, action, applicationId] = interaction.customId.split(":");
      if (!["accept", "deny"].includes(action)) return;
      const config = await getGuild(interaction.guildId);
      if (!config || !canReviewApplication(interaction.member, config)) return interaction.reply({ content: "You do not have permission to review applications.", ephemeral: true });
      const application = await getApplication(applicationId);
      if (!application || application.guildId !== interaction.guildId) return interaction.reply({ content: "That application could not be found.", ephemeral: true });
      if (application.status !== "pending") return interaction.reply({ content: "This application has already been **" + application.status + "**.", ephemeral: true });
      const form = getApplicationForm(config, application.type) || { name: application.type };
      const accepted = action === "accept";
      const updated = await updateApplication(application.id, { status: accepted ? "accepted" : "denied", reviewedBy: interaction.user.id, reviewedAt: new Date().toISOString() });
      await interaction.update(buildDecisionMessage(updated, form, accepted, interaction.user.id));
      const applicant = await interaction.client.users.fetch(application.userId).catch(() => null);
      if (applicant) await applicant.send({ embeds: [new EmbedBuilder().setColor(accepted ? 0x57f287 : 0xed4245).setTitle("Application " + (accepted ? "Accepted" : "Denied")).setDescription("Your **" + form.name + "** has been **" + (accepted ? "accepted" : "denied") + "** by <@" + interaction.user.id + ">.\n\nApplication ID: **" + application.id + "**").setTimestamp()] }).catch(() => {});
      return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === "ticket:create") {
      const config = await getGuild(interaction.guildId);
      if (!config) {
        return interaction.reply({
          content: "The ticket system has not been configured yet.",
          ephemeral: true,
        });
      }

      const existing = await getOpenTicket(interaction.guildId, interaction.user.id);
      if (existing) {
        return interaction.reply({
          content: `You already have an open ticket: <#${existing.channelId}>.`,
          ephemeral: true,
        });
      }

      const topic = interaction.values[0];
      const form = ticketForm(topic);
      if (!form) {
        return interaction.reply({ content: "That ticket type is unavailable.", ephemeral: true });
      }

      const modal = new ModalBuilder()
        .setCustomId(`ticket:form:${topic}:${interaction.message.id}`)
        .setTitle(form.title)
        .addComponents(form.fields.map(field => new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId(field.id)
            .setLabel(field.label)
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder(field.placeholder)
            .setRequired(true)
            .setMaxLength(1000),
        )));

      return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith("ticket:form:")) {
      const [, , topic, panelMessageId] = interaction.customId.split(":");
      const form = ticketForm(topic);
      const config = await getGuild(interaction.guildId);
      if (!form || !config) {
        return interaction.reply({
          content: "The ticket system has not been configured yet.",
          ephemeral: true,
        });
      }

      const existing = await getOpenTicket(interaction.guildId, interaction.user.id);
      if (existing) {
        return interaction.reply({
          content: `You already have an open ticket: <#${existing.channelId}>.`,
          ephemeral: true,
        });
      }

      await interaction.deferReply({ ephemeral: true });
      const number = await nextTicketNumber(interaction.guildId, topic);
      const answers = form.fields.map(field => ({
        name: field.label,
        value: interaction.fields.getTextInputValue(field.id),
      }));

      const channel = await interaction.guild.channels.create({
        name: `${topic}-${interaction.user.username}`
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "-")
          .slice(0, 90),
        type: ChannelType.GuildText,
        parent: config.categoryIds?.[topic] || config.categoryId,
        topic: `Ticket ${number} - ${form.title} | owner:${interaction.user.id} | type:${topic}`,
        permissionOverwrites: [
          {
            id: interaction.guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel],
          },
          {
            id: interaction.user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
            ],
          },
          {
            id: config.staffRoleId,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
            ],
          },
        ],
      });

      await saveTicket({
        channelId: channel.id,
        guildId: interaction.guildId,
        ownerId: interaction.user.id,
        number,
        type: topic,
        panelName: form.panelName,
        status: "open",
        createdAt: new Date().toISOString(),
      });

      if (panelMessageId && interaction.channel?.isTextBased()) {
        const panelMessage = await interaction.channel.messages
          .fetch(panelMessageId)
          .catch(() => null);
        if (panelMessage) await panelMessage.edit(panel()).catch(() => {});
      }

      const openingMessage = await channel.send({
        content: `<@${interaction.user.id}> <@&${config.staffRoleId}>`,
        embeds: [
          new EmbedBuilder()
            .setColor(0x65a30d)
            .setTitle(`Ticket ${number} - ${form.title}`)
            .setDescription(
              `Thanks for opening a **${topic}** ticket. A staff member will be with you as soon as possible.`,
            ),
          new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle("Submitted ticket details")
            .addFields(answers)
            .setFooter({ text: "Pinned for staff." }),
        ],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("ticket:close")
            .setLabel("Close ticket")
            .setStyle(ButtonStyle.Danger)
            .setEmoji("🔒"),
        )],
      });

      await openingMessage.pin().catch(() => {});
      return interaction.editReply({ content: `Your ticket is ready: ${channel}` });
    }

    if (interaction.isButton() && interaction.customId === "ticket:close") {
      const config = await getGuild(interaction.guildId);
      const ticket = await requireTicket(interaction, config, true);
      if (!ticket) return;

      return interaction.reply({
        content: "Close this ticket? This will save an HTML transcript when a transcript channel is configured.",
        ephemeral: true,
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("ticket:confirm-close")
            .setLabel("Confirm close")
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId("ticket:cancel-close")
            .setLabel("Keep open")
            .setStyle(ButtonStyle.Secondary),
        )],
      });
    }

    if (interaction.isButton() && interaction.customId === "ticket:cancel-close") {
      return interaction.update({ content: "Ticket left open.", components: [] });
    }

    if (interaction.isButton() && interaction.customId === "ticket:confirm-close") {
      const config = await getGuild(interaction.guildId);
      const ticket = await requireTicket(interaction, config, true);
      if (!ticket) return;
      await interaction.update({ content: "Closing ticket…", components: [] });
      return closeTicketChannel(interaction.channel, config, interaction.user.id);
    }

    if (!interaction.isChatInputCommand()) return;

    const standaloneCommands = ["close", "add", "remove", "setup"];
    if (interaction.commandName !== "ticket" && !standaloneCommands.includes(interaction.commandName)) return;

    if (interaction.commandName === "application") {
      const subcommand = interaction.options.getSubcommand();
      if (subcommand === "setup") {
        const config = await getGuild(interaction.guildId) || {};
        const updatedConfig = { ...config, staffRoleId: interaction.options.getRole("staff_role", true).id,
          applicationReviewChannelId: interaction.options.getChannel("review_channel", true).id,
          applicationPanelChannelId: interaction.options.getChannel("panel_channel", true).id,
          applications: { ...getApplications(config), ...DEFAULT_APPLICATIONS } };
        await setGuild(interaction.guildId, updatedConfig);
        const panelChannel = interaction.options.getChannel("panel_channel", true);
        await panelChannel.send(applicationPanel(updatedConfig));
        return interaction.reply({ content: "Application system configured and panel posted in " + panelChannel + ".", ephemeral: true });
      }
      const config = await getGuild(interaction.guildId);
      if (!config?.applicationReviewChannelId) return interaction.reply({ content: "Run /application setup first.", ephemeral: true });
      if (subcommand === "panel") {
        await interaction.channel.send(applicationPanel(config));
        return interaction.reply({ content: "Application panel posted.", ephemeral: true });
      }
      return interaction.reply({ content: "Configured applications: " + Object.values(getApplications(config)).map(form => form.name).join(", "), ephemeral: true });
    }

    if (interaction.commandName === "setup") {
      const config = await getGuild(interaction.guildId);
      if (!config) {
        return interaction.reply({
          content: "Run /ticket setup first to configure the staff role and panel.",
          ephemeral: true,
        });
      }

      const ticketType = interaction.options.getString("ticket_type", true);
      const category = interaction.options.getChannel("category", true);
      await setGuild(interaction.guildId, {
        ...config,
        categoryIds: {
          ...(config.categoryIds || {}),
          [ticketType]: category.id,
        },
      });

      return interaction.reply({
        content: `New **${ticketType}** tickets will be created in ${category}.`,
        ephemeral: true,
      });
    }

    const subcommand = interaction.commandName === "ticket"
      ? interaction.options.getSubcommand()
      : interaction.commandName;

    if (subcommand === "setup") {
      const config = {
        staffRoleId: interaction.options.getRole("staff_role", true).id,
        categoryId: interaction.options.getChannel("category", true).id,
        panelChannelId: interaction.options.getChannel("panel_channel", true).id,
        transcriptChannelId: interaction.options.getChannel("transcript_channel")?.id || null,
      };
      await setGuild(interaction.guildId, config);
      const target = interaction.options.getChannel("panel_channel", true);
      await target.send(panel());
      return interaction.reply({
        content: `Ticket system configured and panel posted in ${target}.`,
        ephemeral: true,
      });
    }

    const config = await getGuild(interaction.guildId);
    if (!config) {
      return interaction.reply({ content: "Run /ticket setup first.", ephemeral: true });
    }

    if (subcommand === "panel") {
      await interaction.channel.send(panel());
      return interaction.reply({ content: "Ticket panel posted.", ephemeral: true });
    }

    const ticket = await requireTicket(
      interaction,
      config,
      subcommand === "close" || subcommand === "transcript",
    );
    if (!ticket) return;

    if (subcommand === "close") {
      await interaction.reply({ content: "Closing ticket…" });
      return closeTicketChannel(interaction.channel, config, interaction.user.id);
    }

    if (subcommand === "transcript") {
      await interaction.deferReply({ ephemeral: true });
      const transcriptData = await createTranscript(
        interaction.channel,
        ticket,
        interaction.user.id,
      );
      return interaction.editReply({
        files: [new AttachmentBuilder(
          Buffer.from(transcriptData.html, "utf8"),
          { name: transcriptData.fileName },
        )],
      });
    }

    const member = interaction.options.getMember("member");
    if (!member || member.user.bot) {
      return interaction.reply({
        content: "Choose a human server member.",
        ephemeral: true,
      });
    }

    if (subcommand === "add") {
      await interaction.channel.permissionOverwrites.edit(member.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
      });
      return interaction.reply({ content: `Added ${member} to this ticket.` });
    }

    if (subcommand === "remove") {
      if (member.id === ticket.ownerId) {
        return interaction.reply({
          content: "The ticket owner cannot be removed.",
          ephemeral: true,
        });
      }
      await interaction.channel.permissionOverwrites.delete(member.id);
      return interaction.reply({ content: `Removed ${member} from this ticket.` });
    }
  } catch (error) {
    console.error(error);
    const payload = {
      content: "Something went wrong. Check the bot console and its channel permissions.",
      ephemeral: true,
    };
    if (interaction.deferred) await interaction.editReply(payload).catch(() => {});
    else if (!interaction.replied) await interaction.reply(payload).catch(() => {});
  }
});

client.login(process.env.DISCORD_TOKEN);