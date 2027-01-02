const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'phase8-features.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const STORED = JSON.stringify({ theme: 'dark' });

function createDialog() {
    let onClose = null;
    return {
        open: false,
        returnValue: '',
        addEventListener(type, handler) { assert.equal(type, 'close'); onClose = handler; },
        showModal() { this.open = true; },
        // Like a browser: Escape closes the dialog without touching returnValue.
        finish(value) {
            this.open = false;
            if (value !== undefined) this.returnValue = value;
            onClose();
        }
    };
}

function load({ withDialog = true, confirmResult = true } = {}) {
    const storage = new Map([['deenTimeSettings', STORED]]);
    const writes = [];
    const prompts = [];
    const dialog = createDialog();
    const elements = { settingsBackupStatus: { textContent: '', className: '' } };
    if (withDialog) elements.restorePreviewDialog = dialog;
    for (const id of ['Categories', 'HighlightedChanges', 'OtherChanges']) {
        elements[`restorePreview${id}`] = {
            parentElement: { hidden: false },
            children: [],
            replaceChildren(...items) { this.children = items; }
        };
    }
    elements.restorePreviewSummary = { textContent: '' };
    elements.restorePreviewNoChanges = { hidden: false };
    elements.calcMethod = {
        options: [{ value: 'MWL', textContent: 'Muslim World League' }, { value: 'ISNA', textContent: 'Islamic Society of North America' }]
    };
    elements.highLatitudeAdjustment = { options: [{ value: 'NightMiddle', textContent: 'Middle of the night' }] };
    elements.reminderLeadTime = { options: [{ value: '0', textContent: 'At prayer time' }] };
    let restoreControls = [];
    const localStorage = {
        getItem: key => storage.has(key) ? storage.get(key) : null,
        setItem(key, value) { writes.push(key); storage.set(key, String(value)); },
        removeItem(key) { writes.push(key); storage.delete(key); }
    };
    const context = {
        console, setTimeout() { return 0; }, clearTimeout() {},
        document: {
            addEventListener() {},
            createElement: () => ({ textContent: '' }),
            getElementById: id => elements[id] || null,
            querySelectorAll: selector => selector === '[data-restore-category]' ? restoreControls : []
        },
        window: {
            addEventListener() {},
            localStorage,
            confirm(message) { prompts.push(message); return confirmResult; }
        },
        userSettings: {
            location: { lat: 19.076, lng: 72.8777 }, locationName: 'Mumbai', timeZone: 'Asia/Kolkata', savedLocations: [],
            calcMethod: 'MWL', madhab: 'Hanafi', highLats: '', notifications: false,
            perPrayerMinuteAdjustments: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
            timeFormat: '24h', theme: 'dark', hijriAdjustment: 0,
            tasbihTarget: 99, currentDhikr: 'SubhanAllah', tasbihCounts: { SubhanAllah: 7 }, customDhikrs: [], hapticsEnabled: true,
            reminderLeadMinutes: 5,
            reminderPrayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true },
            quietHours: { enabled: false, start: '22:00', end: '06:00' }
        },
        prayerTimesCalc: { setMethod() {}, adjust() {} },
        CALCULATION_METHODS: ['MWL', 'ISNA'], MADHABS: ['Standard', 'Hanafi'], HIJRI_ADJUSTMENTS: [-1, 0, 1],
        HIGH_LATITUDE_METHODS: ['', 'NightMiddle'], TIME_FORMATS: ['12h', '24h'], THEMES: ['auto', 'light', 'dark'],
        REMINDER_LEAD_MINUTES: [0, 5, 10], SETTINGS_STORAGE_KEY: 'deenTimeSettings', tasbihCount: 7,
        isValidTimeZone(zone) { try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; } },
        normalizePrayerMinuteAdjustments: value => ({ fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0, ...value }),
        normalizeQuietHours: value => ({ ...value }),
        parseTasbihTarget: value => Number.isInteger(value) && value > 0 ? value : null,
        formatCoordinates: location => `Lat ${location.lat.toFixed(4)}, Lng ${location.lng.toFixed(4)}`,
        safeStorageSet(key, value) { localStorage.setItem(key, value); return true; },
        phase7WriteTasbihState(state) { localStorage.setItem('deenTimeTasbihState', JSON.stringify(state)); return true; },
        syncSettingsControls() {}, initTheme() {}, updateLocationDisplay() {}, calculatePrayerTimes() {},
        prayerNames: { fajr: { name: 'Fajr' }, dhuhr: { name: 'Dhuhr' }, asr: { name: 'Asr' }, maghrib: { name: 'Maghrib' }, isha: { name: 'Isha' } }
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    const settings = () => JSON.parse(JSON.stringify(context.userSettings));
    return {
        context, dialog, elements, prompts, storage, writes, settings,
        status: elements.settingsBackupStatus,
        lines: id => elements[id].children.map(item => item.textContent.replace(/[\u2068\u2069]/gu, '')),
        select(...categories) {
            restoreControls = ['locationCalculation', 'appearance', 'tasbih', 'reminders']
                .map(value => ({ value, checked: categories.includes(value) }));
        },
        start(payload) {
            const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
            return context.phase8ImportSettingsFile({ target: { files: [{ size: text.length, text: async () => text }], value: 'chosen.json' } });
        }
    };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

