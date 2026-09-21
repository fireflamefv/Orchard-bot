const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  PermissionFlagsBits, StringSelectMenuBuilder,
} = require("discord.js");
const { getGuild, getOpenApplication, saveApplication, getApplication, updateApplication } = require("./store");

const DEFAULT_APPLICATIONS = {
  staff: {
    name: "Support Staff Application",
    description: "Apply to join the Orchard staff team.",
    emoji: "🛡️",
    questions: [
      { id: "q1", label: "How old are you? Do not lie.", type: "text", placeholder: "Enter your age." },
      { id: "q2", label: "Do you, at the time of applying, have a functioning microphone?", type: "choice", options: ["Yes", "No"] },
      { id: "q3", label: "Will you be able to speak using that microphone to verify your age?", type: "choice", options: ["Yes", "No"] },
      { id: "q4", label: "How much experience do you have with Orchard Client?", type: "text", placeholder: "Describe your experience with Orchard Client." },
      { id: "q5", label: "Are you doing or have you done anything for us before (e.g. Media, Tester, Orchard+)?", type: "text", placeholder: "Tell us what you have done for Orchard." },
      { id: "q6", label: "Why should we make you support staff?", type: "text", placeholder: "Explain why you should be support staff." },
      { id: "q7", label: "What skills would you say make you a good support staff?", type: "text", placeholder: "Tell us about your relevant skills." },
      { id: "q8", label: "What is your greatest strength?", type: "text", placeholder: "Describe your greatest strength." },
      { id: "q9", label: "What is your greatest weakness?", type: "text", placeholder: "Describe your greatest weakness." },
      { id: "q10", label: "Can you promise to be active and handle all tickets professionally and with composure?", type: "choice", options: ["Yes", "No"] },
      { id: "q11", label: "Did you use AI? AI is strictly prohibited and will result in an blacklist from all Orchard products.", type: "choice", options: ["Yes", "No"] },
      { id: "q12", label: "Did you lie in this application?", type: "choice", options: ["Yes", "No"] },
      { id: "q13", label: "Would you also like to be a chat moderator?", type: "choice", options: ["Yes", "No"] },
    ],
  },
  media: {
    name: "Media Rank Application",
    description: "Apply for the Orchard Media rank.",
    emoji: "📹",
    questions: [
      { id: "q1", label: "What is your channel link?", type: "text", placeholder: "YouTube or TikTok channel link." },
      { id: "q2", label: "How many subscribers / followers do you have?", type: "text", placeholder: "Enter your current subscriber / follower count." },
      { id: "q3", label: "How many videos do you plan on making for Orchard?", type: "text", placeholder: "Tell us how many videos you plan to make." },
      { id: "q4", label: "How frequently can you make videos?", type: "text", placeholder: "Tell us how frequently you can upload." },
      { id: "q5", label: "How experienced are you at making videos?", type: "text", placeholder: "Describe your video-making experience." },
      { id: "q6", label: "Do you have anything else you'd like to add?", type: "text", placeholder: "Anything else you'd like staff to know." },
    ],
  },
};

function getApplications(config) { return config?.applications || DEFAULT_APPLICATIONS; }
function getApplicationForm(config, type) { return getApplications(config)[type] || null; }

function applicationPanel(config) {
  const applications = getApplications(config);
  const options = Object.entries(applications).slice(0, 25).map(([value, form]) => ({
    label: form.name.slice(0, 100), value,
    description: (form.description || "Submit an application.").slice(0, 100),
    emoji: form.emoji || "📝",
  }));
  return {
    embeds: [new EmbedBuilder().setColor(0xA435FF).setTitle("Orchard Applications").setDescription([
      "**Want to apply for a position?**", "", "Select an application below and complete the form.", "",
      "Please answer every question honestly and provide enough detail for staff to review your application.", "",
      "**Do not use AI.**",
      "**Do not open troll applications.**", "",
      "You can only have one application under review at a time.",
    ].join("\n")).setFooter({ text: "Orchard Applications" })],
    components: options.length ? [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId("application:create").setPlaceholder("Select an application").addOptions(options),
    )] : [],
  };
}

