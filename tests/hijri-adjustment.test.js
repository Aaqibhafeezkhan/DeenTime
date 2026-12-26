const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function createElement() {
    return {
        children: [], attributes: {}, dataset: {}, listeners: {}, textContent: '', value: '', className: '', html: '',
        classList: { add() {}, remove() {}, toggle() { return false; } },
        setAttribute(name, value) { this.attributes[name] = String(value); },
        appendChild(child) { this.children.push(child); return child; },
        addEventListener(type, listener) { this.listeners[type] = listener; },
        set innerHTML(value) { this.html = value; if (value === '') this.children = []; },
        get innerHTML() { return this.html; }
    };
}

// Runs the shipped scripts with a fixed clock: noon in UTC on the given day.
function load(today, stored) {
    const now = Date.parse(`${today}T12:00:00Z`);
    class FixedDate extends Date {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
    }
    const elements = {};
    for (const id of ['currentTime', 'currentDate', 'hijriDate', 'calendarMonth', 'calendarGrid', 'hijriAdjustment', 'locationText', 'settingsBackupStatus']) elements[id] = createElement();
    const storage = new Map([['deenTimeSettings', JSON.stringify({ timeZone: 'UTC', ...stored })]]);
    const context = {
        Date: FixedDate, console,
        PrayTimes: class { setMethod() {} adjust() {} getTimes() { return {}; } },
        document: { addEventListener() {}, querySelectorAll() { return []; }, getElementById(id) { return elements[id] || null; }, createElement },
        window: {
            confirm: () => true,
            localStorage: {
                getItem(key) { return storage.has(key) ? storage.get(key) : null; },
                setItem(key, value) { storage.set(key, String(value)); },
                removeItem(key) { storage.delete(key); }
            }
        }
    };
    vm.createContext(context);
    for (const file of ['script-core.js', 'phase6.js', 'phase8-features.js']) vm.runInContext(read(file), context, { filename: file });
    Object.assign(context, { calculatePrayerTimes() {}, initTheme() {}, renderNamesOfAllah() {} });
    context.loadSettings();
    context.setupEventListeners();
    context.refreshHijriDates();
    return {
        context, elements,
        saved: () => JSON.parse(storage.get('deenTimeSettings')).hijriAdjustment,
        choose(value) { elements.hijriAdjustment.listeners.change({ target: { value } }); },
        date: () => elements.hijriDate.textContent,
        month: () => elements.calendarMonth.textContent,
        day(number) {
            const cell = elements.calendarGrid.children.flatMap(row => row.children).find(item => item.dataset.day === String(number));
            return { text: /opacity-70">([^<]*)</u.exec(cell.innerHTML)[1], label: cell.attributes['aria-label'] };
        }
    };
}

// The dashboard and the calendar show the same adjusted date, also across Hijri month and year boundaries.
for (const [today, dates] of Object.entries({
    '2024-12-31': { '-1': '28 Jumada al-Thani 1446', 0: '29 Jumada al-Thani 1446', 1: '1 Rajab 1446' },
    '2025-01-01': { '-1': '29 Jumada al-Thani 1446', 0: '1 Rajab 1446', 1: '2 Rajab 1446' },
    '2025-06-26': { '-1': '28 Dhu al-Hijjah 1446', 0: '29 Dhu al-Hijjah 1446', 1: '1 Muharram 1447' },
    '2025-06-27': { '-1': '29 Dhu al-Hijjah 1446', 0: '1 Muharram 1447', 1: '2 Muharram 1447' }
})) {
    const app = load(today);
    assert.equal(app.date(), `${dates[0]} AH`, `${today} without an adjustment`);
    for (const adjustment of ['-1', '1', '0']) {
        app.choose(adjustment);
        assert.equal(app.date(), `${dates[adjustment]} AH`, `${today} with the adjustment ${adjustment}`);
        assert.equal(app.elements.hijriDate.attributes['aria-label'], `Hijri date: ${dates[adjustment]} AH`);
        const cell = app.day(Number(today.slice(-2)));
        assert.equal(cell.text, dates[adjustment].replace(/ \d+$/u, ''), `calendar day ${today} with the adjustment ${adjustment}`);
        assert.ok(cell.label.endsWith(`, ${dates[adjustment]} AH`));
        assert.equal(app.saved(), Number(adjustment), 'the adjustment should be saved');
    }
}

// The month heading follows the first and last adjusted day.
{
    const app = load('2025-01-01');
    assert.equal(app.month(), 'January 2025 · Rajab–Shaban 1446 AH');
    app.choose('-1');
    assert.equal(app.month(), 'January 2025 · Jumada al-Thani–Rajab 1446 AH');
    app.choose('5');
    assert.equal(app.saved(), -1, 'an unsupported choice should be ignored');
}

// Saved settings: supported values load, anything else falls back to no adjustment.
for (const adjustment of [-1, 0, 1]) {
    const app = load('2025-01-01', { hijriAdjustment: adjustment });
    assert.equal(app.context.phase8CreateSettingsBackup().settings.hijriAdjustment, adjustment);
    assert.equal(app.elements.hijriAdjustment.value, String(adjustment), 'the setting should show the saved adjustment');
}
for (const adjustment of [undefined, null, 2, -2, 0.5, '1', true]) {
    assert.equal(load('2025-01-01', { hijriAdjustment: adjustment }).date(), '1 Rajab 1446 AH', `the saved adjustment ${adjustment} should be ignored`);
}

// Backup and reset update the shown dates.
{
    const app = load('2025-01-01');
    const validate = settings => app.context.phase8ValidateSettingsBackup({ schema: 'deentime.settings.backup', version: 1, settings });
    for (const adjustment of [2, -2, 0.5, '1', null]) {
        assert.throws(() => validate({ hijriAdjustment: adjustment }), /unsupported Hijri date adjustment/u);
    }
    assert.equal(app.context.phase8ApplySettingsBackup(validate({ hijriAdjustment: 1 })), true);
    assert.equal(app.date(), '2 Rajab 1446 AH');
    assert.equal(app.day(1).text, '2 Rajab');
    assert.equal(app.elements.hijriAdjustment.value, '1');
    assert.equal(validate({ madhab: 'Hanafi' }).hijriAdjustment, 1, 'a backup without the adjustment should keep the current one');

    app.context.resetSettings();
    assert.equal(app.date(), '1 Rajab 1446 AH');
    assert.equal(app.day(1).text, '1 Rajab');
    assert.equal(app.saved(), 0);
}

const select = /<select id="hijriAdjustment"[\s\S]*?<\/select>/u.exec(read('index.html'))[0];
assert.deepEqual([...select.matchAll(/<option value="([^"]*)">/gu)].map(match => match[1]), ['-1', '0', '1']);

console.log('Hijri date adjustment tests passed');
