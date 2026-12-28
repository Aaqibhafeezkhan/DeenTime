const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const coreSource = fs.readFileSync(path.join(__dirname, '..', 'script-core.js'), 'utf8');
const phase8Source = fs.readFileSync(path.join(__dirname, '..', 'phase8-features.js'), 'utf8');
const prayerKeys = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

function createHarness(startIso) {
    let nowMs = new Date(startIso).getTime();
    let nextTimerId = 1;
    const activeTimers = new Map();
    const clearedIds = [];
    const notifications = [];
    const elements = new Map();
    const prayerAdjustmentInputs = [];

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
            notifications.push({ title, body: opts.body, tag: opts.tag, at: new Date(nowMs).toISOString() });
        }
    }

    // Times change with the settings, so a stale schedule is visible in the timers.
    class FakePrayTimes {
        constructor(method) {
            this.method = method;
            this.asrMethod = 1;
        }
        setMethod(method) {
            this.method = method;
        }
        adjust(options = {}) {
            if (options.asrMethod) this.asrMethod = options.asrMethod;
        }
        getTimes(date, coords) {
            return {
                fajr: this.method === 'ISNA' ? '05:30' : '05:00',
                sunrise: '06:30',
                dhuhr: coords[0] > 40 ? '13:00' : '12:00',
                asr: this.asrMethod === 2 ? '16:00' : '15:00',
                maghrib: '18:00',
                isha: this.method === 'ISNA' ? '20:30' : '20:00'
            };
        }
    }

    function makeElement(id) {
        const listeners = {};
        return {
            id,
            value: '',
            checked: false,
            textContent: '',
            className: '',
            innerHTML: '',
            dataset: {},
            style: {},
            classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
            addEventListener(type, fn) {
                (listeners[type] ||= []).push(fn);
            },
            removeEventListener() {},
            dispatch(type, event = {}) {
                const target = event.target || this;
                for (const fn of listeners[type] || []) fn({ target, ...event });
            },
            appendChild() {},
            remove() {},
            focus() {},
            setAttribute() {},
            getAttribute() { return null; }
        };
    }

    function element(id) {
        if (!elements.has(id)) elements.set(id, makeElement(id));
        return elements.get(id);
    }

    for (const key of prayerKeys) {
        const input = makeElement(`prayerOffset-${key}`);
        input.dataset.prayerMinuteAdjustment = key;
        elements.set(input.id, input);
        prayerAdjustmentInputs.push(input);
    }
    for (const id of [
        'calcMethod', 'madhab', 'saveLocationSettings', 'detectLocationButton',
        'latitudeInput', 'longitudeInput', 'timezoneInput', 'notifications',
        'reminderLeadTime', 'quietHoursEnabled', 'quietHoursStart', 'quietHoursEnd',
        'prayerTimes', 'nextPrayerName', 'nextPrayerTime', 'countdown',
        'qiblaDegree', 'qiblaArrow', 'locationText', 'locationSettingsMessage',
        'notificationStatus'
    ]) {
        element(id);
    }

    const storage = new Map();
    const document = {
        getElementById(id) {
            return elements.has(id) ? elements.get(id) : null;
        },
        addEventListener() {},
        querySelectorAll(selector) {
            if (selector === '[data-prayer-minute-adjustment]') return prayerAdjustmentInputs;
            return [];
        },
        querySelector() { return null; },
        createElement() { return makeElement('created'); }
    };

    const context = {
        Date: FakeDate,
        Notification: FakeNotification,
        PrayTimes: FakePrayTimes,
        Intl,
        document,
        window: {
            Notification: FakeNotification,
            localStorage: {
                getItem: key => (storage.has(key) ? storage.get(key) : null),
                setItem: (key, value) => storage.set(key, String(value)),
                removeItem: key => storage.delete(key)
            },
            addEventListener() {},
            removeEventListener() {},
            confirm: () => true
        },
        navigator: {},
        console,
        setInterval() { return 1; },
        clearInterval() {},
        setTimeout(fn, delay) {
            const id = nextTimerId++;
            activeTimers.set(id, { id, fn, delay, fireAt: nowMs + delay });
            return id;
        },
        clearTimeout(id) {
            clearedIds.push(id);
            activeTimers.delete(id);
        }
    };

    vm.createContext(context);
    vm.runInContext(coreSource, context);
    vm.runInContext(phase8Source, context);

    vm.runInContext(`
        userSettings.notifications = true;
        userSettings.timeZone = 'America/New_York';
        userSettings.reminderLeadMinutes = 10;
        userSettings.reminderPrayers = { fajr: true, dhuhr: true, asr: true, maghrib: false, isha: false };
        userSettings.quietHours = { enabled: false, start: '22:00', end: '06:00' };
    `, context);
    context.setupEventListeners();
    context.phase8Init();

    function reminderTimers() {
        return [...activeTimers.values()]
            .filter(timer => !String(timer.fn).includes('phase8RefreshPrayerFeatures'))
            .sort((a, b) => a.fireAt - b.fireAt);
    }

    function reminderFireIsos() {
        return reminderTimers().map(timer => new Date(timer.fireAt).toISOString());
    }

    function fireTimer(timer) {
        activeTimers.delete(timer.id);
        nowMs = timer.fireAt;
        timer.fn();
    }

    function setting(name) {
        return vm.runInContext(`userSettings.${name}`, context);
    }

    return { context, elements, element, activeTimers, clearedIds, notifications, reminderTimers, reminderFireIsos, fireTimer, setting };
}

