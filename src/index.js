'use strict';
require('dotenv').config();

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
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
} = require('discord.js');
const {
  getGuild,
  setGuild,
  getOpenTicket,
  nextTicketNumber,
  saveTicket,
  getTicket,
  closeTicket,
} = require('./store');
const {
  getApplications, applicationPanel,
  handleApplicationInteraction, handleApplicationMessage,
} = require('./applications');
const { findMatchingPhrase, joinFreeTextAnswers, memberHasRole } = require('./blacklist');
const cooldowns = require('./cooldowns');
const { getTicketPanel, buildPanelPayload, answersFromSubmission, buildTicketModal, recordPanelMessage } = require('./ticketPanels');
const analytics = require('../dashboard/lib/analytics');
const ticketSource = require('../dashboard/lib/ticketSource');
const { migrateActivityData } = require('../dashboard/lib/activity');
const { archiveTranscript } = require('./transcriptArchive');
const setupDevRole = require('./setupDevRole');
const discordManagement = require('./discordManagement');
const { createTranscript, buildTranscriptUserList, buildDiscordUserFields } = require('./transcript');
const afk = require('./afk');

if (!process.env.DISCORD_TOKEN) {
  throw new Error('DISCORD_TOKEN is required. Copy .env.example to .env first.');
}

const commands = [
  new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Manage the Tiger Market ticket system')
    .setDefaultMemberPermissions(null)
    .addSubcommand(sub => sub.setName('panel').setDescription('Post another ticket panel'))
    .addSubcommand(sub => sub.setName('transcript').setDescription('Download an HTML transcript of this ticket')),

  new SlashCommandBuilder()
    .setName('application')
    .setDescription('Manage Tiger Market applications')
    .setDefaultMemberPermissions(null)
    .addSubcommand(sub => sub.setName('panel').setDescription('Post the application panel'))
    .addSubcommand(sub => sub.setName('list').setDescription('List configured application types')),

  new SlashCommandBuilder()
    .setName('setupdevrole')
    .setDescription('Configure the Developer Role that controls dashboard management access'),

  new SlashCommandBuilder()
    .setName('afk')
    .setDescription('Mark yourself as away from keyboard')
    .addStringOption(option => option.setName('reason').setDescription('Optional reason shown when someone mentions you').setRequired(false)),

  new SlashCommandBuilder().setName('close').setDescription('Close the current ticket'),
  new SlashCommandBuilder()
    .setName('closerequest')
    .setDescription('Request that the current ticket be closed')
    .addStringOption(option => option.setName('reason').setDescription('Optional reason for closing the ticket').setRequired(false)),
  new SlashCommandBuilder().setName('add').setDescription('Give a member access to the current ticket')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addUserOption(option => option.setName('member').setDescription('Member to add').setRequired(true)),
  new SlashCommandBuilder().setName('remove').setDescription('Remove a member from the current ticket')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addUserOption(option => option.setName('member').setDescription('Member to remove').setRequired(true)),

].map(command => command.toJSON());

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
});

/** Build the ticket panel message payload from the saved (or lazily-migrated) panel config. */
async function panel(guildId, config = {}) {
  const saved = await getTicketPanel(guildId, config.ticketPanelDescription);
  return buildPanelPayload(saved);
}

/** Look up a ticket type in the saved panel config; falls back to legacy ids for old tickets. */
async function ticketType(guildId, config, topic) {
  const saved = await getTicketPanel(guildId, config?.ticketPanelDescription);
  return saved.types.find(t => t.id === topic) || null;
}
function isStaff(member, config) { return member.permissions.has(PermissionFlagsBits.ManageChannels) || member.roles.cache.has(config.staffRoleId); }
function isHighStaff(member, config, selectedRoleId = null) {
  const configured = Array.isArray(config?.highStaffRoleIds) && config.highStaffRoleIds.length
    ? config.highStaffRoleIds
    : (config?.highStaffRoleId ? [config.highStaffRoleId] : []);
  const roleIds = selectedRoleId ? [...configured, selectedRoleId] : configured;
  return roleIds.some(roleId => member?.roles?.cache?.has(roleId));
}
/**
 * True when the interaction's author currently holds the configured Developer Role or any
 * Management Role, re-checked against Discord for this interaction. Used as an additional
 * authorization path for management actions; existing staff/high-staff checks still apply.
 */
