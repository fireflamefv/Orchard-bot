'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
process.env.ORCHARD_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'orchard-auto-test-'));
const ar=require('../src/autoresponder');
const actor={id:'11111111-1111-4111-8111-111111111111',username:'admin.test'};
const r=(over={})=>({id:crypto.randomUUID(),enabled:true,trigger:'hello',wildcard:false,type:'text',text:'Hi {user} in {server} {everyone}',embed:null,reactions:[],ignoredChannels:[],ignoredRoles:[],requiredRoles:[],cooldownSeconds:10,...over});
let sent=[],reacted=[],perms=true;const channel={id:'800000000000000101',name:'general',parentId:null,permissionsFor:()=>({has:()=>perms}),send:async p=>{sent.push(p);}};
const guild={name:'Orchard',members:{me:{},cache:new Map()},roles:{cache:new Map()},channels:{cache:new Map()}};
const message={guildId:'guild-a',channelId:channel.id,content:'hello',author:{id:'800000000000000201',username:'Example',bot:false},member:{roles:{cache:new Map()}},guild,channel,react:async x=>reacted.push(x)};
(async()=>{
 const a=r(), b=r({trigger:'{*}',text:'fallback'}), config={enabled:true,ignoredChannels:[],rules:[a,b]};
 assert.equal(ar.validate(config).errors.length,0);assert.ok(ar.validate({...config,rules:[r({text:'x'.repeat(2001)})]}).errors.length);assert.ok(ar.validate({...config,rules:[r({type:'reaction',reactions:['1','2','3','4']})]}).errors.length);
 assert.equal((await ar.save('guild-a',config,0,actor)).revision,1);assert.equal(ar.read('guild-b').config.enabled,false);await assert.rejects(ar.save('guild-a',config,0,actor),/changed in another session/);
 const paired=await Promise.all([ar.handle({...message,author:{...message.author,id:'800000000000000299'}},10000),ar.handle({...message,author:{...message.author,id:'800000000000000299'}},10000)]);assert.deepEqual(paired.map(x=>x.status).sort(),['cooldown','sent']);sent=[];
 assert.equal((await ar.handle(message,10000)).status,'sent');assert.equal(sent[0].content,'Hi <@800000000000000201> in Orchard @everyone');assert.deepEqual(sent[0].allowedMentions,{parse:[]});assert.equal((await ar.handle(message,10001)).status,'cooldown');assert.equal((await ar.handle({...message,author:{...message.author,id:'800000000000000202'}},10001)).status,'sent');
 assert.equal((await ar.handle({...message,author:{...message.author,bot:true}},20000)).status,'ignored');assert.equal((await ar.handle({...message,webhookId:'99999'},20000)).status,'ignored');assert.equal((await ar.handle({...message,guildId:null},20000)).status,'ignored');
 assert.equal(ar.matches(a,'Say hello'),false);assert.equal(ar.matches({...a,wildcard:true},'Say HELLO!'),true);assert.equal(ar.matches(b,'anything'),true);
 let cur=ar.read('guild-a');await ar.save('guild-a',{...config,ignoredChannels:[channel.id]},cur.revision,actor);assert.equal((await ar.handle(message,30000)).status,'ignored');assert.equal((await ar.handle({...message,channelId:'800000000000000104',channel:{...channel,parentId:channel.id}},30000)).status,'ignored');
 cur=ar.read('guild-a');await ar.save('guild-a',{enabled:true,ignoredChannels:[],rules:[r({ignoredRoles:['800000000000000777']}),b]},cur.revision,actor);const withRole={...message,member:{roles:{cache:new Map([['800000000000000777',{}]])}}};await ar.handle(withRole,40000);assert.equal(sent.at(-1).content,'fallback');
 cur=ar.read('guild-a');await ar.save('guild-a',{enabled:true,ignoredChannels:[],rules:[r({requiredRoles:['800000000000000778']}),b]},cur.revision,actor);await ar.handle({...message,member:null},50000);assert.equal(sent.at(-1).content,'fallback');
 const reaction=r({type:'reaction',reactions:['👋','✅']});cur=ar.read('guild-a');await ar.save('guild-a',{enabled:true,ignoredChannels:[],rules:[reaction]},cur.revision,actor);assert.equal((await ar.handle(message,60000)).status,'sent');assert.deepEqual(reacted,['👋','✅']);
 const embed=r({type:'embed',embed:{title:'Welcome {username}',description:'Hi {user}',fields:[]}});cur=ar.read('guild-a');await ar.save('guild-a',{enabled:true,ignoredChannels:[],rules:[embed]},cur.revision,actor);assert.equal((await ar.handle(message,70000)).status,'sent');assert.equal(sent.at(-1).embeds[0].title,'Welcome Example');
 const components=r({type:'components',text:'Hi {username}'});cur=ar.read('guild-a');await ar.save('guild-a',{enabled:true,ignoredChannels:[],rules:[components]},cur.revision,actor);assert.equal((await ar.handle(message,80000)).status,'sent');assert.equal(sent.at(-1).components[0].type,10);assert.equal(sent.at(-1).flags,32768);
 perms=false;assert.equal((await ar.handle(message,90000)).status,'permissions');perms=true;
 // allowedChannels: a rule only fires in the listed channels, threads following their parent
 const scoped=r({trigger:'scoped',allowedChannels:[channel.id]});
 cur=ar.read('guild-a');await ar.save('guild-a',{enabled:true,ignoredChannels:[],rules:[scoped]},cur.revision,actor);
 assert.equal((await ar.handle({...message,content:'scoped'},95000)).status,'sent');
 assert.equal((await ar.handle({...message,content:'scoped',channelId:'800000000000000105',channel:{...channel,parentId:'800000000000000999'}},95010)).status,'no-match');
 assert.equal((await ar.handle({...message,content:'scoped',channelId:'800000000000000106',channel:{...channel,parentId:channel.id}},106000)).status,'sent');
 assert.ok(ar.validate({enabled:true,ignoredChannels:[],rules:[r({allowedChannels:['nope']})]}).errors.length,'invalid allowed channel IDs rejected');
 // Components V2 trees: text, separator, link buttons, container with media gallery
 const tree={id:crypto.randomUUID(),enabled:true,trigger:'tree',wildcard:false,type:'components',text:'',embed:null,reactions:[],allowedChannels:[],ignoredChannels:[],ignoredRoles:[],requiredRoles:[],cooldownSeconds:0,components:[
  {kind:'text',content:'Hi {username}'},
  {kind:'separator',divider:true},
  {kind:'links',links:[{label:'Docs',url:'https://example.com'}]},
  {kind:'container',accent:'#a435ff',children:[{kind:'text',content:'inside'},{kind:'media',urls:['https://example.com/a.png']}]},
 ]};
 cur=ar.read('guild-a');await ar.save('guild-a',{enabled:true,ignoredChannels:[],rules:[tree]},cur.revision,actor);
 assert.equal((await ar.handle({...message,content:'tree'},96000)).status,'sent');
 const treeSent=sent.at(-1);
 assert.equal(treeSent.flags,32768);assert.deepEqual(treeSent.components.map(c=>c.type),[10,14,1,17]);
 assert.equal(treeSent.components[0].content,'Hi Example');assert.equal(treeSent.components[1].divider,true);
 assert.equal(treeSent.components[2].components[0].url,'https://example.com');
 assert.equal(treeSent.components[3].accent_color,0xa435ff);
 assert.deepEqual(treeSent.components[3].components.map(c=>c.type),[10,12]);
 assert.equal(treeSent.components[3].components[1].items[0].media.url,'https://example.com/a.png');
 assert.equal(ar.componentTotals(tree.components).count,6);
 const badComponents=over=>ar.validate({enabled:true,ignoredChannels:[],rules:[{...tree,...over}]}).errors.length;
 assert.ok(badComponents({components:[{kind:'container',children:[{kind:'container',children:[{kind:'text',content:'x'}]}]}]}),'nested containers rejected');
 assert.ok(badComponents({components:[{kind:'links',links:[]}]}),'empty link buttons rejected');
 assert.ok(badComponents({components:[{kind:'text',content:'x'.repeat(4001)}]}),'oversized component text rejected');
 assert.ok(badComponents({components:[{kind:'media',urls:['file:///etc/passwd']}]}),'non-HTTP media rejected');
 assert.ok(badComponents({components:Array.from({length:21},()=>({kind:'separator',divider:true}))}),'too many components rejected');
 assert.ok(badComponents({components:[{kind:'sep'}]}),'unknown component kind rejected');
 const child=require('node:child_process').execFileSync(process.execPath,['-e',"if(require('./src/autoresponder').read('guild-a').config.rules[0].type!=='components')process.exit(1)"],{cwd:path.resolve(__dirname,'..'),env:process.env});assert.ok(child);
 assert.equal(fs.statSync(path.join(process.env.ORCHARD_DATA_DIR,'autoresponder.json')).mode&0o777,0o600);fs.writeFileSync(path.join(process.env.ORCHARD_DATA_DIR,'autoresponder.json'),'{broken');assert.throws(()=>ar.read('guild-a'),/invalid/);
 console.log('Autoresponder matching, channel scoping, Components V2 trees, cooldown, persistence and mocked Discord tests passed.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(process.env.ORCHARD_DATA_DIR,{recursive:true,force:true}));
