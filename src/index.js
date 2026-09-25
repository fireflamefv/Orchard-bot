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
  cleanupAllExpiredWarnings,
  warningCommands,
  handleWarningInteraction,
  warningSetupCommand,
} = require("./warnings");

if (!process.env.DISCORD_TOKEN) {
  throw new Error("DISCORD_TOKEN is required. Copy .env.example to .env first.");
}

const commands = [
  new SlashCommandBuilder()
    .setName("ticket")
    .setDescription("Manage the Orchard ticket system")
    .setDefaultMemberPermissions(null)
    .addSubcommand(sub => sub
      .setName("setup")
      .setDescription("Configure and publish the ticket panel")
      .addRoleOption(option => option.setName("staff_role").setDescription("Role that can view every ticket").setRequired(true))
      .addRoleOption(option => option.setName("high_staff_role").setDescription("Role that can use all setup commands and post panels").setRequired(true))
      .addChannelOption(option => option.setName("category").setDescription("Default category for new tickets").addChannelTypes(ChannelType.GuildCategory).setRequired(true))
      .addChannelOption(option => option.setName("panel_channel").setDescription("Channel for the public panel").addChannelTypes(ChannelType.GuildText).setRequired(true))
      .addChannelOption(option => option.setName("transcript_channel").setDescription("Optional private channel for transcripts").addChannelTypes(ChannelType.GuildText)))
    .addSubcommand(sub => sub.setName("panel").setDescription("Post another ticket panel"))
    .addSubcommand(sub => sub.setName("transcript").setDescription("Download an HTML transcript of this ticket")),

  new SlashCommandBuilder()
    .setName("application")
    .setDescription("Manage Orchard applications")
    .setDefaultMemberPermissions(null)
    .addSubcommand(sub => sub.setName("setup").setDescription("Configure the application system")
      .addRoleOption(option => option.setName("staff_role").setDescription("Role allowed to review applications").setRequired(true))
      .addRoleOption(option => option.setName("high_staff_role").setDescription("Role that can use all setup commands and post panels").setRequired(true))
      .addChannelOption(option => option.setName("review_channel").setDescription("Channel where applications are sent for review").addChannelTypes(ChannelType.GuildText).setRequired(true))
      .addChannelOption(option => option.setName("panel_channel").setDescription("Channel where the application panel is posted").addChannelTypes(ChannelType.GuildText).setRequired(true)))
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
  ...warningCommands(),
  warningSetupCommand(),

  new SlashCommandBuilder().setName("setup").setDescription("Configure an individual ticket category")
    .setDefaultMemberPermissions(null)
    .addStringOption(option => option.setName("ticket_type").setDescription("Ticket type to configure").setRequired(true).addChoices(
      { name: "Support Ticket", value: "support" }, { name: "Report Ticket", value: "report" },
      { name: "Billing Ticket", value: "billing" }, { name: "Miscellaneous Ticket", value: "miscellaneous" },
    ))
    .addChannelOption(option => option.setName("category").setDescription("Category where this ticket type should be created").addChannelTypes(ChannelType.GuildCategory).setRequired(true)),
].map(command => command.toJSON());

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
});

function panel() {
  return {
    embeds: [new EmbedBuilder().setColor(0xA435FF).setTitle("Orchard Client Support").setDescription([
      "**🎫 Support Ticket**", "", "**Need help? Select the ticket type that best matches your request.**", "",
      "**💰 Billing Ticket**", "For billing, purchases, payments, or other payment-related questions.", "",
      "**🚨 Report Ticket**", "Use this to report:", "• Users claiming Orchard is malware", "• Unofficial YouTube videos promoting fake Orchard clients containing malware", "• Users asking to receive Orchard+, Booster Orchard, or other paid perks for free", "",
      "**❓ Miscellaneous Ticket**", "For questions or issues that don't fit into the other ticket categories.", "",
      "**🛠️ Support Ticket**", "For general support, server help, or questions that require assistance.", "", "---", "",
      "### ⚠️ Before Opening a Ticket", "", "**Please choose the appropriate ticket type and TELL US WHY you are making the ticket.**", "",
      "Before opening a ticket, please check:", "<#1492282757059969035>", "<#1453587959298265262>", "",
      "**Please do not ask for a download if you cannot find the file in <#1453587959298265262>.**", "If the file isn't there, it means it is currently down for testing or updating.", "",
      "**Configs can be found in:**", "<#1512710879559553116>", "", "Please **do not open a ticket asking for configs** if they are already available there.", "",
      "**Please select the appropriate ticket type below to get started!**",
    ].join("\n")).setFooter({ text: "Please open only one ticket at a time." })],
    components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("ticket:create").setPlaceholder("Select a ticket type").addOptions(
      { label: "Support Ticket", value: "support", description: "General support or server help", emoji: "🎫" },
      { label: "Report Ticket", value: "report", description: "Report a person or suspicious content", emoji: "🆘" },
      { label: "Billing Ticket", value: "billing", description: "Billing for Orchard Nitro and Orchard+", emoji: "💵" },
      { label: "Miscellaneous Ticket", value: "miscellaneous", description: "Questions that don't fit another category", emoji: "❓" },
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
};
function ticketForm(topic) { return ticketForms[topic]; }
function isStaff(member, config) { return member.permissions.has(PermissionFlagsBits.ManageChannels) || member.roles.cache.has(config.staffRoleId); }
function isHighStaff(member, config, selectedRoleId = null) {
  const roleId = config?.highStaffRoleId || selectedRoleId;
  return Boolean(roleId && member?.roles?.cache?.has(roleId));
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

// ...rest of file unchanged...
