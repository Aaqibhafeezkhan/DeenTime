const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','script-core.js'),'utf8');
function load(storage){const c={PrayTimes:class{setMethod(){}adjust(){}getTimes(){return{};}},window:{localStorage:storage},document:{addEventListener(){},getElementById(){return null;}},console};vm.createContext(c);vm.runInContext(source,c);return c;}
const disabled=load({getItem(){throw Error('blocked');},setItem(){throw Error('blocked');},removeItem(){throw Error('blocked');}});
assert.doesNotThrow(()=>disabled.loadSettings());assert.equal(vm.runInContext('userSettings.timeZone',disabled),'Asia/Riyadh');assert.doesNotThrow(()=>disabled.saveSettings());
const malformed=load({getItem(){return'{bad';},setItem(){},removeItem(){}});assert.doesNotThrow(()=>malformed.loadSettings());assert.equal(vm.runInContext('userSettings.calcMethod',malformed),'MWL');
const valid=load({getItem(){return JSON.stringify({timeZone:'Asia/Kolkata',timeFormat:'12h'});},setItem(){},removeItem(){}});valid.loadSettings();assert.equal(vm.runInContext('userSettings.timeZone',valid),'Asia/Kolkata');assert.equal(vm.runInContext('userSettings.timeFormat',valid),'12h');
console.log('Settings storage failure and recovery tests passed');
