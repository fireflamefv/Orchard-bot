'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.ORCHARD_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'orchard-scoped-settings-'));
const settings=require('../dashboard/lib/settings');
const a='800000000000000001',b='800000000000000002';
(async()=>{
 await settings.saveSettings({timezone:'Pacific/Auckland',theme:'light'});
 await Promise.all([settings.saveSettings({timezone:'Europe/London'},a),settings.saveSettings({timezone:'America/New_York'},b),settings.saveSettings({theme:'light'},a)]);
 assert.equal(settings.getSettingsSync(a).timezone,'Europe/London');assert.equal(settings.getSettingsSync(a).theme,'light');
 assert.equal(settings.getSettingsSync(b).timezone,'America/New_York');assert.equal(settings.getSettingsSync(b).theme,'dark');
 assert.equal(settings.getSettingsSync().timezone,'Pacific/Auckland');assert.equal(settings.getSettingsSync().theme,'light');
 await assert.rejects(settings.saveSettings({timezone:'invalid'},a));assert.equal(settings.getSettingsSync(a).timezone,'Europe/London');
 assert.throws(()=>settings.getSettingsSync('__proto__'),/Invalid authorized server/);
 console.log('Scoped settings isolate concurrent server updates and preserve legacy settings.');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(process.env.ORCHARD_DATA_DIR,{recursive:true,force:true}));
