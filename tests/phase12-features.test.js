const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'phase8-features.js'), 'utf8');
const timers = [];
const windowObject = { addEventListener() {}, confirm() { return true; }, Notification: { permission: 'granted' } };
const context = {
    console, Date, Math, Intl,
    setTimeout(callback, delay) { const timer = { callback, delay, cleared: false }; timers.push(timer); return timer; },
    clearTimeout(timer) { if (timer) timer.cleared = true; },
    document: { addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } },
    window: windowObject,
    Notification: Object.assign(function Notification() {}, { permission: 'granted' }),
    userSettings: {
        location: { lat: 19.076, lng: 72.8777 }, locationName: 'Mumbai', timeZone: 'Asia/Kolkata',
        calcMethod: 'MWL', madhab: 'Hanafi', notifications: false, timeFormat: '24h', theme: 'dark',
        tasbihTarget: 99, currentDhikr: 'Alhamdulillah', reminderLeadMinutes: 0,
        reminderPrayers: { fajr: true, dhuhr: true, asr: false, maghrib: true, isha: false }
    },
    CALCULATION_METHODS: ['MWL', 'ISNA'], MADHABS: ['Standard', 'Hanafi'],
    TIME_FORMATS: ['12h', '24h'], THEMES: ['auto', 'light', 'dark'],
    SETTINGS_STORAGE_KEY: 'deenTimeSettings', tasbihCount: 12,
    isValidTimeZone(zone) { try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; } },
    safeStorageSet() { return true; }, saveSettings() {}, updateNotificationStatus() {},
    prayerNames: { fajr:{name:'Fajr'}, dhuhr:{name:'Dhuhr'}, asr:{name:'Asr'}, maghrib:{name:'Maghrib'}, isha:{name:'Isha'} },
    addDaysInTimeZone(date, days, zone) {
        const p = context.getTimeZoneDateParts(date, zone);
        return context.zonedTimeToDate(p.year, p.month, p.day + days, 12, 0, zone);
    },
    getTimeZoneDateParts(date, zone) {
        const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(date);
        const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
        return { year:Number(values.year), month:Number(values.month), day:Number(values.day) };
    },
    zonedTimeToDate(year, month, day, hour, minute, zone) {
        const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
        const parts = new Intl.DateTimeFormat('en-US', { timeZone:zone, timeZoneName:'longOffset' }).formatToParts(date);
        const match = parts.find(part=>part.type==='timeZoneName').value.match(/GMT([+-])(\d{2}):(\d{2})/);
        const offset = match ? (match[1]==='+'?1:-1)*(Number(match[2])+Number(match[3])/60) : 0;
        return new Date(date.getTime()-offset*3600000);
    },
    getPrayerTimesForDate(date) {
        const day = context.getTimeZoneDateParts(date, context.userSettings.timeZone).day;
        return { fajr:'05:00', sunrise:'06:00', dhuhr:'12:00', asr:'15:00', maghrib:day===16?'18:00':'18:05', isha:'20:00' };
    },
    parseTime(value) { return value.split(':').map(Number); },
    formatCoordinates(location) { return `Lat ${location.lat.toFixed(4)}, Lng ${location.lng.toFixed(4)}`; },
    syncSettingsControls() {}, initTheme() {}, updateLocationDisplay() {}, calculatePrayerTimes() {}, phase7ApplyTasbihState() {}
};
vm.createContext(context);
vm.runInContext(source, context);

const backup = context.phase8CreateSettingsBackup();
assert.equal(backup.schema, 'deentime.settings.backup');
assert.equal(backup.version, 1);
assert.equal(Object.hasOwn(backup.settings, 'notifications'), false);
assert.equal(Object.hasOwn(backup.settings, 'tasbihCount'), false);
assert.equal(backup.settings.reminderPrayers.asr, false);

const restored = context.phase8ValidateSettingsBackup({
    schema:'deentime.settings.backup', version:1,
    settings:{ calcMethod:'ISNA', location:{lat:18.5204,lng:73.8567} }
});
assert.equal(restored.calcMethod, 'ISNA');
assert.deepEqual({ ...restored.location }, { lat:18.5204, lng:73.8567 });
assert.equal(restored.locationName, 'Lat 18.5204, Lng 73.8567');
assert.equal(restored.madhab, 'Hanafi');
assert.equal(restored.notifications, false);

