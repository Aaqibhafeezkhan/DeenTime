const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'..','script-core.js'),'utf8');
let requests=0; const handlers={};
const elements=new Proxy({}, {get(target,key){return target[key] ||= {addEventListener(type,fn){handlers[String(key)]=fn;},classList:{add(){},remove(){},toggle(){}},style:{},set value(v){this._value=v;},get value(){return this._value||'';},set textContent(v){this._text=v;}};}});
const context={
 PrayTimes:class{setMethod(){}adjust(){}getTimes(){return{fajr:'05:00',sunrise:'06:00',dhuhr:'12:00',asr:'15:00',maghrib:'18:00',isha:'20:00'};}},
 navigator:{geolocation:{getCurrentPosition(){requests++;}}},
 window:{DeviceOrientationEvent:undefined,matchMedia(){return{matches:false};},localStorage:{getItem(){return null;},setItem(){},removeItem(){}}},
 document:{addEventListener(){},getElementById(id){return elements[id];},querySelectorAll(){return[];}},
 console,setInterval(){return 1;},clearInterval(){},confirm(){return true;}
};
vm.createContext(context);vm.runInContext(source,context);context.setupEventListeners();
assert.equal(requests,0,'initialization must not request geolocation');
assert.equal(typeof handlers.detectLocationButton,'function');
handlers.detectLocationButton();
assert.equal(requests,1,'explicit action should invoke geolocation');
console.log('Explicit geolocation action tests passed');
