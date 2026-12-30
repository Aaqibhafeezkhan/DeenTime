const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { normalizeSettings, parseTasbihTarget } = require('./support/script-core.js');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const phase7Source = read('phase7.js');
const phase8Source = read('phase8-features.js');

// --- UI and storage: switching, reset and migration of the stored count ---

function createElement(id) {
    const attributes = {};
    return {
        id,
        textContent: '',
        value: '',
        attributes,
        children: [],
        listeners: {},
        className: '',
        checked: false,
        setAttribute(name, value) { attributes[name] = String(value); },
        addEventListener(name, callback) { this.listeners[name] = callback; },
        append(...children) { this.children.push(...children); },
        replaceChildren(...children) { this.children = [...children]; },
        classList: { toggle() {} },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        appendChild(element) { elements[element.id] = element; }
    };
}

const elements = {};
const listeners = {};
const storedTasbih = { count: 17, target: 99, dhikr: 'Alhamdulillah' };
const storage = new Map([
    ['deenTimeTasbihState', JSON.stringify(storedTasbih)],
    ['deenTimeSettings', JSON.stringify({ tasbihTarget: 99, currentDhikr: 'Alhamdulillah' })]
]);
const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); }
};
const panelContent = createElement('panelContent');
const panel = {
    querySelector(selector) { return selector === '.text-center' ? panelContent : null; },
    querySelectorAll() { return []; }
};
elements.tasbihPanel = panel;
elements.tasbihCount = createElement('tasbihCount');
elements.tasbihCustomTarget = createElement('tasbihCustomTarget');
elements.customDhikrName = createElement('customDhikrName');
elements.customDhikrMessage = createElement('customDhikrMessage');
elements.customDhikrForm = createElement('customDhikrForm');
elements.customDhikrList = createElement('customDhikrList');
elements.tasbihHaptics = createElement('tasbihHaptics');
elements.tasbihHaptics.checked = true;

const vibrations = [];
const settingsSaves = [];
const context = {
    console,
    navigator: { vibrate: duration => vibrations.push(duration) },
    parseTasbihTarget,
    TASBIH_TARGET_MAX: 10000,
    userSettings: { tasbihTarget: 99, currentDhikr: 'Alhamdulillah' },
    saveSettings() { settingsSaves.push(JSON.parse(JSON.stringify(context.userSettings))); },
    document: {
        addEventListener(type, listener) { listeners[type] = listener; },
        getElementById(id) { return elements[id] || null; },
        querySelectorAll() { return []; },
        createElement(tag) { return createElement(tag); }
    },
    localStorage
};
vm.createContext(context);
vm.runInContext('var tasbihCount = 0;', context);
vm.runInContext(phase7Source, context);
listeners.DOMContentLoaded();

const run = code => vm.runInContext(code, context);
const status = () => elements.tasbihStatus.textContent;
const storedState = () => JSON.parse(storage.get('deenTimeTasbihState'));

// The legacy {count, target, dhikr} entry moves its count onto the dhikr it was on.
assert.equal(status(), 'Alhamdulillah: 17 of 99', 'the stored count belongs to the previously selected dhikr');
assert.equal(elements.tasbihCount.textContent, '17');
assert.deepEqual({ ...context.userSettings.tasbihCounts }, { Alhamdulillah: 17 });
assert.equal(vibrations.length, 0, 'restoring a saved count does not vibrate');

run('setDhikr("SubhanAllah")');
assert.equal(status(), 'SubhanAllah: 0 of 99', 'a dhikr that was never counted starts at zero');
assert.equal(elements.tasbihCount.textContent, '0');
assert.equal(storedState().count, 0);
assert.deepEqual(storedState().counts, { Alhamdulillah: 17 }, 'switching keeps the stored Alhamdulillah count');

run('incrementTasbih(); incrementTasbih();');
assert.equal(status(), 'SubhanAllah: 2 of 99');
assert.deepEqual(storedState().counts, { Alhamdulillah: 17, SubhanAllah: 2 });

run('setDhikr("Alhamdulillah")');
assert.equal(status(), 'Alhamdulillah: 17 of 99', 'switching back restores the previous count');
assert.equal(elements.tasbihCount.textContent, '17');
run('incrementTasbih();');
assert.equal(status(), 'Alhamdulillah: 18 of 99');
assert.deepEqual(storedState().counts, { Alhamdulillah: 18, SubhanAllah: 2 });