function applicationQuestionMessage(application, form, index) {
  const question = form.questions[index];
  const embed = new EmbedBuilder().setColor(0xA435FF).setTitle(form.name).setDescription([
    `${index + 1}/${form.questions.length}. ${question.label}`, "",
    question.type === "choice"
      ? "To answer this question please select an option from the dropdown below."
      : "To answer this question please reply to this DM with your answer.",
  ].join("\n"));
  if (question.type === "choice") {
    return { embeds: [embed], components: [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`application:choice:${application.id}:${index}`)
        .setPlaceholder("Select an option...")
        .addOptions(question.options.map(option => ({ label: option, value: option.toLowerCase() }))),
    )] };
  }
  return { embeds: [embed], components: [] };
}

async function sendApplicationQuestion(user, application, form, index) {
  const message = await user.send(applicationQuestionMessage(application, form, index));
  await updateApplication(application.id, {
    currentQuestionIndex: index,
    dmChannelId: message.channel.id,
    dmMessageId: message.id,
  });
  return message;
}

function applicationReviewMessage(application, form) {
  const applicantName = application.username || application.userName || application.userId;
  const title = `${applicantName}'s ${form.name} Application Submitted`;
  const embeds = [];
  let fields = [];
  let length = 0;
  for (const [index, answer] of application.answers.entries()) {
    const field = { name: `${index + 1}. ${answer.question}`, value: answer.value?.slice(0, 1024) || "No answer provided", inline: false };
    const fieldLength = field.name.length + field.value.length;
    if (fields.length && length + fieldLength > 5000) {
      embeds.push(new EmbedBuilder().setColor(0xA435FF).setTitle(title).addFields(fields));
      fields = []; length = 0;
    }
    fields.push(field); length += fieldLength;
  }
  const submittedAt = new Date(application.createdAt);
  const joinedAt = application.joinedAt ? new Date(application.joinedAt) : null;
  const joinedText = joinedAt && !Number.isNaN(joinedAt.getTime()) ? `<t:${Math.floor(joinedAt.getTime() / 1000)}:R>` : "Unknown";
  const details = [
    `User ID: ${application.userId}`,
    `Username: ${application.username || `<@${application.userId}>`}`,
    `Duration: ${application.duration || "0s"}`,
    `Joined guild: ${joinedText}`,
    `Submitted: <t:${Math.floor(submittedAt.getTime() / 1000)}:R>`,
  ].join("\n");
  if (length + details.length + 20 > 5000 && fields.length) {
    embeds.push(new EmbedBuilder().setColor(0xA435FF).setTitle(title).addFields(fields));
    fields = []; length = 0;
  }
  fields.push({ name: "Submission Details", value: details, inline: false });
  if (fields.length) embeds.push(new EmbedBuilder().setColor(0xA435FF).setTitle(title).addFields(fields));
  if (!embeds.length) embeds.push(new EmbedBuilder().setColor(0xA435FF).setTitle(title));
  embeds[embeds.length - 1].setFooter({ text: "Application Review" });
  if (application.avatarUrl) embeds[0].setThumbnail(application.avatarUrl);
  return {
    embeds,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`application:accept:${application.id}`).setLabel("Accept").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`application:deny:${application.id}`).setLabel("Deny").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`application:accept_reason:${application.id}`).setLabel("Accept with reason").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`application:deny_reason:${application.id}`).setLabel("Deny with reason").setStyle(ButtonStyle.Danger),
    )],
  };
}

function buildDecisionMessage(application, form, accepted, reviewerId, reason = null) {
  return { embeds: [new EmbedBuilder().setColor(0xA435FF).setTitle(`${form.name} • ${accepted ? "Accepted" : "Denied"}`).setDescription([
    `Applicant: <@${application.userId}>`, `Application ID: \`${application.id}\``, `Reviewed by: <@${reviewerId}>`, reason ? `Reason: ${reason}` : null,
  ].filter(Boolean).join("\n")).setTimestamp()], components: [] };
}

function buildApplicationModal(type, form) { return null; }
function canReviewApplication(member, config) {
  return Boolean(member?.permissions?.has(PermissionFlagsBits.ManageChannels) || member?.roles?.cache?.has(config?.staffRoleId));
}

