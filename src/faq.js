const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  StringSelectMenuBuilder
} = require("discord.js");
const { getGuild, setGuild } = require("./store");
const { getTicketPanel, buildTicketModal } = require("./ticketPanels");

const DEFAULT_FAQS = [
  { id:"install", question:"How do I install Orchard?", answer:"Follow the [Orchard Client Installation Tutorial](https://www.youtube.com/watch?v=r-MT2AiC2vI).\n\nRequired:\n- [Fabric Installer](https://fabricmc.net/use/installer/)\n- [Fabric API](https://modrinth.com/mod/fabric-api)", categories:["support","miscellaneous"], enabled:true, order:10 },
  { id:"download", question:"Where do I download Orchard?", answer:"Use the [📨 Download Channel](https://discord.com/channels/1134025077634125874/1453587959298265262).", categories:["support","miscellaneous"], enabled:true, order:20 },
  { id:"configs", question:"I need an Orchard config.", answer:"Check the [📂 Configs Channel](https://discord.com/channels/1134025077634125874/1512710879559553116) for community-made configs. Official developer configs will have the \"GOAT\" tag.\n\n**Important:** Do not open a ticket for configs.", categories:["support","miscellaneous"], enabled:true, order:30 },
  { id:"usage", question:"How do I open Orchard?", answer:"Press **RShift** to open the Orchard GUI.", categories:["support","miscellaneous"], enabled:true, order:40 },
  { id:"troubleshooting", question:"Orchard isn't working. What should I do?", answer:"If the watermark does not appear, check:\n- Mods are in the correct folder.\n- Required files are installed.\n- Minecraft version is correct.\n- You are using Fabric Loader, not vanilla.", categories:["support","miscellaneous"], enabled:true, order:50 },
  { id:"bugs-suggestions", question:"I found a bug or have a suggestion.", answer:"Do not open a ticket.\n\n- Report bugs in the [🐛 Bugs & Issues Channel](https://discord.com/channels/1134025077634125874/1516757793871495228).\n- Send suggestions in the [🧠 Suggestions Channel](https://discord.com/channels/1134025077634125874/1513220745059242125).", categories:["support","miscellaneous"], enabled:true, order:60 },
  { id:"orchard-plus", question:"How can I get Orchard+?", answer:"As of September 26, 2026, Orchard+ is available only to selected individuals meeting specific criteria. It may be available for purchase in the future.", categories:["billing","miscellaneous"], enabled:true, order:70 },
  { id:"security", question:"Is Orchard safe?", answer:"Orchard is distributed through the official server/download channels. If you find a security issue or malicious file, provide evidence to staff.", categories:["report","support"], enabled:true, order:80 },
  { id:"nitro-purchase", question:"How do I buy Orchard Nitro?", answer:"Send a minimum of $7 through [Ko-fi](https://ko-fi.com/orchard_client).", categories:["billing"], enabled:true, order:90 },
  { id:"minemen", question:"Does Orchard bypass Minemen?", answer:"Yes, almost all combat modules except for mace ones bypass Minemen anticheat without any issue as of September 25, 2026.", categories:["miscellaneous","support"], enabled:true, order:100 },
  { id:"ocean", question:"Does Orchard bypass Ocean?", answer:"The regular version of Orchard is not meant to bypass Ocean. Nitro Orchard is the version intended for Ocean compatibility. To check its current status, visit <#1492282757059969035>.", categories:["miscellaneous","support"], enabled:true, order:110 },
  { id:"download-versions", question:"How do I download Orchard?", answer:"Head towards:\n- <#1453587959298265262> for regular Orchard.\n- <#1519008598263332964> for Nitro Orchard.", categories:["support","miscellaneous"], enabled:true, order:120 },
  { id:"normal-ghost", question:"What is the difference between Normal and Ghost version?", answer:"The Normal version openly shows Orchard Client in the mod menu and logs. It is not designed to hide the client during a screenshare.\n\nThe Ghost version is designed specifically for screenshares and can disguise Orchard as another mod, except for API, dependency, Sodium/Vulkan.\n\nWhen it comes to anticheat compatibility, both Normal and Ghost perform at the same level.", categories:["miscellaneous","support"], enabled:true, order:130 },
  { id:"versions", question:"What are the different versions of Orchard?", answer:"There are currently two versions of Orchard Client.\n\n**Regular Orchard**\n- Available to everyone.\n- Includes almost all core modules.\n\n**Nitro Orchard**\n- Available to people who pay $7 through Ko-fi or boost Orchard's Discord server.\n- Includes additional modules and cloud config support.\n- Offers additional compatibility features.\n\n**Unreleased/Future Version – Orchard+**\n\nOrchard+ is planned as an injectable version of Orchard Client with additional PvP-focused modules. It is currently unreleased and is intended to be a paid version.", categories:["miscellaneous","billing"], enabled:true, order:140 }
];
const DEFAULT_BUG_GUIDELINES = [
  "**Bug Report Guidelines**",
  "",
  "A critical issue is one of the following:",
  "- A module that is completely non-functional.",
  "- A security flaw.",
  "- Crashes that you can prove are caused by Orchard specifically.",
  "",
  "Additional guidelines:",
  "- You may have your critical issue tag removed if we determine that the issue is not a major problem.",
  "- Make sure you are using the VERY latest version of Orchard before making a bug report.",
  "- When making a bug report, provide PROOF of the issue. Failure to provide proof may make the bug take much longer to fix.",
  "- If you cannot provide proof, provide a thorough and properly formed sentence explaining the issue. Do not just say \"fix pls\".",
  "- If you submit a bug report that has already been reported, your post will be deleted."
].join("\n");

