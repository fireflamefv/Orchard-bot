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
const { getGuild, setGuild, getOpenTicket, nextTicketNumber, saveTicket, getTicket, closeTicket } = require("./store");

if (!process.env.DISCORD_TOKEN) throw new Error("DISCORD_TOKEN is required. Copy .env.example to .env first.");

const commands = [
  new SlashCommandBuilder()
    .setName("ticket")
    .setDescription("Manage the Orchard ticket system")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand(sub => sub.setName("setup").setDescription("Configure and publish the ticket panel")
      .addRoleOption(option => option.setName("staff_role").setDescription("Role that can view every ticket").setRequired(true))
      .addChannelOption(option => option.setName("category").setDescription("Category for new tickets").addChannelTypes(ChannelType.GuildCategory).setRequired(true))
      .addChannelOption(option => option.setName("panel_channel").setDescription("Channel for the public panel").addChannelTypes(ChannelType.GuildText).setRequired(true))
      .addChannelOption(option => option.setName("transcript_channel").setDescription("Optional private channel for transcripts").addChannelTypes(ChannelType.GuildText)))
    .addSubcommand(sub => sub.setName("panel").setDescription("Post another ticket panel"))
    .addSubcommand(sub => sub.setName("transcript").setDescription("Download a transcript of this ticket")),
  new SlashCommandBuilder()
    .setName("close")
    .setDescription("Close the current ticket"),
  new SlashCommandBuilder()
    .setName("add")
    .setDescription("Give a member access to the current ticket")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addUserOption(option => option.setName("member").setDescription("Member to add").setRequired(true)),
  new SlashCommandBuilder()
    .setName("remove")
    .setDescription("Remove a member from the current ticket")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addUserOption(option => option.setName("member").setDescription("Member to remove").setRequired(true)),
  new SlashCommandBuilder()
    .setName("setup")
    .setDescription("Configure individual ticket categories")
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

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });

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
        )
    )],
  };
}

const ticketForms = {
  support: {
    title: "Support Ticket",
    fields: [{ id: "details", label: "What can we help you with?", placeholder: "Tell us what you need help with." }],
  },
  report: {
    title: "Report Ticket",
    fields: [
      { id: "reported_username", label: "Username of the person you're reporting", placeholder: "Username" },
      { id: "reported_reason", label: "What did they do?", placeholder: "Describe what happened." },
    ],
  },
  billing: {
    title: "Billing Ticket",
    fields: [{ id: "billing_issue", label: "What's your Billing issue?", placeholder: "Describe your billing issue." }],
  },
  miscellaneous: {
    title: "Miscellaneous Ticket",
    fields: [{ id: "details", label: "What can we help you with?", placeholder: "Tell us what you need help with." }],
  },
};

function ticketForm(topic) {
  return ticketForms[topic];
}

function isStaff(member, config) {
  return member.permissions.has(PermissionFlagsBits.ManageChannels) || member.roles.cache.has(config.staffRoleId);
}

async function requireTicket(interaction, config, allowOwner = true) {
  const ticket = await getTicket(interaction.channelId);
  if (!ticket || ticket.status !== "open") {
    await interaction.reply({ content: "This command can only be used in an open ticket.", ephemeral: true });
    return null;
  }
  if (!isStaff(interaction.member, config) && (!allowOwner || ticket.ownerId !== interaction.user.id)) {
    await interaction.reply({ content: "You do not have permission to do that here.", ephemeral: true });
    return null;
  }
  return ticket;
}

async function transcript(channel) {
  const messages = [];
  let before;
  do {
    const batch = await channel.messages.fetch({ limit: 100, before });
    messages.push(...batch.values());
    before = batch.last()?.id;
  } while (before);
  return messages.reverse().map(message => {
    const time = message.createdAt.toISOString();
    const author = message.author?.tag || "Unknown user";
    const attachments = [...message.attachments.values()].map(file => file.url).join(" ");
    return `[${time}] ${author}: ${message.cleanContent}${attachments ? " " + attachments : ""}`;
  }).join("\n");
}

