const { EmbedBuilder, SlashCommandBuilder, ChannelType } = require("discord.js");
const { getGuild, setGuild, getActiveWarnings, createWarning, getWarningById, removeWarning, nextWarningNumber } = require("./store");

const WARNING_EXPIRATION_MS = 21 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 10 * 60 * 1000;

function formatDate(value) {
  return new Date(value).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short", timeZone: "Pacific/Auckland" });
}
function warningId(number) { return "WARN-" + String(number).padStart(4, "0"); }
function hasRole(member, roleId) { return Boolean(roleId && member?.roles?.cache?.has(roleId)); }
function isStaffOrAbove(member, config) {
  const staffRole = member?.guild?.roles?.cache?.get(config.warningStaffRoleId);
  return Boolean(staffRole && member?.roles?.highest?.position >= staffRole.position);
}
function isHighStaff(member, config) { return hasRole(member, config.highStaffRoleId); }

async function cleanupExpiredWarnings(guildId) {
  const warnings = await getActiveWarnings(guildId);
  const now = Date.now();
  for (const warning of warnings) if (now >= Date.parse(warning.expiresAt)) await removeWarning(guildId, warning.id, { expired: true });
}
async function cleanupAllExpiredWarnings(client) {
  for (const guild of client.guilds.cache.values()) {
    try { await cleanupExpiredWarnings(guild.id); } catch (error) { console.error("Warning expiration cleanup error:", error); }
  }
}
function targetError(staffMember, targetMember, config, botId) {
  if (!targetMember) return "Please select a valid server member to warn.";
  if (targetMember.id === staffMember.id) return "You cannot warn yourself.";
  if (targetMember.id === botId || targetMember.user?.bot) return "You cannot warn a bot.";
  if (targetMember.roles.highest.position >= staffMember.roles.highest.position) return "You cannot warn someone with an equal or higher role than your highest role.";
  return null;
}
function warningLogEmbed(user, staff, warning, count, punishment) {
  return new EmbedBuilder().setColor(0xA435FF).setTitle("⚠️ User Warned").addFields(
    { name: "User", value: "<@" + user.id + ">" },
    { name: "Staff", value: "<@" + staff.id + ">" },
    { name: "Reason", value: warning.reason },
    { name: "Warnings", value: String(count) + "/2", inline: true },
    { name: "Punishment", value: punishment || "None", inline: true },
    { name: "Warning ID", value: "`" + warning.id + "`", inline: true },
    { name: "Date", value: formatDate(warning.issuedAt) }
  ).setTimestamp(new Date(warning.issuedAt));
}

