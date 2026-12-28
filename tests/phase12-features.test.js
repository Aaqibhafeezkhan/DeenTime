const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const scriptCore = require('./support/script-core.js');
const { normalizeSettings, parseTasbihTarget } = scriptCore;
const REMINDER_LEAD_MINUTES = [...vm.runInContext('REMINDER_LEAD_MINUTES', scriptCore)];
const source = fs.readFileSync(path.join(__dirname, '..', 'phase8-features.js'), 'utf8');
const timers = [];
const NativeDate = Date;
let clockNow = NativeDate.now();
class MockDate extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [clockNow])); }
    static now() { return clockNow; }
}
const storage = new Map();
const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); }
};
const windowObject = { addEventListener() {}, confirm() { return true; }, Notification: { permission: 'granted' }, localStorage };
let failTasbihWrite = false;
let failSettingsWrite = false;
let tasbihApplyCalls = 0;
let prayerAdjustments = {};
const context = {
    console, Date: MockDate, Math, Intl,
    setTimeout(callback, delay) { const timer = { callback, delay, dueAt: MockDate.now() + delay, cleared: false }; timers.push(timer); return timer; },
    clearTimeout(timer) { if (timer) timer.cleared = true; },
    document: { addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } },
    window: windowObject,
    Notification: Object.assign(function Notification() {}, { permission: 'granted' }),
    userSettings: {
        location: { lat: 19.076, lng: 72.8777 }, locationName: 'Mumbai', timeZone: 'Asia/Kolkata',
        calcMethod: 'MWL', madhab: 'Hanafi', highLats: 'NightMiddle', notifications: false, timeFormat: '24h', theme: 'dark',
        tasbihTarget: 99, currentDhikr: 'Alhamdulillah', reminderLeadMinutes: 0,
        reminderPrayers: { fajr: true, dhuhr: true, asr: false, maghrib: true, isha: false }
    },
    prayerTimesCalc: { setMethod() {}, adjust(settings) { prayerAdjustments = { ...settings }; } },
    CALCULATION_METHODS: ['MWL', 'ISNA'], MADHABS: ['Standard', 'Hanafi'],
    HIGH_LATITUDE_METHODS: ['', 'AngleBased', 'OneSeventh', 'NightMiddle'],
    TIME_FORMATS: ['12h', '24h'], THEMES: ['auto', 'light', 'dark'], REMINDER_LEAD_MINUTES,
    SETTINGS_STORAGE_KEY: 'deenTimeSettings', tasbihCount: 12,
    isValidTimeZone(zone) { try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; } },
    safeStorageSet(key, value) { if (failSettingsWrite) return false; try { windowObject.localStorage.setItem(key, value); return true; } catch (error) { return false; } }, saveSettings() {}, updateNotificationStatus() {},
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
    formatTimeForDisplay(date, timeZone, timeFormat) {
        return new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: timeFormat === '24h' ? 'h23' : 'h12' }).format(date);
    },
    formatCoordinates(location) { return `Lat ${location.lat.toFixed(4)}, Lng ${location.lng.toFixed(4)}`; },
    syncSettingsControls() {}, initTheme() {}, updateLocationDisplay() {}, calculatePrayerTimes() {},
    parseTasbihTarget, phase7ApplyTasbihState() { tasbihApplyCalls += 1; }, phase7WriteTasbihState(state) {
        if (failTasbihWrite) return false;
        return true;
    }
};
vm.createContext(context);
vm.runInContext(source, context);

for (const tasbihTarget of [33, 99, 100, 7, 10000]) {
    const settings = context.phase8ValidateSettingsBackup({ schema: 'deentime.settings.backup', version: 1, settings: { tasbihTarget } });
    assert.equal(settings.tasbihTarget, tasbihTarget, `a backup with the target ${tasbihTarget} should import`);
}
const stored = [];
context.phase7WriteTasbihState = state => {
    if (failTasbihWrite) return false;
    stored.push({ ...state, counts: { ...(state.counts || {}) } });
    return true;
};
assert.equal(context.phase8ApplySettingsBackup({ ...context.userSettings, tasbihTarget: 250 }), true);
assert.equal(context.userSettings.tasbihTarget, 250);
assert.equal(context.userSettings.highLats, 'NightMiddle');
assert.equal(prayerAdjustments.highLats, 'NightMiddle', 'import applies the saved high-latitude method');
assert.equal(context.phase8CreateSettingsBackup().settings.tasbihTarget, 250, 'a custom target should be exported');
assert.deepEqual(stored, [{ count: 12, target: 250, dhikr: 'Alhamdulillah', counts: { Alhamdulillah: 12 } }], 'the separate Tasbih state should persist the imported target');
assert.deepEqual({ ...context.userSettings.tasbihCounts }, { Alhamdulillah: 12 }, 'the legacy count should be kept on its dhikr in settings');

