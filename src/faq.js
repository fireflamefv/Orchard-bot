const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle
} = require("discord.js");
const { getGuild, setGuild } = require("./store");

const CATEGORIES = ["support", "report", "billing", "miscellaneous", "bug_report"];
const CATEGORY_LABELS = { support:"Support", report:"Report", billing:"Billing", miscellaneous:"Miscellaneous", bug_report:"Bug Report" };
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
  config.faqs = config.faqs.map((x,i)=>({...x, id:String(x.id||("faq-"+i)), categories:Array.isArray(x.categories)?x.categories.filter(c=>CATEGORIES.includes(c)):["support"], enabled:x.enabled!==false, order:Number.isFinite(Number(x.order))?Number(x.order):(i+1)*10}));
  config.bugReportGuidelines = typeof config.bugReportGuidelines==="string" ? config.bugReportGuidelines : DEFAULT_BUG_GUIDELINES;
  return config;
}
async function getConfig(guildId) { const raw=(await getGuild(guildId))||{}; const c=normalizeFaqs({...raw}); if(!Array.isArray(raw.faqs)||typeof raw.bugReportGuidelines!=="string") await setGuild(guildId,c); return c; }
async function saveConfig(guildId,c) { normalizeFaqs(c); await setGuild(guildId,c); return c; }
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
    new ButtonBuilder().setCustomId("faq:continue:"+topic+":"+panelMessageId).setLabel("Still Need Help? Create Ticket").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId("faq:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary)
  ));
  const desc=faqs.length ? "Select a question below to view its answer. You can return to this list to view other answers." : "There are no FAQ entries configured for this category. You can continue to create a ticket.";
  return {embeds:[warningEmbed(),new EmbedBuilder().setColor(0xA435FF).setDescription(desc)],components:rows};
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
function ticketModal(topic,panelMessageId,form) {
  const {ModalBuilder,TextInputBuilder,TextInputStyle,ActionRowBuilder}=require("discord.js");
  return new ModalBuilder().setCustomId("ticket:form:"+topic+":"+panelMessageId).setTitle(form.title).addComponents(form.fields.map(field=>new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(field.id).setLabel(field.label).setStyle(TextInputStyle.Paragraph).setPlaceholder(field.placeholder).setRequired(true).setMaxLength(1000))));
}
async function handleFAQInteraction(i, ticketForm) {
  if(!i.customId?.startsWith("faq:")) return false;
  const parts=i.customId.split(":"), action=parts[1];
  if(action==="cancel") { await i.update({content:"FAQ suggestions cancelled. No ticket was created.",embeds:[],components:[]}); return true; }
  if(action==="question" && i.isStringSelectMenu()) {
    const [, ,topic,panelId,page,id]=parts, c=await getConfig(i.guildId);
    const faq=c.faqs.find(x=>x.id===i.values[0] && x.enabled!==false && x.categories.includes(topic));
    if(!faq) { await i.reply({content:"That FAQ is no longer available. Please return to the question list.",ephemeral:true}); return true; }
    return i.update({embeds:[warningEmbed(),new EmbedBuilder().setColor(0xA435FF).setTitle(faq.question).setDescription(faq.answer.slice(0,4096))],components:[
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:back:"+topic+":"+panelId+":"+page).setLabel("Back to FAQ Questions").setStyle(ButtonStyle.Secondary)),
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:continue:"+topic+":"+panelId).setLabel("Still Need Help? Create Ticket").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("faq:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary))
    ]});
  }
  if(action==="page" || action==="back") {
    const topic=parts[2], panelId=parts[3], page=Number(parts[4]||0), c=await getConfig(i.guildId);
    return i.update(userFaqPayload(c,topic,panelId,page));
  }
  if(action==="continue" || action==="bug-continue") {
    const topic=action==="bug-continue"?"bug_report":parts[2], panelId=action==="bug-continue"?parts[2]:parts[3], form=ticketForm(topic);
    if(!form) { await i.update({content:"That ticket type is unavailable.",embeds:[],components:[]}); return true; }
    return i.showModal(ticketModal(topic,panelId,form));
  }
  return false;
}

