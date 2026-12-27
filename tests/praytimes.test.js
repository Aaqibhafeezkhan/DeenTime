const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'praytimes.js'), 'utf8');
const context = { Math };
vm.runInNewContext(`${source}\nthis.PrayTimes = PrayTimes;`, context);

function calculate(method, asrMethod, format = 'Float') {
    const calculator = new context.PrayTimes(method);
    calculator.adjust({ asrMethod });
    return calculator.getTimes([2026, 9, 12], [19.076, 72.8777], 5.5, 0, format);
}

function assertFiniteTimes(times) {
    for (const [name, value] of Object.entries(times)) {
        assert.equal(typeof value, 'number', `${name} should be numeric`);
        assert.ok(Number.isFinite(value), `${name} should be finite`);
        assert.ok(value >= 0 && value < 24, `${name} should be within a day`);
    }
}

const standard = calculate('MWL', 1);
const hanafi = calculate('MWL', 2);

assertFiniteTimes(standard);
assertFiniteTimes(hanafi);
assert.notEqual(standard.asr, hanafi.asr, 'Standard and Hanafi Asr must differ');
assert.ok(hanafi.asr > standard.asr, 'Hanafi Asr should occur later for the same inputs');

const twelveHour = calculate('MWL', 1, '12h');
for (const [name, value] of Object.entries(twelveHour)) {
    assert.match(value, /^\d{2}:\d{2} (AM|PM)$/, `${name} should use 12-hour formatting`);
}

const methods = ['MWL', 'ISNA', 'Egypt', 'Makkah', 'Karachi', 'Tehran', 'Jafari'];
for (const method of methods) {
    const times = calculate(method, 1);
    assertFiniteTimes(times);
}

// Reference times (local hours) from the independent adhan-js 4.x library with matching
// angles, Shafi Asr and no rounding. adhan adds +1 min to Dhuhr for some methods, so
// allow 2 minutes of difference.
const TOLERANCE_HOURS = 2 / 60;
const referenceCases = [
    {
        name: 'Mumbai, MWL', method: 'MWL', date: [2026, 9, 12], coords: [19.076, 72.8777], timezone: 5.5,
        expected: { fajr: 5.202, sunrise: 6.425, dhuhr: 12.597, asr: 15.958, maghrib: 18.731, isha: 19.881 }
    },
    {
        name: 'Makkah, Umm al-Qura', method: 'Makkah', date: [2026, 3, 1], coords: [21.4225, 39.8262], timezone: 3,
        expected: { fajr: 5.422, sunrise: 6.691, dhuhr: 12.55, asr: 15.913, maghrib: 18.414, isha: 19.914 }
    },
    {
        name: 'Cairo, Egypt', method: 'Egypt', date: [2026, 6, 21], coords: [30.0444, 31.2357], timezone: 2,
        expected: { fajr: 3.136, sunrise: 4.906, dhuhr: 11.964, asr: 15.54, maghrib: 18.989, isha: 20.549 }
    },
    {
        name: 'New York, ISNA', method: 'ISNA', date: [2026, 1, 15], coords: [40.7128, -74.006], timezone: -5,
        expected: { fajr: 5.959, sunrise: 7.298, dhuhr: 12.108, asr: 14.581, maghrib: 16.89, isha: 18.23 }
    },
    {
        name: 'Sydney, Karachi', method: 'Karachi', date: [2026, 12, 5], coords: [-33.8688, 151.2093], timezone: 11,
        expected: { fajr: 3.914, sunrise: 5.616, dhuhr: 12.776, asr: 16.51, maghrib: 19.907, isha: 21.614 }
    }
];

for (const { name, method, date, coords, timezone, expected } of referenceCases) {
    const calculator = new context.PrayTimes(method);
    calculator.adjust({ asrMethod: 1 });
    const times = calculator.getTimes(date, coords, timezone, 0, 'Float');
    for (const [prayer, expectedHours] of Object.entries(expected)) {
        const difference = Math.abs(times[prayer] - expectedHours);
        assert.ok(
            difference <= TOLERANCE_HOURS,
            `${name} ${prayer}: expected ${expectedHours.toFixed(3)}h, got ${times[prayer]} (off by ${(difference * 60).toFixed(1)} min)`
        );
    }
}

// High-latitude seasonal fixtures and twilight boundary coverage (issue #160).
// Exercises the bundled PrayTimes engine directly without modifying defaults or formulas.
const highLatPolicies = ['OneSeventh', 'AngleBased', 'NightMiddle'];
const highLatCases = [
    { name: 'London', coords: [51.5074, -0.1278], summerTz: 1, winterTz: 0 },
    { name: 'Oslo', coords: [59.9139, 10.7522], summerTz: 2, winterTz: 1 },
    { name: 'Reykjavik', coords: [64.1466, -21.9426], summerTz: 0, winterTz: 0 }
];

function calcWithPolicy(method, date, coords, timezone, highLats, format = 'Float') {
    const calculator = new context.PrayTimes(method);
    calculator.adjust({ asrMethod: 1, highLats });
    return calculator.getTimes(date, coords, timezone, 0, format);
}

