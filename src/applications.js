const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder,
  PermissionFlagsBits, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} = require("discord.js");

const DEFAULT_APPLICATIONS = {
  staff: {
    name: "Staff Application", description: "Apply to join the Orchard staff team.", emoji: "🛡️",
    questions: [
      { id: "age", label: "How old are you?", placeholder: "Enter your age." },
      { id: "timezone", label: "What is your timezone?", placeholder: "Example: NZST / UTC+12." },
      { id: "activity", label: "How active are you?", placeholder: "Tell us how often you can be active." },
      { id: "experience", label: "What staff experience do you have?", placeholder: "Tell us about relevant experience." },
      { id: "why", label: "Why should we choose you?", placeholder: "Explain why you would be a good fit." },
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
    embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle("Orchard Applications").setDescription([
      "**Want to apply for a position?**", "",
      "Select an application below and complete the form.", "",
      "Please answer every question honestly and provide enough detail for staff to review your application.", "",
      "You can only have one application under review at a time.",
    ].join("\n")).setFooter({ text: "Orchard Applications" })],
    components: options.length ? [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId("application:create").setPlaceholder("Select an application").addOptions(options),
    )] : [],
  };
}

function applicationReviewMessage(application, form) {
  return {
    embeds: [new EmbedBuilder().setColor(0xfaa61a).setTitle(form.name + " • Pending Review")
      .setDescription("Application from <@" + application.userId + ">\n\n**Application ID:** `" + application.id + "`")
      .addFields(application.answers.map(answer => ({ name: answer.question, value: answer.value.slice(0, 1024) || "No answer provided", inline: false })))
      .setTimestamp(new Date(application.createdAt))
      .setFooter({ text: "Use the buttons below to review this application." })],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("application:accept:" + application.id).setLabel("Accept").setStyle(ButtonStyle.Success).setEmoji("✅"),
      new ButtonBuilder().setCustomId("application:deny:" + application.id).setLabel("Deny").setStyle(ButtonStyle.Danger).setEmoji("❌"),
    )],
  };
}

function buildDecisionMessage(application, form, accepted, reviewerId) {
  return { embeds: [new EmbedBuilder().setColor(accepted ? 0x57f287 : 0xed4245)
    .setTitle(form.name + " • " + (accepted ? "Accepted" : "Denied"))
    .setDescription(["Applicant: <@" + application.userId + ">", "Application ID: `" + application.id + "`", "Reviewed by: <@" + reviewerId + ">"].join("\n")).setTimestamp()], components: [] };
}

function buildApplicationModal(type, form) {
  const modal = new ModalBuilder().setCustomId("application:form:" + type).setTitle(form.name.slice(0, 45));
  modal.addComponents(...form.questions.slice(0, 5).map(question => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(question.id).setLabel(question.label.slice(0, 45)).setStyle(TextInputStyle.Paragraph)
      .setPlaceholder((question.placeholder || "").slice(0, 100)).setRequired(true).setMaxLength(1000),
  )));
  return modal;
}

function canReviewApplication(member, config) {
  return Boolean(member?.permissions?.has(PermissionFlagsBits.ManageChannels) || member?.roles?.cache?.has(config?.staffRoleId));
}

module.exports = { DEFAULT_APPLICATIONS, getApplications, getApplicationForm, applicationPanel, applicationReviewMessage, buildDecisionMessage, buildApplicationModal, canReviewApplication };