const previousWriteFailureStorage = storage.get('deenTimeSettings');
const previousWriteFailureStored = stored.map(state => ({ ...state }));
const previousWriteFailureApplyCalls = tasbihApplyCalls;
failSettingsWrite = true;
assert.equal(context.phase8ApplySettingsBackup({ ...context.userSettings, tasbihTarget: 8 }), false, 'a failed settings write must fail the import');
assert.equal(storage.get('deenTimeSettings'), previousWriteFailureStorage, 'a failed settings write must leave persistent settings unchanged');
assert.deepEqual(stored, previousWriteFailureStored, 'a failed settings write must not update the Tasbih state');
assert.equal(tasbihApplyCalls, previousWriteFailureApplyCalls, 'a failed settings write must not update the visible state');
failSettingsWrite = false;

const previousStoredTasbih = stored.map(state => ({ ...state }));
const previousSettingsStorage = storage.get('deenTimeSettings');
const previousApplyCalls = tasbihApplyCalls;
failTasbihWrite = true;
assert.equal(context.phase8ApplySettingsBackup({ ...context.userSettings, tasbihTarget: 7 }), false, 'a failed Tasbih-state write must fail the import');
assert.equal(storage.get('deenTimeSettings'), previousSettingsStorage, 'the settings write must roll back when the Tasbih write fails');
assert.equal(context.userSettings.tasbihTarget, 250, 'in-memory settings must remain unchanged after a failed import');
assert.deepEqual(stored, previousStoredTasbih, 'a failed Tasbih-state write must leave the previous separate state intact');
assert.equal(tasbihApplyCalls, previousApplyCalls, 'failed imports must not update the visible Tasbih state');

storage.delete('deenTimeSettings');
assert.equal(context.phase8ApplySettingsBackup({ ...context.userSettings, tasbihTarget: 33 }), false);
assert.equal(storage.has('deenTimeSettings'), false, 'a failed import must remove a newly-created settings entry');
failTasbihWrite = false;
context.userSettings.tasbihTarget = 99;

const backup = context.phase8CreateSettingsBackup();
assert.equal(backup.schema, 'deentime.settings.backup');
assert.equal(backup.version, 1);
assert.equal(Object.hasOwn(backup.settings, 'notifications'), false);
assert.equal(Object.hasOwn(backup.settings, 'tasbihCount'), false);
assert.deepEqual({ ...backup.settings.tasbihCounts }, { Alhamdulillah: 12 }, 'a backup should export the per-dhikr Tasbih counts');
assert.equal(backup.settings.reminderPrayers.asr, false);
assert.equal(backup.settings.highLats, 'NightMiddle');

const restored = context.phase8ValidateSettingsBackup({
    schema:'deentime.settings.backup', version:1,
    settings:{ calcMethod:'ISNA', location:{lat:18.5204,lng:73.8567} }
});
assert.equal(restored.calcMethod, 'ISNA');
assert.deepEqual({ ...restored.location }, { lat:18.5204, lng:73.8567 });
assert.equal(restored.locationName, 'Lat 18.5204, Lng 73.8567');
assert.equal(restored.madhab, 'Hanafi');
assert.equal(restored.highLats, 'NightMiddle');
assert.equal(restored.notifications, false);

const selectedHighLatitude = context.phase8ValidateSettingsBackup({
    schema: 'deentime.settings.backup', version: 1,
    settings: { highLats: 'OneSeventh' }
});
assert.equal(context.phase8ApplySettingsBackup(selectedHighLatitude), true);
assert.equal(context.userSettings.highLats, 'OneSeventh');
assert.equal(prayerAdjustments.highLats, 'OneSeventh');

