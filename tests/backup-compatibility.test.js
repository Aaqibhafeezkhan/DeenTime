const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const scriptCore = require('./support/script-core.js');
const { parseTasbihTarget } = scriptCore;
const REMINDER_LEAD_MINUTES = [...vm.runInContext('REMINDER_LEAD_MINUTES', scriptCore)];
const source = fs.readFileSync(path.join(__dirname, '..', 'phase8-features.js'), 'utf8');

function load() {
    const storage = new Map([['deenTimeSettings', JSON.stringify({ calcMethod: 'MWL' })]]);
    const localStorage = {
        getItem(key) { return storage.has(key) ? storage.get(key) : null; },
        setItem(key, value) { storage.set(key, String(value)); },
        removeItem(key) { storage.delete(key); }
    };
    const status = { textContent: '', className: '' };
    const prompts = [];
    let failSettingsWrite = false;
    const windowObject = {
        addEventListener() {},
        Notification: { permission: 'granted' },
        localStorage,
        confirm(message) { prompts.push(message); return true; }
    };
    const context = {
        console, Date, Math, Intl,
        setTimeout() { return 0; }, clearTimeout() {},
        document: {
            addEventListener() {},
            getElementById(id) { return id === 'settingsBackupStatus' ? status : null; },
            querySelectorAll() { return []; }
        },
        window: windowObject,
        Notification: Object.assign(function Notification() {}, { permission: 'granted' }),
        userSettings: {
            location: { lat: 19.076, lng: 72.8777 }, locationName: 'Mumbai', timeZone: 'Asia/Kolkata', savedLocations: [],
            customDhikrs: [], hapticsEnabled: true,
            calcMethod: 'MWL', madhab: 'Hanafi', highLats: 'NightMiddle', notifications: false,
            timeFormat: '24h', theme: 'dark', hijriAdjustment: 0, tasbihTarget: 99,
            currentDhikr: 'Alhamdulillah', reminderLeadMinutes: 5,
            perPrayerMinuteAdjustments: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
            quietHours: { enabled: false, start: '22:00', end: '06:00' },
            reminderPrayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true }
        },
        prayerTimesCalc: { setMethod() {}, adjust() {} },
        CALCULATION_METHODS: ['MWL', 'ISNA'], MADHABS: ['Standard', 'Hanafi'],
        HIJRI_ADJUSTMENTS: [-1, 0, 1],
        HIGH_LATITUDE_METHODS: ['', 'AngleBased', 'OneSeventh', 'NightMiddle'],
        TIME_FORMATS: ['12h', '24h'], THEMES: ['auto', 'light', 'dark'], REMINDER_LEAD_MINUTES,
        SETTINGS_STORAGE_KEY: 'deenTimeSettings', tasbihCount: 12,
        isValidTimeZone(zone) { try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; } },
        safeStorageSet(key, value) {
            if (failSettingsWrite) return false;
            try { windowObject.localStorage.setItem(key, value); return true; } catch (error) { return false; }
        },
        saveSettings() {}, updateNotificationStatus() {},
        parseTasbihTarget,
        formatCoordinates(location) { return `Lat ${location.lat.toFixed(4)}, Lng ${location.lng.toFixed(4)}`; },
        syncSettingsControls() {}, initTheme() {}, updateLocationDisplay() {}, calculatePrayerTimes() {},
        prayerNames: { fajr: { name: 'Fajr' }, dhuhr: { name: 'Dhuhr' }, asr: { name: 'Asr' }, maghrib: { name: 'Maghrib' }, isha: { name: 'Isha' } }
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    return {
        context, status, prompts, storage,
        failSettings: value => { failSettingsWrite = value; },
        async importText(text) {
            const input = { files: [{ size: text.length, text: async () => text }], value: 'chosen.json' };
            await context.phase8ImportSettingsFile({ target: input });
            return input.value;
        },
        validator: payload => context.phase8ValidateSettingsBackup(payload)
    };
}

function backup(settings, extra = {}) {
    return { schema: 'deentime.settings.backup', version: 1, settings, ...extra };
}

