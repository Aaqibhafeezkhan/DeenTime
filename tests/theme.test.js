const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let dark = false;
let listener;
let registrations = 0;
let icon = {};
const classes = new Set();
const media = {
    get matches() { return dark; },
    addEventListener(type, callback) { listener = callback; registrations++; },
    removeEventListener(type, callback) { if (listener === callback) listener = null; }
};
const context = {
    PrayTimes: class { setMethod() {} adjust() {} },
    document: {
        addEventListener() {},
        documentElement: { classList: { toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); } } },
        querySelector() { return icon; },
        getElementById() { return null; }
    },
    window: { matchMedia() { return media; } }, console
};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'script-core.js'), 'utf8'), context);
context.initTheme();
assert.equal(classes.has('dark'), false);
dark = true;
assert.equal(typeof listener, 'function', 'auto theme should subscribe to system changes');
listener({ matches: dark });
assert.equal(classes.has('dark'), true, 'auto theme should follow system dark mode');
assert.equal(icon.className, 'fas fa-sun');
context.initTheme();
assert.equal(registrations, 2);
assert.equal(listener !== null, true);
vm.runInContext("userSettings.theme = 'light'", context);
context.initTheme();
dark = false;
if (listener) listener({ matches: dark });
assert.equal(classes.has('dark'), false, 'explicit light should remain in control');
vm.runInContext("userSettings.theme = 'dark'", context);
context.initTheme();
dark = false;
assert.equal(classes.has('dark'), true, 'explicit dark should remain in control');
console.log('Theme tests passed');
