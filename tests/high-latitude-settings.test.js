const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'script-core.js'), 'utf8');

function createControl(value = '') {
    const listeners = {};
    return { value, checked: false, addEventListener(type, callback) { listeners[type] = callback; }, dispatch(type, target) {
        assert.equal(typeof listeners[type], 'function', 'Expected ' + type + ' listener');
        listeners[type]({ target });
    } };
}

function createEnvironment(savedSettings) {
    const storage = new Map();
    if (savedSettings) storage.set('deenTimeSettings', JSON.stringify(savedSettings));
    const localStorage = { getItem(key) { return storage.has(key) ? storage.get(key) : null; }, setItem(key, value) { storage.set(key, String(value)); }, removeItem(key) { storage.delete(key); } };
    const controls = { calcMethod: createControl('MWL'), madhab: createControl('Standard'), highLatitudeAdjustment: createControl('') };
    class MockPrayTimes {
        constructor(method) { this.method = method; this.adjustments = []; }
        setMethod(method) { this.method = method; }
        adjust(settings) { this.adjustments.push({ ...settings }); }
    }
    const context = { console, PrayTimes: MockPrayTimes, document: { addEventListener() {}, getElementById(id) { return controls[id] || null; }, querySelectorAll() { return []; } }, window: { localStorage, confirm() { return true; } }, navigator: {} };
    vm.createContext(context);
    vm.runInContext(source + '\nthis.testSettings = userSettings; this.testNormalizeSettings = normalizeSettings; this.testLoadSettings = loadSettings; this.testSetupEventListeners = setupEventListeners; this.testResetSettings = resetSettings; this.testCalculator = prayerTimesCalc;', context);
    return { context, controls, storage };
}

function assertAdjustment(actual, expected) {
    assert.equal(actual.asrMethod, expected.asrMethod);
    assert.equal(actual.highLats, expected.highLats);
}

function run() {
    const defaults = createEnvironment();
    assert.equal(defaults.context.testNormalizeSettings({}).highLats, '');
    assert.equal(defaults.context.testNormalizeSettings({ highLats: 'AngleBased' }).highLats, 'AngleBased');
    assert.equal(defaults.context.testNormalizeSettings({ highLats: 'invalid' }).highLats, '');

    const environment = createEnvironment({ calcMethod: 'ISNA', madhab: 'Hanafi', highLats: 'NightMiddle' });
    environment.context.testLoadSettings();
    assert.equal(environment.context.testSettings.highLats, 'NightMiddle');
    assert.equal(environment.context.testCalculator.method, 'ISNA');
    assertAdjustment(environment.context.testCalculator.adjustments.at(-1), { asrMethod: 2, highLats: 'NightMiddle' });
    assert.equal(environment.controls.highLatitudeAdjustment.value, '');
    environment.context.testSetupEventListeners();
    assert.equal(environment.controls.highLatitudeAdjustment.value, 'NightMiddle');
    environment.controls.highLatitudeAdjustment.dispatch('change', { value: 'OneSeventh' });
    assert.equal(environment.context.testSettings.highLats, 'OneSeventh');
    assertAdjustment(environment.context.testCalculator.adjustments.at(-1), { asrMethod: 2, highLats: 'OneSeventh' });
    assert.equal(JSON.parse(environment.storage.get('deenTimeSettings')).highLats, 'OneSeventh');
    environment.controls.calcMethod.dispatch('change', { value: 'Egypt' });
    assert.equal(environment.context.testCalculator.method, 'Egypt');
    assert.deepEqual(environment.context.testCalculator.adjustments.at(-1), { asrMethod: 2, highLats: 'OneSeventh' });
    environment.controls.madhab.dispatch('change', { value: 'Standard' });
    assertAdjustment(environment.context.testCalculator.adjustments.at(-1), { asrMethod: 1, highLats: 'OneSeventh' });

    const resetEnvironment = createEnvironment({ calcMethod: 'ISNA', madhab: 'Hanafi', highLats: 'NightMiddle' });
    resetEnvironment.context.testLoadSettings();
    resetEnvironment.context.initTheme = () => {};
    resetEnvironment.context.updateLocationDisplay = () => {};
    resetEnvironment.context.renderNamesOfAllah = () => {};
    resetEnvironment.context.calculatePrayerTimes = () => {};
    resetEnvironment.context.setSettingsMessage = () => {};
    resetEnvironment.context.testResetSettings();
    assert.equal(resetEnvironment.context.testSettings.highLats, '');
    assert.equal(resetEnvironment.context.testSettings.calcMethod, 'MWL');
    assert.equal(resetEnvironment.context.testCalculator.method, 'MWL');
    assertAdjustment(resetEnvironment.context.testCalculator.adjustments.at(-1), { asrMethod: 1, highLats: undefined });
    assert.equal(resetEnvironment.controls.highLatitudeAdjustment.value, '');
    assert.equal(JSON.parse(resetEnvironment.storage.get('deenTimeSettings')).highLats, '');

    console.log('High-latitude settings tests passed');
}

run();