function normalizeFaqs(config) {
  if (!Array.isArray(config.faqs)) config.faqs = DEFAULT_FAQS.map(x => ({...x, categories:[...x.categories]}));
  const SLUG = /^[a-z0-9][a-z0-9_-]{0,31}$/;
  config.faqs = config.faqs.slice(0, 100).map((x,i)=>{
    const id = String(x.id || ("faq-" + i)).slice(0, 64);
    const question = String(x.question || "").slice(0, 100) || `FAQ ${i + 1}`;
    const answer = String(x.answer || "").slice(0, 4000);
    const categories = [];
    for (const raw of Array.isArray(x.categories) ? x.categories : []) {
      const c = String(raw).trim().toLowerCase();
      if (SLUG.test(c) && !categories.includes(c) && categories.length < 10) categories.push(c);
    }
    return { id, question, answer, categories, enabled: x.enabled !== false, order: Number.isFinite(Number(x.order)) ? Number(x.order) : (i + 1) * 10 };
  });
  config.bugReportGuidelines = typeof config.bugReportGuidelines === "string" ? config.bugReportGuidelines.slice(0, 4096) : DEFAULT_BUG_GUIDELINES;
  return config;
}
async function getConfig(guildId) { const raw=(await getGuild(guildId))||{}; const c=normalizeFaqs({...raw}); if(!Array.isArray(raw.faqs)||typeof raw.bugReportGuidelines!=="string") await setGuild(guildId,c); return c; }
async function saveFaqs(guildId, patch) {
  const existing = (await getGuild(guildId)) || {};
  const merged = { ...existing };
  if (patch && Array.isArray(patch.faqs)) merged.faqs = patch.faqs;
  if (patch && typeof patch.bugReportGuidelines === "string") merged.bugReportGuidelines = patch.bugReportGuidelines;
  const normalized = normalizeFaqs(merged);
  return setGuild(guildId, normalized);
}
function warningEmbed() {
  return new EmbedBuilder().setColor(0xA435FF).setTitle("❓ FREQUENTLY ASKED QUESTIONS")
    .setDescription("**⚠️ READ BEFORE OPENING A TICKET**\n\nIf your question is answered below, please do not open a ticket. Repeated tickets may result in a ticket blacklist.");
}
function userFaqPayload(config,topic,panelMessageId,page=0) {
  const faqs=config.faqs.filter(x=>x.enabled!==false && x.categories.includes(topic)).sort((a,b)=>a.order-b.order);
  const pages=Math.max(1,Math.ceil(faqs.length/25)), safePage=Math.min(Math.max(0,page),pages-1), chunk=faqs.slice(safePage*25,(safePage+1)*25);
  const rows=[];
  if(chunk.length) rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("faq:question:"+topic+":"+panelMessageId+":"+safePage).setPlaceholder("Select a FAQ question").addOptions(chunk.map(x=>({label:x.question.slice(0,100),value:x.id})))));
  if(pages>1) rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("faq:page:"+topic+":"+panelMessageId+":"+(safePage-1)).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(safePage===0),
    new ButtonBuilder().setCustomId("faq:page:"+topic+":"+panelMessageId+":"+(safePage+1)).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(safePage===pages-1)
  ));
  rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("faq:continue:"+topic+":"+panelMessageId).setLabel("Still Need Help? Open a Ticket").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("faq:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary)
  ));
  const desc=faqs.length ? "Select a question below to view its answer. You can return to this list to view other answers." : "There are no FAQ entries configured for this category.";
  return {embeds:[warningEmbed(),new EmbedBuilder().setColor(0xA435FF).setDescription(desc),new EmbedBuilder().setColor(0xA435FF).setDescription("**❓ Still need help?**\n\nIf your question isn't answered above, open a ticket and our support team will assist.")],components:rows};
}
async function startFAQ(i,topic) {
  const c=await getConfig(i.guildId);
  if(topic==="bug_report") return i.reply({embeds:[new EmbedBuilder().setColor(0xA435FF).setTitle("Bug Report Guidelines").setDescription(c.bugReportGuidelines)],components:[new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("faq:bug-continue:"+i.message.id).setLabel("I Understand – Continue").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("faq:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary)
  )],ephemeral:true});
  const payload=userFaqPayload(c,topic,i.message.id,0);
  return i.reply({...payload,ephemeral:true});
}

