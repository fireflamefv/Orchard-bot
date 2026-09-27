const { getGuild } = require("./store");

const DEFAULT_AUTO_RESPONDERS = [
  {
    id: "download-help",
    trigger: "How do I download",
    exactMatch: false,
    response: "<#1453587959298265262> or <#1519008598263332964> if you are currently a booster",
    enabled: true,
  },
  {
    id: "download-help-where",
    trigger: "Where do I download",
    exactMatch: false,
    response: "<#1453587959298265262> or <#1519008598263332964> if you are currently a booster",
    enabled: true,
  },
  {
    id: "download-help-how-can",
    trigger: "How can I download",
    exactMatch: false,
    response: "<#1453587959298265262> or <#1519008598263332964> if you are currently a booster",
    enabled: true,
  },
];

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
  const responders = Array.isArray(config?.autoResponders)
    ? config.autoResponders
    : DEFAULT_AUTO_RESPONDERS;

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
  DEFAULT_AUTO_RESPONDERS,
  matchesTrigger,
  handleAutoResponderMessage,
};
