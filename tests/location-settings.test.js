const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Empty coordinate inputs must be rejected (#99): Number('') is 0, so
// converting before checking silently saved location 0, 0. Explicitly
// entered zeroes stay valid.
const source = fs.readFileSync(path.join(__dirname, '..', 'script-core.js'), 'utf8');

function createHarness(latitude, longitude) {
    const requests = [];
    const elements = {
        latitudeInput: { value: latitude },
        longitudeInput: { value: longitude },
        timezoneInput: { value: 'Asia/Riyadh' },
        locationSettingsMessage: { textContent: '', className: '' },
        locationText: { textContent: 'Makkah, Saudi Arabia' }
    };
    const storage = new Map();
    let calculations = 0;
    const context = {
        navigator: { geolocation: {
            getCurrentPosition(success, error) { requests.push({ success, error }); }
        } },
        PrayTimes: class { setMethod() {} adjust() {} getTimes() { return {}; } },
        document: {
            addEventListener() {},
            getElementById(id) { return elements[id] || null; }
        },
        window: {
            confirm: () => true,
            localStorage: {
                getItem(key) { return storage.has(key) ? storage.get(key) : null; },
                setItem(key, value) { storage.set(key, String(value)); },
                removeItem(key) { storage.delete(key); }
            }
        },
        console
    };
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'script-core.js' });
    context.calculatePrayerTimes = () => { calculations++; };
    context.initTheme = () => {};
    context.renderNamesOfAllah = () => {};
    return { context, requests, elements, storage, calculations: () => calculations };
}

function runSave(latitude, longitude) {
    const { context, elements, storage, calculations } = createHarness(latitude, longitude);
    context.saveLocationSettings();
    return {
        location: vm.runInContext('({...userSettings.location})', context),
        message: elements.locationSettingsMessage.textContent,
        locationText: elements.locationText.textContent,
        stored: storage.get('deenTimeSettings'),
        calculations: calculations()
    };
}

const DEFAULT_LOCATION = { lat: 21.4225, lng: 39.8262 };

for (const [latitude, longitude, label] of [
    ['', '39.8262', 'empty latitude'],
    ['21.4225', '', 'empty longitude'],
    ['', '', 'both coordinates empty']
]) {
    const result = runSave(latitude, longitude);
    assert.deepEqual({...result.location}, DEFAULT_LOCATION, `${label} must not update the saved location`);
    assert.equal(result.message, 'Enter a valid latitude and longitude.', `${label} must show the validation message`);
    assert.equal(result.locationText, 'Makkah, Saudi Arabia', `${label} must not update the displayed location`);
    assert.equal(result.stored, undefined, `${label} must not write local storage`);
    assert.equal(result.calculations, 0, `${label} must not recalculate prayer times`);
}

const zero = runSave('0', '0');
assert.deepEqual({...zero.location}, { lat: 0, lng: 0 }, 'explicitly entered zero coordinates stay valid');
assert.equal(zero.message, 'Prayer location saved.');
assert.equal(JSON.parse(zero.stored).location.lat, 0, 'valid zero latitude is stored');
assert.equal(zero.calculations, 1, 'valid zero coordinates recalculate prayer times');

const position = { coords: { latitude: 12.3456789, longitude: -4.5 } };

for (const action of ['saveLocationSettings', 'resetSettings']) {
    for (const callback of ['success', 'error']) {
        const { context, requests, elements, storage, calculations } = createHarness('10', '20');
        context.detectLocation();
        context[action]();
        const expected = action === 'resetSettings' ? DEFAULT_LOCATION : { lat: 10, lng: 20 };
        const display = elements.locationText.textContent;
        requests[0][callback](callback === 'success' ? position : { code: 1 });
        assert.deepEqual({ ...vm.runInContext('userSettings.location', context) }, expected);
        assert.deepEqual(JSON.parse(storage.get('deenTimeSettings')).location, expected);
        assert.equal(elements.latitudeInput.value, expected.lat.toFixed(6));
        assert.equal(elements.longitudeInput.value, expected.lng.toFixed(6));
        assert.equal(elements.locationText.textContent, display);
        assert.equal(calculations(), 1, 'a stale callback must not recalculate');
    }
}

{
    const { context, requests, elements, storage } = createHarness('10', '20');
    context.detectLocation();
    context.detectLocation();
    requests[0].success(position);
    assert.equal(storage.size, 0);
    requests[1].success(position);
    assert.equal(elements.latitudeInput.value, '12.345679');
    assert.equal(elements.longitudeInput.value, '-4.500000');
    assert.equal(elements.locationText.textContent, 'Lat 12.3457, Lng -4.5000');
    assert.deepEqual(JSON.parse(storage.get('deenTimeSettings')).location, { lat: 12.345679, lng: -4.5 });
    context.detectLocation();
    requests[2].error({ code: 3 });
    assert.match(elements.locationText.textContent, /Location request timed out/);
}

{
    const { context, requests, elements } = createHarness('', '');
    context.detectLocation();
    context.saveLocationSettings(); // Invalid coordinates did not commit a new location.
    context.window.confirm = () => false;
    context.resetSettings();
    requests[0].success(position);
    assert.equal(elements.latitudeInput.value, '12.345679', 'cancelled reset leaves detection active');
}

console.log('Manual location settings tests passed');