async function close(channel, config, closedBy) {
  const ticket = await closeTicket(channel.id);
  if (!ticket) return;
  const text = await transcript(channel);
  if (config.transcriptChannelId) {
    const logChannel = await channel.guild.channels.fetch(config.transcriptChannelId).catch(() => null);
    if (logChannel?.isTextBased()) {
      await logChannel.send({
        content: `Ticket **${ticket.number} - ${ticketForm(ticket.type)?.title || ticket.type}** closed by <@${closedBy}>.`,
        files: [new AttachmentBuilder(Buffer.from(text || "(no messages)"), { name: `ticket-${ticket.type}-${ticket.number}.txt` })],
      });
    }
  }
  await channel.send({ content: "This ticket has been closed. The channel will be deleted in 10 seconds." });
  setTimeout(() => channel.delete("Ticket closed").catch(() => {}), 10_000);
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
    if (interaction.isStringSelectMenu() && interaction.customId === "ticket:create") {
      const config = await getGuild(interaction.guildId);
      if (!config) return interaction.reply({ content: "The ticket system has not been configured yet.", ephemeral: true });
      const existing = await getOpenTicket(interaction.guildId, interaction.user.id);
      if (existing) return interaction.reply({ content: `You already have an open ticket: <#${existing.channelId}>.`, ephemeral: true });

      const topic = interaction.values[0];
      const form = ticketForm(topic);
      if (!form) return interaction.reply({ content: "That ticket type is unavailable.", ephemeral: true });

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
            .setMaxLength(1000)
        )));
      return interaction.showModal(modal);
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith("ticket:form:")) {
      const [, , topic, panelMessageId] = interaction.customId.split(":");
      const form = ticketForm(topic);
      const config = await getGuild(interaction.guildId);
      if (!form || !config) return interaction.reply({ content: "The ticket system has not been configured yet.", ephemeral: true });
      const existing = await getOpenTicket(interaction.guildId, interaction.user.id);
      if (existing) return interaction.reply({ content: `You already have an open ticket: <#${existing.channelId}>.`, ephemeral: true });

      await interaction.deferReply({ ephemeral: true });
      const number = await nextTicketNumber(interaction.guildId, topic);
      const answers = form.fields.map(field => ({
        name: field.label,
        value: interaction.fields.getTextInputValue(field.id),
      }));
      const channel = await interaction.guild.channels.create({
        name: `${topic}-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 90),
        type: ChannelType.GuildText,
        parent: config.categoryIds?.[topic] || config.categoryId,
        topic: `Ticket ${number} - ${form.title} | owner:${interaction.user.id} | type:${topic}`,
        permissionOverwrites: [
          { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
          { id: config.staffRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
        ],
      });
      await saveTicket({ channelId: channel.id, guildId: interaction.guildId, ownerId: interaction.user.id, number, type: topic, status: "open", createdAt: new Date().toISOString() });

      if (panelMessageId && interaction.channel?.isTextBased()) {
        const panelMessage = await interaction.channel.messages.fetch(panelMessageId).catch(() => null);
        if (panelMessage) await panelMessage.edit(panel()).catch(() => {});
      }
      const openingMessage = await channel.send({
        content: `<@${interaction.user.id}> <@&${config.staffRoleId}>`,
        embeds: [
          new EmbedBuilder()
            .setColor(0x65a30d)
            .setTitle(`Ticket ${number} - ${form.title}`)
            .setDescription(`Thanks for opening a **${topic}** ticket. A staff member will be with you as soon as possible.`),
          new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle("Submitted ticket details")
            .addFields(answers)
            .setFooter({ text: "Pinned for staff." }),
        ],
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("ticket:close").setLabel("Close ticket").setStyle(ButtonStyle.Danger).setEmoji("🔒"))],
      });
      await openingMessage.pin().catch(() => {});
      return interaction.editReply({ content: `Your ticket is ready: ${channel}` });
    }

    if (interaction.isButton() && interaction.customId === "ticket:close") {
      const config = await getGuild(interaction.guildId);
      const ticket = await requireTicket(interaction, config, true);
      if (!ticket) return;
      return interaction.reply({
        content: "Close this ticket? This also saves a transcript when a transcript channel is configured.",
        ephemeral: true,
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId("ticket:confirm-close").setLabel("Confirm close").setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId("ticket:cancel-close").setLabel("Keep open").setStyle(ButtonStyle.Secondary)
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
      return close(interaction.channel, config, interaction.user.id);
    }

    if (!interaction.isChatInputCommand()) return;
    const standaloneCommands = ["close", "add", "remove", "setup"];
    if (interaction.commandName !== "ticket" && !standaloneCommands.includes(interaction.commandName)) return;

    if (interaction.commandName === "setup") {
      const config = await getGuild(interaction.guildId);
      if (!config) {
        return interaction.reply({ content: "Run /ticket setup first to configure the staff role and panel.", ephemeral: true });
      }
      const ticketType = interaction.options.getString("ticket_type", true);
      const category = interaction.options.getChannel("category", true);
      await setGuild(interaction.guildId, {
        ...config,
        categoryIds: { ...(config.categoryIds || {}), [ticketType]: category.id },
      });
      return interaction.reply({ content: `New **${ticketType}** tickets will be created in ${category}.`, ephemeral: true });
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
      return interaction.reply({ content: `Ticket system configured and panel posted in ${target}.`, ephemeral: true });
    }

    const config = await getGuild(interaction.guildId);
    if (!config) return interaction.reply({ content: "Run /ticket setup first.", ephemeral: true });

    if (subcommand === "panel") {
      await interaction.channel.send(panel());
      return interaction.reply({ content: "Ticket panel posted.", ephemeral: true });
    }

    const ticket = await requireTicket(interaction, config, subcommand === "close" || subcommand === "transcript");
    if (!ticket) return;

    if (subcommand === "close") {
      await interaction.reply({ content: "Closing ticket…" });
      return close(interaction.channel, config, interaction.user.id);
    }
    if (subcommand === "transcript") {
      const text = await transcript(interaction.channel);
      return interaction.reply({ ephemeral: true, files: [new AttachmentBuilder(Buffer.from(text || "(no messages)"), { name: `ticket-${ticket.type}-${ticket.number}.txt` })] });
    }

    const member = interaction.options.getMember("member");
    if (!member || member.user.bot) return interaction.reply({ content: "Choose a human server member.", ephemeral: true });
    if (subcommand === "add") {
      await interaction.channel.permissionOverwrites.edit(member.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
      return interaction.reply({ content: `Added ${member} to this ticket.` });
    }
    if (subcommand === "remove") {
      if (member.id === ticket.ownerId) return interaction.reply({ content: "The ticket owner cannot be removed.", ephemeral: true });
      await interaction.channel.permissionOverwrites.delete(member.id);
      return interaction.reply({ content: `Removed ${member} from this ticket.` });
    }
  } catch (error) {
    console.error(error);
    const payload = { content: "Something went wrong. Check the bot console and its channel permissions.", ephemeral: true };
    if (interaction.deferred) await interaction.editReply(payload).catch(() => {});
    else if (!interaction.replied) await interaction.reply(payload).catch(() => {});
  }
});

client.login(process.env.DISCORD_TOKEN);
