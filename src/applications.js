const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");

const DEFAULT_APPLICATIONS = {
  staff: {
    name: "Staff Team",
    description: "Apply to join the Orchard staff team.",
    emoji: "🛡️",
    questions: [
      { id: "q1", label: "Question 1", placeholder: "Your answer" },
      { id: "q2", label: "Question 2", placeholder: "Your answer" },
      { id: "q3", label: "Question 3", placeholder: "Your answer" },
      { id: "q4", label: "Question 4", placeholder: "Your answer" },
      { id: "q5", label: "Question 5", placeholder: "Your answer" },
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

function applicationReviewMessage(application, form) {
  const applicantName = application.username || application.userName || application.userId;
  const title = `${applicantName}'s ${form.name} Application Submitted`;
  const fields = application.answers.map((answer, index) => ({
    name: `${index + 1}. ${answer.question}`,
    value: answer.value?.slice(0, 1024) || "No answer provided",
    inline: false,
  }));

  const submittedAt = new Date(application.createdAt);
  const duration = application.duration || "0s";
  const joinedAt = application.joinedAt ? new Date(application.joinedAt) : null;
  const joinedText = joinedAt && !Number.isNaN(joinedAt.getTime())
    ? `<t:${Math.floor(joinedAt.getTime() / 1000)}:R>`
    : "Unknown";

  fields.push({
    name: "Submission Details",
    value: [
      `User ID: ${application.userId}`,
      `Username: ${application.username || `<@${application.userId}>`}`,
      `Duration: ${duration}`,
      `Joined guild: ${joinedText}`,
      `Submitted: <t:${Math.floor(submittedAt.getTime() / 1000)}:R>`,
    ].join("\n"),
    inline: false,
  });

  const embed = new EmbedBuilder()
    .setColor(0x202225)
    .setTitle(title)
    .addFields(fields)
    .setFooter({ text: "Application Review" });

  if (application.avatarUrl) embed.setThumbnail(application.avatarUrl);

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(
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
      ),
    ],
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
  const modal = new ModalBuilder()
    .setCustomId(`application:form:${type}`)
    .setTitle(form.name.slice(0, 45));

  modal.addComponents(...form.questions.slice(0, 5).map(question => new ActionRowBuilder().addComponents(
    new TextInputBuilder()
      .setCustomId(question.id)
      .setLabel(question.label.slice(0, 45))
      .setStyle(TextInputStyle.Paragraph)
      .setPlaceholder((question.placeholder || "").slice(0, 100))
      .setRequired(true)
      .setMaxLength(1000),
  )));

  return modal;
}

function canReviewApplication(member, config) {
  return Boolean(
    member?.permissions?.has(PermissionFlagsBits.ManageChannels)
      || member?.roles?.cache?.has(config?.staffRoleId),
  );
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
};
