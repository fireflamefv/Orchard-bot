const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Events,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");
const {
  getGuild,
  getOpenApplication,
  saveApplication,
  getApplication,
  updateApplication,
} = require("./store");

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
      { id: "q5", label: "Are you doing or have you done anything for us before (e.g Media, Tester, Orchard+)?", type: "text", placeholder: "Tell us what you have done for Orchard." },
      { id: "q6", label: "Why should we make you support staff?", type: "text", placeholder: "Explain why you should be support staff." },
      { id: "q7", label: "What skills would you say make you a good support staff?", type: "text", placeholder: "Tell us about your relevant skills." },
      { id: "q8", label: "What is your greatest strength?", type: "text", placeholder: "Describe your greatest strength." },
      { id: "q9", label: "What is your greatest weakness?", type: "text", placeholder: "Describe your greatest weakness." },
      { id: "q10", label: "1. Can you promise to be active and handle all tickets professionally and with composure?", type: "text", placeholder: "Answer honestly." },
      { id: "q11", label: "Did you use AI? AI is strictly prohibited and will result in an ecosystem blacklist.", type: "text", placeholder: "Answer honestly." },
      { id: "q12", label: "Did you lie in this application?", type: "text", placeholder: "Answer honestly." },
      { id: "q13", label: "Would you also like to be a chat moderator?", type: "text", placeholder: "Answer honestly." },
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

function getApplications(config) {
  return config?.applications || DEFAULT_APPLICATIONS;
}

function getApplicationForm(config, type) {
  return getApplications(config)[type] || null;
}

function applicationPanel(config) {
  const applications = getApplications(config);
  const options = Object.entries(applications).slice(0, 25).map(([value, form]) => ({
    label: form.name.slice(0, 100),
    value,
    description: (form.description || "Submit an application.").slice(0, 100),
    emoji: form.emoji || "📝",
  }));

  return {
    embeds: [new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle("Orchard Applications")
      .setDescription([
        "**Want to apply for a position?**",
        "",
        "Select an application below and complete the form.",
        "",
        "Please answer every question honestly and provide enough detail for staff to review your application.",
        "",
        "You can only have one application under review at a time.",
      ].join("\n"))
      .setFooter({ text: "Orchard Applications" })],
    components: options.length ? [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("application:create")
        .setPlaceholder("Select an application")
        .addOptions(options),
    )] : [],
  };
}

function applicationQuestionMessage(application, form, index) {
  const question = form.questions[index];
  const total = form.questions.length;
  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(form.name)
    .setDescription([
      `${index + 1}/${total}. ${question.label}`,
      "",
      question.type === "choice"
        ? "To answer this question please select an option from the dropdown below."
        : "To answer this question please click the button below.",
    ].join("\n"));

  if (question.type === "choice") {
    return {
      embeds: [embed],
      components: [new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`application:choice:${application.id}:${index}`)
          .setPlaceholder("Select an option...")
          .addOptions(question.options.map(option => ({ label: option, value: option.toLowerCase() }))),
      )],
    };
  }

  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`application:answer:${application.id}:${index}`)
        .setLabel("Answer question")
        .setStyle(ButtonStyle.Primary),
    )],
  };
}

function buildApplicationAnswerModal(application, form, index) {
  const question = form.questions[index];
  return new ModalBuilder()
    .setCustomId(`application:question:${application.id}:${index}`)
    .setTitle(form.name.slice(0, 45))
    .addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId("answer")
        .setLabel("Your answer")
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder((question.placeholder || "Your answer").slice(0, 100))
        .setRequired(true)
        .setMaxLength(1000),
    ));
}

function applicationReviewMessage(application, form) {
  const applicantName = application.username || application.userName || application.userId;
  const title = `${applicantName}'s ${form.name} Application Submitted`;
  const embeds = [];
  let currentFields = [];
  let currentLength = 0;

  for (const [index, answer] of application.answers.entries()) {
    const field = {
      name: `${index + 1}. ${answer.question}`,
      value: answer.value?.slice(0, 1024) || "No answer provided",
      inline: false,
    };
    const fieldLength = field.name.length + field.value.length;
    if (currentFields.length && currentLength + fieldLength > 5000) {
      embeds.push(new EmbedBuilder().setColor(0x202225).setTitle(title).addFields(currentFields));
      currentFields = [];
      currentLength = 0;
    }
    currentFields.push(field);
    currentLength += fieldLength;
  }

  const submittedAt = new Date(application.createdAt);
  const joinedAt = application.joinedAt ? new Date(application.joinedAt) : null;
  const joinedText = joinedAt && !Number.isNaN(joinedAt.getTime())
    ? `<t:${Math.floor(joinedAt.getTime() / 1000)}:R>`
    : "Unknown";
  const details = [
    `User ID: ${application.userId}`,
    `Username: ${application.username || `<@${application.userId}>`}`,
    `Duration: ${application.duration || "0s"}`,
    `Joined guild: ${joinedText}`,
    `Submitted: <t:${Math.floor(submittedAt.getTime() / 1000)}:R>`,
  ].join("\n");

  if (currentFields.length + 1 > 0) {
    if (currentLength + details.length + 20 > 5000 && currentFields.length) {
      embeds.push(new EmbedBuilder().setColor(0x202225).setTitle(title).addFields(currentFields));
      currentFields = [];
    }
    currentFields.push({ name: "Submission Details", value: details, inline: false });
  }
  if (currentFields.length) embeds.push(new EmbedBuilder().setColor(0x202225).setTitle(title).addFields(currentFields));
  if (!embeds.length) embeds.push(new EmbedBuilder().setColor(0x202225).setTitle(title));

  embeds[embeds.length - 1].setFooter({ text: "Application Review" });
  if (application.avatarUrl) embeds[0].setThumbnail(application.avatarUrl);

  return {
    embeds,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`application:accept:${application.id}`)
        .setLabel("Accept")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`application:deny:${application.id}`)
        .setLabel("Deny")
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`application:accept_reason:${application.id}`)
        .setLabel("Accept with reason")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`application:deny_reason:${application.id}`)
        .setLabel("Deny with reason")
        .setStyle(ButtonStyle.Danger),
    )],
  };
}

