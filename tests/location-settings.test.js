const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Empty coordinate inputs must be rejected (#99): Number('') is 0, so
// converting before checking silently saved location 0, 0. Explicitly
// entered zeroes stay valid.
const source = fs.readFileSync(path.join(__dirname, '..', 'script-core.js'), 'utf8');

function runSave(latitude, longitude) {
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
        PrayTimes: class { setMethod() {} adjust() {} getTimes() { return {}; } },
        document: {
            addEventListener() {},
            getElementById(id) { return elements[id] || null; }
        },
        window: {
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
    context.saveLocationSettings();
    return {
        location: vm.runInContext('({...userSettings.location})', context),
        message: elements.locationSettingsMessage.textContent,
        locationText: elements.locationText.textContent,
        stored: storage.get('deenTimeSettings'),
        calculations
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

console.log('Manual location settings tests passed');