(async () => {
// v1 export/import round trip: a backup made by the app imports back and keeps
// the current notifications permission state.
{
    const env = load();
    env.context.userSettings.theme = 'light';
    env.context.userSettings.reminderLeadMinutes = 10;
    env.context.userSettings.reminderPrayers.asr = false;
    const exported = JSON.parse(JSON.stringify(env.context.phase8CreateSettingsBackup()));
    assert.equal(exported.version, 1);

    const other = load();
    other.context.userSettings.theme = 'dark';
    other.context.userSettings.notifications = false;
    await other.importText(JSON.stringify(exported));
    assert.equal(other.status.textContent, 'Settings backup imported successfully.');
    assert.equal(other.context.userSettings.theme, 'light');
    assert.equal(other.context.userSettings.reminderLeadMinutes, 10);
    assert.equal(other.context.userSettings.reminderPrayers.asr, false);
    assert.equal(other.context.userSettings.notifications, false, 'permission state is not imported');
    assert.equal(other.prompts.length, 1, 'a valid backup asks for confirmation once');
    assert.equal(JSON.parse(other.storage.get('deenTimeSettings')).theme, 'light');
}

// Malformed files (bad JSON or wrong shape) have their own error and change nothing.
{
    for (const text of ['{ not json', '[]', 'null', '"text"', '{"schema":"deentime.settings.backup","version":1}']) {
        const env = load();
        const before = env.storage.get('deenTimeSettings');
        const cleared = await env.importText(text);
        assert.equal(env.status.className, 'mt-2 text-xs text-red-600 dark:text-red-400');
        assert.match(env.status.textContent, /malformed/u, `expected a malformed-file message for ${text}`);
        assert.equal(env.prompts.length, 0, 'malformed files never reach confirmation');
        assert.equal(env.storage.get('deenTimeSettings'), before);
        assert.equal(env.context.userSettings.theme, 'dark');
        assert.equal(cleared, '', 'the file input is cleared after the import attempt');
    }
    const env = load();
    assert.throws(() => env.validator(null), error => error.code === 'backup_malformed' && /malformed/u.test(error.message));
    assert.throws(() => env.validator({ schema: 'deentime.settings.backup', version: 1 }), error => error.code === 'backup_malformed');
}

// A JSON file from another app gets a schema error, not a malformed or version error.
{
    const env = load();
    const text = JSON.stringify({ schema: 'other.app.backup', version: 1, settings: { theme: 'light' } });
    await env.importText(text);
    assert.match(env.status.textContent, /not a DeenTime settings backup/u);
    assert.equal(env.prompts.length, 0);
    assert.equal(env.context.userSettings.theme, 'dark');
    assert.throws(() => env.validator({ schema: 'other', version: 1, settings: { theme: 'light' } }),
        error => error.code === 'backup_schema' && !/version/u.test(error.message));
}

// Unsupported backup versions are rejected with a version-specific message before applying.
{
    const env = load();
    const text = JSON.stringify(backup({ theme: 'light' }, { version: 2 }));
    await env.importText(text);
    assert.equal(env.status.className, 'mt-2 text-xs text-red-600 dark:text-red-400');
    assert.match(env.status.textContent, /version 2/u);
    assert.match(env.status.textContent, /backup version 1/u);
    assert.equal(env.prompts.length, 0);
    assert.equal(env.context.userSettings.theme, 'dark');
    assert.throws(() => env.validator(backup({ theme: 'light' }, { version: 2 })),
        error => error.code === 'backup_version' && /supports backup version 1/u.test(error.message));
    assert.throws(() => env.validator(backup({ theme: 'light' }, { version: '1' })), error => error.code === 'backup_version');
    assert.equal(env.validator(backup({ theme: 'light' })).theme, 'light', 'version 1 still imports');
}

// A storage failure during apply leaves the old settings in place and reports it.
{
    const env = load();
    const before = env.storage.get('deenTimeSettings');
    env.failSettings(true);
    await env.importText(JSON.stringify(backup({ theme: 'light' })));
    assert.equal(env.status.textContent, 'Settings could not be saved. Your current settings were left unchanged.');
    assert.equal(env.storage.get('deenTimeSettings'), before);
    assert.equal(env.context.userSettings.theme, 'dark');
    env.failSettings(false);
}



// Saved locations are exported with the location/calculation category and validated atomically.
{
    const env = load();
    const savedLocations = [
        { name: 'Home', location: { lat: 19.076, lng: 72.8777 }, timeZone: 'Asia/Kolkata' },
        { name: 'Travel', location: { lat: 25.2048, lng: 55.2708 }, timeZone: 'Asia/Dubai' }
    ];
    env.context.userSettings.savedLocations = savedLocations;
    const exported = env.context.phase8CreateSettingsBackup(['locationCalculation']);
    assert.deepEqual(JSON.parse(JSON.stringify(exported.settings.savedLocations)), savedLocations);
    const restored = env.validator(backup({ savedLocations }));
    assert.deepEqual(JSON.parse(JSON.stringify(restored.savedLocations)), savedLocations);
}

{
    const env = load();
    const existing = [{ name: 'Current saved place', location: { lat: 1, lng: 2 }, timeZone: 'UTC' }];
    env.context.userSettings.savedLocations = existing;
    const legacy = env.validator(backup({ theme: 'light' }));
    assert.deepEqual(JSON.parse(JSON.stringify(legacy.savedLocations)), existing, 'legacy backups without savedLocations preserve the current list');
    await env.importText(JSON.stringify(backup({ theme: 'light' })));
    assert.deepEqual(JSON.parse(JSON.stringify(env.context.userSettings.savedLocations)), existing);
}

{
    const invalidLists = [
        [{ name: 'Bad latitude', location: { lat: 91, lng: 0 }, timeZone: 'UTC' }],
        [{ name: 'Bad longitude', location: { lat: 0, lng: 181 }, timeZone: 'UTC' }],
        [{ name: 'Bad timezone', location: { lat: 0, lng: 0 }, timeZone: 'Not/A_Timezone' }],
        [{ name: '   ', location: { lat: 0, lng: 0 }, timeZone: 'UTC' }],
        [
            { name: 'Home', location: { lat: 0, lng: 0 }, timeZone: 'UTC' },
            { name: 'home', location: { lat: 1, lng: 1 }, timeZone: 'Asia/Kolkata' }
        ]
    ];
    for (const savedLocations of invalidLists) {
        const env = load();
        const before = env.storage.get('deenTimeSettings');
        assert.throws(() => env.validator(backup({ theme: 'light', savedLocations })), /invalid saved location|duplicate saved-location names/u);
        await env.importText(JSON.stringify(backup({ theme: 'light', savedLocations })));
        assert.equal(env.prompts.length, 0, 'invalid saved locations are rejected before confirmation');
        assert.equal(env.storage.get('deenTimeSettings'), before, 'invalid saved locations do not partially overwrite stored settings');
        assert.equal(env.context.userSettings.theme, 'dark');
    }
}

console.log('DeenTime backup validation, version, saved-location and import tests passed');
})().catch(error => { console.error(error); process.exit(1); });
