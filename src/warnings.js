const { EmbedBuilder, PermissionFlagsBits, SlashCommandBuilder, ChannelType } = require("discord.js");
const {
  getGuild, setGuild, getActiveWarnings, createWarning, getWarningById,
  removeWarning, nextWarningNumber,
} = require("./store");

const WARNING_EXPIRATION_MS = 21 * 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 10 * 60 * 1000;

function formatDate(value) {
  return new Date(value).toLocaleString("en-NZ", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Pacific/Auckland",
  });
}
function warningId(number) { return "WARN-" + String(number).padStart(4, "0"); }
function hasRole(member, roleId) { return Boolean(roleId && member && member.roles.cache.has(roleId)); }
function isStaff(member, config) { return hasRole(member, config.warningStaffRoleId); }
function isHighStaff(member, config) { return hasRole(member, config.highStaffRoleId); }

async function sendPrivate(user, payload) {
  try { await user.send(payload); return true; } catch { return false; }
}

async function cleanupExpiredWarnings(guildId) {
  const warnings = await getActiveWarnings(guildId);
  const now = Date.now();
  for (const warning of warnings) {
    if (now >= Date.parse(warning.expiresAt)) await removeWarning(guildId, warning.id, { expired: true });
  }
}
async function cleanupAllExpiredWarnings(client) {
  for (const guild of client.guilds.cache.values()) {
    try { await cleanupExpiredWarnings(guild.id); }
    catch (error) { console.error("Warning expiration cleanup error:", error); }
  }
}

function targetError(staffMember, targetMember, config, botId) {
  if (!targetMember) return "Please mention a valid user to warn.";
  if (targetMember.id === staffMember.id) return "You cannot warn yourself.";
  if (targetMember.id === botId || targetMember.user?.bot) return "You cannot warn the bot.";
  if (hasRole(targetMember, config.warningStaffRoleId)) return "You cannot warn a member with the configured Staff Role.";
  if (targetMember.roles.highest.position >= staffMember.roles.highest.position) {
    return "You cannot warn someone with an equal or higher role than your highest role.";
  }
  if (!targetMember.moderatable) return "I cannot moderate that member because their highest role is equal to or higher than mine.";
  return null;
}

function warningLogEmbed(user, staff, warning, count, punishment) {
  return new EmbedBuilder()
    .setColor(0xA435FF)
    .setTitle("⚠️ User Warned")
    .addFields(
      { name: "User", value: "<@" + user.id + ">", inline: false },
      { name: "Staff", value: "<@" + staff.id + ">", inline: false },
      { name: "Reason", value: warning.reason, inline: false },
      { name: "Warnings", value: String(count) + "/2", inline: true },
      { name: "Punishment", value: punishment || "None", inline: true },
      { name: "Warning ID", value: "`" + warning.id + "`", inline: true },
      { name: "Date", value: formatDate(warning.issuedAt), inline: false },
    )
    .setTimestamp(new Date(warning.issuedAt));
}