async function completeApplication(interaction, application, form) {
  const guild = interaction.client.guilds.cache.get(application.guildId)
    || await interaction.client.guilds.fetch(application.guildId).catch(() => null);
  const config = await getGuild(application.guildId);
  const reviewChannel = await guild?.channels.fetch(config?.applicationReviewChannelId).catch(() => null);
  if (!reviewChannel?.isTextBased()) {
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: "The configured application review channel could not be found." }).catch(() => {});
    }
    return false;
  }

  const reviewMessage = await reviewChannel.send(applicationReviewMessage(application, form));
  const saved = await updateApplication(application.id, {
    reviewChannelId: reviewChannel.id,
    reviewMessageId: reviewMessage.id,
    completedAt: new Date().toISOString(),
    currentQuestionIndex: null,
  });
  const confirmation = `Your **${form.name}** has been submitted. Your application ID is **${saved.id}**.`;
  if (interaction.isMessageComponent()) {
    await interaction.update({ content: confirmation, embeds: [], components: [] }).catch(async () => {
      await interaction.followUp({ content: confirmation }).catch(() => {});
    });
  } else if (interaction.isRepliable()) {
    if (interaction.deferred || interaction.replied) await interaction.followUp({ content: confirmation }).catch(() => {});
    else await interaction.reply({ content: confirmation }).catch(() => {});
  }
  return true;
}

async function startApplicationDM(interaction, application, form) {
  try {
    await sendApplicationQuestion(interaction.user, application, form, 0);
    await interaction.reply({ content: `Your application has started. I've sent the questions to your DMs. Please answer them there.`, ephemeral: true });
    return true;
  } catch (error) {
    await updateApplication(application.id, { status: "cancelled", cancelledAt: new Date().toISOString() });
    console.error("Unable to start application DM:", error);
    await interaction.reply({ content: "I couldn't send you a DM. Please enable DMs from server members and try again.", ephemeral: true });
    return false;
  }
}

async function handleApplicationInteraction(interaction) {
  if (interaction.isStringSelectMenu() && interaction.customId === "application:create") {
    if (!interaction.guildId) return false;
    const config = await getGuild(interaction.guildId);
    if (!config?.applicationReviewChannelId) {
      await interaction.reply({ content: "The application system has not been configured yet.", ephemeral: true }); return true;
    }
    const type = interaction.values[0];
    const form = getApplicationForm(config, type);
    if (!form) { await interaction.reply({ content: "That application type is unavailable.", ephemeral: true }); return true; }
    const existing = await getOpenApplication(interaction.guildId, interaction.user.id);
    if (existing) { await interaction.reply({ content: "You already have an application under review: **" + existing.id + "**.", ephemeral: true }); return true; }
    const application = {
      id: "APP-" + Date.now().toString(36).toUpperCase() + "-" + interaction.user.id.slice(-4),
      guildId: interaction.guildId, userId: interaction.user.id, username: interaction.user.username,
      avatarUrl: interaction.user.displayAvatarURL({ extension: "png", size: 128 }), type, status: "pending",
      createdAt: new Date().toISOString(), answers: [], currentQuestionIndex: 0,
    };
    await saveApplication(application);
    await startApplicationDM(interaction, application, form);
    return true;
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith("application:choice:")) {
    const [, , applicationId, indexText] = interaction.customId.split(":");
    const index = Number(indexText);
    const application = await getApplication(applicationId);
    if (!application || application.userId !== interaction.user.id || application.status !== "pending") {
      await interaction.reply({ content: "That application is no longer available." }).catch(() => {}); return true;
    }
    if (application.dmChannelId && interaction.channelId !== application.dmChannelId) {
      await interaction.reply({ content: "That application question is no longer active." }).catch(() => {}); return true;
    }
    if (application.currentQuestionIndex !== index) {
      await interaction.reply({ content: "Please answer the current application question first." }).catch(() => {}); return true;
    }
    const form = getApplicationForm(await getGuild(application.guildId), application.type);
    const question = form?.questions[index];
    if (!question || question.type !== "choice") { await interaction.reply({ content: "That application question is unavailable." }).catch(() => {}); return true; }
    const answers = [...(application.answers || [])];
    answers[index] = { question: question.label, value: interaction.values[0] === "yes" ? "Yes" : "No" };
    const updated = await updateApplication(application.id, { answers });
    const nextIndex = index + 1;
    if (nextIndex < form.questions.length) {
      try {
        await interaction.update({ content: "", embeds: applicationQuestionMessage(updated, form, nextIndex).embeds, components: applicationQuestionMessage(updated, form, nextIndex).components });
        await updateApplication(application.id, { currentQuestionIndex: nextIndex });
      } catch (error) {
        console.error("Unable to send next application question:", error);
      }
      return true;
    }
    return completeApplication(interaction, updated, form);
  }

  if (interaction.isButton() && interaction.customId.startsWith("application:")) {
    if (!interaction.guildId) return false;
    const [, action, applicationId] = interaction.customId.split(":");
    if (!["accept", "deny"].includes(action)) return false;
    const config = await getGuild(interaction.guildId);
    if (!config || !canReviewApplication(interaction.member, config)) {
      await interaction.reply({ content: "You do not have permission to review applications.", ephemeral: true }); return true;
    }
    const application = await getApplication(applicationId);
    if (!application || application.guildId !== interaction.guildId) {
      await interaction.reply({ content: "That application could not be found.", ephemeral: true }); return true;
    }
    if (application.status !== "pending") {
      await interaction.reply({ content: "This application has already been **" + application.status + "**.", ephemeral: true }); return true;
    }
    const form = getApplicationForm(config, application.type) || { name: application.type };
    const accepted = action === "accept";
    const updated = await updateApplication(application.id, { status: accepted ? "accepted" : "denied", reviewedBy: interaction.user.id, reviewedAt: new Date().toISOString() });
    await interaction.update(buildDecisionMessage(updated, form, accepted, interaction.user.id));
    const applicant = await interaction.client.users.fetch(application.userId).catch(() => null);
    if (applicant) await applicant.send({ embeds: [new EmbedBuilder().setColor(0xA435FF).setTitle("Application " + (accepted ? "Accepted" : "Denied")).setDescription("Your **" + form.name + "** has been **" + (accepted ? "accepted" : "denied") + "** by <@" + interaction.user.id + ">.\n\nApplication ID: **" + application.id + "**").setTimestamp()] }).catch(() => {});
    return true;
  }

  return false;
}

