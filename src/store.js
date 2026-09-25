const fs = require("node:fs/promises");
const path = require("node:path");

const dataFile = path.join(process.cwd(), "data", "tickets.json");
let writeQueue = Promise.resolve();

async function readData() {
  try {
    const data = JSON.parse(await fs.readFile(dataFile, "utf8"));\n    data.warnings ||= {};\n    data.warningCounters ||= {};\n    return data;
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
  return data.guilds[guildId] || null;
}

async function setGuild(guildId, config) {
  const data = await readData();
  data.guilds[guildId] = {
    ...config,
    ticketCounters: config.ticketCounters || data.guilds[guildId]?.ticketCounters || {},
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
  return Object.values(data.applications || {}).find(
    application => application.guildId === guildId && application.userId === userId && application.status === "pending"
  ) || null;
}

async function getOpenApplicationsByUser(userId, dmChannelId = null) {
  const data = await readData();
  return Object.values(data.applications || {}).filter(application =>
    application.userId === userId
      && application.status === "pending"
      && (!dmChannelId || application.dmChannelId === dmChannelId)
  );
}

async function getPendingApplications() {
  const data = await readData();
  return Object.values(data.applications || {}).filter(application => application.status === "pending");
}

async function saveApplication(application) {
  const data = await readData();
  data.applications ||= {};
  data.applications[application.id] = application;
  await save(data);
  return application;
}

async function getApplication(applicationId) {
  const data = await readData();
  return data.applications?.[applicationId] || null;
}

async function updateApplication(applicationId, updates) {
  const data = await readData();
  if (!data.applications?.[applicationId]) return null;
  data.applications[applicationId] = { ...data.applications[applicationId], ...updates };
  await save(data);
  return data.applications[applicationId];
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