// Target completion and reset use the selected dhikr's count only.
run('setDhikr("Allahu Akbar"); setTasbihTarget(3); incrementTasbih(); incrementTasbih();');
assert.deepEqual(vibrations, [], 'vibration waits until the target of the selected dhikr is reached');
assert.equal(status(), 'Allahu Akbar: 2 of 3');
run('incrementTasbih();');
assert.equal(status(), 'Allahu Akbar: 3 of 3. Target of 3 reached.');
assert.deepEqual(vibrations, [200], 'reaching the target vibrates once for the selected dhikr');
run('resetTasbih();');
assert.equal(status(), 'Allahu Akbar: 0 of 3', 'reset clears the selected dhikr');
assert.deepEqual(storedState().counts, { Alhamdulillah: 18, SubhanAllah: 2, 'Allahu Akbar': 0 }, 'reset leaves the other dhikr counts alone');
run('setDhikr("SubhanAllah")');
assert.equal(status(), 'SubhanAllah: 2 of 3', 'the SubhanAllah count survives the reset of Allahu Akbar');
assert.deepEqual({ ...context.userSettings.tasbihCounts }, { Alhamdulillah: 18, SubhanAllah: 2, 'Allahu Akbar': 0 }, 'the settings copy tracks every count');
assert.deepEqual({ ...settingsSaves.at(-1).tasbihCounts }, { Alhamdulillah: 18, SubhanAllah: 2, 'Allahu Akbar': 0 }, 'saved settings include the per-dhikr counts');

// --- Settings normalization ---

assert.deepEqual({ ...normalizeSettings({ tasbihCounts: { SubhanAllah: 3, Alhamdulillah: 0, 'Allahu Akbar': -2, extra: 4 } }).tasbihCounts }, { SubhanAllah: 3, Alhamdulillah: 0 });
assert.deepEqual({ ...normalizeSettings(null).tasbihCounts }, {});

// --- Backup and restore ---

function createBackupEnv(initialSettings = {}, stored = null) {
    const data = new Map([['deenTimeSettings', JSON.stringify(initialSettings)]]);
    if (stored) data.set('deenTimeTasbihState', JSON.stringify(stored));
    const windowStorage = {
        getItem(key) { return data.has(key) ? data.get(key) : null; },
        setItem(key, value) { data.set(key, String(value)); },
        removeItem(key) { data.delete(key); }
    };
    const prompts = [];
    const env = {
        console, Date, Math, Intl,
        setTimeout() { return 0; }, clearTimeout() {},
        document: { addEventListener() {}, getElementById() { return null; }, querySelectorAll() { return []; } },
        window: { addEventListener() {}, confirm(message) { prompts.push(message); return true; }, Notification: { permission: 'denied' }, localStorage: windowStorage },
        localStorage: windowStorage,
        Notification: Object.assign(function Notification() {}, { permission: 'denied' }),
        userSettings: {
            location: { lat: 19.076, lng: 72.8777 }, locationName: 'Mumbai', timeZone: 'Asia/Kolkata',
            calcMethod: 'MWL', madhab: 'Standard', highLats: '', notifications: false, timeFormat: '24h', theme: 'dark', hijriAdjustment: 0,
            tasbihTarget: 33, currentDhikr: 'SubhanAllah', customDhikrs: [], hapticsEnabled: true,
            reminderLeadMinutes: 5,
            perPrayerMinuteAdjustments: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
            quietHours: { enabled: false, start: '22:00', end: '06:00' },
            reminderPrayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true },
            ...initialSettings
        },
        prayerTimesCalc: { setMethod() {}, adjust() {} },
        CALCULATION_METHODS: ['MWL', 'ISNA'], MADHABS: ['Standard', 'Hanafi'], HIJRI_ADJUSTMENTS: [-1, 0, 1],
        HIGH_LATITUDE_METHODS: ['', 'AngleBased', 'OneSeventh', 'NightMiddle'],
        TIME_FORMATS: ['12h', '24h'], THEMES: ['auto', 'light', 'dark'], REMINDER_LEAD_MINUTES: [0, 5, 10, 15, 30, 60],
        SETTINGS_STORAGE_KEY: 'deenTimeSettings', tasbihCount: 0, TASBIH_TARGET_MAX: 10000,
        isValidTimeZone(zone) { try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; } },
        safeStorageSet(key, value) { try { windowStorage.setItem(key, value); return true; } catch { return false; } },
        saveSettings() {}, updateNotificationStatus() {}, parseTasbihTarget,
        formatCoordinates(location) { return `Lat ${location.lat.toFixed(4)}, Lng ${location.lng.toFixed(4)}`; },
        syncSettingsControls() {}, initTheme() {}, updateLocationDisplay() {}, calculatePrayerTimes() {},
        prayerNames: { fajr: { name: 'Fajr' }, dhuhr: { name: 'Dhuhr' }, asr: { name: 'Asr' }, maghrib: { name: 'Maghrib' }, isha: { name: 'Isha' } }
    };
    vm.createContext(env);
    vm.runInContext(phase7Source, env);
    vm.runInContext(phase8Source, env);
    return { context: env, storage: data, prompts };
}

