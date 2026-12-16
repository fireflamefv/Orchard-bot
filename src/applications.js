'use strict';
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  ModalBuilder, PermissionFlagsBits, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const {
  getGuild, saveApplication, getApplication, updateApplication,
  getOpenApplicationsByUser, getPendingApplications,
} = require('./store');
const { memberHasRole } = require('./blacklist');
const discordManagement = require('./discordManagement');
const analytics = require('../dashboard/lib/analytics');
const applicationPanels = require('./applicationPanels');

/** Applications are closed to blacklisted members. The reply text is deliberately identical everywhere. */
const APPLICATION_BLACKLIST_MESSAGE = 'You are blacklisted from submitting an application.';

/** DM the applicant; when the DM fails, the private interaction reply carries the same message instead. */
async function notifyApplicationBlacklisted(interaction, user) {
  const dm = user && typeof user.send === 'function' ? await user.send(APPLICATION_BLACKLIST_MESSAGE).catch(() => null) : null;
  return Boolean(dm);
}

/** True when the given user holds the guild's configured application blacklist role. Never throws. */
async function isApplicationBlacklisted(client, guildId, userId, cachedMember) {
  try {
    const config = await getGuild(guildId);
    const roleId = config && typeof config.applicationBlacklistRoleId === 'string' ? config.applicationBlacklistRoleId.trim() : '';
    if (!roleId) return false;
    if (cachedMember) return memberHasRole(cachedMember, roleId);
    const guild = client?.guilds?.cache?.get(guildId) || (client?.guilds && typeof client.guilds.fetch === 'function' ? await client.guilds.fetch(guildId).catch(() => null) : null);
    if (!guild || typeof guild.members?.fetch !== 'function') return false;
    const member = await guild.members.fetch(userId).catch(() => null);
    return member ? memberHasRole(member, roleId) : false;
  } catch (error) {
    console.error('Application blacklist check failed:', error);
    return false; // never block on an error — fail open, same as other optional checks
  }
}

const APPLICATION_TIMEOUT_MS = 3 * 60 * 60 * 1000;
const applicationTimeouts = new Map();
let timeoutRecoveryStarted = false;