function adminHome(c,page=0) {
  const entries=[...c.faqs].sort((a,b)=>a.order-b.order), pages=Math.max(1,Math.ceil(entries.length/25)), p=Math.min(Math.max(0,page),pages-1), chunk=entries.slice(p*25,(p+1)*25);
  const components=[];
  components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("faq:admin:select:"+p).setPlaceholder("Select an FAQ to manage").addOptions(chunk.length?chunk.map(x=>({label:x.question.slice(0,100),value:x.id,description:(x.enabled===false?"Disabled":"Enabled")+" • "+x.categories.join(", ")})):[{label:"No FAQs configured",value:"none"}])));
  components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:admin:add").setLabel("Create FAQ").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("faq:admin:guidelines").setLabel("Edit Bug Report Guidelines").setStyle(ButtonStyle.Secondary)));
  if(pages>1) components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:admin:page:"+(p-1)).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(p===0),new ButtonBuilder().setCustomId("faq:admin:page:"+(p+1)).setLabel("Next").setStyle(ButtonStyle.Secondary).setDisabled(p===pages-1)));
  components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("cp:main").setLabel("Back to Control Panel").setStyle(ButtonStyle.Secondary)));
  return {embeds:[new EmbedBuilder().setColor(0xA435FF).setTitle("❓ FAQ Management").setDescription("Create, edit, organize, enable or disable FAQ entries. Changes are saved automatically.")],components};
}
function faqDetail(x,page=0) {
  return {embeds:[new EmbedBuilder().setColor(0xA435FF).setTitle("FAQ Entry").setDescription("**Question**\n"+x.question+"\n\n**Answer**\n"+x.answer.slice(0,2500)).addFields(
    {name:"Categories",value:x.categories.map(k=>CATEGORY_LABELS[k]).join(", ")||"None",inline:true},
    {name:"Status",value:x.enabled===false?"Disabled":"Enabled",inline:true},
    {name:"Display order",value:String(x.order),inline:true}
  )],components:[
    new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:admin:edit:"+x.id+":"+page).setLabel("Edit Question & Answer").setStyle(ButtonStyle.Primary),new ButtonBuilder().setCustomId("faq:admin:categories:"+x.id+":"+page).setLabel("Assign Categories").setStyle(ButtonStyle.Secondary)),
    new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:admin:toggle:"+x.id+":"+page).setLabel(x.enabled===false?"Enable":"Disable").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("faq:admin:delete:"+x.id+":"+page).setLabel("Delete").setStyle(ButtonStyle.Danger)),
    new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:admin:up:"+x.id+":"+page).setLabel("Move Up").setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId("faq:admin:down:"+x.id+":"+page).setLabel("Move Down").setStyle(ButtonStyle.Secondary),new ButtonBuilder().setCustomId("faq:admin:home:"+page).setLabel("FAQ List").setStyle(ButtonStyle.Secondary))
  ]};
}
function faqModal(id,title,question="",answer="") {
  const q=new TextInputBuilder().setCustomId("question").setLabel("FAQ question").setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(200);
  const a=new TextInputBuilder().setCustomId("answer").setLabel("FAQ answer").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(4000);
  if(question) q.setValue(String(question).slice(0,200));
  if(answer) a.setValue(String(answer).slice(0,4000));
  return new ModalBuilder().setCustomId(id).setTitle(title).addComponents(
    new ActionRowBuilder().addComponents(q),
    new ActionRowBuilder().addComponents(a)
  );
}
async function isHighStaff(i,c) {
  const roles=Array.isArray(c.highStaffRoleIds)&&c.highStaffRoleIds.length?c.highStaffRoleIds:(c.highStaffRoleId?[c.highStaffRoleId]:[]);
  if(roles.some(id=>i.member?.roles?.cache?.has(id))) return true;
  if(!i.replied&&!i.deferred) await i.reply({content:"Only configured High Staff roles can manage FAQs.",ephemeral:true});
  return false;
}
async function handleFAQModal(i) {
  if(!i.customId?.startsWith("faq:modal:")) return false;
  const c=await getConfig(i.guildId); if(!(await isHighStaff(i,c))) return true;
  const parts=i.customId.split(":"), action=parts[2];
  if(action==="guidelines") { c.bugReportGuidelines=i.fields.getTextInputValue("value"); await saveConfig(i.guildId,c); return i.reply({content:"Bug Report Guidelines updated.",ephemeral:true}); }
  const question=i.fields.getTextInputValue("question").trim(), answer=i.fields.getTextInputValue("answer").trim();
  if(!question||!answer) return i.reply({content:"Both the question and answer are required.",ephemeral:true});
  if(action==="add") {
    const id="faq-"+Date.now().toString(36);
    c.faqs.push({id,question,answer,categories:["support"],enabled:true,order:Math.max(0,...c.faqs.map(x=>x.order))+10});
    await saveConfig(i.guildId,c);
    return i.reply({content:"FAQ created. Assign its ticket categories from FAQ Management.",ephemeral:true});
  }
  if(action==="edit") {
    const entry=c.faqs.find(x=>x.id===parts[3]); if(!entry) return i.reply({content:"FAQ entry not found.",ephemeral:true});
    entry.question=question; entry.answer=answer; await saveConfig(i.guildId,c);
    return i.reply({content:"FAQ updated.",ephemeral:true});
  }
  return false;
}
async function handleFAQAdmin(i) {
  if(!i.customId?.startsWith("faq:admin:")) return false;
  const c=await getConfig(i.guildId); if(!(await isHighStaff(i,c))) return true;
  const parts=i.customId.split(":"), action=parts[2];
  if(action==="page"||action==="home") return i.update(adminHome(c,Number(parts[3]||0)));
  if(action==="add") return i.showModal(faqModal("faq:modal:add","Create FAQ"));
  if(action==="guidelines") return i.showModal(new ModalBuilder().setCustomId("faq:modal:guidelines").setTitle("Edit Bug Report Guidelines").addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("value").setLabel("Guidelines").setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(4000).setValue(c.bugReportGuidelines.slice(0,4000)))));
  if(action==="select" && i.isStringSelectMenu()) { const x=c.faqs.find(y=>y.id===i.values[0]); if(!x)return i.reply({content:"FAQ entry not found.",ephemeral:true}); return i.update(faqDetail(x,Number(parts[3]||0))); }
  const id=parts[3], page=Number(parts[4]||0), x=c.faqs.find(y=>y.id===id);
  if(action==="edit") { if(!x)return i.reply({content:"FAQ entry not found.",ephemeral:true}); return i.showModal(faqModal("faq:modal:edit:"+id,"Edit FAQ",x.question,x.answer)); }
  if(action==="categories") {
    if(!x)return i.reply({content:"FAQ entry not found.",ephemeral:true});
    return i.update({embeds:[new EmbedBuilder().setColor(0xA435FF).setTitle("Assign FAQ Categories").setDescription("Choose every ticket category where this FAQ should appear.")],components:[
      new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId("faq:admin:savecategories:"+id+":"+page).setPlaceholder("Select ticket categories").setMinValues(1).setMaxValues(CATEGORIES.length).addOptions(CATEGORIES.map(k=>({label:CATEGORY_LABELS[k],value:k,default:x.categories.includes(k)})))),
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:admin:home:"+page).setLabel("Cancel").setStyle(ButtonStyle.Secondary))
    ]});
  }
  if(action==="savecategories"&&i.isStringSelectMenu()) { if(!x)return i.reply({content:"FAQ entry not found.",ephemeral:true}); x.categories=i.values.filter(k=>CATEGORIES.includes(k)); await saveConfig(i.guildId,c); return i.update(faqDetail(x,page)); }
  if(!x)return i.reply({content:"FAQ entry not found.",ephemeral:true});
  if(action==="toggle") x.enabled=x.enabled===false;
  else if(action==="delete") c.faqs=c.faqs.filter(y=>y.id!==id);
  else if(action==="up"||action==="down") {
    const sorted=[...c.faqs].sort((a,b)=>a.order-b.order), n=sorted.findIndex(y=>y.id===id), other=sorted[n+(action==="up"?-1:1)];
    if(other) { const old=x.order; x.order=other.order; other.order=old; }
  } else return false;
  await saveConfig(i.guildId,c);
  return i.update(action==="delete"?adminHome(c,page):faqDetail(x,page));
}
async function handleFAQInteraction(i,ticketForm) {
  if(i.customId?.startsWith("faq:admin:")) return handleFAQAdmin(i);
  return handleFAQInteractionUser(i,ticketForm);
}
async function handleFAQInteractionUser(i,ticketForm) {
  if(!i.customId?.startsWith("faq:")) return false;
  return handleFAQInteractionImpl(i,ticketForm);
}
async function handleFAQInteractionImpl(i,ticketForm) {
  if(i.customId.startsWith("faq:admin:")) return false;
  const parts=i.customId.split(":"), action=parts[1];
  if(action==="cancel") { await i.update({content:"FAQ suggestions cancelled. No ticket was created.",embeds:[],components:[]}); return true; }
  if(action==="question"&&i.isStringSelectMenu()) {
    const [, ,topic,panelId,page]=parts, c=await getConfig(i.guildId), faq=c.faqs.find(x=>x.id===i.values[0]&&x.enabled!==false&&x.categories.includes(topic));
    if(!faq) return i.reply({content:"That FAQ is no longer available.",ephemeral:true});
    return i.update({embeds:[warningEmbed(),new EmbedBuilder().setColor(0xA435FF).setTitle(faq.question).setDescription(faq.answer.slice(0,4096))],components:[
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:back:"+topic+":"+panelId+":"+page).setLabel("Back to FAQ Questions").setStyle(ButtonStyle.Secondary)),
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("faq:continue:"+topic+":"+panelId).setLabel("Still Need Help? Create Ticket").setStyle(ButtonStyle.Success),new ButtonBuilder().setCustomId("faq:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary))
    ]});
  }
  if(action==="page"||action==="back") { const c=await getConfig(i.guildId); return i.update(userFaqPayload(c,parts[2],parts[3],Number(parts[4]||0))); }
  if(action==="continue"||action==="bug-continue") { const topic=action==="bug-continue"?"bug_report":parts[2], panelId=action==="bug-continue"?parts[2]:parts[3], form=ticketForm(topic); if(!form)return i.update({content:"That ticket type is unavailable.",embeds:[],components:[]}); return i.showModal(ticketModal(topic,panelId,form)); }
  return false;
}
module.exports={DEFAULT_FAQS,DEFAULT_BUG_GUIDELINES,normalizeFaqs,getConfig,adminHome,startFAQ,handleFAQInteraction,handleFAQModal};