async function handleWarnInteraction(interaction) {
  if (!interaction.isChatInputCommand() || interaction.commandName !== "warn") return false;
  const config = await getGuild(interaction.guildId);
  if (!config?.warningStaffRoleId || !config.warningLogChannelId || !config.warningAlertChannelId || !config.highStaffRoleId)
    return interaction.reply({ content: "The warning system has not been configured yet. Ask an administrator to run /setupwarns.", ephemeral: true });
  if (!isStaffOrAbove(interaction.member, config))
    return interaction.reply({ content: "You do not have permission to use /warn. You must have the configured Staff Role or a role above it.", ephemeral: true });

  const target = interaction.options.getMember("user");
  const reason = interaction.options.getString("reason", true).trim();
  const error = targetError(interaction.member, target, config, interaction.client.user.id);
  if (error) return interaction.reply({ content: error, ephemeral: true });

  await cleanupExpiredWarnings(interaction.guild.id);
  const issuedAt = new Date().toISOString();
  const warning = {
    id: warningId(await nextWarningNumber()), guildId: interaction.guild.id, userId: target.id,
    staffId: interaction.user.id, reason, issuedAt,
    expiresAt: new Date(Date.parse(issuedAt) + WARNING_EXPIRATION_MS).toISOString(),
    punishment: "None",
  };
  await createWarning(warning);

  let activeWarnings = await getActiveWarnings(interaction.guild.id, target.id);
  let count = activeWarnings.length;
  let punishment = "None";
  if (count === 2) {
    try {
      await target.timeout(TIMEOUT_MS, "Automatic timeout for reaching 2 active warnings (" + warning.id + ")");
      punishment = "10-minute timeout";
    } catch (error) {
      console.error("Unable to apply automatic warning timeout:", error);
      punishment = "10-minute timeout (could not be applied)";
    }
    warning.punishment = punishment;
    await createWarning(warning);
  }
  activeWarnings = await getActiveWarnings(interaction.guild.id, target.id);
  count = activeWarnings.length;

  await interaction.reply({ content: [
    "✅ **Warning issued**", "", "**User:** <@" + target.id + ">",
    "**Reason:** " + reason, "**Warnings:** " + count + "/2", "**Warning ID:** `" + warning.id + "`"
  ].join("\n"), ephemeral: true });

  const logChannel = await interaction.guild.channels.fetch(config.warningLogChannelId).catch(() => null);
  if (logChannel?.isTextBased()) await logChannel.send({ embeds: [warningLogEmbed(target.user, interaction.user, warning, count, punishment)] }).catch(error => console.error("Warning log error:", error));

  await target.user.send({ embeds: [new EmbedBuilder().setColor(0xA435FF).setTitle("⚠️ You have received a warning")
    .setDescription("Please make sure to follow the server rules.")
    .addFields(
      { name: "Warning ID", value: "`" + warning.id + "`", inline: true },
      { name: "Reason", value: reason },
      { name: "Issued by", value: "<@" + interaction.user.id + ">", inline: true },
      { name: "Warnings", value: count + "/2", inline: true },
      { name: "Punishment", value: punishment, inline: true },
      { name: "Expires", value: formatDate(warning.expiresAt) }
    ).setTimestamp(new Date(warning.issuedAt))] }).catch(error => console.warn("Unable to DM warned user:", error));

  if (count > 4) {
    const alertChannel = await interaction.guild.channels.fetch(config.warningAlertChannelId).catch(() => null);
    if (alertChannel?.isTextBased()) {
      const history = activeWarnings.sort((a,b) => Date.parse(a.issuedAt)-Date.parse(b.issuedAt))
        .map((item,index) => "**Warning " + (index + 1) + ":** " + item.reason).join("\n");
      await alertChannel.send({ content: "<@&" + config.highStaffRoleId + ">", embeds: [new EmbedBuilder().setColor(0xA435FF)
        .setTitle("⚠️ High Warning Count")
        .setDescription("<@" + target.id + "> currently has **" + count + " active warnings**.\n\n" + history)] }).catch(error => console.error("High warning alert error:", error));
    }
  }
  return true;
}

async function handleUnwarnInteraction(interaction) {
  if (!interaction.isChatInputCommand() || interaction.commandName !== "unwarn") return false;
  const config = await getGuild(interaction.guildId);
  if (!config?.warningStaffRoleId || !config.warningLogChannelId || !config.warningAlertChannelId || !config.highStaffRoleId)
    return interaction.reply({ content: "The warning system has not been configured yet. Ask an administrator to run /setupwarns.", ephemeral: true });
  if (!isStaffOrAbove(interaction.member, config))
    return interaction.reply({ content: "You do not have permission to use /unwarn. You must have the configured Staff Role or a role above it.", ephemeral: true });

  const target = interaction.options.getMember("user");
  const id = interaction.options.getString("warning_id", true).trim().toUpperCase();
  await cleanupExpiredWarnings(interaction.guild.id);
  const warning = await getWarningById(interaction.guild.id, id);
  if (!warning || warning.userId !== target.id)
    return interaction.reply({ content: "The warning could not be found for that user. Make sure the Warning ID belongs to the specified user and is still active.", ephemeral: true });

  const removedAt = new Date().toISOString();
  await removeWarning(interaction.guild.id, warning.id, { removed: true, removedBy: interaction.user.id, removedAt });
  const remaining = (await getActiveWarnings(interaction.guild.id, target.id)).length;
  await interaction.reply({ content: [
    "✅ **Warning removed**", "", "**User:** <@" + target.id + ">",
    "**Warning ID:** " + warning.id, "**Reason:** " + warning.reason, "**Warnings:** " + remaining + "/2"
  ].join("\n"), ephemeral: true });

  const logChannel = await interaction.guild.channels.fetch(config.warningLogChannelId).catch(() => null);
  if (logChannel?.isTextBased()) await logChannel.send({ embeds: [new EmbedBuilder().setColor(0xA435FF).setTitle("🗑️ Warning Removed").addFields(
    { name: "User", value: "<@" + target.id + ">" },
    { name: "Warning ID", value: "`" + warning.id + "`", inline: true },
    { name: "Original Reason", value: warning.reason },
    { name: "Removed by", value: "<@" + interaction.user.id + ">", inline: true },
    { name: "Remaining Warnings", value: remaining + "/2", inline: true },
    { name: "Date", value: formatDate(removedAt) }
  ).setTimestamp(new Date(removedAt))] }).catch(error => console.error("Warning removal log error:", error));
  return true;
}