const DEFAULT_APPLICATIONS = {
  staff: {
    name: 'Support Staff Application', description: 'Apply to join the Tiger Market staff team.', emoji: '🛡️',
    questions: [
      { id: 'q1', label: 'How old are you? Do not lie.', type: 'choice', options: [{ label: '10-12', value: '10-12' }, { label: '13-14', value: '13-14' }, { label: '15-16', value: '15-16' }, { label: '17-18', value: '17-18' }, { label: '19+', value: '19+' }] },
      { id: 'q2', label: 'Do you, at the time of applying, have a functioning microphone?', type: 'choice', options: ['Yes', 'No'] },
      { id: 'q3', label: 'Will you be able to speak using that microphone to verify your age?', type: 'choice', options: ['Yes', 'No'] },
      { id: 'q4', label: 'How much experience do you have with Tiger Market Client?', type: 'text', placeholder: 'Describe your experience with Tiger Market Client.' },
      { id: 'q5', label: 'Are you doing or have you done anything for us before (e.g. Media, Tester, Tiger Market+)?', type: 'text', placeholder: 'Tell us what you have done for Tiger Market.' },
      { id: 'q6', label: 'Why should we make you support staff?', type: 'text', placeholder: 'Explain why you should be support staff.' },
      { id: 'q7', label: 'What skills would you say make you a good support staff?', type: 'text', placeholder: 'Tell us about your relevant skills.' },
      { id: 'q8', label: 'What is your greatest strength?', type: 'text', placeholder: 'Describe your greatest strength.' },
      { id: 'q9', label: 'What is your greatest weakness?', type: 'text', placeholder: 'Describe your greatest weakness.' },
      { id: 'q10', label: 'Can you promise to be active and handle all tickets professionally and with composure?', type: 'choice', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
      { id: 'q11', label: 'Did you use AI? AI is strictly prohibited and will result in an blacklist from all Tiger Market products.', type: 'choice', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
      { id: 'q12', label: 'Did you lie in this application?', type: 'choice', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
      { id: 'q13', label: 'Would you also like to be a chat moderator?', type: 'choice', options: [{ label: 'Yes', value: 'yes' }, { label: 'No', value: 'no' }] },
    ],
  },
  media: {
    name: 'Media Rank Application', description: 'Apply for the Tiger Market Media rank.', emoji: '📹',
    questions: [
      { id: 'q1', label: 'What is your channel link?', type: 'text', placeholder: 'YouTube or TikTok channel link.' },
      { id: 'q2', label: 'How many subscribers / followers do you have?', type: 'text', placeholder: 'Enter your current subscriber / follower count.' },
      { id: 'q3', label: 'How many videos do you plan on making for Tiger Market?', type: 'text', placeholder: 'Tell us how many videos you plan to make.' },
      { id: 'q4', label: 'How frequently can you make videos?', type: 'text', placeholder: 'Tell us how frequently you can upload.' },
      { id: 'q5', label: 'How experienced are you at making videos?', type: 'text', placeholder: 'Describe your video-making experience.' },
      { id: 'q6', label: "Do you have anything else you'd like to add?", type: 'text', placeholder: "Anything else you'd like staff to know." },
    ],
  },
};

function normalizeApplicationForm(type, configuredForm) {
  const defaults = DEFAULT_APPLICATIONS[type];
  if (!defaults) return configuredForm;
  const configuredQuestions = Array.isArray(configuredForm?.questions) ? configuredForm.questions : [];
  const questions = defaults.questions.map((defaultQuestion, index) => {
    const configuredQuestion = configuredQuestions[index] || {};
    const question = { ...defaultQuestion, ...configuredQuestion, id: defaultQuestion.id, type: defaultQuestion.type };
    if (defaultQuestion.type === 'choice') question.options = defaultQuestion.options;
    else delete question.options;
    return question;
  });
  return { ...defaults, ...(configuredForm || {}), questions };
}

function getApplications(config) {
  const configuredApplications = config?.applications && typeof config.applications === 'object' ? config.applications : {};
  const applications = { ...configuredApplications };
  for (const type of Object.keys(DEFAULT_APPLICATIONS)) applications[type] = normalizeApplicationForm(type, configuredApplications[type]);
  return applications;
}
function getApplicationForm(config, type) { return getApplications(config)[type] || null; }

/**
 * The built-in application panel, before any dashboard edits: one orange embed listing the
 * configured applications and a select menu that starts one.
 */
function applicationPanelDefaults(config) {
  const applications = getApplications(config);
  const staffText = applications.staff?.panelDescription || '**Want to join the Tiger Market staff team?**\n\nSelect Support Staff below and complete the application honestly.';
  const mediaText = applications.media?.panelDescription || '**Want to apply for the Tiger Market Media rank?**\n\nSelect Media below and complete the application honestly.';
  return {
    title: applicationPanels.DEFAULT_TITLE,
    description: [staffText, '', mediaText, '', '**Select an application below to get started.**'].join('\n'),
    color: applicationPanels.DEFAULT_COLOR,
    imageUrl: '',
    footer: applicationPanels.DEFAULT_FOOTER,
    options: Object.entries(applications).slice(0, 25).map(([value, form]) => ({
      value,
      label: (form.name || 'Application').slice(0, 100),
      description: (form.description || 'Submit an application.').slice(0, 100),
      emoji: form.emoji || '📝',
    })),
  };
}

/**
 * The panel embed for Discord. Edits saved on the dashboard (config.applicationPanel) win over the
 * built-in defaults; a server that never opened the editor gets exactly the previous panel.
 */
function applicationPanel(config) {
  const panel = applicationPanels.resolvePanel(config && config.applicationPanel, applicationPanelDefaults(config));
  return applicationPanels.buildPanelPayload(panel);
}

function applicationStartMessage(application, form) {
  const embed = new EmbedBuilder().setColor(0xF06D0F).setTitle(form.name).setDescription([
    'Are you sure you want to apply?', '',
    'Once you start the application I will send you a series of questions. You will have 3 hours to complete the application. If you do not complete the application in time, you will have to restart. If you wish to stop the application feel free to click the cancel button at any time.',
  ].join('\n'));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`application:start:${application.id}`).setLabel('Start application').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`application:cancel:${application.id}`).setLabel('Cancel application').setStyle(ButtonStyle.Danger),
  )] };
}

function applicationQuestionMessage(application, form, index) {
  const question = form.questions[index];
  const embed = new EmbedBuilder().setColor(0xF06D0F).setTitle(form.name).setDescription([
    `${index + 1}/${form.questions.length}. ${question.label}`, '',
    question.type === 'choice' ? 'To answer this question please select an option from the dropdown below.' : 'To answer this question please reply to this DM with your answer.',
  ].join('\n'));
  const cancelRow = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`application:cancel:${application.id}`).setLabel('Cancel Application').setStyle(ButtonStyle.Danger));
  if (question.type === 'choice') return { embeds: [embed], components: [new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(`application:choice:${application.id}:${index}`).setPlaceholder('Select an option...').addOptions(
      question.options.map(option => typeof option === 'string' ? { label: option, value: option.toLowerCase() } : option),
    ),
  ), cancelRow] };
  return { embeds: [embed], components: [cancelRow] };
}

