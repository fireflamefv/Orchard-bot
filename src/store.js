const fs = require("node:fs/promises");
const path = require("node:path");

const dataFile = path.join(process.cwd(), "data", "tickets.json");
let writeQueue = Promise.resolve();

const APPLICATION_QUESTION_TYPES = {
  staff: [
    "choice", "choice", "choice",
    "text", "text", "text", "text", "text", "text",
    "choice", "choice", "choice", "choice",
  ],
  media: ["text", "text", "text", "text", "text", "text"],
};

const STAFF_CHOICE_OPTIONS = {
  0: [
    { label: "10-12", value: "10-12" },
    { label: "13-14", value: "13-14" },
    { label: "15-16", value: "15-16" },
    { label: "17-18", value: "17-18" },
    { label: "19+", value: "19+" },
  ],
  1: ["Yes", "No"],
  2: ["Yes", "No"],
  9: ["Yes", "No"],
  10: ["Yes", "No"],
  11: ["Yes", "No"],
  12: ["Yes", "No"],
};

function canonicalApplicationType(type) {
  const value = String(type || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (value === "staff" || value.includes("support_staff") || value.includes("supportstaff") || value.includes("staff_application") || value === "support") return "staff";
  if (value === "media" || value.includes("media_rank") || value.includes("media_application")) return "media";
  return type;
}

function normalizeApplicationRecord(application) {
  if (!application || typeof application !== "object") return application;
  const canonicalType = canonicalApplicationType(application.type);
  return canonicalType === application.type ? application : { ...application, type: canonicalType };
}

function normalizeApplicationConfig(config) {
  if (!config?.applications || typeof config.applications !== "object") return config;

  const applications = { ...config.applications };
  for (const [applicationType, questionTypes] of Object.entries(APPLICATION_QUESTION_TYPES)) {
    const form = applications[applicationType];
    if (!form || !Array.isArray(form.questions)) continue;

    applications[applicationType] = {
      ...form,
      questions: form.questions.map((question, index) => {
        const expectedType = questionTypes[index];
        if (!expectedType) return question;

        const normalizedQuestion = {
          ...question,
          type: expectedType,
        };

        if (expectedType === "choice") {
          normalizedQuestion.options = STAFF_CHOICE_OPTIONS[index] || ["Yes", "No"];
        } else {
          delete normalizedQuestion.options;
        }

        return normalizedQuestion;
      }),
    };
  }

  return { ...config, applications };
}

async function readData() {
  try {
    const data = JSON.parse(await fs.readFile(dataFile, "utf8"));
    data.warnings ||= {};
    data.warningCounters ||= {};
    return data;
  } catch (error) {
    if (error.code === "ENOENT") return { guilds: {}, tickets: {}, applications: {}, warnings: {}, warningCounters: {} };
    throw error;
  }
}

function save(data) {
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(path.dirname(dataFile), { recursive: true });
    await fs.writeFile(dataFile, JSON.stringify(data, null, 2));
  });
  return writeQueue;
}

async function getGuild(guildId) {
  const data = await readData();
  return normalizeApplicationConfig(data.guilds[guildId] || null);
}

async function setGuild(guildId, config) {
  const data = await readData();
  const normalizedConfig = normalizeApplicationConfig(config);
  data.guilds[guildId] = {
    ...normalizedConfig,
    ticketCounters: normalizedConfig.ticketCounters || data.guilds[guildId]?.ticketCounters || {},
  };
  await save(data);
  return data.guilds[guildId];
}

async function getOpenTicket(guildId, ownerId) {
  const data = await readData();
  return Object.values(data.tickets).find(
    ticket => ticket.guildId === guildId && ticket.ownerId === ownerId && ticket.status === "open"
  ) || null;
}

async function nextTicketNumber(guildId, ticketType) {
  const data = await readData();
  const guild = data.guilds[guildId] || {};
  guild.ticketCounters ||= {};
  guild.ticketCounters[ticketType] = Number(guild.ticketCounters[ticketType] || 0) + 1;
  data.guilds[guildId] = guild;
  await save(data);
  return guild.ticketCounters[ticketType];
}

async function saveTicket(ticket) {
  const data = await readData();
  data.tickets[ticket.channelId] = ticket;
  await save(data);
  return ticket;
}

async function getTicket(channelId) {
  const data = await readData();
  return data.tickets[channelId] || null;
}

async function getOpenApplication(guildId, userId) {
  const data = await readData();
  const application = Object.values(data.applications || {}).find(
    application => application.guildId === guildId && application.userId === userId && application.status === "pending"
  ) || null;
  return normalizeApplicationRecord(application);
}

async function getOpenApplicationsByUser(userId, dmChannelId = null) {
  const data = await readData();
  return Object.values(data.applications || {})
    .filter(application =>
      application.userId === userId
        && application.status === "pending"
        && (!dmChannelId || application.dmChannelId === dmChannelId)
    )
    .map(normalizeApplicationRecord)
    .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
}

async function getPendingApplications() {
  const data = await readData();
  return Object.values(data.applications || {}).filter(application => application.status === "pending").map(normalizeApplicationRecord);
}

async function saveApplication(application) {
  const data = await readData();
  data.applications ||= {};
  data.applications[application.id] = {
    ...application,
    type: canonicalApplicationType(application.type),
  };
  await save(data);
  return normalizeApplicationRecord(data.applications[application.id]);
}

async function getApplication(applicationId) {
  const data = await readData();
  return normalizeApplicationRecord(data.applications?.[applicationId] || null);
}

async function updateApplication(applicationId, updates) {
  const data = await readData();
  if (!data.applications?.[applicationId]) return null;
  data.applications[applicationId] = {
    ...data.applications[applicationId],
    ...updates,
    type: canonicalApplicationType(updates.type || data.applications[applicationId].type),
  };
  await save(data);
  return normalizeApplicationRecord(data.applications[applicationId]);
}

async function getActiveWarnings(guildId, userId = null) {
  const data = await readData();
  const warnings = Object.values(data.warnings || {}).filter(warning =>
    warning.guildId === guildId && (!userId || warning.userId === userId)
  );
  return warnings;
}

async function getWarningById(guildId, warningId) {
  const data = await readData();
  const warning = data.warnings?.[warningId];
  return warning && warning.guildId === guildId ? warning : null;
}

async function createWarning(warning) {
  const data = await readData();
  data.warnings ||= {};
  data.warnings[warning.id] = warning;
  await save(data);
  return warning;
}

async function removeWarning(guildId, warningId, removal = {}) {
  const data = await readData();
  const warning = data.warnings?.[warningId];
  if (!warning || warning.guildId !== guildId) return null;
  delete data.warnings[warningId];
  await save(data);
  return { ...warning, ...removal };
}

async function nextWarningNumber() {
  const data = await readData();
  data.warningCounters ||= {};
  data.warningCounters.global = Number(data.warningCounters.global || 0) + 1;
  await save(data);
  return data.warningCounters.global;
}

async function closeTicket(channelId) {
  const data = await readData();
  if (!data.tickets[channelId]) return null;
  data.tickets[channelId].status = "closed";
  data.tickets[channelId].closedAt = new Date().toISOString();
  await save(data);
  return data.tickets[channelId];
}

module.exports = {
  getGuild,
  setGuild,
  getOpenTicket,
  nextTicketNumber,
  saveTicket,
  getTicket,
  closeTicket,
  getOpenApplication,
  getOpenApplicationsByUser,
  getPendingApplications,
  saveApplication,
  getApplication,
  updateApplication,
  getActiveWarnings,
  getWarningById,
  createWarning,
  removeWarning,
  nextWarningNumber,
};
