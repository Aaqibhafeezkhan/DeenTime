const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'script-core.js'), 'utf8');
function createContext() {
    const listeners = {};
    const elements = {};
    const context = {
        PrayTimes: class { setMethod() {} adjust() {} getTimes() { return { fajr: '05:00', sunrise: '06:00', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' }; } },
        document: { addEventListener() {}, getElementById(id) { return elements[id] || null; } },
        window: { addEventListener(type, listener) { (listeners[type] ||= []).push(listener); }, removeEventListener(type, listener) { listeners[type] = (listeners[type] || []).filter(item => item !== listener); } },
        navigator: {}, console, setInterval() { return 1; }, clearInterval() {}
    };
    vm.createContext(context); vm.runInContext(source, context);
    return { context, listeners, elements };
}
{
 const {context}=createContext();
 assert.equal(context.formatTimeForDisplay(new Date('2026-12-11T00:05:00Z'),'UTC','24h'),'00:05');
 assert.equal(context.formatTimeForDisplay(new Date('2026-12-11T12:05:00Z'),'UTC','24h'),'12:05');
 assert.equal(context.formatTimeForDisplay(new Date('2026-12-11T01:05:00Z'),'UTC','12h'),'01:05 AM');
 assert.equal(context.formatTimeForDisplay(new Date('2026-12-11T12:05:00Z'),'UTC','12h'),'12:05 PM');
}
{
 const {context}=createContext();
 assert.equal(context.getTimeZoneOffsetHours('America/New_York',new Date('2026-03-08T06:59:00Z')),-5);
 assert.equal(context.getTimeZoneOffsetHours('America/New_York',new Date('2026-03-08T07:01:00Z')),-4);
 for(const date of [new Date('2026-03-07T17:00:00Z'),new Date('2026-03-09T16:00:00Z'),new Date('2026-11-02T17:00:00Z')]) {
  const parts=context.getTimeZoneDateParts(date,'America/New_York');
  const instant=context.zonedTimeToDate(parts.year,parts.month,parts.day,12,30,'America/New_York');
  assert.equal(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'numeric',hourCycle:'h23'}).format(instant),'12:30');
 }
}
{
 const {context}=createContext(); vm.runInContext("userSettings.timeZone='UTC'",context);
 const today={fajr:'05:00',sunrise:'06:00',dhuhr:'12:00',asr:'15:00',maghrib:'18:00',isha:'20:00'},tomorrow={fajr:'05:10'};
 const after=context.getNextPrayerTarget(new Date('2026-12-11T23:00:00Z'),today,tomorrow);
 assert.equal(after.name,'fajr'); assert.equal(after.target.toISOString(),'2026-12-12T05:10:00.000Z');
 const before=context.getNextPrayerTarget(new Date('2026-12-12T04:59:00Z'),today,tomorrow);
 assert.equal(before.name,'fajr'); assert.equal(before.target.toISOString(),'2026-12-12T05:00:00.000Z');
 assert.ok(before.target>new Date('2026-12-12T04:59:00Z'));
}
{
 const {context,listeners,elements}=createContext();
 for(const id of ['compassStatus','compass','qiblaArrow']) elements[id]={textContent:'',style:{}};
 vm.runInContext('qiblaAngle=125',context); context.window.DeviceOrientationEvent=function DeviceOrientationEvent(){};
 context.enableDeviceCompass();
 assert.equal(listeners.deviceorientation.length,1); assert.equal(listeners.deviceorientationabsolute.length,1);
 context.enableDeviceCompass();
 assert.equal(listeners.deviceorientation.length,1); assert.equal(listeners.deviceorientationabsolute.length,1);
 listeners.deviceorientation[0]({alpha:30}); assert.match(elements.compassStatus.textContent,/active/i);
 listeners.deviceorientation[0]({alpha:null}); assert.match(elements.compassStatus.textContent,/fixed qibla direction remains available/i);
 context.disableDeviceCompass();
 assert.equal(listeners.deviceorientation.length,0); assert.equal(listeners.deviceorientationabsolute.length,0);
 assert.match(elements.compassStatus.textContent,/fixed qibla direction/i);
}
{
 const {context,elements}=createContext(); elements.compassStatus={textContent:''}; elements.qiblaArrow={style:{}};
 context.window.DeviceOrientationEvent=undefined; context.enableDeviceCompass();
 assert.match(elements.compassStatus.textContent,/unavailable.*fixed qibla direction/i);
}
console.log('Clock, timezone, next-Fajr and compass lifecycle tests passed');