function clearApplicationTimeout(applicationId) {
  const timeout = applicationTimeouts.get(applicationId); if (timeout) clearTimeout(timeout); applicationTimeouts.delete(applicationId);
}
async function timeoutApplication(client, applicationId) {
  clearApplicationTimeout(applicationId); const application = await getApplication(applicationId);
  if (!application || application.status !== 'pending' || !application.startedAt || application.completedAt) return;
  const startedAt = Date.parse(application.startedAt); if (Number.isNaN(startedAt)) return;
  const remaining = startedAt + APPLICATION_TIMEOUT_MS - Date.now(); if (remaining > 0) { scheduleApplicationTimeout(client, application); return; }
  const latestApplication = await getApplication(applicationId); if (!latestApplication || latestApplication.status !== 'pending' || latestApplication.completedAt) return;
  await updateApplication(latestApplication.id, { status: 'cancelled', timedOutAt: new Date().toISOString(), currentQuestionIndex: null });
  const timeoutEmbed = new EmbedBuilder().setColor(0xF06D0F).setTitle('Application Timed Out').setDescription('Your application timed out because it was not submitted within 3 hours. Your application has been automatically cancelled. You can start a new application from the application panel when you are ready.');
  try {
    const channel = latestApplication.dmChannelId ? await client.channels.fetch(latestApplication.dmChannelId) : null;
    if (channel?.isTextBased()) {
      await channel.send({ embeds: [timeoutEmbed] });
      if (latestApplication.dmMessageId) { const message = await channel.messages.fetch(latestApplication.dmMessageId).catch(() => null); await message?.edit({ embeds: [timeoutEmbed], components: [] }).catch(() => {}); }
    }
  } catch (error) { console.error('Unable to send application timeout message:', error); }
}
function scheduleApplicationTimeout(client, application) {
  clearApplicationTimeout(application.id); if (application.status !== 'pending' || !application.startedAt || application.completedAt) return;
  const startedAt = Date.parse(application.startedAt); if (Number.isNaN(startedAt)) return;
  const remaining = startedAt + APPLICATION_TIMEOUT_MS - Date.now();
  if (remaining <= 0) { timeoutApplication(client, application.id).catch(error => console.error('Application timeout error:', error)); return; }
  applicationTimeouts.set(application.id, setTimeout(() => timeoutApplication(client, application.id).catch(error => console.error('Application timeout error:', error)), remaining));
}
async function initializeApplicationTimeouts(client) {
  if (timeoutRecoveryStarted) return; timeoutRecoveryStarted = true;
  const applications = await getPendingApplications().catch(() => []); for (const application of applications) scheduleApplicationTimeout(client, application);
}
async function sendApplicationQuestion(user, application, form, index) {
  const message = await user.send(applicationQuestionMessage(application, form, index));
  const updated = await updateApplication(application.id, { currentQuestionIndex: index, dmChannelId: message.channel.id, dmMessageId: message.id, startedAt: application.startedAt || new Date().toISOString() });
  if (updated?.startedAt) scheduleApplicationTimeout(user.client, updated); return message;
}

function applicationReviewMessage(application, form) {
  const applicantName = application.username || application.userName || application.userId, title = `${applicantName}'s ${form.name} Application Submitted`, embeds = [];
  let fields = [], length = 0;
  for (const [index, answer] of application.answers.entries()) {
    const field = { name: `${index + 1}. ${answer.question}`, value: answer.value?.slice(0, 1024) || 'No answer provided', inline: false }, fieldLength = field.name.length + field.value.length;
    if (fields.length && length + fieldLength > 5000) { embeds.push(new EmbedBuilder().setColor(0xF06D0F).setTitle(title).addFields(fields)); fields = []; length = 0; }
    fields.push(field); length += fieldLength;
  }
  const submittedAt = new Date(application.completedAt || application.createdAt), joinedAt = application.joinedAt ? new Date(application.joinedAt) : null;
  const joinedText = joinedAt && !Number.isNaN(joinedAt.getTime()) ? `<t:${Math.floor(joinedAt.getTime() / 1000)}:R>` : 'Unknown';
  const details = [`User ID: ${application.userId}`, `Username: ${application.username || `<@${application.userId}>`}`, `Duration: ${application.duration || "0s"}`, `Joined guild: ${joinedText}`, `Submitted: <t:${Math.floor(submittedAt.getTime() / 1000)}:R>`].join('\n');
  if (length + details.length + 20 > 5000 && fields.length) { embeds.push(new EmbedBuilder().setColor(0xF06D0F).setTitle(title).addFields(fields)); fields = []; }
  fields.push({ name: 'Submission Details', value: details, inline: false });
  if (fields.length) embeds.push(new EmbedBuilder().setColor(0xF06D0F).setTitle(title).addFields(fields));
  if (!embeds.length) embeds.push(new EmbedBuilder().setColor(0xF06D0F).setTitle(title));
  embeds[embeds.length - 1].setFooter({ text: 'Application Review' }); if (application.avatarUrl) embeds[0].setThumbnail(application.avatarUrl);
  return { embeds, components: [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`application:accept:${application.id}`).setLabel('Accept').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`application:deny:${application.id}`).setLabel('Deny').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`application:accept_reason:${application.id}`).setLabel('Accept with reason').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`application:deny_reason:${application.id}`).setLabel('Deny with reason').setStyle(ButtonStyle.Danger),
  )] };
}
function buildDecisionMessage(application, form, accepted, reviewerId, reason = null, originalEmbeds = []) {
  const statusColor = accepted ? 0x57F287 : 0xED4245;
  const content = `**<@${application.userId}>**'s submission has been ${accepted ? "accepted" : "denied"} successfully by **<@${reviewerId}>**${reason ? ` with reason: ${reason}` : ""}`;

  // Keep the original application submission embed and only change its color
  // so the review channel still shows the full application after a decision.
  const embeds = originalEmbeds.length
    ? originalEmbeds.map(embed => EmbedBuilder.from(embed).setColor(statusColor))
    : [new EmbedBuilder()
      .setColor(statusColor)
      .setTitle(`${form.name} • ${accepted ? "Accepted" : "Denied"}`)
      .setDescription([
        `Applicant: <@${application.userId}>`,
        `Application ID: \`${application.id}\``,
        `Reviewed by: <@${reviewerId}>`,
        reason ? `Reason: ${reason}` : null,
      ].filter(Boolean).join('\n'))
      .setTimestamp()];

  return { content, embeds, components: [] };
}
function buildReasonModal(applicationId, accepted) {
  return new ModalBuilder()
    .setCustomId(`application:reason:${applicationId}:${accepted ? "accept" : "deny"}`)
    .setTitle(accepted ? 'Accept Application' : 'Deny Application')
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('reason')
        .setLabel(accepted ? 'Reason for accepting' : 'Reason for denying')
        .setPlaceholder('Enter the reason that will be shown to the applicant...')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(1000),
    ));
}
function canReviewApplication(member, config) { return Boolean(member?.permissions?.has(PermissionFlagsBits.ManageChannels) || member?.roles?.cache?.has(config?.staffRoleId)); }
/** Staff/high-staff as before, or a current Developer/Management role holder (re-checked live). */
async function mayReviewApplication(interaction, config) {
  if (canReviewApplication(interaction?.member, config)) return true;
  try { return Boolean(await discordManagement.level(interaction)); } catch { return false; }
}
function getApplicationReviewChannelId(config, type) {
  return type === 'media' ? config?.mediaApplicationReviewChannelId : config?.applicationReviewChannelId;
}
function getApplicationAcceptanceRoleId(config, type) {
  return type === 'media' ? config?.mediaApplicationRoleId : config?.staffRoleId;
}

