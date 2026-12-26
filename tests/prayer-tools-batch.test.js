const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const core = fs.readFileSync('script-core.js', 'utf8');
const phase8 = fs.readFileSync('phase8-features.js', 'utf8');

class MockPrayTimes {
    constructor(method) { this.method = method; this.adjustments = []; }
    setMethod(method) { this.method = method; }
    adjust(value) { this.adjustments.push({ ...value }); }
    getTimes() {
        return { fajr: '00:15', sunrise: '06:00', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' };
    }
}

{
    const context = {
        console,
        PrayTimes: MockPrayTimes,
        document: { addEventListener() {} },
        window: {},
        navigator: {}
    };
    vm.createContext(context);
    vm.runInContext(core, context);
    context.userSettings.timeZone = 'UTC';
    context.userSettings.perPrayerMinuteAdjustments = { fajr: -30, dhuhr: 15, asr: 0, maghrib: 0, isha: 0 };
    const date = new Date('2026-12-26T12:00:00Z');
    const times = context.getPrayerTimesForDate(date);
    assert.equal(times.fajr, '23:45', 'a negative offset must wrap before midnight');
    assert.equal(times.dhuhr, '12:15');
    const fajr = context.getPrayerTargetDate('fajr', date, times.fajr);
    assert.equal(fajr.toISOString(), '2026-12-25T23:45:00.000Z', 'a wrapped early-morning prayer belongs to the previous local day');
    const normalized = context.normalizeSettings({
        perPrayerMinuteAdjustments: { fajr: 31, dhuhr: -30 },
        quietHours: { enabled: true, start: 'bad', end: '07:15' }
    });
    assert.equal(normalized.perPrayerMinuteAdjustments.fajr, 0);
    assert.equal(normalized.perPrayerMinuteAdjustments.dhuhr, -30);
    assert.deepEqual({ ...normalized.quietHours }, { enabled: true, start: '22:00', end: '07:15' });
}

{
    const elements = { prayerTimetableActionStatus: { textContent: '', className: '' } };
    const settings = {
        location: { lat: 19.076, lng: 72.8777 },
        locationName: 'Mumbai, India',
        timeZone: 'UTC',
        calcMethod: 'MWL',
        madhab: 'Standard',
        highLats: '',
        timeFormat: '24h',
        theme: 'auto',
        tasbihTarget: 33,
        currentDhikr: 'SubhanAllah',
        reminderLeadMinutes: 5,
        reminderPrayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true },
        perPrayerMinuteAdjustments: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
        quietHours: { enabled: true, start: '22:00', end: '06:00' },
        notifications: false
    };
    const context = {
        console,
        userSettings: settings,
        document: { getElementById(id) { return elements[id] || null; }, querySelectorAll() { return []; }, addEventListener() {}, createElement() { return { remove() {}, click() {} }; }, body: { appendChild(node) { return node; } } },
        getTimeZoneDateParts(date) {
            const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date ?? new Date());
            return { year: Number(parts.find(p => p.type === 'year').value), month: Number(parts.find(p => p.type === 'month').value), day: Number(parts.find(p => p.type === 'day').value) };
        },
        zonedTimeToDate(year, month, day, hour, minute) { return new Date(Date.UTC(year, month - 1, day, hour, minute)); },
        getPrayerTimesForDate() { return { fajr: '05:00', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' }; },
        getTimeZoneOffsetHours() { return 0; },
        parseTime(value) { return value.split(':').map(Number); },
        formatCoordinates() { return 'Mumbai'; },
        CALCULATION_METHODS: ['MWL', 'ISNA'],
        PrayTimes: MockPrayTimes,
        prayerNames: { fajr: { name: 'Fajr' }, dhuhr: { name: 'Dhuhr' }, asr: { name: 'Asr' }, maghrib: { name: 'Maghrib' }, isha: { name: 'Isha' } },
        setTimeout() { return 1; },
        clearTimeout() {},
        URL: { createObjectURL() { return 'blob:test'; }, revokeObjectURL() {} },
        Blob: class { constructor(parts) { this.parts = parts; } }
    };
    vm.createContext(context);
    vm.runInContext(phase8, context);
    const quiet = context.phase8IsQuietHours;
    assert.equal(quiet(new Date('2026-12-26T23:00:00Z')), true);
    assert.equal(quiet(new Date('2026-12-26T05:59:00Z')), true);
    assert.equal(quiet(new Date('2026-12-26T06:00:00Z')), false);
    assert.equal(quiet(new Date('2026-12-26T12:00:00Z')), false);
    settings.quietHours = { enabled: true, start: '08:00', end: '08:00' };
    assert.equal(quiet(new Date('2026-12-26T08:00:00Z')), false, 'equal endpoints represent no quiet window');

    const backup = context.phase8CreateSettingsBackup(['reminders']);
    assert.deepEqual(Array.from(backup.categories), ['reminders']);
    assert.deepEqual(Object.keys(backup.settings).sort(), ['quietHours', 'reminderLeadMinutes', 'reminderPrayers']);
    const valid = context.phase8ValidateSettingsBackup({
        schema: 'deentime.settings.backup',
        version: 1,
        categories: ['reminders'],
        settings: { quietHours: { enabled: true, start: '23:00', end: '07:00' }, reminderLeadMinutes: 5 }
    });
    assert.equal(valid.quietHours.start, '23:00');

    const ics = context.phase8BuildPrayerTimesIcs('2026-12-25', '2026-12-25');
    assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 5);
    assert.match(ics, /DTSTART:\d{8}T\d{6}Z/);
    assert.match(ics, /SUMMARY:Fajr prayer/);
    assert.throws(() => context.phase8BuildPrayerTimesIcs('2026-12-26', '2026-12-25'));
    assert.throws(() => context.phase8BuildPrayerTimesIcs('2026-01-01', '2027-01-02'));
    assert.equal(context.phase8GetPrayerMethodComparisons().length, 2);
    assert.equal(settings.calcMethod, 'MWL', 'comparison must not mutate the active calculation method');
}

console.log('DeenTime prayer adjustments, ICS, comparisons, quiet hours and selective backup tests passed');