for (const invalid of [
    {schema:'deentime.settings.backup',version:2,settings:{calcMethod:'MWL'}},
    {schema:'deentime.settings.backup',version:1,settings:{calcMethod:'unknown'}},
    {schema:'deentime.settings.backup',version:1,settings:{highLats:'SolarNoon'}},
    {schema:'deentime.settings.backup',version:1,settings:{location:{lat:91,lng:0}}},
    {schema:'deentime.settings.backup',version:1,settings:{timeZone:'Mars/Phobos'}},
    {schema:'deentime.settings.backup',version:1,settings:{notifications:true}},
    {schema:'deentime.settings.backup',version:1,settings:{reminderLeadMinutes:20}},
    {schema:'deentime.settings.backup',version:1,settings:{reminderLeadMinutes:-5}},
    {schema:'deentime.settings.backup',version:1,settings:{reminderLeadMinutes:61}},
    {schema:'deentime.settings.backup',version:1,settings:{reminderLeadMinutes:'15'}},
    {schema:'deentime.settings.backup',version:1,settings:{reminderLeadMinutes:null}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihTarget:0}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihTarget:10001}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihTarget:2.5}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihTarget:'33'}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihTarget:null}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihCounts:{Other:1}}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihCounts:{SubhanAllah:-1}}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihCounts:{SubhanAllah:1.5}}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihCounts:{SubhanAllah:'3'}}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihCounts:[]}},
    {schema:'deentime.settings.backup',version:1,settings:{tasbihCounts:null}},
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
// Each reminder timer fires at dueAt (prayer time minus lead). Run callbacks with the clock set to a chosen instant.
const FIRST_MILLISECOND_AFTER_PRAYER_MS = 1;
let notificationsShown = 0;
context.Notification = Object.assign(function Notification() { notificationsShown++; }, { permission: 'granted' });
function runTimerAt(timer, now) {
    const previousNow = clockNow;
    clockNow = now;
    try { timer.callback(); } finally { clockNow = previousNow; }
}

// Lead is 0 here, so the prayer time equals dueAt. A callback well after the prayer is stale: no notification, but later reminders stay scheduled.
const staleReminder = firstSchedule.find(timer => !timer.cleared);
runTimerAt(staleReminder, staleReminder.dueAt + FIRST_MILLISECOND_AFTER_PRAYER_MS);
assert.equal(notificationsShown, 0, 'stale reminder callback must not display a notification');
assert.ok(timers.filter(timer => !timer.cleared).length > 0, 'stale callback must reschedule later reminders');

// With lead 0 the at-prayer callback runs at its scheduled time and must still notify.
const onTimeReminder = timers.find(timer => !timer.cleared);
runTimerAt(onTimeReminder, onTimeReminder.dueAt);
assert.equal(notificationsShown, 1, 'on-time reminder callback at its scheduled time must display a notification');

context.phase8ScheduleReminders();
const secondSchedule = timers.filter(timer => !timer.cleared);
assert.equal(secondSchedule.length, firstSchedule.length, 'rescheduling replaces timers instead of duplicating them');
assert.ok(firstSchedule.every(timer => timer.cleared), 'rescheduling cancels obsolete timers');

context.userSettings.notifications = false;
context.phase8ScheduleReminders();
assert.equal(timers.filter(timer => !timer.cleared).length, 0, 'disabling reminders cancels every pending timer');

// With a 10-minute lead, the callback runs at prayer minus 10 minutes and must notify; one running after the prayer must not.
const leadMilliseconds = 10 * 60000;
context.userSettings.notifications = true;
context.userSettings.reminderLeadMinutes = 10;
context.phase8ScheduleReminders();
const leadReminder = timers.filter(timer => !timer.cleared)[0];
const shownBeforeLead = notificationsShown;
runTimerAt(leadReminder, leadReminder.dueAt);
assert.equal(notificationsShown, shownBeforeLead + 1, 'lead reminder must notify at its scheduled fire time');
const leadStale = timers.filter(timer => !timer.cleared)[0];
runTimerAt(leadStale, leadStale.dueAt + leadMilliseconds + FIRST_MILLISECOND_AFTER_PRAYER_MS);
assert.equal(notificationsShown, shownBeforeLead + 1, 'lead reminder callback after the prayer must not notify');
assert.ok(timers.filter(timer => !timer.cleared).length > 0, 'lead stale callback must reschedule later reminders');
context.userSettings.reminderLeadMinutes = 0;