/** Longest reviewer note accepted with a decision; longer text is rejected rather than cut. */
const MAX_REVIEW_REASON = 500;

function cleanReviewReason(reason) {
  if (reason == null) return '';
  const text = String(reason).trim();
  return text.length > MAX_REVIEW_REASON ? null : text;
}

async function resolveGuild(client, guildId) {
  const cached = client?.guilds?.cache?.get?.(guildId);
  if (cached) return cached;
  const pending = client?.guilds?.fetch?.(guildId);
  return pending ? pending.catch(() => null) : null;
}

async function resolveChannel(guild, channelId) {
  if (!channelId) return null;
  const cached = guild?.channels?.cache?.get?.(channelId);
  if (cached) return cached;
  const pending = guild?.channels?.fetch?.(channelId);
  return pending ? pending.catch(() => null) : null;
}

/** Give the applicant the configured acceptance role. */
async function grantAcceptanceRole(client, application) {
  const guild = await resolveGuild(client, application.guildId);
  const fetchMember = guild?.members?.fetch?.(application.userId);
  const member = fetchMember ? await fetchMember.catch(() => null) : null;
  if (!member?.roles?.add) {
    return { ok: false, code: 'applicant', error: 'I could not find the applicant in this server, so the application was not accepted.' };
  }
  const config = await getGuild(application.guildId).catch(() => null);
  const roleId = getApplicationAcceptanceRoleId(config, application.type);
  if (!roleId) {
    return { ok: false, code: 'role', error: 'No acceptance role is configured for this application type. Set one under Applications → Configuration.' };
  }
  try {
    await member.roles.add(roleId, `${application.type === 'media' ? 'Media' : 'Support'} application accepted`);
  } catch (error) {
    console.error('[applications] unable to assign the acceptance role:', error.message);
    return {
      ok: false,
      code: 'role_failed',
      error: 'I could not give the configured acceptance role to the applicant. Make sure the bot has Manage Roles and that its highest role is above the configured role.',
    };
  }
  return { ok: true };
}

/** Replace the stored review message with the decided version. Best effort: the decision is already saved. */
async function updateReviewMessage(client, application, updated, form, accepted, reviewerId, reason) {
  const guild = await resolveGuild(client, application.guildId);
  const channel = await resolveChannel(guild, application.reviewChannelId);
  const fetchMessage = channel?.messages?.fetch?.(application.reviewMessageId);
  const message = fetchMessage ? await fetchMessage.catch(() => null) : null;
  if (!message?.edit) return;
  await message.edit(buildDecisionMessage(updated, form, accepted, reviewerId, reason, message.embeds || []))
    .catch(error => console.warn('[applications] could not update the review message:', error.message));
}