for (const city of highLatCases) {
    // Summer solstice: without a policy, MWL twilight never reaches -18°/-17° so Fajr/Isha are NaN.
    const summerNone = calcWithPolicy('MWL', [2026, 6, 21], city.coords, city.summerTz, '');
    assert.ok(Number.isNaN(summerNone.fajr), `${city.name} summer MWL Fajr without policy should be NaN`);
    assert.ok(Number.isNaN(summerNone.isha), `${city.name} summer MWL Isha without policy should be NaN`);

    const summerByPolicy = {};
    for (const policy of highLatPolicies) {
        const raw = calcWithPolicy('MWL', [2026, 6, 21], city.coords, city.summerTz, policy, 'Float');
        summerByPolicy[policy] = raw;
        for (const key of ['fajr', 'sunrise', 'dhuhr', 'asr', 'sunset', 'maghrib', 'isha']) {
            assert.ok(Number.isFinite(raw[key]), `${city.name} summer ${policy} ${key} should be finite`);
        }
        assert.ok(raw.fajr < raw.sunrise, `${city.name} summer ${policy} Fajr should precede sunrise`);
        assert.ok(raw.sunrise < raw.dhuhr, `${city.name} summer ${policy} sunrise should precede Dhuhr`);
        assert.ok(raw.dhuhr < raw.asr, `${city.name} summer ${policy} Dhuhr should precede Asr`);
        assert.ok(raw.asr < raw.sunset, `${city.name} summer ${policy} Asr should precede sunset`);
        assert.ok(raw.sunset <= raw.isha, `${city.name} summer ${policy} sunset should not follow Isha`);

        const formatted24 = calcWithPolicy('MWL', [2026, 6, 21], city.coords, city.summerTz, policy, '24h');
        for (const key of ['fajr', 'sunrise', 'dhuhr', 'asr', 'sunset', 'maghrib', 'isha']) {
            assert.match(formatted24[key], /^\d{2}:\d{2}$/, `${city.name} summer ${policy} ${key} should format as 24h HH:MM`);
        }
    }

    // For MWL (fajr 18°, isha 17°), portion factors satisfy 1/7 < 17/60 < 18/60 < 1/2,
    // so OneSeventh stays closest to sunrise/sunset, AngleBased in the middle, NightMiddle farthest.
    const fajrOffset = policy => summerByPolicy[policy].sunrise - summerByPolicy[policy].fajr;
    const ishaOffset = policy => summerByPolicy[policy].isha - summerByPolicy[policy].sunset;
    assert.ok(
        fajrOffset('OneSeventh') < fajrOffset('AngleBased') && fajrOffset('AngleBased') < fajrOffset('NightMiddle'),
        `${city.name} summer Fajr offset order should be OneSeventh < AngleBased < NightMiddle`
    );
    assert.ok(
        ishaOffset('OneSeventh') < ishaOffset('AngleBased') && ishaOffset('AngleBased') < ishaOffset('NightMiddle'),
        `${city.name} summer Isha offset order should be OneSeventh < AngleBased < NightMiddle`
    );

    // Winter solstice: all supported policies return finite, ordered, in-day times across MWL/ISNA/Egypt.
    for (const method of ['MWL', 'ISNA', 'Egypt']) {
        for (const policy of highLatPolicies) {
            const winter = calcWithPolicy(method, [2026, 12, 21], city.coords, city.winterTz, policy, 'Float');
            assertFiniteTimes(winter);
            assert.ok(
                winter.fajr < winter.sunrise && winter.sunrise < winter.dhuhr && winter.dhuhr < winter.asr && winter.asr < winter.sunset && winter.sunset <= winter.isha,
                `${city.name} winter ${method} ${policy} prayer times should stay ordered`
            );
        }
    }
}

// Twilight boundary: verify different method angles produce distinct AngleBased results.
const londonAngleMwl = calcWithPolicy('MWL', [2026, 6, 21], [51.5074, -0.1278], 1, 'AngleBased');
const londonAngleIsna = calcWithPolicy('ISNA', [2026, 6, 21], [51.5074, -0.1278], 1, 'AngleBased');
assert.notEqual(londonAngleMwl.fajr, londonAngleIsna.fajr, 'AngleBased Fajr should reflect the method angle (18° vs 15°)');
assert.ok(londonAngleIsna.fajr > londonAngleMwl.fajr, 'Smaller ISNA Fajr angle should stay closer to sunrise than MWL');

// Polar boundary (Tromsø, ~69.65°N): during midnight sun sunrise/sunset are NaN, so high-lat policies do not fabricate them.
for (const policy of highLatPolicies) {
    const midnightSun = calcWithPolicy('MWL', [2026, 6, 21], [69.6492, 18.9553], 2, policy, 'Float');
    assert.ok(Number.isNaN(midnightSun.sunrise), `Tromsø summer ${policy} sunrise should remain NaN`);
    assert.ok(Number.isNaN(midnightSun.sunset), `Tromsø summer ${policy} sunset should remain NaN`);
    assert.ok(Number.isFinite(midnightSun.dhuhr) && Number.isFinite(midnightSun.asr), `Tromsø summer ${policy} solar noon/Asr remain finite`);
}

console.log('DeenTime prayer-time regression tests passed.');