// Every supported lead time is offered in the settings, loads, imports, and schedules reminders at prayer time minus the lead.
const leadSelect = /<select id="reminderLeadTime"[\s\S]*?<\/select>/u.exec(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'))[0];
assert.deepEqual(REMINDER_LEAD_MINUTES, [0, 5, 10, 15, 30, 60]);
assert.deepEqual([...leadSelect.matchAll(/<option value="(\d+)">/gu)].map(match => Number(match[1])), REMINDER_LEAD_MINUTES, 'the settings must offer exactly the supported lead times');
assert.equal(normalizeSettings(null).reminderLeadMinutes, 5, 'the default lead time must stay at 5 minutes');
for (const unsupported of [20, -5, 61, 7.5, 'soon']) {
    assert.equal(normalizeSettings({ reminderLeadMinutes: unsupported }).reminderLeadMinutes, 5, `the stored lead time ${unsupported} must fall back to the default`);
}
{
    const clockBefore = clockNow;
    const documentBefore = context.document;
    const notificationBefore = context.Notification;
    const bodies = [];
    const leadControl = { value: '', addEventListener(type, listener) { this[type] = listener; } };
    const pending = () => [...vm.runInContext('phase8ReminderTimers', context)];
    clockNow = NativeDate.parse('2026-12-16T00:00:00Z');
    context.Notification = Object.assign(function Notification(title, options) { bodies.push(options.body); }, { permission: 'granted' });
    context.document = { ...documentBefore, getElementById(id) { return id === 'reminderLeadTime' ? leadControl : null; } };
    context.userSettings.reminderLeadMinutes = 0;
    context.phase8ScheduleReminders();
    const prayerInstants = pending().map(timer => timer.dueAt);
    assert.equal(prayerInstants.length, 8);
    context.userSettings.reminderLeadMinutes = 60;
    context.phase8Init();
    assert.equal(context.userSettings.reminderLeadMinutes, 60, 'a loaded lead time must be kept when the app starts');
    assert.equal(leadControl.value, '60', 'the settings must show the loaded lead time');

    for (const lead of [...REMINDER_LEAD_MINUTES].reverse()) {
        assert.equal(normalizeSettings({ reminderLeadMinutes: lead }).reminderLeadMinutes, lead, `a stored lead time of ${lead} minutes should load`);
        assert.equal(context.phase8ValidateSettingsBackup({ schema: 'deentime.settings.backup', version: 1, settings: { reminderLeadMinutes: lead } }).reminderLeadMinutes, lead, `a backup with a lead time of ${lead} minutes should import`);

        context.phase8ScheduleReminders();
        const previous = pending();
        leadControl.change({ target: { value: String(lead) } });
        assert.equal(context.userSettings.reminderLeadMinutes, lead);
        assert.ok(previous.every(timer => timer.cleared), `changing the lead time to ${lead} minutes must cancel the pending reminders`);
        const reminders = pending().filter(timer => prayerInstants.includes(timer.dueAt + lead * 60000));
        assert.equal(reminders.length, prayerInstants.length, `every reminder must be scheduled ${lead} minutes before its prayer`);

        runTimerAt(reminders[0], reminders[0].dueAt);
        assert.equal(bodies.pop(), lead ? 'Your Dhuhr prayer time is approaching at 12:00.' : 'It is time for Dhuhr prayer at 12:00.');
    }
    for (const invalid of ['20', '-5', '61', '7.5']) {
        const current = context.userSettings.reminderLeadMinutes;
        leadControl.change({ target: { value: invalid } });
        assert.equal(context.userSettings.reminderLeadMinutes, current, 'unsupported UI values must be ignored');
    }
    clockNow = clockBefore;
    context.document = documentBefore;
    context.Notification = notificationBefore;
    context.phase8ScheduleReminders();
}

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
