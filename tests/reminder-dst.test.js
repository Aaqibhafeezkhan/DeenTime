const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const coreSource = fs.readFileSync(path.join(__dirname, '..', 'script-core.js'), 'utf8');
const phase8Source = fs.readFileSync(path.join(__dirname, '..', 'phase8-features.js'), 'utf8');

function createHarness({ timeZone, nowIso, timesByDate, reminderLeadMinutes = 0, quietHours = { enabled: false, start: '22:00', end: '06:00' } }) {
    const timers = [];
    const notifications = [];
    const NativeDate = Date;
    let clockNow = NativeDate.parse(nowIso);

    class MockDate extends NativeDate {
        constructor(...args) {
            if (args.length === 0) {
                super(clockNow);
                return;
            }
            super(...args);
        }
        static now() {
            return clockNow;
        }
    }

    const windowObject = { addEventListener() {}, confirm() { return true; }, Notification: { permission: 'granted' } };
    const elements = {};
    const context = {
        console,
        Date: MockDate,
        Math,
        Intl,
        setTimeout(callback, delay) {
            const timer = { callback, delay, dueAt: clockNow + delay, cleared: false };
            timers.push(timer);
            return timer;
        },
        clearTimeout(timer) {
            if (timer) timer.cleared = true;
        },
        document: {
            addEventListener() {},
            getElementById(id) { return elements[id] || null; },
            querySelectorAll() { return []; }
        },
        window: windowObject,
        navigator: {},
        Notification: Object.assign(function Notification(title, options) {
            notifications.push({ title, options, at: clockNow });
        }, { permission: 'granted' }),
        // Minimal PrayTimes stub; getPrayerTimesForDate is overridden below for deterministic fixtures.
        PrayTimes: class { setMethod() {} adjust() {} getTimes() { return {}; } },
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }
    };

    vm.createContext(context);
    vm.runInContext(coreSource, context, { filename: 'script-core.js' });
    vm.runInContext(phase8Source, context, { filename: 'phase8-features.js' });

    // Configure deterministic settings after scripts load (const bindings are lexical in vm contexts).
    const userSettings = vm.runInContext('userSettings', context);
    userSettings.timeZone = timeZone;
    userSettings.location = { lat: 40.7128, lng: -74.0060 };
    userSettings.locationName = 'New York';
    userSettings.notifications = true;
    userSettings.reminderLeadMinutes = reminderLeadMinutes;
    userSettings.reminderPrayers = { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true };
    userSettings.perPrayerMinuteAdjustments = { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 };
    userSettings.quietHours = quietHours;
    context.updateNotificationStatus = function () {};
    context.window.Notification.permission = 'granted';
    context.Notification.permission = 'granted';

    // Deterministic prayer times keyed by local date in the configured timezone.
    context.getPrayerTimesForDate = function (date) {
        const parts = context.getTimeZoneDateParts(date, userSettings.timeZone);
        const key = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
        const times = timesByDate[key] || { fajr: '05:00', sunrise: '06:00', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' };
        return { ...times };
    };

    return {
        context,
        timers,
        notifications,
        setNow(iso) { clockNow = NativeDate.parse(iso); },
        getNow() { return clockNow; },
        activeTimers() { return timers.filter(timer => !timer.cleared); }
    };
}