/** Tell the applicant the outcome in DMs. Never throws: the decision is already stored. */
async function notifyApplicant(client, application, form, accepted, reviewerId, reason) {
  const fetchUser = client?.users?.fetch?.(application.userId);
  const applicant = fetchUser ? await fetchUser.catch(() => null) : null;
  if (!applicant?.send) return;
  const description = [
    `Your **${form.name}** application has been **${accepted ? 'accepted' : 'denied'}** by <@${reviewerId}>.`,
    reason ? `Reason: **${reason}**` : null,
    `Application ID: **${application.id}**`,
  ].filter(Boolean).join('\n\n');
  const embed = new EmbedBuilder()
    .setColor(0xF06D0F)
    .setTitle(`Application ${accepted ? 'Accepted' : 'Denied'}`)
    .setDescription(description)
    .setTimestamp();
  await applicant.send({ embeds: [embed] }).catch(error => console.warn('[applications] applicant notification failed:', error.message));
}

/**
 * Accept or deny a pending application.
 *
 * The review-channel buttons and the dashboard both come through here, so they grant the same
 * role, store the same record (`reviewedBy`, `reviewedVia`, `reviewReason`) and send the same DM.
 * The review message is updated here for the dashboard; the Discord paths update the message the
 * interaction is attached to instead.
 *
 * @returns {Promise<{ok: true, application: object} | {ok: false, code: string, error: string}>}
 */
async function decideApplication({ client, application, form, accepted, reason = null, reviewer = {}, via = 'discord' }) {
  if (!application) return { ok: false, code: 'not_found', error: 'That application could not be found.' };
  if (application.status !== 'pending') {
    return { ok: false, code: 'conflict', error: `This application has already been ${application.status}.` };
  }
  if (!reviewer?.id) return { ok: false, code: 'reviewer', error: 'A reviewer is required.' };

  const note = cleanReviewReason(reason);
  if (note === null) return { ok: false, code: 'reason', error: `The reason must be ${MAX_REVIEW_REASON} characters or fewer.` };

  if (accepted) {
    const granted = await grantAcceptanceRole(client, application);
    if (!granted.ok) return granted;
  }

  clearApplicationTimeout(application.id);
  const updated = await updateApplication(application.id, {
    status: accepted ? 'accepted' : 'denied',
    reviewedBy: reviewer.id,
    reviewedByName: reviewer.name || null,
    reviewedVia: via,
    reviewedAt: new Date().toISOString(),
    reviewReason: note || null,
  });
  if (!updated) return { ok: false, code: 'save', error: 'The decision could not be saved.' };

  await analytics.recordApplicationReviewed(application, form, accepted, reviewer, via);
  if (via === 'dashboard') {
    await updateReviewMessage(client, application, updated, form, accepted, reviewer.id, note || null);
  }
  await notifyApplicant(client, application, form, accepted, reviewer.id, note || null);
  return { ok: true, application: updated };
}

