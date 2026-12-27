const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('phase8-features.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('style.css', 'utf8');

(async () => {

function createEnvironment(NotificationMock) {
    const elements = {
        prayerTimetableMonth: { value: '' },
        prayerTimetableHeading: null,
        prayerTimetableLocation: null,
        prayerTimetableTable: null,
        prayerTimetableActionStatus: { textContent: '', className: '' },
        notificationStatus: { textContent: '' }
    };
    const context = {
        userSettings: {
            timeZone: 'UTC',
            locationName: 'Test City',
            location: { lat: 0, lng: 0 },
            calcMethod: 'MWL',
            madhab: 'Hanafi',
            notifications: false
        },
        document: {
            getElementById(id) { return elements[id] || null; },
            addEventListener() {},
            querySelectorAll() { return []; },
            body: { appendChild(node) { return node; } },
            createElement() { return { remove() {}, click() {} }; }
        },
        window: NotificationMock ? { Notification: NotificationMock } : {},
        calculatePrayerTimes() {},
        getTimeZoneDateParts() { return { year: 2026, month: 12, day: 25 }; },
        zonedTimeToDate(year, month, day, hour, minute) {
            return new Date(Date.UTC(year, month - 1, day, hour, minute));
        },
        getPrayerTimesForDate() {
            return { fajr: '05:01', dhuhr: '12:02', asr: '15:03', maghrib: '18:04', isha: '20:05' };
        },
        formatCoordinates() { return '0, 0'; },
        parseTime(value) {
            return String(value).split(':').map(Number);
        },
        prayerNames: {
            fajr: { name: 'Fajr' },
            dhuhr: { name: 'Dhuhr' },
            asr: { name: 'Asr' },
            maghrib: { name: 'Maghrib' },
            isha: { name: 'Isha' }
        },
        setTimeout() { return 1; },
        clearTimeout() {},
        URL: { createObjectURL() { return 'blob:test'; }, revokeObjectURL() {} },
        Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; } },
        Notification: NotificationMock,
        console
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    return { context, elements };
}

{
    const env = createEnvironment();
    assert.equal(env.context.phase8SelectTimetableMonth(2027, 1), true);
    assert.equal(env.elements.prayerTimetableMonth.value, '2027-02');
    assert.equal(env.context.phase8GetTimetableAnchor().getUTCFullYear(), 2027);
    assert.equal(env.context.phase8GetTimetableAnchor().getUTCMonth(), 1);
    env.context.phase8ShiftTimetableMonth(-1);
    assert.equal(env.elements.prayerTimetableMonth.value, '2027-01');
    env.context.phase8ShiftTimetableMonth(-1);
    assert.equal(env.elements.prayerTimetableMonth.value, '2026-12', 'previous month navigation should cross the year boundary');
    assert.equal(env.context.phase8SelectTimetableMonth(2027, 12), false);
}

function parseRfc4180Csv(text) {
    const records = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"') {
                if (text[i + 1] === '"') {
                    field += '"';
                    i += 1;
                } else {
                    inQuotes = false;
                }
            } else {
                field += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ',') {
            row.push(field);
            field = '';
        } else if (ch === '\r' && text[i + 1] === '\n') {
            row.push(field);
            records.push(row);
            row = [];
            field = '';
            i += 1;
        } else if (ch === '\n' || ch === '\r') {
            row.push(field);
            records.push(row);
            row = [];
            field = '';
        } else {
            field += ch;
        }
    }
    if (inQuotes) throw new Error('Unterminated quoted field in CSV');
    if (field.length > 0 || row.length > 0) {
        row.push(field);
        records.push(row);
    }
    return records;
}