const backup = (settings, extra = {}) => ({ schema: 'deentime.settings.backup', version: 1, settings, ...extra });

// Export includes the per-dhikr counts in the Tasbih category.
{
    const env = createBackupEnv({ tasbihTarget: 99, currentDhikr: 'Alhamdulillah', tasbihCounts: { SubhanAllah: 4, Alhamdulillah: 9 } });
    const exported = env.context.phase8CreateSettingsBackup(['tasbih']);
    assert.deepEqual(Object.keys(exported.settings).sort(), ['currentDhikr', 'customDhikrs', 'hapticsEnabled', 'tasbihCounts', 'tasbihTarget']);
    assert.deepEqual({ ...exported.settings.tasbihCounts }, { SubhanAllah: 4, Alhamdulillah: 9 }, 'backup exports every dhikr count');
    assert.deepEqual([...exported.settings.customDhikrs], [], 'backup includes the custom dhikr list');
    assert.equal(exported.settings.hapticsEnabled, true, 'backup includes the haptics preference');
    exported.settings.tasbihCounts.SubhanAllah = 500;
    assert.equal(env.context.userSettings.tasbihCounts.SubhanAllah, 4, 'the exported counts are a copy, not the live object');

    const withoutTasbih = env.context.phase8CreateSettingsBackup(['appearance']);
    assert.equal(Object.hasOwn(withoutTasbih.settings, 'tasbihCounts'), false, 'other categories do not include the counts');
}

// Restoring replaces the counts and uses the restored dhikr's count.
{
    const env = createBackupEnv({ tasbihTarget: 99, currentDhikr: 'SubhanAllah', tasbihCounts: { SubhanAllah: 4, Alhamdulillah: 9 } });
    const validated = env.context.phase8ValidateSettingsBackup(backup({
        currentDhikr: 'Alhamdulillah',
        tasbihTarget: 33,
        tasbihCounts: { SubhanAllah: 2, Alhamdulillah: 7 }
    }));
    assert.deepEqual({ ...validated.tasbihCounts }, { SubhanAllah: 2, Alhamdulillah: 7 });
    assert.equal(env.context.phase8ApplySettingsBackup(validated), true);
    assert.equal(vm.runInContext('tasbihCount', env.context), 7, 'the restored count is the restored dhikr count');
    assert.equal(env.context.userSettings.currentDhikr, 'Alhamdulillah');
    assert.deepEqual({ ...env.context.userSettings.tasbihCounts }, { SubhanAllah: 2, Alhamdulillah: 7 }, 'counts are replaced, not merged');
    assert.deepEqual(JSON.parse(env.storage.get('deenTimeTasbihState')), { count: 7, target: 33, dhikr: 'Alhamdulillah', counts: { SubhanAllah: 2, Alhamdulillah: 7 } });
    assert.deepEqual(JSON.parse(env.storage.get('deenTimeSettings')).tasbihCounts, { SubhanAllah: 2, Alhamdulillah: 7 });
    env.context.setDhikr('SubhanAllah');
    assert.equal(vm.runInContext('tasbihCount', env.context), 2, 'switching after a restore uses the restored counts');
}

// A backup with a dhikr missing from its counts shows zero for that dhikr.
{
    const env = createBackupEnv({ currentDhikr: 'SubhanAllah', tasbihCounts: { SubhanAllah: 5 } });
    const validated = env.context.phase8ValidateSettingsBackup(backup({ tasbihCounts: { Alhamdulillah: 3 } }));
    assert.equal(env.context.phase8ApplySettingsBackup(validated), true);
    assert.equal(vm.runInContext('tasbihCount', env.context), 0);
    assert.deepEqual({ ...env.context.userSettings.tasbihCounts }, { Alhamdulillah: 3 });
}

