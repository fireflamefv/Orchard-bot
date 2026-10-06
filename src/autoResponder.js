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
  {
    id: "buy-nitro",
    trigger: "!buynitro",
    exactMatch: true,
    response: "# You can either buy Nitro Permanently with the link below or Boost the server\n\nSend [this kofi](https://ko-fi.com/orchard_client) a minimum of 7 dollars\n\n|| https://ko-fi.com/orchard_client ||",
    enabled: true,
  },
  {
    id: "faq",
    trigger: "!faq",
    exactMatch: true,
    responseType: "embed",
    embed: {
      title: "❓ Frequently Asked Questions",
      description: [
        "**⚠️ READ BEFORE OPENING A TICKET**",
        "",
        "**If your question is answered below, please do not open a ticket.**",
        "Repeated tickets may result in a ticket blacklist.",
        "",
        "======================================================",
        "",
        "**❓ How do I install Orchard?**",
        "",
        "> Follow the **[Orchard Client Installation Tutorial](https://www.youtube.com/watch?v=r-MT2AiC2vI)**.",
        "",
        "**Required:**",
        "",
        "- Fabric Installer: [https://fabricmc.net/use/installer/](https://fabricmc.net/use/installer/)",
        "- Fabric API: [https://modrinth.com/mod/fabric-api](https://modrinth.com/mod/fabric-api)",
        "",
        "**❓ Where do I download Orchard?**",
        "",
        "> Use the **[📨 Download Channel](https://discord.com/channels/1134025077634125874/1453587959298265262)**.",
        "",
        "**❓ I need an Orchard config.**",
        "",
        "> Check the **[📂 Configs Channel](https://discord.com/channels/1134025077634125874/1512710879559553116)** for community-made configs. Official developer configs will have \"GOAT\" tag.",
        "",
        "**Do not open a ticket for configs.**",
        "",
        "**❓ How do I open Orchard?**",
        "",
        "> Press **RShift** to open Orchard GUI.",
        "",
        "**❓ Orchard isn't working. What should I do?**",
        "If the watermark does not appear, check:",
        "",
        "> - Mods are in the correct folder.",
        "> - Required files are installed.",
        "> - Minecraft version is correct.",
        "> - You are using Fabric Loader, not vanilla.",
        "",
        "**❓ I found a bug or have a suggestion.**",
        "",
        "> Do not open a ticket.",
        "> Report bugs in the **[🐛 Bugs & Issues Channel](https://discord.com/channels/1134025077634125874/1516757793871495228)**.",
        "> Send suggestions in the **[🧠 Suggestions Channel](https://discord.com/channels/1134025077634125874/1513220745059242125)**.",
        "",
        "**❓ How can I get Orchard+?**",
        "",
        "> As of September 26, 2026, Orchard+ is available only to selected individuals meeting specific criteria. It may be available for purchase in the future.",
        "",
        "**❓ Is Orchard safe?**",
        "",
        "> Orchard is distributed through the official server/download channels. If you find a security issue or malicious file, provide evidence to staff.",
        "",
        "**❓ Still need help?**",
        "",
        "> If your question isn't answered above, open a ticket and our support team will assist."
      ].join("\n")
    },
    enabled: true,
  },
];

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
  const configuredResponders = Array.isArray(config?.autoResponders) ? config.autoResponders : [];
  const responders = configuredResponders.length ? configuredResponders : DEFAULT_AUTO_RESPONDERS;

  for (const responder of responders) {
    if (!matchesTrigger(message.content, responder)) continue;

    // Always use the current built-in FAQ so older persisted FAQ configurations
    // cannot reintroduce malformed Markdown links.
    const defaultResponder = DEFAULT_AUTO_RESPONDERS.find(item => item.id === responder.id);
    const responderToSend = responder.id === "faq" && defaultResponder
      ? { ...defaultResponder, ...responder, embed: { ...(defaultResponder.embed || {}), ...(responder.embed || {}) } }
      : responder;

    if (responderToSend?.responseType === "embed" && responderToSend.embed) {
      await message.channel.send({
        embeds: [{
          color: 0xA435FF,
          title: responderToSend.embed.title,
          description: responderToSend.embed.description,
        }],
      });
    } else {
      const response = String(responderToSend?.response ?? "");
      if (!response.trim()) continue;
      await message.channel.send({ content: response });
    }
    return true;
  }

  return false;
}

module.exports = {
  DEFAULT_AUTO_RESPONDERS,
  matchesTrigger,
  handleAutoResponderMessage,
};