async function handleApplicationMessage(message) {
  if (!message || message.author?.bot || message.guildId || !message.channel?.isDMBased()) return false;

  const applications = await getOpenApplicationsForDM(message.author.id, message.channel.id);
  const application = applications[0];
  if (!application) return false;

  const form = getApplicationForm(await getGuild(application.guildId), application.type);
  const index = Number(application.currentQuestionIndex);
  const question = form?.questions[index];
  if (!question || question.type !== "text") {
    await message.reply("Please use the dropdown on the current application question to answer it.").catch(() => {});
    return true;
  }
  if (message.content.length > 1000) {
    await message.reply("Your answer is too long. Please keep your answer under 1000 characters and send it again.").catch(() => {});
    return true;
  }
  const value = message.content.trim();
  if (!value) {
    await message.reply("Please provide an answer before continuing.").catch(() => {});
    return true;
  }

  const answers = [...(application.answers || [])];
  answers[index] = { question: question.label, value };
  const updated = await updateApplication(application.id, { answers });
  const nextIndex = index + 1;
  if (nextIndex < form.questions.length) {
    try {
      await sendApplicationQuestion(message.author, updated, form, nextIndex);
      await message.reply(`Answer received. Moving to question ${nextIndex + 1}/${form.questions.length}.`).catch(() => {});
    } catch (error) {
      console.error("Unable to send next application DM:", error);
      await message.reply("I couldn't send the next application question. Please make sure your DMs are enabled and contact staff if the issue continues.").catch(() => {});
    }
    return true;
  }

  await completeApplication(message, updated, form);
  return true;
}

async function getOpenApplicationsForDM(userId, dmChannelId) {
  const { getOpenApplicationsByUser } = require("./store");
  return getOpenApplicationsByUser(userId, dmChannelId);
}

module.exports = {
  DEFAULT_APPLICATIONS,
  getApplications,
  getApplicationForm,
  applicationPanel,
  applicationReviewMessage,
  buildDecisionMessage,
  buildApplicationModal,
  canReviewApplication,
  handleApplicationInteraction,
  handleApplicationMessage,
};