async function handleWarnCommand(message, args) {
  if (!message.guild || message.author.bot) return false;
  const config = await getGuild(message.guild.id);
  if (!config?.warningStaffRoleId || !config.warningLogChannelId || !config.warningAlertChannelId || !config.highStaffRoleId) {
    await sendPrivate(message.author, "The warning system has not been configured yet. Ask an administrator to run /setupwarns.");
    await message.delete().catch(() => {});
    return true;
  }
  if (!isStaff(message.member, config)) {
    await sendPrivate(message.author, "You do not have permission to use ?warn. Only members with the configured Staff Role can use it.");
    await message.delete().catch(() => {});
    return true;
  }

  const target = message.mentions.members.first();
  const reason = args.slice(1).join(" ").trim();
  const error = targetError(message.member, target, config, message.client.user.id) || (!reason ? "Please provide a reason. Usage: ?warn @user [reason]" : null);
  if (error) {
    await sendPrivate(message.author, error);
    await message.delete().catch(() => {});
    return true;
  }

  await cleanupExpiredWarnings(message.guild.id);
  const issuedAt = new Date().toISOString();
  const warning = {
    id: warningId(await nextWarningNumber(message.guild.id)),
    guildId: message.guild.id,
    userId: target.id,
    staffId: message.author.id,
    reason,
    issuedAt,
    expiresAt: new Date(Date.parse(issuedAt) + WARNING_EXPIRATION_MS).toISOString(),
    punishment: "None",
  };
  await createWarning(warning);

  let activeWarnings = await getActiveWarnings(message.guild.id, target.id);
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

  activeWarnings = await getActiveWarnings(message.guild.id, target.id);
  count = activeWarnings.length;

  const confirmation = [
    "✅ **Warning issued**", "",
    "**User:** <@" + target.id + ">",
    "**Reason:** " + reason,
    "**Warnings:** " + count + "/2",
    "**Warning ID:** `" + warning.id + "`",
  ].join("\n");
  const privateSent = await sendPrivate(message.author, confirmation);
  await message.delete().catch(() => {});
  if (!privateSent) console.warn("Unable to DM warning confirmation to " + (message.author.tag || message.author.id));

  const logChannel = await message.guild.channels.fetch(config.warningLogChannelId).catch(() => null);
  if (logChannel?.isTextBased()) {
    await logChannel.send({ embeds: [warningLogEmbed(target.user, message.author, warning, count, punishment)] })
      .catch(error => console.error("Warning log error:", error));
  }

  await sendPrivate(target.user, {
    embeds: [new EmbedBuilder()
      .setColor(0xA435FF)
      .setTitle("⚠️ You have received a warning")
      .setDescription("Please make sure to follow the server rules.")
      .addFields(
        { name: "Warning ID", value: "`" + warning.id + "`", inline: true },
        { name: "Reason", value: reason, inline: false },
        { name: "Issued by", value: "<@" + message.author.id + ">", inline: true },
        { name: "Warnings", value: count + "/2", inline: true },
        { name: "Punishment", value: punishment, inline: true },
        { name: "Expires", value: formatDate(warning.expiresAt), inline: false },
      )
      .setTimestamp(new Date(warning.issuedAt))]
  });

  if (count > 4) {
    const alertChannel = await message.guild.channels.fetch(config.warningAlertChannelId).catch(() => null);
    if (alertChannel?.isTextBased()) {
      const history = activeWarnings
        .sort((a, b) => Date.parse(a.issuedAt) - Date.parse(b.issuedAt))
        .map((item, index) => "**Warning " + (index + 1) + ":** " + item.reason)
        .join("\n");
      await alertChannel.send({
        content: "<@&" + config.highStaffRoleId + ">",
        embeds: [new EmbedBuilder()
          .setColor(0xA435FF)
          .setTitle("⚠️ High Warning Count")
          .setDescription("<@" + target.id + "> currently has **" + count + " active warnings**.\n\n" + history)]
      }).catch(error => console.error("High warning alert error:", error));
    }
  }
  return true;
}

