const fs = require("node:fs/promises");
const path = require("node:path");

const dataDir = process.env.ORCHARD_DATA_DIR ? path.resolve(process.env.ORCHARD_DATA_DIR) : path.join(process.cwd(), "data");
const dataFile = path.join(dataDir, "tickets.json");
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
    return data;
  } catch (error) {
    if (error.code === "ENOENT") return { guilds: {}, tickets: {}, applications: {} };
    // Fall back to the .bak backup if the main file is corrupt (never lose history).
    try {
      const backup = JSON.parse(await fs.readFile(dataFile + ".bak", "utf8"));
      console.error(`[store] data/tickets.json was corrupt (${error.message}); restored from .bak`);
      return backup;
    } catch {
      const quarantine = dataFile + ".corrupt-" + Date.now();
      try { await fs.rename(dataFile, quarantine); } catch { /* best effort */ }
      console.error(`[store] data/tickets.json unreadable; quarantined to ${path.basename(quarantine)}. Starting fresh.`);
      return { guilds: {}, tickets: {}, applications: {} };
    }
  }
}

async function writeFileAtomic(file, contents) {
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try { await fs.copyFile(file, file + ".bak"); } catch { /* file may not exist yet */ }
  try {
    await fs.writeFile(tmp, contents);
    await fs.rename(tmp, file);
  } finally {
    try { await fs.unlink(tmp); } catch { /* tmp already renamed or never created */ }
  }
}

function save(data) {
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(path.dirname(dataFile), { recursive: true });
    await writeFileAtomic(dataFile, JSON.stringify(data, null, 2));
  });
  return writeQueue;
}

/**
 * Run a read-modify-write cycle inside the shared write queue. `mutator(data)` may return a
 * new object (preferred) or mutate in place; either way the result is persisted atomically.
 * Returns the persisted data object. Added for the analytics system.
 */
function updateData(mutator) {
  const run = writeQueue.then(async () => {
    const data = await readData();
    const next = (await mutator(data)) || data;
    await fs.mkdir(path.dirname(dataFile), { recursive: true });
    await writeFileAtomic(dataFile, JSON.stringify(next, null, 2));
    return next;
  });
  // Keep the queue alive even when a mutator throws so later saves are not blocked.
  writeQueue = run.catch(() => {});
  return run;
}

/**
 * Apply `updater` to a single ticket (by channel id) inside the write queue.
 * Returns the updated ticket, or null when not found.
 */
async function updateTicket(channelId, updater) {
  let updated = null;
  await updateData(data => {
    if (!data.tickets || !data.tickets[channelId]) return data;
    const next = updater({ ...data.tickets[channelId] });
    if (next) { data.tickets[channelId] = next; updated = next; }
    return data;
  });
  return updated;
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

async function closeTicket(channelId, closedBy = null, closedByName = null) {
  const data = await readData();
  if (!data.tickets[channelId]) return null;
  data.tickets[channelId].status = "closed";
  data.tickets[channelId].closedAt = new Date().toISOString();
  if (closedBy) {
    data.tickets[channelId].closedBy = closedBy;
    if (closedByName) data.tickets[channelId].closedByName = closedByName;
  }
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
  // Added for the analytics system (additive only):
  updateData,
  updateTicket,
  readData,
  getOpenApplication,
  getOpenApplicationsByUser,
  getPendingApplications,
  saveApplication,
  getApplication,
  updateApplication,
};