function buildDecisionMessage(application, form, accepted, reviewerId, reason = null) {
  return {
    embeds: [new EmbedBuilder()
      .setColor(accepted ? 0x57f287 : 0xed4245)
      .setTitle(`${form.name} • ${accepted ? "Accepted" : "Denied"}`)
      .setDescription([
        `Applicant: <@${application.userId}>`,
        `Application ID: \`${application.id}\``,
        `Reviewed by: <@${reviewerId}>`,
        reason ? `Reason: ${reason}` : null,
      ].filter(Boolean).join("\n"))
      .setTimestamp()],
    components: [],
  };
}

function buildApplicationModal(type, form) {
  return buildApplicationAnswerModal({ id: `new-${Date.now().toString(36)}` }, form, 0);
}

function canReviewApplication(member, config) {
  return Boolean(
    member?.permissions?.has(PermissionFlagsBits.ManageChannels)
      || member?.roles?.cache?.has(config?.staffRoleId),
  );
}

async function handleApplicationInteraction(interaction) {
  if (!interaction.guildId) return false;

  if (interaction.isStringSelectMenu() && interaction.customId === "application:create") {
    const config = await getGuild(interaction.guildId);
    if (!config?.applicationReviewChannelId) {
      await interaction.reply({ content: "The application system has not been configured yet.", ephemeral: true });
      return true;
    }
    const type = interaction.values[0];
    const form = getApplicationForm(config, type);
    if (!form) {
      await interaction.reply({ content: "That application type is unavailable.", ephemeral: true });
      return true;
    }
    const existing = await getOpenApplication(interaction.guildId, interaction.user.id);
    if (existing) {
      await interaction.reply({ content: "You already have an application under review: **" + existing.id + "**.", ephemeral: true });
      return true;
    }

    const id = "APP-" + Date.now().toString(36).toUpperCase() + "-" + interaction.user.id.slice(-4);
    const application = {
      id,
      guildId: interaction.guildId,
      userId: interaction.user.id,
      username: interaction.user.username,
      avatarUrl: interaction.user.displayAvatarURL({ extension: "png", size: 128 }),
      type,
      status: "pending",
      createdAt: new Date().toISOString(),
      answers: [],
    };
    await saveApplication(application);
    await interaction.reply({ ...applicationQuestionMessage(application, form, 0), ephemeral: true });
    return true;
  }

  if (interaction.isButton() && interaction.customId.startsWith("application:answer:")) {
    const [, , , applicationId, indexText] = interaction.customId.split(":");
    const index = Number(indexText);
    const application = await getApplication(applicationId);
    if (!application || application.userId !== interaction.user.id || application.status !== "pending") {
      await interaction.reply({ content: "That application is no longer available.", ephemeral: true });
      return true;
    }
    const config = await getGuild(interaction.guildId);
    const form = getApplicationForm(config, application.type);
    if (!form?.questions[index]) {
      await interaction.reply({ content: "That application question is unavailable.", ephemeral: true });
      return true;
    }
    await interaction.showModal(buildApplicationAnswerModal(application, form, index));
    return true;
  }

  if (interaction.isModalSubmit() && interaction.customId.startsWith("application:question:")) {
    const [, , , applicationId, indexText] = interaction.customId.split(":");
    const index = Number(indexText);
    const application = await getApplication(applicationId);
    if (!application || application.userId !== interaction.user.id || application.status !== "pending") {
      await interaction.reply({ content: "That application is no longer available.", ephemeral: true });
      return true;
    }
    const config = await getGuild(interaction.guildId);
    const form = getApplicationForm(config, application.type);
    const question = form?.questions[index];
    if (!question) {
      await interaction.reply({ content: "That application question is unavailable.", ephemeral: true });
      return true;
    }
    const answers = [...(application.answers || [])];
    answers[index] = { question: question.label, value: interaction.fields.getTextInputValue("answer") };
    const updated = await updateApplication(application.id, { answers });
    const nextIndex = index + 1;
    if (nextIndex < form.questions.length) {
      await interaction.reply({ ...applicationQuestionMessage(updated, form, nextIndex), ephemeral: true });
      return true;
    }
    return submitCompletedApplication(interaction, updated, form);
  }

  if (interaction.isStringSelectMenu() && interaction.customId.startsWith("application:choice:")) {
    const [, , , applicationId, indexText] = interaction.customId.split(":");
    const index = Number(indexText);
    const application = await getApplication(applicationId);
    if (!application || application.userId !== interaction.user.id || application.status !== "pending") {
      await interaction.reply({ content: "That application is no longer available.", ephemeral: true });
      return true;
    }
    const config = await getGuild(interaction.guildId);
    const form = getApplicationForm(config, application.type);
    const question = form?.questions[index];
    if (!question || question.type !== "choice") {
      await interaction.reply({ content: "That application question is unavailable.", ephemeral: true });
      return true;
    }
    const answers = [...(application.answers || [])];
    answers[index] = { question: question.label, value: interaction.values[0] === "yes" ? "Yes" : "No" };
    const updated = await updateApplication(application.id, { answers });
    const nextIndex = index + 1;
    if (nextIndex < form.questions.length) {
      await interaction.update({ ...applicationQuestionMessage(updated, form, nextIndex) });
      return true;
    }
    return submitCompletedApplication(interaction, updated, form, true);
  }

  if (interaction.isButton() && interaction.customId.startsWith("application:")) {
    const [, action, applicationId] = interaction.customId.split(":");
    if (!["accept", "deny"].includes(action)) return false;
    const config = await getGuild(interaction.guildId);
    if (!config || !canReviewApplication(interaction.member, config)) {
      await interaction.reply({ content: "You do not have permission to review applications.", ephemeral: true });
      return true;
    }
    const application = await getApplication(applicationId);
    if (!application || application.guildId !== interaction.guildId) {
      await interaction.reply({ content: "That application could not be found.", ephemeral: true });
      return true;
    }
    if (application.status !== "pending") {
      await interaction.reply({ content: "This application has already been **" + application.status + "**.", ephemeral: true });
      return true;
    }
    const form = getApplicationForm(config, application.type) || { name: application.type };
    const accepted = action === "accept";
    const updated = await updateApplication(application.id, {
      status: accepted ? "accepted" : "denied",
      reviewedBy: interaction.user.id,
      reviewedAt: new Date().toISOString(),
    });
    await interaction.update(buildDecisionMessage(updated, form, accepted, interaction.user.id));
    const applicant = await interaction.client.users.fetch(application.userId).catch(() => null);
    if (applicant) {
      await applicant.send({
        embeds: [new EmbedBuilder()
          .setColor(accepted ? 0x57f287 : 0xed4245)
          .setTitle("Application " + (accepted ? "Accepted" : "Denied"))
          .setDescription("Your **" + form.name + "** has been **" + (accepted ? "accepted" : "denied") + "** by <@" + interaction.user.id + ">.\n\nApplication ID: **" + application.id + "**")
          .setTimestamp()],
      }).catch(() => {});
    }
    return true;
  }

  return false;
}