// Backups from before per-dhikr counts keep the current counts and stay valid.
{
    const env = createBackupEnv({ currentDhikr: 'Alhamdulillah', tasbihTarget: 33, tasbihCounts: { SubhanAllah: 4, Alhamdulillah: 9 } });
    env.context.tasbihCount = 9;
    const validated = env.context.phase8ValidateSettingsBackup(backup({ currentDhikr: 'SubhanAllah', tasbihTarget: 99 }));
    assert.deepEqual({ ...validated.tasbihCounts }, { SubhanAllah: 4, Alhamdulillah: 9 }, 'a legacy backup keeps the current counts');
    assert.equal(env.context.phase8ApplySettingsBackup(validated), true);
    assert.equal(vm.runInContext('tasbihCount', env.context), 4, 'the count follows the current dhikr in the kept counts');
    assert.deepEqual({ ...env.context.userSettings.tasbihCounts }, { SubhanAllah: 4, Alhamdulillah: 9 });
    assert.equal(env.context.userSettings.tasbihTarget, 99);
}

// An environment without any per-dhikr counts migrates its single legacy count on restore.
{
    const env = createBackupEnv({ currentDhikr: 'Alhamdulillah', tasbihTarget: 99, tasbihCounts: undefined });
    env.context.userSettings.tasbihCounts = undefined;
    env.context.tasbihCount = 12;
    const validated = env.context.phase8ValidateSettingsBackup(backup({ tasbihTarget: 250 }));
    assert.equal(env.context.phase8ApplySettingsBackup(validated), true);
    assert.equal(vm.runInContext('tasbihCount', env.context), 12, 'the legacy count is kept on its dhikr');
    assert.deepEqual({ ...env.context.userSettings.tasbihCounts }, { Alhamdulillah: 12 });
    assert.deepEqual(JSON.parse(env.storage.get('deenTimeTasbihState')), { count: 12, target: 250, dhikr: 'Alhamdulillah', counts: { Alhamdulillah: 12 } });
}

// Malformed per-dhikr counts are rejected before anything is applied.
for (const tasbihCounts of [{ Other: 1 }, { SubhanAllah: -1 }, { SubhanAllah: 1.5 }, { SubhanAllah: '3' }, [], null, 'x']) {
    const env = createBackupEnv({ currentDhikr: 'Alhamdulillah', tasbihTarget: 33, tasbihCounts: { Alhamdulillah: 9 } });
    assert.throws(
        () => env.context.phase8ValidateSettingsBackup(backup({ tasbihCounts })),
        /invalid Tasbih counts/u,
        `invalid counts ${JSON.stringify(tasbihCounts)} should be rejected`
    );
    assert.equal(env.context.userSettings.tasbihTarget, 33);
    assert.equal(env.storage.has('deenTimeTasbihState'), false);
}



// Custom dhikr entries can be added, renamed and removed without losing their counts.
{
    context.userSettings.customDhikrs = [];
    assert.equal(run('addCustomDhikr("Salawat")'), true, 'a valid custom dhikr can be added');
    assert.deepEqual([...context.userSettings.customDhikrs], ['Salawat']);
    assert.equal(elements.customDhikrList.children.length, 1, 'the custom dhikr appears in the UI');
    assert.equal(elements.customDhikrList.children[0].children.length, 3, 'custom dhikr has select, rename and remove controls');
    const selectButton = elements.customDhikrList.children[0].children[0];
    selectButton.listeners.click();
    assert.equal(context.userSettings.currentDhikr, 'Salawat', 'the custom button selects its dhikr');
    run('incrementTasbih(); incrementTasbih();');
    assert.equal(status(), 'Salawat: 2 of 3');
    assert.equal(storedState().counts.Salawat, 2, 'custom dhikr counts use per-dhikr storage');
    assert.equal(run('renameCustomDhikr("Salawat", "Durood")'), true);
    assert.equal(context.userSettings.currentDhikr, 'Durood', 'renaming the selected dhikr keeps it selected');
    assert.equal(storedState().counts.Durood, 2, 'renaming transfers the saved count');
    assert.equal(Object.hasOwn(storedState().counts, 'Salawat'), false, 'renaming removes the old count key');
    assert.equal(run('removeCustomDhikr("Durood", true)'), true);
    assert.equal(context.userSettings.currentDhikr, 'SubhanAllah', 'removing the selected custom dhikr falls back to a built-in');
    assert.equal(Object.hasOwn(storedState().counts, 'Durood'), false, 'removal deletes the custom count');
    assert.equal(run('removeCustomDhikr("SubhanAllah", true)'), false, 'built-in dhikr cannot be removed');
}