async function hasManagementRole(interaction) {
  return discordManagement.isManagement(interaction);
}
async function requireTicket(interaction, config, allowOwner = true) {
  if (!config) { await interaction.reply({ content: 'The ticket system has not been configured yet.', ephemeral: true }); return null; }
  const ticket = await getTicket(interaction.channelId);
  if (!ticket || ticket.status !== 'open') { await interaction.reply({ content: 'This command can only be used in an open ticket.', ephemeral: true }); return null; }
  if (!isStaff(interaction.member, config) && (!allowOwner || ticket.ownerId !== interaction.user.id)) {
    await interaction.reply({ content: 'You do not have permission to do that here.', ephemeral: true }); return null;
  }
  return ticket;
}

const closeRequestLocks = new Set();
const ticketCreationLocks = new Set();

function closeRequestMessage(ticket, reason) {
  const embed = new EmbedBuilder()
    .setColor(0xF06D0F)
    .setTitle('Close Request')
    .setDescription([
      `<@${ticket.closeRequest.requesterId}> has requested to close this ticket.`,
      'Please accept or deny using the buttons below.',
    ].join('\n\n'));

  if (reason) embed.addFields({ name: 'Reason', value: reason, inline: false });

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket:close-request:accept').setLabel('Accept & Close').setStyle(ButtonStyle.Success).setEmoji('✅'),
      new ButtonBuilder().setCustomId('ticket:close-request:deny').setLabel('Deny & Keep Open').setStyle(ButtonStyle.Danger).setEmoji('❌'),
    )],
  };
}

async function closeTicketChannel(channel, config, closedBy) {
  const closedByMember = channel.guild.members.cache.get(closedBy) || await channel.guild.members.fetch(closedBy).catch(() => null);
  const closedByName = closedByMember?.user?.username || null;
  const ticket = await closeTicket(channel.id, closedBy, closedByName); if (!ticket) return null;
  const panelType = (await ticketType(channel.guild.id, config, ticket.type)) || { label: ticket.type, panelName: 'Support Panel' };
  let transcriptError = null, transcriptData = null;
  try { transcriptData = await createTranscript(channel, ticket, closedBy, panelType.panelName); } catch (error) { transcriptError = error; console.error('[tickets] transcript generation failed:', error); }
  // Archive a local copy so the dashboard can offer downloads even after the archive channel message expires.
  if (transcriptData) {
    try {
      const archived = archiveTranscript(`transcript-closed-${String(ticket.number).padStart(4, "0")}-${channel.id}.html`, transcriptData.html);
      try { await analytics.recordTranscriptGenerated(ticket, archived.file, closedBy, closedByName); } catch (e) { console.error('[analytics] transcript log failed:', e); }
    } catch (error) {
      transcriptError = error;
      console.error('[tickets] transcript archive failed:', error);
      try { await analytics.recordTranscriptFailed(ticket, error); } catch (e) { console.error('[analytics] transcript-fail log failed:', e); }
    }
  } else if (transcriptError) {
    try { await analytics.recordTranscriptFailed(ticket, transcriptError); } catch (e) { console.error('[analytics] transcript-fail log failed:', e); }
  }
  const transcriptFile = transcriptData ? new AttachmentBuilder(Buffer.from(transcriptData.html, 'utf8'), { name: transcriptData.fileName }) : null;
  if (config.transcriptChannelId && transcriptFile) {
    const logChannel = await channel.guild.channels.fetch(config.transcriptChannelId).catch(() => null);
    if (logChannel?.isTextBased()) {
      const uploaded = await logChannel.send({ files: [transcriptFile] }), attachment = uploaded.attachments.first();
      const ticketName = `closed-${String(ticket.number).padStart(4, "0")}`, owner = `<@${ticket.ownerId}>`;
      const userFields = buildDiscordUserFields(buildTranscriptUserList(transcriptData.messages, ticket, channel.guild));
      const directButton = attachment?.url ? new ActionRowBuilder().addComponents(new ButtonBuilder().setLabel('Direct Link').setStyle(ButtonStyle.Link).setURL(attachment.url).setEmoji('📎')) : null;
      const logMessage = await logChannel.send({ embeds: [new EmbedBuilder().setColor(0xF06D0F).setAuthor({ name: channel.guild.members.me?.user?.tag || 'Tiger Market Ticket System', iconURL: channel.guild.members.me?.user?.displayAvatarURL({ extension: 'png' }) }).setTitle('Ticket Closed').addFields(
        { name: 'Ticket Owner', value: owner, inline: false }, { name: 'Ticket Name', value: ticketName, inline: false }, { name: 'Panel Name', value: panelType.panelName, inline: false }, { name: 'Direct Transcript', value: 'Use Button', inline: false }, ...userFields,
      ).setTimestamp().setFooter({ text: `${panelType.label} • ${ticketName}` })], components: directButton ? [directButton] : [] });
      if (attachment && !directButton) await logMessage.edit({ components: [] }).catch(() => {});
    }
  }
  try { await analytics.recordTicketClosed(ticket, closedBy, closedByName); } catch (error) { console.error('[analytics] recordTicketClosed failed:', error); }
  await channel.send({ content: 'This ticket has been closed. The channel will be deleted in 10 seconds.' }).catch(() => {});
  setTimeout(() => channel.delete('Ticket closed').catch(() => {}), 10_000); return ticket;
}