async function submitCompletedApplication(interaction, application, form, updateExisting = false) {
  const reviewChannel = await interaction.guild.channels.fetch(
    (await getGuild(interaction.guildId))?.applicationReviewChannelId,
  ).catch(() => null);
  if (!reviewChannel?.isTextBased()) {
    await interaction.reply({ content: "The configured application review channel could not be found.", ephemeral: true });
    return true;
  }

  const reviewMessage = await reviewChannel.send(applicationReviewMessage(application, form));
  const saved = await updateApplication(application.id, {
    reviewChannelId: reviewChannel.id,
    reviewMessageId: reviewMessage.id,
    completedAt: new Date().toISOString(),
  });
  const content = "Your **" + form.name + "** has been submitted. Your application ID is **" + saved.id + "**.";
  if (updateExisting) await interaction.update({ content, embeds: [], components: [] });
  else await interaction.reply({ content, ephemeral: true });
  return true;
}

function installApplicationInteractionHandler() {
  if (Client.prototype.__orchardApplicationHandlerInstalled) return;
  const originalOn = Client.prototype.on;
  Client.prototype.on = function orchardInteractionListener(event, listener) {
    if (event !== Events.InteractionCreate || listener.__orchardApplicationWrapped) {
      return originalOn.call(this, event, listener);
    }
    const wrapped = async interaction => {
      const handled = await handleApplicationInteraction(interaction).catch(error => {
        console.error(error);
        return false;
      });
      if (!handled) return listener(interaction);
    };
    wrapped.__orchardApplicationWrapped = true;
    return originalOn.call(this, event, wrapped);
  };
  Client.prototype.__orchardApplicationHandlerInstalled = true;
}

installApplicationInteractionHandler();

module.exports = {
  DEFAULT_APPLICATIONS,
  getApplications,
  getApplicationForm,
  applicationPanel,
  applicationReviewMessage,
  buildDecisionMessage,
  buildApplicationModal,
  canReviewApplication,
};