{
    const env = createEnvironment();
    const csv = env.context.phase8BuildTimetableCsv(2026, 1);
    const records = parseRfc4180Csv(csv);
    assert.deepEqual(records[0], ['Date', 'Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'], 'first row must remain the 6-column CSV header');
    assert.equal(records.length, 29, 'February 2026 should contain 1 header and 28 date rows');
    for (const row of records) {
        assert.equal(row.length, 6, 'every default CSV row must have exactly 6 columns');
    }
    assert.match(records[1][0], /^[A-Za-z]{3}, Feb 1$/);
    assert.deepEqual(records[1].slice(1), ['05:01', '12:02', '15:03', '18:04', '20:05']);
    assert.match(records[28][0], /^[A-Za-z]{3}, Feb 28$/);
    assert.equal(env.context.phase8CsvCell('a,"b"\nc'), '"a,""b""\nc"');
    const leapYearRecords = parseRfc4180Csv(env.context.phase8BuildTimetableCsv(2028, 1));
    assert.equal(leapYearRecords.length, 30, 'February 2028 should include 29 days');

    // Non-default settings and special characters in extended rectangular CSV export.
    env.context.userSettings.locationName = 'Oslo, "Nordic"; Centre\nWing';
    env.context.userSettings.location = { lat: 59.9139, lng: 10.7522 };
    env.context.userSettings.timeZone = 'Europe/Oslo';
    env.context.userSettings.calcMethod = 'ISNA';
    env.context.userSettings.madhab = 'Standard';
    env.context.userSettings.highLats = 'OneSeventh';
    env.context.userSettings.perPrayerMinuteAdjustments = { fajr: 2, dhuhr: 0, asr: -3, maghrib: 1, isha: 0 };

    const extendedCsv = env.context.phase8BuildTimetableCsv(2026, 1, { includeContext: true });
    const extendedRecords = parseRfc4180Csv(extendedCsv);
    assert.deepEqual(extendedRecords[0], [
        'Date', 'Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha',
        'Location', 'Coordinates', 'Time Zone', 'Calculation Method', 'Madhab', 'High-Latitude Policy', 'Minute Adjustments'
    ]);
    assert.equal(extendedRecords.length, 29, 'extended CSV should keep 1 header and 28 date rows');
    for (const row of extendedRecords) {
        assert.equal(row.length, 13, 'every extended CSV row must have exactly 13 columns');
    }
    assert.deepEqual(extendedRecords[1].slice(6), [
        'Oslo, "Nordic"; Centre\nWing',
        '59.9139, 10.7522',
        'Europe/Oslo',
        'ISNA',
        'Standard',
        'OneSeventh',
        'Fajr +2 min, Dhuhr +0 min, Asr -3 min, Maghrib +1 min, Isha +0 min'
    ]);

    const customIcs = env.context.phase8BuildPrayerTimesIcs('2026-02-01', '2026-02-01');
    assert.ok(customIcs.includes('high-latitude policy: OneSeventh'));
    assert.ok(customIcs.includes('Adjustments: Fajr +2 min\\, Dhuhr +0 min\\, Asr -3 min\\, Maghrib +1 min\\, Isha +0 min'));
    assert.ok(customIcs.includes('Oslo\\, "Nordic"\\; Centre\\nWing (59.9139\\, 10.7522)'));
    assert.ok(customIcs.includes('Time zone: Europe/Oslo.'));

    // Print/screen location subtitle includes all calculation settings.
    const heading = { textContent: '' };
    const location = { textContent: '' };
    const container = {
        innerHTML: '',
        appendChild() {}
    };
    const origGet = env.context.document.getElementById;
    const origCreate = env.context.document.createElement;
    env.context.document.getElementById = id => {
        if (id === 'prayerTimetableHeading') return heading;
        if (id === 'prayerTimetableLocation') return location;
        if (id === 'prayerTimetableTable') return container;
        return origGet(id);
    };
    env.context.document.createElement = () => ({ className: '', textContent: '', scope: '', appendChild() {}, append() {} });
    env.context.phase8RenderTimetable();
    env.context.document.getElementById = origGet;
    env.context.document.createElement = origCreate;
    assert.ok(location.textContent.includes('59.9139, 10.7522'));
    assert.ok(location.textContent.includes('Europe/Oslo'));
    assert.ok(location.textContent.includes('ISNA'));
    assert.ok(location.textContent.includes('Standard'));
    assert.ok(location.textContent.includes('High-lat: OneSeventh'));
    assert.ok(location.textContent.includes('Offsets: Fajr +2 min, Dhuhr +0 min, Asr -3 min, Maghrib +1 min, Isha +0 min'));
}

{
    const notifications = [];
    function NotificationMock(title, options) {
        notifications.push({ title, options });
    }
    let permissionRequests = 0;
    NotificationMock.permission = 'default';
    NotificationMock.requestPermission = async () => {
        permissionRequests += 1;
        return 'granted';
    };
    const env = createEnvironment(NotificationMock);
    assert.equal(permissionRequests, 0, 'permission must not be requested during setup');
    const sent = await env.context.phase8SendTestNotification();
    assert.equal(sent, true);
    assert.equal(permissionRequests, 1);
    assert.equal(notifications.length, 1);
    assert.equal(env.elements.notificationStatus.textContent, 'Test notification sent. Prayer reminder settings were not changed.');
    assert.equal(env.context.userSettings.notifications, false, 'test notification must not enable scheduled reminders');
}

{
    const env = createEnvironment();
    const sent = await env.context.phase8SendTestNotification();
    assert.equal(sent, false);
    assert.match(env.elements.notificationStatus.textContent, /does not support notifications/u);
}

{
    const notifications = [];
    function NotificationMock(title, options) {
        notifications.push({ title, options });
    }
    let permissionRequests = 0;
    NotificationMock.permission = 'denied';
    NotificationMock.requestPermission = async () => {
        permissionRequests += 1;
        return 'denied';
    };
    const env = createEnvironment(NotificationMock);
    const sent = await env.context.phase8SendTestNotification();
    assert.equal(sent, false);
    assert.equal(permissionRequests, 0, 'a denied permission should not trigger another prompt');
    assert.equal(notifications.length, 0);
    assert.match(env.elements.notificationStatus.textContent, /Notifications are blocked/u);
}

assert.match(html, /id="prayerTimetableMonth" type="month"/u);
assert.match(html, /id="exportTimetableIncludeContext" type="checkbox"/u);
assert.match(html, /id="exportPrayerTimetableCsv"/u);
assert.match(html, /id="printPrayerTimetable"/u);
assert.match(html, /id="sendTestNotification"/u);
assert.match(css, /@media print/u);
assert.match(css, /#prayerTimetablePanel\s*\{[\s\S]*display: block !important/u);

console.log('Phase 8 timetable selection, CSV, print, and test notification tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
