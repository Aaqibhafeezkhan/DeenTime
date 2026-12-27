const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','script-core.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
function createStatus(){const classes=new Set(['hidden']);return{textContent:'',classList:{add(c){classes.add(c);},remove(c){classes.delete(c);},contains(c){return classes.has(c);}}};}
function load(storage,status=null){const c={PrayTimes:class{setMethod(){}adjust(){}getTimes(){return{};}},window:{localStorage:storage},document:{addEventListener(){},getElementById(id){return id==='settingsStorageStatus'?status:null;}},console};vm.createContext(c);vm.runInContext(source,c);return c;}
const disabledStatus=createStatus();
const disabled=load({getItem(){throw Error('blocked');},setItem(){throw Error('blocked');},removeItem(){throw Error('blocked');}},disabledStatus);
assert.doesNotThrow(()=>disabled.loadSettings());assert.equal(vm.runInContext('userSettings.timeZone',disabled),'Asia/Riyadh');
vm.runInContext("userSettings.timeFormat = '12h'",disabled);
assert.equal(disabled.saveSettings(),false);
assert.equal(vm.runInContext('userSettings.timeFormat',disabled),'12h','in-memory setting should remain usable when storage fails');
assert.match(disabledStatus.textContent,/could not be saved/i);
assert.match(disabledStatus.textContent,/this session only/i);
assert.equal(disabledStatus.classList.contains('hidden'),false);
let failWrite=true;const store=new Map();const recoveringStatus=createStatus();
const recovering=load({getItem(k){return store.has(k)?store.get(k):null;},setItem(k,v){if(failWrite)throw Error('quota');store.set(k,v);},removeItem(k){store.delete(k);}},recoveringStatus);
assert.equal(recovering.saveSettings(),false);
assert.equal(recoveringStatus.classList.contains('hidden'),false);
failWrite=false;
vm.runInContext("userSettings.calcMethod = 'ISNA'",recovering);
assert.equal(recovering.saveSettings(),true);
assert.equal(recoveringStatus.textContent,'');
assert.equal(recoveringStatus.classList.contains('hidden'),true);
assert.equal(JSON.parse(store.get('deenTimeSettings')).calcMethod,'ISNA');
const malformed=load({getItem(){return'{bad';},setItem(){},removeItem(){}});assert.doesNotThrow(()=>malformed.loadSettings());assert.equal(vm.runInContext('userSettings.calcMethod',malformed),'MWL');
const valid=load({getItem(){return JSON.stringify({timeZone:'Asia/Kolkata',timeFormat:'12h'});},setItem(){},removeItem(){}});valid.loadSettings();assert.equal(vm.runInContext('userSettings.timeZone',valid),'Asia/Kolkata');assert.equal(vm.runInContext('userSettings.timeFormat',valid),'12h');
assert.match(html,/id="settingsStorageStatus"[^>]*role="status"[^>]*aria-live="polite"/);
console.log('Settings storage failure and recovery tests passed');