async function handleUnwarnCommand(message, args) {
  if (!message.guild || message.author.bot) return false;
  const config = await getGuild(message.guild.id);
  if (!config?.warningStaffRoleId || !config.warningLogChannelId || !config.warningAlertChannelId || !config.highStaffRoleId) {
    await sendPrivate(message.author, "The warning system has not been configured yet. Ask an administrator to run /setupwarns.");
    await message.delete().catch(() => {});
    return true;
  }
  if (!isHighStaff(message.member, config)) {
    await sendPrivate(message.author, "You do not have permission to use ?unwarn. Only members with the configured High Staff Role can use it.");
    await message.delete().catch(() => {});
    return true;
  }

  const target = message.mentions.members.first();
  const warningIdArg = args.find(arg => /^WARN-\d+$/i.test(arg || ""));
  const id = warningIdArg ? warningIdArg.toUpperCase() : null;
  if (!target || !id) {
    await sendPrivate(message.author, "Usage: ?unwarn @user [Warning ID]");
    await message.delete().catch(() => {});
    return true;
  }

  await cleanupExpiredWarnings(message.guild.id);
  const warning = await getWarningById(message.guild.id, id);
  if (!warning || warning.userId !== target.id) {
    await sendPrivate(message.author, "The warning could not be found for that user. Make sure the Warning ID belongs to the specified user and is still active.");
    await message.delete().catch(() => {});
    return true;
  }

  const removedAt = new Date().toISOString();
  await removeWarning(message.guild.id, warning.id, {
    removed: true, removedBy: message.author.id, removedAt,
  });
  const remaining = (await getActiveWarnings(message.guild.id, target.id)).length;
  await message.delete().catch(() => {});

  await sendPrivate(message.author, [
    "✅ **Warning removed**", "",
    "**User:** <@" + target.id + ">",
    "**Warning ID:** " + warning.id,
    "**Reason:** " + warning.reason,
    "**Warnings:** " + remaining + "/2",
  ].join("\n"));

  const logChannel = await message.guild.channels.fetch(config.warningLogChannelId).catch(() => null);
  if (logChannel?.isTextBased()) {
    await logChannel.send({
      embeds: [new EmbedBuilder()
        .setColor(0xA435FF)
        .setTitle("🗑️ Warning Removed")
        .addFields(
          { name: "User", value: "<@" + target.id + ">", inline: false },
          { name: "Warning ID", value: "`" + warning.id + "`", inline: true },
          { name: "Original Reason", value: warning.reason, inline: false },
          { name: "Removed by", value: "<@" + message.author.id + ">", inline: true },
          { name: "Remaining Warnings", value: remaining + "/2", inline: true },
          { name: "Date", value: formatDate(removedAt), inline: false },
        )
        .setTimestamp(new Date(removedAt))]
    }).catch(error => console.error("Warning removal log error:", error));
  }
  return true;
}

async function handleWarningMessage(message) {
  if (!message || message.author?.bot || !message.guild || !message.content) return false;
  const trimmed = message.content.trim();
  if (!trimmed.startsWith("?")) return false;
  const parts = trimmed.split(/\s+/);
  const command = parts.shift().toLowerCase();
  if (command === "?warn") return handleWarnCommand(message, parts);
  if (command === "?unwarn") return handleUnwarnCommand(message, parts);
  return false;
}

function warningSetupCommand() {
  return new SlashCommandBuilder()
    .setName("setupwarns")
    .setDescription("Configure the Discord warning system")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addChannelOption(option => option
      .setName("warning_log_channel")
      .setDescription("Channel where every warning is logged")
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(true))
    .addChannelOption(option => option
      .setName("warning_alert_channel")
      .setDescription("Channel for high warning count alerts")
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(true))
    .addRoleOption(option => option
      .setName("staff_role")
      .setDescription("Role allowed to use ?warn")
      .setRequired(true))
    .addRoleOption(option => option
      .setName("high_staff_role")
      .setDescription("Role allowed to use ?unwarn and receive alerts")
      .setRequired(true));
}

async function handleWarningSetup(interaction) {
  if (!interaction.isChatInputCommand() || interaction.commandName !== "setupwarns") return false;
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({ content: "Only server administrators can use /setupwarns.", ephemeral: true });
    return true;
  }
  const current = await getGuild(interaction.guildId) || {};
  const config = {
    ...current,
    warningLogChannelId: interaction.options.getChannel("warning_log_channel", true).id,
    warningAlertChannelId: interaction.options.getChannel("warning_alert_channel", true).id,
    warningStaffRoleId: interaction.options.getRole("staff_role", true).id,
    highStaffRoleId: interaction.options.getRole("high_staff_role", true).id,
  };
  await setGuild(interaction.guildId, config);
  await cleanupExpiredWarnings(interaction.guildId);
  await interaction.reply({
    content: [
      "✅ **Warning system configured**",
      "**Warning Log:** <#" + config.warningLogChannelId + ">",
      "**Warning Alerts:** <#" + config.warningAlertChannelId + ">",
      "**Staff Role:** <@&" + config.warningStaffRoleId + ">",
      "**High Staff Role:** <@&" + config.highStaffRoleId + ">",
    ].join("\n"),
    ephemeral: true,
  });
  return true;
}

module.exports = {
  WARNING_EXPIRATION_MS,
  cleanupExpiredWarnings,
  cleanupAllExpiredWarnings,
  handleWarningMessage,
  warningSetupCommand,
  handleWarningSetup,
};