function buildCancellationConfirmation(applicationId) { return { content: 'Are you sure you want to cancel this application? Your progress will be lost.', components: [new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(`application:cancel_confirm:${applicationId}`).setLabel('Yes, Cancel Application').setStyle(ButtonStyle.Danger),
  new ButtonBuilder().setCustomId(`application:cancel_keep:${applicationId}`).setLabel('No, Keep Application').setStyle(ButtonStyle.Secondary),
)], ephemeral: true }; }
async function cancelApplicationFromMessage(interaction, application) {
  clearApplicationTimeout(application.id); await updateApplication(application.id, { status: 'cancelled', cancelledAt: new Date().toISOString(), currentQuestionIndex: null });
  const cancelledEmbed = new EmbedBuilder().setColor(0xF06D0F).setTitle('Application Cancelled').setDescription('Your application has been cancelled. You can start a new application from the application panel when you are ready.');
  try { const channel = await interaction.client.channels.fetch(application.dmChannelId); const message = await channel?.messages?.fetch(application.dmMessageId); await message?.edit({ embeds: [cancelledEmbed], components: [] }); }
  catch (error) { console.error('Unable to update cancelled application message:', error); }
  if (interaction.deferred || interaction.replied) await interaction.editReply({ content: 'Your application has been cancelled.', embeds: [], components: [] }).catch(() => {}); else await interaction.update({ content: 'Your application has been cancelled.', components: [] }).catch(() => {});
}
async function completeApplication(source, application, form) {
  const client = source.client;
  const guild = client?.guilds?.cache?.get(application.guildId) || (client?.guilds && typeof client.guilds.fetch === 'function' ? await client.guilds.fetch(application.guildId).catch(() => null) : null), config = await getGuild(application.guildId);
  // Submission gate: a blacklisted member must not be able to submit — cancel and notify instead.
  if (await isApplicationBlacklisted(client, application.guildId, application.userId)) {
    clearApplicationTimeout(application.id);
    await updateApplication(application.id, { status: 'cancelled', cancelledAt: new Date().toISOString() }).catch(() => {});
    const dm = await client?.users?.fetch(application.userId).then(u => u.send(APPLICATION_BLACKLIST_MESSAGE)).catch(() => null);
    if (source.isRepliable?.()) {
      const note = dm ? "I've sent you a DM." : APPLICATION_BLACKLIST_MESSAGE;
      if (source.deferred || source.replied) await source.editReply({ content: note, embeds: [], components: [] }).catch(() => {});
      else await source.reply({ content: note, ephemeral: true }).catch(() => {});
    } else if (dm == null && typeof source.reply === 'function') {
      await source.reply(APPLICATION_BLACKLIST_MESSAGE).catch(() => {});
    }
    return false;
  }
  clearApplicationTimeout(application.id);
  const reviewChannelId = getApplicationReviewChannelId(config, application.type);
  const reviewChannel = await guild?.channels.fetch(reviewChannelId).catch(() => null);
  if (!reviewChannel?.isTextBased()) {
    const channelLabel = application.type === 'media' ? 'media' : 'support';
    const errorMessage = `The configured ${channelLabel} application review channel could not be found.`;
    if (source.isRepliable?.() && (source.deferred || source.replied)) await source.editReply({ content: errorMessage, embeds: [], components: [] }).catch(() => {}); else if (source.isRepliable?.()) await source.reply({ content: errorMessage, ephemeral: true }).catch(() => {});
    return false;
  }
  const completedAt = new Date().toISOString(), duration = application.startedAt ? formatDuration(Date.parse(completedAt) - Date.parse(application.startedAt)) : '0s';
  const markedComplete = await updateApplication(application.id, { completedAt, duration, currentQuestionIndex: null }); if (!markedComplete) return false;
  const reviewMessage = await reviewChannel.send(applicationReviewMessage({ ...application, completedAt, duration }, form)), saved = await updateApplication(application.id, { reviewChannelId: reviewChannel.id, reviewMessageId: reviewMessage.id });
  const confirmation = `Your **${form.name}** has been submitted.`;
  if (source.isMessageComponent?.() && (source.deferred || source.replied)) await source.editReply({ content: confirmation, embeds: [], components: [] }).catch(async () => source.followUp({ content: confirmation, ephemeral: true }).catch(() => {}));
  else if (source.isMessageComponent?.()) await source.update({ content: confirmation, embeds: [], components: [] }).catch(async () => source.followUp({ content: confirmation, ephemeral: true }).catch(() => {}));
  else if (source.reply) await source.reply(confirmation).catch(() => {});
  return Boolean(saved);
}
function formatDuration(ms) { const totalSeconds = Math.max(0, Math.floor(ms / 1000)), hours = Math.floor(totalSeconds / 3600), minutes = Math.floor((totalSeconds % 3600) / 60), seconds = totalSeconds % 60, parts = []; if (hours) parts.push(`${hours}h`); if (minutes) parts.push(`${minutes}m`); if (seconds || !parts.length) parts.push(`${seconds}s`); return parts.join(' '); }
async function startApplicationDM(interaction, application, form) {
  try {
    if (!interaction.deferred && !interaction.replied) await interaction.deferReply({ ephemeral: true });
    const startedAt = new Date().toISOString(), startedApplication = await updateApplication(application.id, { startedAt });
    await sendApplicationQuestion(interaction.user, startedApplication || { ...application, startedAt }, form, 0); scheduleApplicationTimeout(interaction.client, startedApplication || { ...application, startedAt });
    await interaction.editReply({ content: "Your application has started. I've sent the questions to your DMs. Please answer them there.", embeds: [], components: [] }); return true;
  } catch (error) {
    clearApplicationTimeout(application.id); await updateApplication(application.id, { status: 'cancelled', cancelledAt: new Date().toISOString() }); console.error('Unable to start application DM:', error);
    if (interaction.deferred || interaction.replied) await interaction.editReply({ content: "I couldn't send you a DM. Please enable DMs from server members and try again.", embeds: [], components: [] }).catch(() => {}); else await interaction.reply({ content: "I couldn't send you a DM. Please enable DMs from server members and try again.", ephemeral: true }).catch(() => {}); return false;
  }
}
async function processApplicationDecision(interaction, application, form, accepted, reason) {
  const result = await decideApplication({
    client: interaction.client,
    application,
    form,
    accepted,
    reason,
    reviewer: { id: interaction.user.id, name: interaction.user.username },
    via: 'discord',
  });
  if (!result.ok) {
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: result.error, embeds: [], components: [] });
    } else {
      await interaction.reply({ content: result.error, ephemeral: true });
    }
    return true;
  }
  await interaction.update(buildDecisionMessage(result.application, form, accepted, interaction.user.id, reason || null, interaction.message?.embeds || []));
  return true;
}
async function processApplicationDecisionModal(interaction, applicationId, accepted) {
  const application = await getApplication(applicationId);
  if (!interaction.guildId) { await interaction.reply({ content: 'This action can only be used in the server.', ephemeral: true }); return true; }
  const config = await getGuild(interaction.guildId);
  if (!config || !(await mayReviewApplication(interaction, config))) { await interaction.reply({ content: 'You do not have permission to review applications.', ephemeral: true }); return true; }
  if (!application || application.guildId !== interaction.guildId) { await interaction.reply({ content: 'That application could not be found.', ephemeral: true }); return true; }
  if (application.status !== 'pending') { await interaction.reply({ content: 'This application has already been **' + application.status + '**.', ephemeral: true }); return true; }
  const form = getApplicationForm(config, application.type) || { name: application.type };
  const reason = interaction.fields.getTextInputValue('reason').trim();
  if (!reason) { await interaction.reply({ content: 'Please enter a reason.', ephemeral: true }); return true; }

  await interaction.deferUpdate();
  const result = await decideApplication({
    client: interaction.client,
    application,
    form,
    accepted,
    reason,
    reviewer: { id: interaction.user.id, name: interaction.user.username },
    via: 'discord',
  });
  if (!result.ok) { await interaction.editReply({ content: result.error, embeds: [], components: [] }); return true; }
  await interaction.editReply(buildDecisionMessage(result.application, form, accepted, interaction.user.id, reason, interaction.message?.embeds || []));
  return true;
}
async function handleApplicationInteraction(interaction) {
  initializeApplicationTimeouts(interaction.client).catch(error => console.error('Application timeout recovery error:', error));
  if (interaction.isModalSubmit() && interaction.customId.startsWith('application:reason:')) {
    const [, , applicationId, decision] = interaction.customId.split(':');
    return processApplicationDecisionModal(interaction, applicationId, decision === 'accept');
  }
  if (interaction.isStringSelectMenu() && interaction.customId === 'application:create') {
    if (!interaction.guildId) return false; if (!interaction.deferred && !interaction.replied) await interaction.deferReply({ ephemeral: true });
    const config = await getGuild(interaction.guildId);
    if (await isApplicationBlacklisted(interaction.client, interaction.guildId, interaction.user.id, interaction.member)) {
      const dm = await notifyApplicationBlacklisted(interaction, interaction.user);
      await interaction.editReply({ content: dm ? "I've sent you a DM." : APPLICATION_BLACKLIST_MESSAGE, embeds: [], components: [] }).catch(() => {});
      return true;
    }
    const type = interaction.values[0];
    const reviewChannelId = getApplicationReviewChannelId(config, type);
    if (!config || !reviewChannelId) { await interaction.editReply({ content: 'The application system has not been configured for this application type yet.', embeds: [], components: [] }); return true; }
    const form = getApplicationForm(config, type); if (!form) { await interaction.editReply({ content: 'That application type is unavailable.', embeds: [], components: [] }); return true; }
    const application = { id: 'APP-' + Date.now().toString(36).toUpperCase() + '-' + interaction.user.id.slice(-4), guildId: interaction.guildId, userId: interaction.user.id, username: interaction.user.username, avatarUrl: interaction.user.displayAvatarURL({ extension: 'png', size: 128 }), type, status: 'pending', createdAt: new Date().toISOString(), answers: [], currentQuestionIndex: null };
    await saveApplication(application);
    try { const dmMessage = await interaction.user.send(applicationStartMessage(application, form)); await updateApplication(application.id, { dmChannelId: dmMessage.channel.id, dmMessageId: dmMessage.id }); await interaction.editReply({ content: "I've sent you a DM with the application start screen. Your application will not begin until you click **Start application**.", embeds: [], components: [] }); }
    catch (error) { await updateApplication(application.id, { status: 'cancelled', cancelledAt: new Date().toISOString() }); console.error('Unable to send application start DM:', error); await interaction.editReply({ content: "I couldn't send you a DM. Please enable DMs from server members and try again.", embeds: [], components: [] }).catch(() => {}); }
    return true;
  }
  if (interaction.isStringSelectMenu() && interaction.customId.startsWith('application:choice:')) {
    const [, , applicationId, indexText] = interaction.customId.split(':'), index = Number(indexText), application = await getApplication(applicationId);
    if (!application || application.userId !== interaction.user.id || application.status !== 'pending') { await interaction.reply({ content: 'That application is no longer available.' }).catch(() => {}); return true; }
    if (application.completedAt) { await interaction.reply({ content: 'That application has already been submitted.' }).catch(() => {}); return true; }
    if (application.startedAt && Date.now() >= Date.parse(application.startedAt) + APPLICATION_TIMEOUT_MS) { await timeoutApplication(interaction.client, application.id); return true; }
    if (application.dmChannelId && interaction.channelId !== application.dmChannelId) { await interaction.reply({ content: 'That application question is no longer active.' }).catch(() => {}); return true; }
    if (application.currentQuestionIndex !== index) { await interaction.reply({ content: 'Please answer the current application question first.' }).catch(() => {}); return true; }
    const form = getApplicationForm(await getGuild(application.guildId), application.type), question = form?.questions[index];
    if (!question || question.type !== 'choice') { await interaction.reply({ content: 'That application question is unavailable.' }).catch(() => {}); return true; }
    const answers = [...(application.answers || [])], selectedValue = interaction.values[0], selectedOption = question.options?.find(option => (typeof option === 'string' ? option.toLowerCase() : option.value) === selectedValue);
    answers[index] = { question: question.label, value: typeof selectedOption === 'string' ? selectedOption : (selectedOption?.label || selectedValue) }; await interaction.deferUpdate();
    const updated = await updateApplication(application.id, { answers }), nextIndex = index + 1;
    if (nextIndex < form.questions.length) { try { await sendApplicationQuestion(interaction.user, updated, form, nextIndex); } catch (error) { console.error('Unable to send next application question:', error); } return true; }
    return completeApplication(interaction, updated, form);
  }
  if (interaction.isButton() && interaction.customId.startsWith('application:')) {
    const [, action, applicationId] = interaction.customId.split(':'), application = await getApplication(applicationId);
    if (['start', 'cancel', 'cancel_confirm', 'cancel_keep'].includes(action)) {
      if (!application || application.userId !== interaction.user.id || application.status !== 'pending') { await interaction.reply({ content: 'That application is no longer available.', ephemeral: true }).catch(() => {}); return true; }
      if (action === 'start') {
        if (await isApplicationBlacklisted(interaction.client, application.guildId, interaction.user.id)) {
          const dm = await notifyApplicationBlacklisted(interaction, interaction.user);
          await interaction.reply({ content: dm ? "I've sent you a DM." : APPLICATION_BLACKLIST_MESSAGE, ephemeral: true }).catch(() => {});
          return true;
        }
        const form = getApplicationForm(await getGuild(application.guildId), application.type); if (!form) { await interaction.reply({ content: 'That application type is unavailable.', ephemeral: true }); return true; } return startApplicationDM(interaction, application, form);
      }
      if (action === 'cancel') { await interaction.reply(buildCancellationConfirmation(application.id)); return true; }
      if (action === 'cancel_keep') { await interaction.update({ content: 'Application cancellation cancelled. Your application is still active.', components: [] }).catch(() => {}); return true; }
      await cancelApplicationFromMessage(interaction, application); return true;
    }
    if (!interaction.guildId) return false;
    const config = await getGuild(interaction.guildId);
    if (!config || !(await mayReviewApplication(interaction, config))) { await interaction.reply({ content: 'You do not have permission to review applications.', ephemeral: true }); return true; }
    if (!application || application.guildId !== interaction.guildId) { await interaction.reply({ content: 'That application could not be found.', ephemeral: true }); return true; }
    if (application.status !== 'pending') { await interaction.reply({ content: 'This application has already been **' + application.status + '**.', ephemeral: true }); return true; }
    const form = getApplicationForm(config, application.type) || { name: application.type };
    if (action === 'accept_reason' || action === 'deny_reason') {
      await interaction.showModal(buildReasonModal(application.id, action === 'accept_reason'));
      return true;
    }
    if (!['accept', 'deny'].includes(action)) return false;
    return processApplicationDecision(interaction, application, form, action === 'accept', null);
  }
  return false;
}
async function handleApplicationMessage(message) {
  if (!message || message.author?.bot || message.guildId || !message.channel?.isDMBased()) return false;
  await initializeApplicationTimeouts(message.client); const applications = await getOpenApplicationsByUser(message.author.id, message.channel.id), application = applications[0]; if (!application || application.completedAt) return false;
  if (application.startedAt && Date.now() >= Date.parse(application.startedAt) + APPLICATION_TIMEOUT_MS) { await timeoutApplication(message.client, application.id); return true; }
  const form = getApplicationForm(await getGuild(application.guildId), application.type), index = Number(application.currentQuestionIndex), question = form?.questions[index];
  const canonicalQuestion = DEFAULT_APPLICATIONS[application.type]?.questions?.[index];
  const questionType = canonicalQuestion?.type || question?.type;
  if (!question || !questionType) return false;
  if (questionType !== 'text') { await message.reply('Please use the dropdown on the current application question to answer it.').catch(() => {}); return true; }
  if (message.content.length > 1000) { await message.reply('Your answer is too long. Please keep your answer under 1000 characters and send it again.').catch(() => {}); return true; }
  const value = message.content.trim(); if (!value) { await message.reply('Please provide an answer before continuing.').catch(() => {}); return true; }
  const answers = [...(application.answers || [])]; answers[index] = { question: question.label, value };
  const updated = await updateApplication(application.id, { answers }), nextIndex = index + 1;
  if (nextIndex < form.questions.length) { try { await sendApplicationQuestion(message.author, updated, form, nextIndex); } catch (error) { console.error('Unable to send next application question:', error); await message.reply("I couldn't send the next application question. Please make sure your DMs are enabled and contact staff if the issue continues.").catch(() => {}); } return true; }
  await completeApplication(message, updated, form); return true;
}
module.exports = { getApplications, getApplicationForm, applicationPanel, applicationPanelDefaults, handleApplicationInteraction, handleApplicationMessage, canReviewApplication, mayReviewApplication, decideApplication };