async function handleFAQInteraction(i) {
  return handleFAQInteractionUser(i);
}
async function handleFAQInteractionUser(i) {
  if(!i.customId?.startsWith("faq:")) return false;
  return handleFAQInteractionImpl(i);
}
async function handleFAQInteractionImpl(i) {
  if(i.customId.startsWith("faq:admin:")) return false;
  const parts=i.customId.split(":"), action=parts[1];
  if(action==="cancel") { await i.update({content:"FAQ suggestions cancelled. No ticket was created.",embeds:[],components:[]}); return true; }
  if(action==="question"&&i.isStringSelectMenu()) {
    const [, ,topic,panelId,page]=parts, c=await getConfig(i.guildId), faq=c.faqs.find(x=>x.id===i.values[0]&&x.enabled!==false&&x.categories.includes(topic));
    if(!faq) return i.reply({content:"That FAQ is no longer available.",ephemeral:true});
    return i.update({embeds:[warningEmbed(),new EmbedBuilder().setColor(0xA435FF).setTitle(faq.question).setDescription(faq.answer.slice(0,4096))],components:[
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:back:"+topic+":"+panelId+":"+page).setLabel("Back to FAQ Questions").setStyle(ButtonStyle.Secondary)),
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:continue:"+topic+":"+panelId).setLabel("Still Need Help? Open a Ticket").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("faq:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary))
    ]});
  }
  if(action==="page"||action==="back") { const c=await getConfig(i.guildId); return i.update(userFaqPayload(c,parts[2],parts[3],Number(parts[4]||0))); }
  if(action==="continue"||action==="bug-continue") { const topic=action==="bug-continue"?"bug_report":parts[2], panelId=action==="bug-continue"?parts[2]:parts[3]; const panel=await getTicketPanel(i.guildId); const type=panel.types.find(t=>t.id===topic&&t.enabled); if(!type)return i.update({content:"That ticket type is unavailable.",embeds:[],components:[]}); return i.showModal(buildTicketModal(panel,type,panelId)); }
  return false;
}
module.exports={DEFAULT_FAQS,DEFAULT_BUG_GUIDELINES,normalizeFaqs,getConfig,saveFaqs,startFAQ,handleFAQInteraction};