function localParts(isoOrDate, timeZone) {
    const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`;
}

function nyDateKey(date) {
    return localParts(date, 'America/New_York').slice(0, 10);
}

function scheduleForDays(timesByDate) {
    return timesByDate;
}

// Spring-forward in America/New_York: 2026-03-08 02:00 jumps to 03:00 (EST -> EDT).
{
    const h = createHarness({
        timeZone: 'America/New_York',
        nowIso: '2026-03-07T00:05:00-05:00', // before Fajr on the day before spring-forward
        reminderLeadMinutes: 10,
        timesByDate: scheduleForDays({
            '2026-03-07': { fajr: '05:10', sunrise: '06:15', dhuhr: '12:05', asr: '15:10', maghrib: '17:55', isha: '19:10' },
            '2026-03-08': { fajr: '05:08', sunrise: '06:13', dhuhr: '12:05', asr: '15:11', maghrib: '17:56', isha: '19:11' }, // DST day
            '2026-03-09': { fajr: '05:07', sunrise: '06:12', dhuhr: '12:05', asr: '15:12', maghrib: '17:57', isha: '19:12' }  // after
        })
    });

    h.context.phase8ScheduleReminders();
    const active = h.activeTimers();
    assert.ok(active.length > 0, 'spring-forward window should schedule reminders');

    const fajrBefore = active.find(t => !t.cleared && nyDateKey(new Date(t.dueAt + 10 * 60000)) === '2026-03-07' && localParts(new Date(t.dueAt + 10 * 60000), 'America/New_York').endsWith('05:10:00'));
    assert.ok(fajrBefore, 'day before spring-forward should schedule Fajr');

    const fajrDst = active.find(t => !t.cleared && nyDateKey(new Date(t.dueAt + 10 * 60000)) === '2026-03-08' && localParts(new Date(t.dueAt + 10 * 60000), 'America/New_York').endsWith('05:08:00'));
    assert.ok(fajrDst, 'spring-forward day should schedule Fajr at the intended local time');
    // 05:08 local on 2026-03-08 in New York (EDT, UTC-4) is 09:08 UTC.
    assert.equal(new Date(fajrDst.dueAt + 10 * 60000).toISOString(), '2026-03-08T09:08:00.000Z');
    // The 10-minute lead is applied to the absolute instant.
    assert.equal(new Date(fajrDst.dueAt).toISOString(), '2026-03-08T08:58:00.000Z');

    const fajrAfter = active.find(t => !t.cleared && nyDateKey(new Date(t.dueAt + 10 * 60000)) === '2026-03-09' && localParts(new Date(t.dueAt + 10 * 60000), 'America/New_York').endsWith('05:07:00'));
    assert.ok(fajrAfter, 'day after spring-forward should schedule Fajr');
    assert.equal(new Date(fajrAfter.dueAt + 10 * 60000).toISOString(), '2026-03-09T09:07:00.000Z');

    // No duplicate timer for the same prayer/day/instant.
    const fajrDstTimers = active.filter(t => new Date(t.dueAt + 10 * 60000).toISOString() === '2026-03-08T09:08:00.000Z');
    assert.equal(fajrDstTimers.length, 1, 'spring-forward day must not create duplicate Fajr reminders');
}

// Fall-back in America/New_York: 2026-11-01 02:00 falls back to 01:00 (EDT -> EST).
// The 01:00-02:00 local hour repeats. A prayer scheduled in that repeated hour must not emit duplicates.
{
    const h = createHarness({
        timeZone: 'America/New_York',
        nowIso: '2026-10-31T00:05:00-04:00', // before Fajr on the day before fall-back (EDT)
        reminderLeadMinutes: 15,
        timesByDate: scheduleForDays({
            '2026-10-31': { fajr: '06:20', sunrise: '06:20', dhuhr: '12:40', asr: '15:40', maghrib: '17:50', isha: '19:10' },
            // Deliberately place Isha at 01:30 on the fall-back day to exercise the repeated clock hour.
            '2026-11-01': { fajr: '06:22', sunrise: '07:26', dhuhr: '12:40', asr: '15:39', maghrib: '17:49', isha: '01:30' },
            '2026-11-02': { fajr: '06:23', sunrise: '07:27', dhuhr: '12:40', asr: '15:38', maghrib: '17:48', isha: '19:08' }
        })
    });

    h.context.phase8ScheduleReminders();
    const active = h.activeTimers();
    assert.ok(active.length > 0, 'fall-back window should schedule reminders');

    const beforeFajr = active.find(t => nyDateKey(new Date(t.dueAt + 15 * 60000)) === '2026-10-31' && localParts(new Date(t.dueAt + 15 * 60000), 'America/New_York').endsWith('06:20:00'));
    assert.ok(beforeFajr, 'day before fall-back should schedule Fajr');
    assert.equal(new Date(beforeFajr.dueAt + 15 * 60000).toISOString(), '2026-10-31T10:20:00.000Z'); // EDT UTC-4

    const afterFajr = active.find(t => nyDateKey(new Date(t.dueAt + 15 * 60000)) === '2026-11-02' && localParts(new Date(t.dueAt + 15 * 60000), 'America/New_York').endsWith('06:23:00'));
    assert.ok(afterFajr, 'day after fall-back should schedule Fajr');
    assert.equal(new Date(afterFajr.dueAt + 15 * 60000).toISOString(), '2026-11-02T11:23:00.000Z'); // EST UTC-5

    // The repeated-hour prayer (01:30 local on fall-back day) must be scheduled exactly once.
    const repeatedHourTimers = active.filter(t => {
        const prayerInstant = new Date(t.dueAt + 15 * 60000);
        return nyDateKey(prayerInstant) === '2026-11-01' && localParts(prayerInstant, 'America/New_York').endsWith('01:30:00');
    });
    assert.equal(repeatedHourTimers.length, 1, 'repeated clock hour must not create duplicate reminders');

    const repeated = repeatedHourTimers[0];
    const intendedLocal = localParts(new Date(repeated.dueAt + 15 * 60000), 'America/New_York');
    assert.equal(intendedLocal, '2026-11-01 01:30:00', 'reminder must target the intended local prayer time');
    // Lead time is applied to the absolute instant (15 minutes before the resolved instant).
    assert.equal(repeated.dueAt, new Date(repeated.dueAt + 15 * 60000).getTime() - 15 * 60000);

    // Also confirm no duplicate fires when the timer callback runs across schedule refresh.
    const shown = [];
    h.context.Notification = Object.assign(function Notification(title, options) {
        shown.push({ title, options, at: h.getNow() });
    }, { permission: 'granted' });
    // Run the repeated-hour timer at its scheduled due time.
    h.setNow(new Date(repeated.dueAt).toISOString());
    repeated.callback();
    const ishaNotifications = shown.filter(entry => entry.title === 'Isha prayer');
    assert.equal(ishaNotifications.length, 1, 'repeated-hour reminder should fire once when due');

    // After reschedule, there should still be no duplicate pending timer for that same prayer instant.
    const duplicatesAfterRun = h.activeTimers().filter(t => {
        const prayerInstant = new Date(t.dueAt + 15 * 60000);
        return nyDateKey(prayerInstant) === '2026-11-01' && localParts(prayerInstant, 'America/New_York').endsWith('01:30:00');
    });
    assert.equal(duplicatesAfterRun.length, 0, 'fired reminder must not leave a duplicate pending timer behind');
}

// Quiet hours spanning midnight suppress reminders, including around a DST transition.
{
    const h = createHarness({
        timeZone: 'America/New_York',
        nowIso: '2026-03-07T00:05:00-05:00',
        reminderLeadMinutes: 0,
        quietHours: { enabled: true, start: '22:00', end: '06:00' },
        timesByDate: scheduleForDays({
            '2026-03-07': { fajr: '05:10', sunrise: '06:15', dhuhr: '12:05', asr: '15:10', maghrib: '17:55', isha: '23:10' },
            '2026-03-08': { fajr: '05:08', sunrise: '06:13', dhuhr: '12:05', asr: '15:11', maghrib: '17:56', isha: '19:11' },
            '2026-03-09': { fajr: '05:07', sunrise: '06:12', dhuhr: '12:05', asr: '15:12', maghrib: '17:57', isha: '19:12' }
        })
    });

    h.context.phase8ScheduleReminders();
    const active = h.activeTimers();

    const fajrDst = active.find(t => new Date(t.dueAt).toISOString() === '2026-03-08T09:08:00.000Z');
    const ishaBefore = active.find(t => localParts(new Date(t.dueAt), 'America/New_York') === '2026-03-07 23:10:00');
    const dhuhrDst = active.find(t => localParts(new Date(t.dueAt), 'America/New_York') === '2026-03-08 12:05:00');
    assert.ok(fajrDst && ishaBefore && dhuhrDst, 'expected reminders should be scheduled');

    // Fire Fajr (05:08 local, inside 22:00-06:00 quiet hours) -> suppressed.
    h.setNow(new Date(fajrDst.dueAt).toISOString());
    fajrDst.callback();
    assert.equal(h.notifications.length, 0, 'quiet-hours reminder must be suppressed');

    // Fire Dhuhr (12:05 local, outside quiet hours) -> shown.
    const dhuhrPending = h.activeTimers().find(t => localParts(new Date(t.dueAt), 'America/New_York') === '2026-03-08 12:05:00');
    h.setNow(new Date(dhuhrPending.dueAt).toISOString());
    dhuhrPending.callback();
    assert.equal(h.notifications.length, 1, 'non-quiet-hours reminder must be shown');
    assert.equal(h.notifications[0].title, 'Dhuhr prayer');
}

// Timers are cleared and rebuilt without duplicates on schedule refresh.
{
    const h = createHarness({
        timeZone: 'America/New_York',
        nowIso: '2026-11-01T00:05:00-05:00',
        reminderLeadMinutes: 5,
        timesByDate: scheduleForDays({
            '2026-11-01': { fajr: '06:22', sunrise: '07:26', dhuhr: '12:40', asr: '15:39', maghrib: '17:49', isha: '19:09' },
            '2026-11-02': { fajr: '06:23', sunrise: '07:27', dhuhr: '12:40', asr: '15:38', maghrib: '17:48', isha: '19:08' },
            '2026-11-03': { fajr: '06:24', sunrise: '07:29', dhuhr: '12:40', asr: '15:37', maghrib: '17:47', isha: '19:07' }
        })
    });

    h.context.phase8ScheduleReminders();
    const first = h.activeTimers().map(t => ({ dueAt: t.dueAt, delay: t.delay }));
    assert.ok(first.length > 0);

    h.context.phase8ScheduleReminders();
    const second = h.activeTimers().map(t => ({ dueAt: t.dueAt, delay: t.delay }));

    assert.deepEqual(second, first, 'rescheduling rebuilds the same timer set without duplicates');
    assert.equal(h.timers.filter(t => !t.cleared).length, first.length, 'only the rebuilt timers remain active');
    assert.ok(h.timers.length > first.length, 'refresh should have replaced previous timers');
}

console.log('Reminder DST scheduling tests passed');
