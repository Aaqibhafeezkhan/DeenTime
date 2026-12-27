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
        getTimeZoneDateParts(date, timeZone = 'UTC') {
            const parts = new Intl.DateTimeFormat('en-US', {
                timeZone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }).formatToParts(date);
            const pick = type => Number(parts.find(part => part.type === type).value);
            return { year: pick('year'), month: pick('month'), day: pick('day') };
        },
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
    env.context.prayerNames = {
        fajr: { name: 'Fajr' },
        dhuhr: { name: 'Dhuhr' },
        asr: { name: 'Asr' },
        maghrib: { name: 'Maghrib' },
        isha: { name: 'Isha' }
    };
    env.context.TextEncoder = TextEncoder;
    env.context.Buffer = Buffer;
    env.context.parseTime = time => time.split(':').map(Number);
    const exact75 = 'A'.repeat(75);
    assert.equal(env.context.phase8FoldIcsLine(exact75), exact75);
    const over75 = env.context.phase8FoldIcsLine('A'.repeat(76));
    assert.equal(over75, 'A'.repeat(75) + '\r\n A');
    const multiByteBoundary = env.context.phase8FoldIcsLine('A'.repeat(74) + 'é');
    assert.equal(multiByteBoundary, 'A'.repeat(74) + '\r\n é', 'multi-byte UTF-8 character must not be split across lines');

    const longLocation = 'Al-Masjid al-Haram, Makkah; Sector 4, Courtyard\\East — 東京 مسجد المدينة المنورة 🕌 ' + 'District'.repeat(12);
    env.context.userSettings.locationName = longLocation;
    env.context.userSettings.timeZone = 'Asia/Riyadh';
    const ics = env.context.phase8BuildPrayerTimesIcs('2026-12-25', '2026-12-25');
    const physicalLines = ics.split('\r\n');
    const literalSeparator = String.fromCharCode(92) + 'r' + String.fromCharCode(92) + 'n';
    assert.equal(ics.includes(literalSeparator), false, 'calendar output must not contain literal backslash-r/backslash-n separators');

    const expectedDescription = 'DESCRIPTION:' + env.context.phase8EscapeIcs(
        'Calculated using MWL, Hanafi, high-latitude policy: Default. Adjustments: Fajr +0 min, Dhuhr +0 min, Asr +0 min, Maghrib +0 min, Isha +0 min. Location: '
        + longLocation + ' (0.0000, 0.0000). Time zone: Asia/Riyadh.'
    );
    const logicalLines = [];
    let continuationCount = 0;
    for (const physical of physicalLines) {
        if (!physical) continue;
        assert.ok(Buffer.byteLength(physical, 'utf8') <= 75, 'every physical ICS line must stay within 75 UTF-8 octets');
        assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(physical), false, 'folded line must not contain a lone UTF-16 surrogate');
        if (physical.startsWith(' ')) {
            assert.ok(logicalLines.length > 0, 'a folded continuation must follow a content line');
            logicalLines[logicalLines.length - 1] += physical.slice(1);
            continuationCount += 1;
        } else {
            logicalLines.push(physical);
        }
    }
    assert.ok(continuationCount > 0, 'long DESCRIPTION values should produce continuation lines');
    const descriptions = logicalLines.filter(line => line.startsWith('DESCRIPTION:'));
    assert.equal(descriptions.length, 5);
    for (const description of descriptions) {
        assert.equal(description, expectedDescription, 'unfolding must reconstruct the original DESCRIPTION value');
    }
}

{
    const env = createEnvironment();
    const csv = env.context.phase8BuildTimetableCsv(2026, 1);
    const lines = csv.trimEnd().split('\r\n');
    assert.equal(lines[0], 'Date,Fajr,Dhuhr,Asr,Maghrib,Isha');
    assert.equal(lines.length, 29, 'February 2026 should contain 28 date rows');
    assert.match(lines[1], /^2026-02-01,05:01,12:02,15:03,18:04,20:05$/);
    assert.match(lines[28], /^2026-02-28,05:01,12:02,15:03,18:04,20:05$/);
    assert.equal(env.context.phase8CsvCell('a,"b"\nc'), '"a,""b""\nc"');
    const leapYearCsv = env.context.phase8BuildTimetableCsv(2028, 1);
    const leapLines = leapYearCsv.trimEnd().split('\r\n');
    assert.equal(leapLines.length, 30, 'February 2028 should include 29 days');
    assert.match(leapLines[29], /^2028-02-29,05:01,12:02,15:03,18:04,20:05$/);

    // Year boundary and non-UTC timezone keep accurate ISO dates (while display rows keep short format).
    env.context.userSettings.timeZone = 'America/New_York';
    const decCsv = env.context.phase8BuildTimetableCsv(2026, 11).trimEnd().split('\r\n');
    const janCsv = env.context.phase8BuildTimetableCsv(2027, 0).trimEnd().split('\r\n');
    assert.match(decCsv[31], /^2026-12-31,05:01,12:02,15:03,18:04,20:05$/);
    assert.match(janCsv[1], /^2027-01-01,05:01,12:02,15:03,18:04,20:05$/);
    const displayRows = env.context.phase8GetTimetableRows(2026, 1);
    assert.match(displayRows[0].date, /^[A-Za-z]{3}, Feb 1$/);
    assert.equal(displayRows[0].isoDate, '2026-02-01');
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