/** One-time boot migration: the Discord Control Panel is retired — its settings now live on the
 *  web Dashboard. Best-effort: edits the legacy posted panel message to an inert notice and
 *  scrubs the stored controlPanel* keys. Never blocks boot. */
/** One-time boot migration: the ticket FAQ (and its Bug Report Guidelines gate) is retired.
 *  Strips the legacy faqs / bugReportGuidelines keys from every guild config — mirrors
 *  retireLegacyControlPanel. Idempotent; never blocks boot; deletes no other data. */
async function retireFaqConfig(readyClient) {
  for (const guild of readyClient.guilds.cache.values()) {
    try {
      const config = await getGuild(guild.id);
      if (!config) continue;
      const hadFaqs = typeof config.faqs !== 'undefined';
      const hadGuidelines = typeof config.bugReportGuidelines !== 'undefined';
      if (!hadFaqs && !hadGuidelines) continue;
      const next = { ...config };
      delete next.faqs;
      delete next.bugReportGuidelines;
      await setGuild(guild.id, next);
      console.log(`[faqs] removed legacy FAQ settings from guild ${guild.id}`);
    } catch (error) {
      console.error(`[faqs] retire migration failed for guild ${guild.id}:`, error);
    }
  }
}

async function retireLegacyControlPanel(readyClient) {
  for (const guild of readyClient.guilds.cache.values()) {
    try {
      const config = await getGuild(guild.id);
      if (!config) continue;
      const hasPanelKeys = Boolean(config.controlPanel || config.controlPanelChannelId || config.controlPanelMessageId);
      if (!hasPanelKeys) continue;
      if (config.controlPanelChannelId && config.controlPanelMessageId) {
        try {
          const channel = await guild.channels.fetch(config.controlPanelChannelId).catch(() => null);
          const message = channel && channel.isTextBased() ? await channel.messages.fetch(config.controlPanelMessageId).catch(() => null) : null;
          if (message) {
            await message.edit({
              content: '🗄️ **The Tiger Market Control Panel has moved to the web Dashboard.** Applications and ticket settings are managed there now — this message is inert and can be deleted.',
              embeds: [], components: [],
            }).catch(() => {});
          }
        } catch (error) { console.error('[controlPanel] legacy message cleanup failed:', error); }
      }
      delete config.controlPanel;
      delete config.controlPanelChannelId;
      delete config.controlPanelMessageId;
      await setGuild(guild.id, config);
      console.log(`[controlPanel] retired legacy Control Panel for guild ${guild.id}`);
    } catch (error) {
      console.error(`[controlPanel] retire migration failed for guild ${guild.id}:`, error);
    }
  }
}

