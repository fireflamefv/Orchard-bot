const { getGuild } = require("./store");

/**
 * Auto responder entries are stored per guild in the guild config as:
 * {
 *   id: "rules",
 *   trigger: "!rules",
 *   exactMatch: true,
 *   response: "Your response here.",
 *   enabled: true
 * }
 *
 * Responses are deliberately sent as normal Discord messages, not embeds.
 * Plain text, links, and direct image URLs are supported by Discord's normal
 * message handling. Additional response types can be added later without
 * changing the trigger matching logic.
 */

function normalize(value) {
  return String(value ?? "").trim().toLowerCase();
}

function matchesTrigger(messageContent, responder) {
  const content = normalize(messageContent);
  const trigger = normalize(responder?.trigger);

  if (!content || !trigger || responder?.enabled === false) return false;

  if (responder.exactMatch) return content === trigger;
  return content.includes(trigger);
}

async function handleAutoResponderMessage(message) {
  if (!message || message.author?.bot || !message.guildId || !message.channel?.isTextBased()) return false;

  const config = await getGuild(message.guildId);
  const responders = Array.isArray(config?.autoResponders) ? config.autoResponders : [];

  for (const responder of responders) {
    if (!matchesTrigger(message.content, responder)) continue;

    const response = String(responder.response ?? "");
    if (!response.trim()) continue;

    await message.channel.send({ content: response });
    return true;
  }

  return false;
}

module.exports = {
  matchesTrigger,
  handleAutoResponderMessage,
};