// 1. Changing location and timezone replaces all pending timers with the new local times.
{
    const h = createHarness('2026-03-07T12:00:00Z');
    const initialIds = h.reminderTimers().map(timer => timer.id);
    assert.equal(initialIds.length, 8);

    h.element('latitudeInput').value = '51.5074';
    h.element('longitudeInput').value = '-0.1278';
    h.element('timezoneInput').value = 'Europe/London';
    h.element('saveLocationSettings').dispatch('click');

    for (const id of initialIds) {
        assert.ok(h.clearedIds.includes(id), `old timer ${id} was not cleared after a location change`);
    }
    assert.equal(h.setting('timeZone'), 'Europe/London');
    assert.deepEqual(h.reminderFireIsos(), [
        '2026-03-07T12:50:00.000Z',
        '2026-03-07T14:50:00.000Z',
        '2026-03-08T04:50:00.000Z',
        '2026-03-08T12:50:00.000Z',
        '2026-03-08T14:50:00.000Z',
        '2026-03-09T04:50:00.000Z',
        '2026-03-09T12:50:00.000Z',
        '2026-03-09T14:50:00.000Z'
    ]);
}

// 2. Changing the calculation method recalculates and replaces reminders without duplicates.
{
    const h = createHarness('2026-03-07T12:00:00Z');
    const initialIds = h.reminderTimers().map(timer => timer.id);
    h.element('calcMethod').value = 'ISNA';
    h.element('calcMethod').dispatch('change');

    for (const id of initialIds) {
        assert.ok(h.clearedIds.includes(id), `old timer ${id} was not cleared after a calculation method change`);
    }
    const times = h.reminderFireIsos();
    assert.equal(times.length, 8);
    assert.equal(new Set(times).size, times.length, 'calculation method change left duplicate reminders');
    assert.ok(times.includes('2026-03-08T09:20:00.000Z'), 'new fajr time was not scheduled');
    assert.ok(!times.includes('2026-03-08T08:50:00.000Z'), 'old fajr time was still scheduled');
}

// 3. Changing the madhab recalculates and replaces reminders.
{
    const h = createHarness('2026-03-07T12:00:00Z');
    const initialIds = h.reminderTimers().map(timer => timer.id);
    h.element('madhab').value = 'Hanafi';
    h.element('madhab').dispatch('change');

    for (const id of initialIds) {
        assert.ok(h.clearedIds.includes(id), `old timer ${id} was not cleared after a madhab change`);
    }
    const times = h.reminderFireIsos();
    assert.equal(times.length, 8);
    assert.equal(new Set(times).size, times.length, 'madhab change left duplicate reminders');
    assert.ok(times.includes('2026-03-07T20:50:00.000Z'), 'new asr time was not scheduled');
    assert.ok(!times.includes('2026-03-07T19:50:00.000Z'), 'old asr time was still scheduled');
}

// 4. Changing a per-prayer minute adjustment replaces the pending reminders.
{
    const h = createHarness('2026-03-07T12:00:00Z');
    const initialIds = h.reminderTimers().map(timer => timer.id);
    const input = h.element('prayerOffset-dhuhr');
    input.value = '10';
    input.dispatch('change');

    for (const id of initialIds) {
        assert.ok(h.clearedIds.includes(id), `old timer ${id} was not cleared after a prayer adjustment change`);
    }
    const times = h.reminderFireIsos();
    assert.equal(times.length, 8);
    assert.equal(new Set(times).size, times.length, 'prayer adjustment change left duplicate reminders');
    assert.ok(times.includes('2026-03-07T17:00:00.000Z'), 'adjusted dhuhr time was not scheduled');
    assert.ok(!times.includes('2026-03-07T16:50:00.000Z'), 'old dhuhr time was still scheduled');
}

// 5. Turning notifications off clears every pending reminder, and later changes keep them cleared.
{
    const h = createHarness('2026-03-07T12:00:00Z');
    const initialIds = h.reminderTimers().map(timer => timer.id);
    h.element('notifications').checked = false;
    h.element('notifications').dispatch('change');
    assert.equal(h.setting('notifications'), false);
    assert.equal(h.reminderTimers().length, 0, 'turning notifications off left pending reminder timers');
    for (const id of initialIds) {
        assert.ok(h.clearedIds.includes(id), `old timer ${id} was not cleared after notifications were turned off`);
    }

    h.element('calcMethod').value = 'ISNA';
    h.element('calcMethod').dispatch('change');
    assert.equal(h.reminderTimers().length, 0, 'a settings change with notifications off scheduled reminders');
}