client.once(Events.ClientReady, async readyClient => {
  // Analytics data migrations (idempotent, additive — never deletes ticket data).
  try {
    await ticketSource.migrateTicketAnalytics();
    migrateActivityData();
    console.log('[migration] ticket analytics data OK');
  } catch (error) {
    console.error('[migration] analytics migration failed (bot continues):', error);
  }
  try {
    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
    const route = process.env.GUILD_ID
      ? Routes.applicationGuildCommands(readyClient.user.id, process.env.GUILD_ID)
      : Routes.applicationCommands(readyClient.user.id);
    // Replace the command set on every startup so Discord always has the current definitions.
    await rest.put(route, { body: commands });
    console.log(`[commands] registered ${commands.length} slash commands ${process.env.GUILD_ID ? `in guild ${process.env.GUILD_ID}` : 'globally'}`);
  } catch (error) {
    console.error('[commands] failed to register slash commands (bot and dashboard continue):', error);
  }
  try { await retireLegacyControlPanel(readyClient); } catch (error) { console.error('[controlPanel] retire migration failed:', error); }
  try { await retireFaqConfig(readyClient); } catch (error) { console.error('[faqs] retire migration failed:', error); }
  console.log(`[bot] signed in as ${readyClient.user.tag}`);
  try { require('../dashboard/lib/weeklyReports').start(client); } catch (error) { console.error('[weekly-reports] scheduler failed to start:', error.message); }
  // Local analytics website (127.0.0.1 only). Never let dashboard failure affect the bot.
  try {
    const { startDashboard } = require('../dashboard/server');
    // DASHBOARD_PORT wins; otherwise fall back to SERVER_PORT (Pterodactyl/shared hosting) then 3000.
    const fromServerPort = !process.env.DASHBOARD_PORT && process.env.SERVER_PORT ? String(process.env.SERVER_PORT).trim() : null;
    const rawPort = process.env.DASHBOARD_PORT || fromServerPort || '3000';
    const parsed = Number.parseInt(rawPort, 10);
    const port = Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : 3000;
    if (fromServerPort) console.log(`[dashboard] DASHBOARD_PORT not set — using SERVER_PORT=${port} provided by the hosting panel`);
    const result = await startDashboard({ client, port });
    // Prime the Discord channel/role/category lists once, in the background — the dashboard
    // serves them from memory instantly and only rebuilds on an explicit Reload click.
    try {
      const { warmOptionsCache } = require('../dashboard/lib/discordOptions');
      warmOptionsCache(client).catch(() => {});
    } catch (error) { console.error('[discordOptions] warm scheduling failed:', error); }
    if (result.started) {
      console.log(`[dashboard] analytics website on http://127.0.0.1:${result.port} (localhost only)`);
    } else {
      console.error(`[dashboard] analytics website NOT started: ${result.error}`);
      console.error('[dashboard] the bot keeps running. Set DASHBOARD_PORT in .env to a free port and restart to re-enable the website.');
    }
  } catch (error) {
    console.error('[dashboard] analytics website failed to start (the bot keeps running):', error);
  }
});

client.on(Events.MessageCreate, async message => {
  try {
    await handleApplicationMessage(message);
  } catch (error) {
    console.error('Message handling error:', error);
  }
  try {
    await afk.handleMessage(message);
  } catch (error) {
    console.error('[afk] message handling failed:', error.message);
  }
  // Start independently so a slow Discord response cannot hold up ticket analytics.
  const response = require('./autoresponder').handle(message).catch(error => { console.error('[autoresponder] failed closed:', error.message); });
  // Analytics (additive): count messages in open ticket channels, record first staff response.
  try {
    if (message.guildId && message.channelId && !message.author?.bot) {
      const ticket = await getTicket(message.channelId);
      if (ticket && ticket.status === 'open') {
        const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
        await analytics.recordTicketMessage(ticket, message, member);
      }
    }
  } catch (error) {
    console.error('Ticket analytics message error:', error);
  }
  await response;
});

client.on(Events.GuildMemberRemove, async member => {
  try {
    await afk.handleMemberRemove(member);
  } catch (error) {
    console.error('[afk] member cleanup failed:', error.message);
  }
});