const backup = {
    schema: 'deentime.settings.backup',
    version: 1,
    exportedAt: '2026-12-31T20:30:00.000Z',
    categories: ['locationCalculation', 'appearance', 'tasbih'],
    settings: {
        location: { lat: 25.2048, lng: 55.2708 }, locationName: 'Dubai', timeZone: 'Asia/Dubai', savedLocations: [],
        calcMethod: 'ISNA', madhab: 'Standard', highLats: 'NightMiddle',
        perPrayerMinuteAdjustments: { fajr: 2, dhuhr: 0, asr: -3, maghrib: 0, isha: 0 },
        timeFormat: '24h', theme: 'light', hijriAdjustment: 0,
        tasbihTarget: 33, tasbihCounts: { Alhamdulillah: 0, SubhanAllah: 7 }
    }
};

(async () => {
// The dialog in index.html has the parts the script fills, and only its second button restores.
{
    const dialog = html.match(/<dialog id="restorePreviewDialog"[\s\S]*?<\/dialog>/u)?.[0] || '';
    assert.match(dialog, /<form method="dialog"/u);
    assert.deepEqual([...dialog.matchAll(/<button value="([^"]*)"[^>]*>([^<]*)</gu)].map(match => match.slice(1)),
        [['cancel', 'Cancel'], ['restore', 'Restore settings']]);
    for (const id of ['Summary', 'Categories', 'HighlightedChanges', 'OtherChanges', 'NoChanges']) {
        assert.ok(dialog.includes(`id="restorePreview${id}"`), `restorePreview${id} is missing from the dialog`);
    }
}

// The preview shows version, date, categories and counts, and keeps highlighted changes apart.
{
    const env = load();
    const before = env.settings();
    const done = env.start(backup);
    await tick();
    assert.equal(env.dialog.open, true);
    assert.match(env.elements.restorePreviewSummary.textContent, /^Backup version 1, exported Jan 1, 2027, 02:00 GMT\+5:30\.$/u,
        'the date uses the current timezone, not the one in the backup');
    assert.deepEqual(env.lines('restorePreviewCategories'), [
        'Location & calculation: 8 settings in backup, 7 will change',
        'Appearance: 3 settings in backup, 1 will change',
        'Tasbih: 2 settings in backup, 1 will change',
        'Reminders: not in this backup'
    ]);
    assert.deepEqual(env.lines('restorePreviewHighlightedChanges'), [
        'Coordinates: Lat 19.0760, Lng 72.8777 → Lat 25.2048, Lng 55.2708',
        'Location name: Mumbai → Dubai',
        'Timezone: Asia/Kolkata → Asia/Dubai',
        'Calculation method: Muslim World League → Islamic Society of North America',
        'Madhab: Hanafi → Standard',
        'High-latitude adjustment: None → Middle of the night',
        'Minute adjustments: None → Fajr +2, Asr -3'
    ]);
    assert.deepEqual(env.lines('restorePreviewOtherChanges'), ['Theme: dark → light', 'Tasbih target: 99 → 33']);
    assert.equal(env.elements.restorePreviewNoChanges.hidden, true);

    // Opening the preview has no side effects, and neither does cancelling it.
    assert.deepEqual(env.writes, []);
    assert.deepEqual(env.settings(), before);
    env.dialog.finish('cancel');
    await done;
    assert.deepEqual(env.writes, []);
    assert.deepEqual(env.settings(), before);
    assert.equal(env.storage.get('deenTimeSettings'), STORED);
    assert.equal(env.status.textContent, 'Import cancelled. Your settings were not changed.');
    assert.equal(env.prompts.length, 0, 'the preview replaces the browser prompt');
}

// Restoring writes only after the choice. Escape on a later preview must not reuse that choice.
{
    const env = load();
    const first = env.start(backup);
    await tick();
    assert.deepEqual(env.writes, []);
    env.dialog.finish('restore');
    await first;
    assert.deepEqual(env.writes, ['deenTimeSettings', 'deenTimeTasbihState']);
    assert.equal(env.settings().timeZone, 'Asia/Dubai');
    assert.equal(env.status.textContent, 'Settings backup imported successfully.');

    const second = env.start({ ...backup, settings: { ...backup.settings, theme: 'auto' } });
    await tick();
    env.dialog.finish();
    await second;
    assert.equal(env.writes.length, 2, 'Escape writes nothing');
    assert.equal(env.settings().theme, 'light');
    assert.equal(env.status.textContent, 'Import cancelled. Your settings were not changed.');
}

// Only the selected categories are previewed as changes and restored.
{
    const env = load();
    env.select('appearance', 'reminders');
    const before = env.settings();
    const done = env.start(backup);
    await tick();
    assert.deepEqual(env.lines('restorePreviewCategories'), [
        'Location & calculation: 8 settings in backup, not selected',
        'Appearance: 3 settings in backup, 1 will change',
        'Tasbih: 2 settings in backup, not selected',
        'Reminders: not in this backup'
    ]);
    assert.deepEqual(env.lines('restorePreviewHighlightedChanges'), []);
    assert.equal(env.elements.restorePreviewHighlightedChanges.parentElement.hidden, true);
    assert.deepEqual(env.lines('restorePreviewOtherChanges'), ['Theme: dark → light']);

    // A setting outside the selection that changes while the preview is open is kept.
    env.context.userSettings.locationName = 'Pune';
    env.dialog.finish('restore');
    await done;
    assert.deepEqual(env.settings(), { ...before, theme: 'light', locationName: 'Pune' });
    assert.equal(JSON.parse(env.storage.get('deenTimeSettings')).locationName, 'Pune');
}

// Same-looking values that differ are marked, and a backup without changes says so.
{
    const env = load();
    const place = name => ({ name, location: { lat: 1, lng: 2 }, timeZone: 'UTC' });
    env.context.userSettings.savedLocations = [place('Home')];
    const lists = env.start({ ...backup, categories: undefined, exportedAt: undefined, settings: { savedLocations: [place('Work')] } });
    await tick();
    assert.equal(env.elements.restorePreviewSummary.textContent, 'Backup version 1, export date not recorded.');
    assert.deepEqual(env.lines('restorePreviewOtherChanges'), ['Saved locations: 1 saved → 1 saved (details differ)']);
    env.dialog.finish('cancel');
    await lists;

    const same = env.start(env.context.phase8CreateSettingsBackup());
    await tick();
    assert.equal(env.elements.restorePreviewNoChanges.hidden, false);
    assert.equal(env.elements.restorePreviewOtherChanges.parentElement.hidden, true);
    env.dialog.finish('cancel');
    await same;
}

// Tasbih and reminder values are readable, and Arabic names keep their order around the arrow.
{
    const env = load();
    env.context.userSettings.locationName = 'مكة';
    const done = env.start({
        ...backup,
        categories: undefined,
        settings: {
            locationName: 'دبي', tasbihCounts: { SubhanAllah: 7, Alhamdulillah: 5 }, currentDhikr: 'Alhamdulillah', hapticsEnabled: false,
            reminderLeadMinutes: 0, reminderPrayers: { dhuhr: false, asr: false }, quietHours: { enabled: true, start: '23:00', end: '04:30' }
        }
    });
    await tick();
    assert.equal(env.elements.restorePreviewHighlightedChanges.children[0].textContent, 'Location name: \u2068مكة\u2069 → \u2068دبي\u2069');
    assert.deepEqual(env.lines('restorePreviewOtherChanges'), [
        'Selected dhikr: SubhanAllah → Alhamdulillah',
        'Tasbih counts: 7 in total → 12 in total',
        'Tasbih haptics: On → Off',
        'Reminder lead time: 5 → At prayer time',
        'Prayer reminders: Fajr, Dhuhr, Asr, Maghrib, Isha → Fajr, Maghrib, Isha',
        'Quiet hours: Off → 23:00 to 04:30'
    ]);

    // A second file cannot replace or confirm the preview that is already open.
    await env.start(backup);
    assert.equal(env.elements.restorePreviewHighlightedChanges.children.length, 1);
    env.dialog.finish('cancel');
    await done;
    assert.deepEqual(env.writes, []);
}

// A rejected file never opens the preview, even when the bad value is in an unselected category.
{
    const bad = [
        '{ not json',
        { ...backup, version: 2 },
        { ...backup, schema: 'other' },
        { ...backup, settings: { ...backup.settings, timeZone: 'Not/A_Timezone' } }
    ];
    for (const payload of bad) {
        const env = load();
        env.select('appearance');
        const before = env.settings();
        await env.start(payload);
        assert.equal(env.dialog.open, false);
        assert.deepEqual(env.writes, []);
        assert.deepEqual(env.settings(), before);
        assert.match(env.status.className, /text-red-600/u);
    }
}

// Without <dialog> support the same details go into the browser prompt.
{
    const env = load({ withDialog: false, confirmResult: false });
    await env.start({ ...backup, settings: { ...backup.settings, locationName: 'Dubai\n\nNothing will change' } });
    assert.equal(env.prompts.length, 1);
    assert.match(env.prompts[0], /Backup version 1, exported Jan 1, 2027/u);
    assert.match(env.prompts[0], /LOCATION, TIMEZONE AND CALCULATION CHANGES\n.*\nLocation name: \u2068Mumbai\u2069 → \u2068Dubai Nothing will change\u2069\n/u);
    assert.deepEqual(env.writes, []);
}

console.log('DeenTime backup preview, cancel and selected restore tests passed');
})().catch(error => { console.error(error); process.exit(1); });
