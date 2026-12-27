const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const coreSource = fs.readFileSync(path.join(__dirname, '..', 'script-core.js'), 'utf8');
const phase8Source = fs.readFileSync(path.join(__dirname, '..', 'phase8-features.js'), 'utf8');

function createHarness(startIso, options = {}) {
    let nowMs = new Date(startIso).getTime();
    let nextTimerId = 1;
    const activeTimers = new Map();
    const clearedIds = [];
    const notifications = [];

    class FakeDate extends Date {
        constructor(...args) {
            super(...(args.length === 0 ? [nowMs] : args));
        }
        static now() {
            return nowMs;
        }
    }

    class FakeNotification {
        static permission = 'granted';
        constructor(title, opts) {
            notifications.push({ title, body: opts.body, tag: opts.tag, at: new FakeDate(nowMs).toISOString() });
        }
    }

    const prayerTimesByLocalDay = options.prayerTimesByLocalDay || {
        default: { fajr: '05:00', sunrise: '06:30', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' }
    };

    const context = {
        Date: FakeDate,
        Notification: FakeNotification,
        PrayTimes: class {
            setMethod() {}
            adjust() {}
            getTimes() {
                return prayerTimesByLocalDay.default;
            }
        },
        document: {
            addEventListener() {},
            getElementById() { return null; },
            querySelectorAll() { return []; }
        },
        window: {
            Notification: FakeNotification,
            addEventListener() {},
            removeEventListener() {}
        },
        navigator: {},
        console,
        setInterval() { return 9999; },
        clearInterval() {},
        setTimeout(fn, delay) {
            const id = nextTimerId++;
            activeTimers.set(id, { id, fn, delay, fireAt: nowMs + delay });
            return id;
        },
        clearTimeout(id) {
            clearedIds.push(id);
            activeTimers.delete(id);
        },
        updateNotificationStatus() {}
    };

    vm.createContext(context);
    vm.runInContext(coreSource, context);
    vm.runInContext(phase8Source, context);

    // Override prayer times so each test uses exact deterministic local clock times.
    context.getPrayerTimesForDate = (date) => {
        const tz = vm.runInContext('userSettings.timeZone', context);
        const parts = context.getTimeZoneDateParts(date, tz);
        const key = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
        return prayerTimesByLocalDay[key] || prayerTimesByLocalDay.default;
    };

    vm.runInContext(`
        userSettings.notifications = true;
        userSettings.timeZone = 'America/New_York';
        userSettings.reminderLeadMinutes = ${Number(options.leadMinutes ?? 10)};
        userSettings.reminderPrayers = ${JSON.stringify(options.prayers || { fajr: false, dhuhr: true, asr: false, maghrib: false, isha: false })};
        userSettings.quietHours = ${JSON.stringify(options.quietHours || { enabled: false, start: '22:00', end: '06:00' })};
    `, context);

    function fireNext() {
        const next = [...activeTimers.values()].sort((a, b) => a.fireAt - b.fireAt)[0];
        assert.ok(next, 'expected an active reminder timer');
        activeTimers.delete(next.id);
        nowMs = next.fireAt;
        next.fn();
    }

    function sortedFireIsos() {
        return [...activeTimers.values()]
            .sort((a, b) => a.fireAt - b.fireAt)
            .map(t => new Date(t.fireAt).toISOString());
    }

    return { context, activeTimers, clearedIds, notifications, fireNext, sortedFireIsos, setNow(iso) { nowMs = new Date(iso).toISOString ? new Date(iso).getTime() : iso; } };
}

// 1. Spring-forward DST transition (America/New_York: 2026-03-08 02:00 EST -> 03:00 EDT)
{
    const h = createHarness('2026-03-07T12:00:00Z', { leadMinutes: 15 });
    h.context.phase8ScheduleReminders();
    // Day 0 (2026-03-07, EST UTC-5): 12:00 EST = 17:00Z -> -15m = 16:45Z
    // Day 1 (2026-03-08, EDT UTC-4): 12:00 EDT = 16:00Z -> -15m = 15:45Z
    // Day 2 (2026-03-09, EDT UTC-4): 12:00 EDT = 16:00Z -> -15m = 15:45Z
    assert.deepEqual(h.sortedFireIsos(), [
        '2026-03-07T16:45:00.000Z',
        '2026-03-08T15:45:00.000Z',
        '2026-03-09T15:45:00.000Z'
    ]);
    h.fireNext();
    assert.equal(h.notifications.length, 1);
    assert.equal(h.notifications[0].at, '2026-03-07T16:45:00.000Z');
    assert.equal(h.notifications[0].tag, 'deentime-dhuhr-2026-3-7');
}

// 2. Fall-back DST transition (America/New_York: 2026-11-01 02:00 EDT -> 01:00 EST)
{
    const h = createHarness('2026-10-31T12:00:00Z', { leadMinutes: 10 });
    h.context.phase8ScheduleReminders();
    // Day 0 (2026-10-31, EDT UTC-4): 12:00 EDT = 16:00Z -> -10m = 15:50Z
    // Day 1 (2026-11-01, EST UTC-5): 12:00 EST = 17:00Z -> -10m = 16:50Z
    // Day 2 (2026-11-02, EST UTC-5): 12:00 EST = 17:00Z -> -10m = 16:50Z
    assert.deepEqual(h.sortedFireIsos(), [
        '2026-10-31T15:50:00.000Z',
        '2026-11-01T16:50:00.000Z',
        '2026-11-02T16:50:00.000Z'
    ]);
}

// 3. No duplicate reminders during the repeated fall-back hour (01:30 local on 2026-11-01)
{
    const h = createHarness('2026-11-01T04:00:00Z', {
        leadMinutes: 0,
        prayers: { fajr: true, dhuhr: false, asr: false, maghrib: false, isha: false },
        prayerTimesByLocalDay: {
            default: { fajr: '01:30', sunrise: '06:30', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' }
        }
    });
    h.context.phase8ScheduleReminders();
    const fallBackDayTimers = h.sortedFireIsos().filter(iso => iso.startsWith('2026-11-01T'));
    assert.equal(fallBackDayTimers.length, 1, 'must schedule exactly one reminder for the repeated local hour');
    h.fireNext();
    assert.equal(h.notifications.length, 1);
    assert.equal(h.notifications[0].tag, 'deentime-fajr-2026-11-1');
}

// 4. Quiet hours spanning midnight (22:00 - 06:00) suppress reminders
{
    const h = createHarness('2026-03-08T08:00:00Z', {
        leadMinutes: 10,
        prayers: { fajr: true, dhuhr: false, asr: false, maghrib: false, isha: false },
        quietHours: { enabled: true, start: '22:00', end: '06:00' },
        prayerTimesByLocalDay: {
            default: { fajr: '05:30', sunrise: '06:30', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' }
        }
    });
    h.context.phase8ScheduleReminders();
    // 2026-03-08 05:30 EDT = 09:30Z -> -10m = 09:20Z (05:20 local, inside 22:00-06:00 quiet hours)
    assert.equal(h.sortedFireIsos()[0], '2026-03-08T09:20:00.000Z');
    h.fireNext();
    assert.equal(h.notifications.length, 0, 'quiet hours spanning midnight must suppress reminder');
}

// 5. Refreshing the schedule clears prior timers and avoids duplicates
{
    const h = createHarness('2026-03-07T12:00:00Z', { leadMinutes: 15 });
    h.context.phase8ScheduleReminders();
    const firstIds = [...h.activeTimers.keys()];
    assert.equal(firstIds.length, 3);
    h.context.phase8ScheduleReminders();
    assert.equal(h.activeTimers.size, 3);
    for (const id of firstIds) {
        assert.ok(h.clearedIds.includes(id), `expected prior timer ${id} to be cleared on refresh`);
    }
}

console.log('Reminder DST scheduling tests passed');