{
    assert.equal(run('addCustomDhikr("")'), false, 'empty names are rejected');
    assert.equal(run('addCustomDhikr(" subhanallah ")'), false, 'built-in names cannot be duplicated');
    assert.equal(run('addCustomDhikr("Salawat")'), true);
    assert.equal(run('addCustomDhikr("salawat")'), false, 'custom names are unique case-insensitively');
    assert.equal(run('renameCustomDhikr("Salawat", "Alhamdulillah")'), false, 'custom names cannot be renamed to built-ins');
    assert.equal(run('renameCustomDhikr("Salawat", "Durood")'), true);
    assert.equal(run('removeCustomDhikr("Durood", true)'), true);
}

{
    const before = vibrations.length;
    run('setDhikr("SubhanAllah"); resetTasbih(); setTasbihTarget(1); setTasbihHaptics(false); incrementTasbih();');
    assert.equal(vibrations.length, before, 'disabled haptics do not call the vibration API');
    assert.equal(context.userSettings.hapticsEnabled, false);
    assert.equal(elements.tasbihHaptics.checked, false);
    elements.tasbihHaptics.listeners.change({ target: { checked: true } });
    assert.equal(context.userSettings.hapticsEnabled, true, 'the accessible checkbox re-enables haptics');
    run('setTasbihTarget(2); incrementTasbih();');
    assert.equal(vibrations.length, before + 1, 'enabled haptics retain the existing target vibration');
}

{
    const env = createBackupEnv({
        customDhikrs: ['Salawat'],
        hapticsEnabled: false,
        currentDhikr: 'Salawat',
        tasbihCounts: { Salawat: 11 }
    });
    const exported = env.context.phase8CreateSettingsBackup(['tasbih']);
    assert.deepEqual(JSON.parse(JSON.stringify(exported.settings.customDhikrs)), ['Salawat']);
    assert.equal(exported.settings.hapticsEnabled, false);
    assert.deepEqual(JSON.parse(JSON.stringify(exported.settings.tasbihCounts)), { Salawat: 11 });
    const validated = env.context.phase8ValidateSettingsBackup(backup({
        customDhikrs: ['Durood'],
        hapticsEnabled: false,
        currentDhikr: 'Durood',
        tasbihCounts: { Durood: 7 }
    }));
    assert.equal(env.context.phase8ApplySettingsBackup(validated), true);
    assert.deepEqual([...env.context.userSettings.customDhikrs], ['Durood']);
    assert.equal(env.context.userSettings.currentDhikr, 'Durood');
    assert.equal(env.context.userSettings.hapticsEnabled, false);
    assert.equal(vm.runInContext('tasbihCount', env.context), 7);
    assert.deepEqual(JSON.parse(env.storage.get('deenTimeTasbihState')).counts, { Durood: 7 });
}

for (const customDhikrs of [
    ['SubhanAllah'],
    ['Durood', 'durood'],
    [''],
    ['x'.repeat(61)],
    Array.from({ length: 21 }, (_, index) => 'Dhikr ' + index),
    [42]
]) {
    const env = createBackupEnv();
    const before = env.storage.get('deenTimeSettings');
    assert.throws(
        () => env.context.phase8ValidateSettingsBackup(backup({ customDhikrs })),
        /custom dhikr/u
    );
    assert.equal(env.storage.get('deenTimeSettings'), before, 'invalid custom names are rejected before storage changes');
}

{
    const env = createBackupEnv();
    assert.throws(
        () => env.context.phase8ValidateSettingsBackup(backup({ hapticsEnabled: 'false' })),
        /haptics setting/u
    );
}

{
    const normalized = normalizeSettings({
        customDhikrs: ['Salawat', ' salawat ', 'SubhanAllah', '', 'x'.repeat(61)],
        currentDhikr: 'Salawat',
        tasbihCounts: { Salawat: 5, SubhanAllah: 2, Unknown: 9 },
        hapticsEnabled: false
    });
    assert.deepEqual([...normalized.customDhikrs], ['Salawat']);
    assert.equal(normalized.currentDhikr, 'Salawat');
    assert.deepEqual({ ...normalized.tasbihCounts }, { SubhanAllah: 2, Salawat: 5 });
    assert.equal(normalized.hapticsEnabled, false);
}

console.log('Tasbih per-dhikr, custom dhikr and haptics tests passed');