function warningCommands() {
  return [
    new SlashCommandBuilder().setName("warn").setDescription("Issue a warning to a server member").setDMPermission(false)
      .addUserOption(option => option.setName("user").setDescription("The member to warn").setRequired(true))
      .addStringOption(option => option.setName("reason").setDescription("Reason for the warning").setRequired(true)),
    new SlashCommandBuilder().setName("unwarn").setDescription("Remove an active warning").setDMPermission(false)
      .addUserOption(option => option.setName("user").setDescription("The member whose warning should be removed").setRequired(true))
      .addStringOption(option => option.setName("warning_id").setDescription("Warning ID, for example WARN-0001").setRequired(true))
  ];
}

function warningSetupCommand() {
  return new SlashCommandBuilder().setName("setupwarns").setDescription("Configure the Discord warning system")
    .setDMPermission(false)
    .addChannelOption(option => option.setName("warning_log_channel").setDescription("Channel where every warning is logged").addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addChannelOption(option => option.setName("warning_alert_channel").setDescription("Channel for high warning count alerts").addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addRoleOption(option => option.setName("staff_role").setDescription("Role allowed to use /warn").setRequired(true))
    .addRoleOption(option => option.setName("high_staff_role").setDescription("Role allowed to use /unwarn and receive alerts").setRequired(true));
}

async function handleWarningSetup(interaction) {
  if (!interaction.isChatInputCommand() || interaction.commandName !== "setupwarns") return false;
  const current = await getGuild(interaction.guildId) || {};
  const selectedHighStaffRoleId = interaction.options.getRole("high_staff_role", true).id;
  if (!isHighStaff(interaction.member, current, selectedHighStaffRoleId)) {
    await interaction.reply({ content: "Only members with the configured High Staff Role can use /setupwarns.", ephemeral: true }); return true;
  }
  const config = { ...current,
    warningLogChannelId: interaction.options.getChannel("warning_log_channel", true).id,
    warningAlertChannelId: interaction.options.getChannel("warning_alert_channel", true).id,
    warningStaffRoleId: interaction.options.getRole("staff_role", true).id,
    highStaffRoleId: selectedHighStaffRoleId,
  };
  await setGuild(interaction.guildId, config);
  await cleanupExpiredWarnings(interaction.guildId);
  await interaction.reply({ content: [
    "✅ **Warning system configured**", "**Warning Log:** <#" + config.warningLogChannelId + ">",
    "**Warning Alerts:** <#" + config.warningAlertChannelId + ">", "**Staff Role:** <@&" + config.warningStaffRoleId + ">",
    "**High Staff Role:** <@&" + config.highStaffRoleId + ">"
  ].join("\n"), ephemeral: true });
  return true;
}
async function handleWarningInteraction(interaction) {
  if (await handleWarningSetup(interaction)) return true;
  if (await handleWarnInteraction(interaction)) return true;
  if (await handleUnwarnInteraction(interaction)) return true;
  return false;
}
module.exports = { WARNING_EXPIRATION_MS, cleanupExpiredWarnings, cleanupAllExpiredWarnings, warningCommands, warningSetupCommand, handleWarningInteraction };