for (const invalid of [
    {schema:'deentime.settings.backup',version:2,settings:{calcMethod:'MWL'}},
    {schema:'deentime.settings.backup',version:1,settings:{calcMethod:'unknown'}},
    {schema:'deentime.settings.backup',version:1,settings:{location:{lat:91,lng:0}}},
    {schema:'deentime.settings.backup',version:1,settings:{timeZone:'Mars/Phobos'}},
    {schema:'deentime.settings.backup',version:1,settings:{notifications:true}},
    {schema:'deentime.settings.backup',version:1,settings:{reminderLeadMinutes:15}},
    {schema:'deentime.settings.backup',version:1,settings:{reminderPrayers:{fajr:'yes'}}}
]) assert.throws(() => context.phase8ValidateSettingsBackup(invalid));

assert.equal(context.phase8DaysInMonth(2024,1),29);
assert.equal(context.phase8DaysInMonth(2025,1),28);
assert.equal(context.phase8DaysInMonth(2026,11),31);

context.phase8ScheduleReminders();
assert.equal(timers.filter(timer => !timer.cleared).length, 0, 'disabled reminders must not schedule timers');
context.userSettings.notifications = true;
context.Notification.permission = 'denied';
windowObject.Notification.permission = 'denied';
context.phase8ScheduleReminders();
assert.equal(timers.filter(timer => !timer.cleared).length, 0, 'denied notification permission must not schedule timers');

context.Notification.permission = 'granted';
windowObject.Notification.permission = 'granted';
context.phase8ScheduleReminders();
const firstSchedule = timers.filter(timer => !timer.cleared);
assert.ok(firstSchedule.length > 0, 'granted permission and selected prayers schedule foreground reminders');
assert.ok(firstSchedule.every(timer => timer.delay > 0 && timer.delay <= 2147483647));
// A timer delayed past the scheduled prayer must not show a stale notification.
let notificationsShown = 0;
context.Notification = Object.assign(function Notification() { notificationsShown++; }, { permission: 'granted' });
const staleReminder = firstSchedule.find(timer => !timer.cleared);
const originalNow = Date.now;
Date.now = () => originalNow() + staleReminder.delay + 1;
staleReminder.callback();
Date.now = originalNow;
assert.equal(notificationsShown, 0, 'stale reminder callback must not display a notification');
assert.ok(timers.filter(timer => !timer.cleared).length > 0, 'stale callback must reschedule later reminders');

// A callback that runs before its target time still displays the reminder.
const onTimeReminder = timers.find(timer => !timer.cleared);
Date.now = () => originalNow();
onTimeReminder.callback();
Date.now = originalNow;
assert.equal(notificationsShown, 1, 'on-time reminder callback must display a notification');

context.phase8ScheduleReminders();
const secondSchedule = timers.filter(timer => !timer.cleared);
assert.equal(secondSchedule.length, firstSchedule.length, 'rescheduling replaces timers instead of duplicating them');
assert.ok(firstSchedule.every(timer => timer.cleared), 'rescheduling cancels obsolete timers');

context.userSettings.notifications = false;
context.phase8ScheduleReminders();
assert.equal(timers.filter(timer => !timer.cleared).length, 0, 'disabling reminders cancels every pending timer');

context.userSettings.notifications = true;
context.phase8ScheduleMidnightRefresh();
assert.ok(timers.filter(timer => !timer.cleared).some(timer => timer.delay > 0), 'local midnight refresh is scheduled while the app is open');

const after = context.phase8GetFastingSchedule(new Date('2026-12-16T13:00:00Z'));
assert.equal(after.dateParts.day,17,'after Maghrib local date advances to tomorrow');
assert.equal(after.fajr,'05:00');
assert.equal(after.maghrib,'18:05');
const before = context.phase8GetFastingSchedule(new Date('2026-12-16T12:00:00Z'));
assert.equal(before.dateParts.day,16,'before Maghrib the current local date remains selected');

context.userSettings.timeZone = 'America/New_York';
const newYorkAfterMaghrib = context.phase8GetFastingSchedule(new Date('2026-12-16T23:30:00Z'));
assert.deepEqual({ ...newYorkAfterMaghrib.dateParts }, { year:2026, month:12, day:17 }, 'rollover follows the selected timezone rather than UTC');


console.log('Phase 12 backup, notification, timetable, and fasting tests passed');