client.on(Events.InteractionCreate, async interaction => {
  try {
    // /setupdevrole and its role-select/confirm buttons authorize themselves on every interaction.
    if (await setupDevRole.handle(interaction)) return;
    const applicationHandled = await handleApplicationInteraction(interaction); if (applicationHandled) return;

    if (interaction.isStringSelectMenu() && interaction.customId === 'ticket:create') {
      const config = await getGuild(interaction.guildId); if (!config) return interaction.reply({ content: 'The ticket system has not been configured yet.', ephemeral: true });
      if (config.ticketBlacklistRoleId && memberHasRole(interaction.member, config.ticketBlacklistRoleId)) {
        const msg = 'You are blacklisted from opening a ticket.';
        const dm = await interaction.user.send(msg).catch(() => null);
        return interaction.reply({ content: dm ? "I've sent you a DM." : msg, ephemeral: true });
      }
      const existing = await getOpenTicket(interaction.guildId, interaction.user.id); if (existing) return interaction.reply({ content: `You already have an open ticket: <#${existing.channelId}>.`, ephemeral: true });
      const topic = interaction.values[0];
      const panel = await getTicketPanel(interaction.guildId, config?.ticketPanelDescription);
      const type = panel ? (panel.types || []).find(t => t.id === topic && t.enabled !== false) : null;
      if (!type) return interaction.reply({ content: 'That ticket type is unavailable.', ephemeral: true });
      const cooldown = await cooldowns.check(interaction.guildId, interaction.user.id, topic, interaction.member);
      if (cooldown) return interaction.reply({ content: cooldowns.message(cooldown), ephemeral: true });
      return interaction.showModal(buildTicketModal(panel, type, interaction.message ? interaction.message.id : undefined));
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('ticket:form:')) {
      const [, , topic, panelMessageId] = interaction.customId.split(':'), config = await getGuild(interaction.guildId);
      const type = config ? await ticketType(interaction.guildId, config, topic) : null;
      if (!type || !config) return interaction.reply({ content: 'The ticket system has not been configured yet.', ephemeral: true });
      if (config.ticketBlacklistRoleId && memberHasRole(interaction.member, config.ticketBlacklistRoleId)) {
        const msg = 'You are blacklisted from opening a ticket.';
        const dm = await interaction.user.send(msg).catch(() => null);
        return interaction.reply({ content: dm ? "I've sent you a DM." : msg, ephemeral: true });
      }
      const reasonText = joinFreeTextAnswers(type, q => { try { return interaction.fields.getTextInputValue(q.id) || ''; } catch { return ''; } });
      const matchedPhrase = findMatchingPhrase(reasonText, config.blacklistPhrases);
      if (matchedPhrase) {
        const msg = "You can't open a ticket for that reason.";
        const dm = await interaction.user.send(msg).catch(() => null);
        return interaction.reply({ content: dm ? "I've sent you a DM." : msg, ephemeral: true });
      }
      const lockKey = interaction.guildId + ':' + interaction.user.id;
      if (ticketCreationLocks.has(lockKey)) return interaction.reply({ content: 'Your ticket is already being created. Please wait a moment.', ephemeral: true });
      ticketCreationLocks.add(lockKey);
      try {
        await interaction.deferReply({ ephemeral: true });
        const existing = await getOpenTicket(interaction.guildId, interaction.user.id);
        if (existing) return interaction.editReply({ content: `You already have an open ticket: <#${existing.channelId}>.` });
        const cooldown = await cooldowns.check(interaction.guildId, interaction.user.id, topic, interaction.member);
        if (cooldown) return interaction.editReply({ content: cooldowns.message(cooldown) });
        const number = await nextTicketNumber(interaction.guildId, topic), answers = answersFromSubmission(interaction, type);
        const channel = await interaction.guild.channels.create({ name: `${topic}-${interaction.user.username}`.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 90), type: ChannelType.GuildText, parent: type.categoryId || config.categoryIds?.[topic] || config.categoryId, topic: `Ticket ${number} - ${type.label} | owner:${interaction.user.id} | type:${topic}`, permissionOverwrites: [
          { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
          ...(config.staffRoleId ? [{ id: config.staffRoleId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }] : []),
        ] });
        const createdAt = new Date().toISOString();
        const ownerAvatar = (() => { try { return interaction.user.displayAvatarURL({ extension: 'png', size: 128 }); } catch { return null; } })();
        const ticket = await saveTicket({ channelId: channel.id, guildId: interaction.guildId, ownerId: interaction.user.id, ownerName: interaction.user.username, ownerAvatar, number, type: topic, panelName: type.panelName, status: 'open', createdAt, lastActiveAt: createdAt, reasonText: reasonText || null });
        try { await analytics.recordTicketOpened(ticket, interaction.user); } catch (error) { console.error('[analytics] recordTicketOpened failed:', error); }
        if (panelMessageId && interaction.channel?.isTextBased()) { const panelMessage = await interaction.channel.messages.fetch(panelMessageId).catch(() => null); if (panelMessage) { await panelMessage.edit(await panel(interaction.guildId, config)).catch(() => {}); await recordPanelMessage(interaction.guildId, interaction.channel.id, panelMessageId).catch(() => {}); } }
        const openingMessage = await channel.send({ content: `<@${interaction.user.id}> ${config.staffRoleId ? `<@&${config.staffRoleId}>` : ""}`, embeds: [
          new EmbedBuilder().setColor(0xF06D0F).setTitle(`Ticket ${number} - ${type.label}`).setDescription(`Thanks for opening a **${type.label}** ticket. A staff member will be with you as soon as possible.`),
          new EmbedBuilder().setColor(0xF06D0F).setTitle('Submitted ticket details').addFields(answers).setFooter({ text: 'Pinned for staff.' }),
        ], components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket:close').setLabel('Close ticket').setStyle(ButtonStyle.Danger).setEmoji('🔒'))] });
        await openingMessage.pin().catch(() => {});
        return interaction.editReply({ content: `Your ticket is ready: ${channel}` });
      } finally {
        ticketCreationLocks.delete(lockKey);
      }
    }

    if (interaction.isButton() && interaction.customId === 'ticket:close') {
      const config = await getGuild(interaction.guildId), ticket = await requireTicket(interaction, config, true); if (!ticket) return;
      return interaction.reply({ content: 'Close this ticket? This will save an HTML transcript when a transcript channel is configured.', ephemeral: true, components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('ticket:confirm-close').setLabel('Confirm close').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('ticket:cancel-close').setLabel('Keep open').setStyle(ButtonStyle.Secondary),
      )] });
    }
    if (interaction.isButton() && interaction.customId === 'ticket:cancel-close') {
      const config = await getGuild(interaction.guildId);
      const ticket = await requireTicket(interaction, config, true);
      if (!ticket) return;
      // Cancelling the confirmation must not mutate ticket state or undo a close
      // request; the confirmation has not closed the ticket in the first place.
      return interaction.update({ content: 'Ticket left open.', components: [] });
    }
    if (interaction.isButton() && interaction.customId === 'ticket:confirm-close') {
      const config = await getGuild(interaction.guildId), ticket = await requireTicket(interaction, config, true); if (!ticket) return;
      await interaction.update({ content: 'Closing ticket…', components: [] }); return closeTicketChannel(interaction.channel, config, interaction.user.id);
    }

    if (interaction.isButton() && (interaction.customId === 'ticket:close-request:accept' || interaction.customId === 'ticket:close-request:deny')) {
      await interaction.deferReply({ ephemeral: true });
      const config = await getGuild(interaction.guildId);
      const ticket = await requireTicket(interaction, config, false);
      if (!ticket) return;
      if (!isStaff(interaction.member, config)) return interaction.editReply({ content: 'Only staff can manage close requests.' });
      if (!ticket.closeRequest) return interaction.editReply({ content: 'This close request is no longer active.' });

      if (interaction.customId === 'ticket:close-request:deny') {
        ticket.status = 'open';
        ticket.closeRequest = null;
        delete ticket.closedAt;
        await saveTicket(ticket);
        try { await analytics.recordCloseRequestDenied(ticket, interaction.user); } catch (error) { console.error('[analytics] deny log failed:', error); }
        await interaction.message.edit({ content: 'Close request denied. The ticket will remain open.', embeds: [], components: [] }).catch(() => {});
        return interaction.editReply({ content: 'Close request denied. The ticket will remain open.' });
      }

      ticket.closeRequest = null;
      await saveTicket(ticket);
      try { await analytics.recordCloseRequestAccepted(ticket, interaction.user); } catch (error) { console.error('[analytics] accept log failed:', error); }
      await interaction.message.edit({ content: 'Close request accepted. Closing ticket…', embeds: [], components: [] }).catch(() => {});
      await interaction.editReply({ content: 'Close request accepted. Closing ticket…' });
      return closeTicketChannel(interaction.channel, config, interaction.user.id);
    }

    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === 'afk') return afk.handleCommand(interaction);

    const standaloneCommands = ['close', 'closerequest', 'add', 'remove'];
    if (interaction.commandName !== 'ticket' && interaction.commandName !== 'application' && !standaloneCommands.includes(interaction.commandName)) return;

    if (interaction.commandName === 'application') {
      const subcommand = interaction.options.getSubcommand();
      const config = await getGuild(interaction.guildId);
      if (!config?.applicationReviewChannelId || !config.mediaApplicationReviewChannelId || !config.mediaApplicationRoleId)
        return interaction.reply({ content: 'Finish setup in the Tiger Market Dashboard first.', ephemeral: true });
      if (subcommand === 'panel') {
        if (!isHighStaff(interaction.member, config) && !(await hasManagementRole(interaction))) return interaction.reply({ content: 'Only members with the configured High Staff Role or a management role can post the application panel.', ephemeral: true });
        const panelChannel = await interaction.guild.channels.fetch(config.applicationPanelChannelId).catch(() => null);
        if (!panelChannel?.isTextBased()) return interaction.reply({ content: 'The configured application panel channel could not be found. Update it on the dashboard (Applications page).', ephemeral: true });
        const sentPanel = await panelChannel.send(applicationPanel(config));
        try {
          const fresh = (await getGuild(interaction.guildId)) || {};
          await setGuild(interaction.guildId, { ...fresh, applicationPanelMessageId: sentPanel?.id || null, applicationPanelPostedAt: new Date().toISOString() });
        } catch (error) { console.error('[applications] could not record posted panel:', error); }
        return interaction.reply({ content: `Application panel posted in ${panelChannel}.`, ephemeral: true });
      }
      return interaction.reply({ content: 'Configured applications: ' + Object.values(getApplications(config)).map(form => form.name).join(', '), ephemeral: true });
    }

    const subcommand = interaction.commandName === 'ticket' ? interaction.options.getSubcommand() : interaction.commandName;
    const config = await getGuild(interaction.guildId); if (!config) return interaction.reply({ content: 'Finish setup in the Tiger Market Dashboard first.', ephemeral: true });
    if (subcommand === 'panel') {
      if (!isHighStaff(interaction.member, config) && !(await hasManagementRole(interaction))) return interaction.reply({ content: 'Only members with the configured High Staff Role or a management role can post the ticket panel.', ephemeral: true });
      const panelChannel = await interaction.guild.channels.fetch(config.panelChannelId).catch(() => null);
      if (!panelChannel?.isTextBased()) return interaction.reply({ content: 'The configured ticket panel channel could not be found. Update it on the dashboard (Ticket Settings).', ephemeral: true });
      const sentPanel = await panelChannel.send(await panel(interaction.guildId, config));
      try { await recordPanelMessage(interaction.guildId, panelChannel.id, sentPanel?.id); } catch (error) { console.error('[ticketPanels] failed to record panel message:', error); }
      try { await analytics.recordPanelCreated(panelChannel, interaction.user); } catch (error) { console.error('[analytics] panel log failed:', error); }
      return interaction.reply({ content: `Ticket panel posted in ${panelChannel}.`, ephemeral: true });
    }

    if (subcommand === 'closerequest') {
      if (!interaction.inGuild()) return interaction.reply({ content: 'This command can only be used in a ticket channel.', ephemeral: true });
      if (!isStaff(interaction.member, config)) return interaction.reply({ content: 'Only staff can use /closerequest.', ephemeral: true });
      const ticket = await getTicket(interaction.channelId);
      if (!ticket || ticket.status !== 'open') return interaction.reply({ content: 'This command can only be used in an open ticket.', ephemeral: true });
      if (ticket.closeRequest) return interaction.reply({ content: 'There is already an active close request for this ticket.', ephemeral: true });
      if (closeRequestLocks.has(interaction.channelId)) return interaction.reply({ content: 'There is already an active close request for this ticket.', ephemeral: true });

      closeRequestLocks.add(interaction.channelId);
      await interaction.deferReply({ ephemeral: true });
      const reason = interaction.options.getString('reason')?.trim() || null;
      ticket.closeRequest = { requesterId: interaction.user.id, reason, messageId: null, createdAt: new Date().toISOString() };
      try {
        await saveTicket(ticket);
        try { await analytics.recordCloseRequestSubmitted(ticket, interaction.user, reason); } catch (error) { console.error('[analytics] close request log failed:', error); }
        const message = await interaction.channel.send({ content: `<@${ticket.ownerId}>`, ...closeRequestMessage(ticket, reason) });
        ticket.closeRequest.messageId = message.id;
        await saveTicket(ticket);
        return interaction.editReply({ content: 'Close request sent.' });
      } catch (error) {
        ticket.closeRequest = null;
        await saveTicket(ticket).catch(() => {});
        throw error;
      } finally {
        closeRequestLocks.delete(interaction.channelId);
      }
    }

    const ticket = await requireTicket(interaction, config, subcommand === 'close' || subcommand === 'transcript'); if (!ticket) return;
    if (subcommand === 'close') {
      await interaction.deferReply();
      const currentTicket = await getTicket(interaction.channelId);
      if (!currentTicket || currentTicket.status !== 'open') {
        return interaction.editReply({ content: 'This command can only be used in an open ticket.' });
      }
      await interaction.editReply({ content: 'Closing ticket…' });
      return closeTicketChannel(interaction.channel, config, interaction.user.id);
    }
    if (subcommand === 'transcript') {
      await interaction.deferReply({ ephemeral: true });
      const transcriptPanelType = (await ticketType(interaction.guildId, config, ticket.type)) || { panelName: 'Support Panel' };
      const transcriptData = await createTranscript(interaction.channel, ticket, interaction.user.id, transcriptPanelType.panelName);
      try {
        const archived = archiveTranscript(`transcript-manual-${String(ticket.number).padStart(4, "0")}-${interaction.channelId}.html`, transcriptData.html);
        try { await analytics.recordTranscriptGenerated(ticket, archived.file, interaction.user.id, interaction.user.username); } catch (error) { console.error('[analytics] transcript log failed:', error); }
      } catch (error) { console.error('[tickets] manual transcript archive failed:', error); }
      return interaction.editReply({ files: [new AttachmentBuilder(Buffer.from(transcriptData.html, 'utf8'), { name: transcriptData.fileName })] });
    }
    const member = interaction.options.getMember('member'); if (!member || member.user.bot) return interaction.reply({ content: 'Choose a human server member.', ephemeral: true });
    const targetRole = (await analytics.isStaffMember(member, interaction.guildId)) ? 'staff' : 'member';
    if (subcommand === 'add') { await interaction.channel.permissionOverwrites.edit(member.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }); try { await analytics.recordMemberDelta(ticket, interaction.user, member.user, targetRole, 'added'); } catch (error) { console.error('[analytics] add log failed:', error); } return interaction.reply({ content: `Added ${member} to this ticket.` }); }
    if (subcommand === 'remove') { if (member.id === ticket.ownerId) return interaction.reply({ content: 'The ticket owner cannot be removed.', ephemeral: true }); await interaction.channel.permissionOverwrites.delete(member.id); try { await analytics.recordMemberDelta(ticket, interaction.user, member.user, targetRole, 'removed'); } catch (error) { console.error('[analytics] remove log failed:', error); } return interaction.reply({ content: `Removed ${member} from this ticket.` }); }
  } catch (error) {
    console.error(error);
    const payload = { content: 'Something went wrong. Check the bot console and its channel permissions.', ephemeral: true };
    if (interaction.deferred) await interaction.editReply(payload).catch(() => {}); else if (!interaction.replied) await interaction.reply(payload).catch(() => {});
  }
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[bot] ${signal} received — shutting down…`);
  try {
    require('../dashboard/lib/weeklyReports').stop();
  } catch (error) {
    console.warn('[bot] weekly report scheduler did not stop cleanly:', error.message);
  }
  try {
    const { stopDashboard } = require('../dashboard/server');
    await stopDashboard();
    console.log('[dashboard] analytics website stopped.');
  } catch (error) {
    console.error('Error stopping analytics website:', error);
  }
  try { client.destroy(); } catch (error) { console.error('Error destroying client:', error); }
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', error => { console.error('Unhandled rejection:', error); });
process.on('uncaughtException', error => { console.error('Uncaught exception:', error); shutdown('uncaughtException').catch(() => process.exit(1)); });

client.login(process.env.DISCORD_TOKEN).catch(error => {
  console.error('Discord login failed:', error?.message || error);
  if (/disallowed intents/i.test(String(error?.message || ''))) {
    console.error('Enable the Message Content Intent in the Discord Developer Portal (Bot → Privileged Gateway Intents).');
  }
  process.exit(1);
});