// 6. Quiet hours still suppress reminders after a settings change, while normal times still notify.
{
    const h = createHarness('2026-03-07T12:00:00Z');
    h.element('quietHoursEnabled').checked = true;
    h.element('quietHoursEnabled').dispatch('change');
    h.element('quietHoursStart').value = '22:00';
    h.element('quietHoursStart').dispatch('change');
    h.element('quietHoursEnd').value = '06:00';
    h.element('quietHoursEnd').dispatch('change');

    const dhuhr = h.reminderTimers().find(timer => new Date(timer.fireAt).toISOString() === '2026-03-07T16:50:00.000Z');
    assert.ok(dhuhr, 'expected the dhuhr timer outside quiet hours');
    h.fireTimer(dhuhr);
    assert.equal(h.notifications.length, 1, 'a reminder outside quiet hours was not shown');
    assert.equal(h.notifications[0].tag, 'deentime-dhuhr-2026-3-7');

    // The fired dhuhr reminder reschedules; the next fajr falls inside quiet hours.
    const fajr = h.reminderTimers().find(timer => new Date(timer.fireAt).toISOString() === '2026-03-08T08:50:00.000Z');
    assert.ok(fajr, 'expected the quiet-hours fajr timer');
    h.fireTimer(fajr);
    assert.equal(h.notifications.length, 1, 'quiet hours did not suppress the reminder after a settings change');
}

// 7. The reminder body includes the scheduled adjusted local prayer time.
{
    const h = createHarness('2026-03-07T12:00:00Z');
    const dhuhr = h.reminderTimers().find(timer => new Date(timer.fireAt).toISOString() === '2026-03-07T16:50:00.000Z');
    assert.ok(dhuhr, 'expected the dhuhr reminder timer');
    h.fireTimer(dhuhr);
    assert.equal(h.notifications.length, 1, 'the dhuhr reminder was not shown');
    assert.equal(h.notifications[0].body, 'Your Dhuhr prayer time is approaching at 12:00.');
}

// 8. The reminder body respects the configured 12-hour time preference.
{
    const h = createHarness('2026-03-07T12:00:00Z');
    vm.runInContext("userSettings.timeFormat = '12h'", h.context);
    const dhuhr = h.reminderTimers().find(timer => new Date(timer.fireAt).toISOString() === '2026-03-07T16:50:00.000Z');
    assert.ok(dhuhr, 'expected the dhuhr reminder timer');
    h.fireTimer(dhuhr);
    assert.equal(h.notifications[0].body, 'Your Dhuhr prayer time is approaching at 12:00 PM.');
}

// 9. A per-prayer minute adjustment shifts the scheduled time shown in the body.
{
    const h = createHarness('2026-03-07T12:00:00Z');
    const input = h.element('prayerOffset-dhuhr');
    input.value = '10';
    input.dispatch('change');
    const dhuhr = h.reminderTimers().find(timer => new Date(timer.fireAt).toISOString() === '2026-03-07T17:00:00.000Z');
    assert.ok(dhuhr, 'the adjusted dhuhr timer was not scheduled');
    h.fireTimer(dhuhr);
    assert.equal(h.notifications[0].body, 'Your Dhuhr prayer time is approaching at 12:10.');
}

// 10. The reminder body respects the timezone offset, including across a DST transition.
// Winter (EST, UTC-5) and summer (EDT, UTC-4) map the same 12:00 local wall-clock
// prayer time to different UTC instants, while the body keeps showing local time.
{
    const winter = createHarness('2026-03-07T12:00:00Z');
    const winterDhuhr = winter.reminderTimers().find(timer => new Date(timer.fireAt).toISOString() === '2026-03-07T16:50:00.000Z');
    assert.ok(winterDhuhr, 'expected the winter dhuhr timer');
    winter.fireTimer(winterDhuhr);
    assert.equal(winter.notifications[0].body, 'Your Dhuhr prayer time is approaching at 12:00.');

    const summer = createHarness('2026-07-15T12:00:00Z');
    const summerDhuhr = summer.reminderTimers().find(timer => new Date(timer.fireAt).toISOString() === '2026-07-15T15:50:00.000Z');
    assert.ok(summerDhuhr, 'expected the summer (EDT) dhuhr timer');
    summer.fireTimer(summerDhuhr);
    assert.equal(summer.notifications[0].body, 'Your Dhuhr prayer time is approaching at 12:00.');
}

console.log('Prayer reminder settings-change rescheduling tests passed');
