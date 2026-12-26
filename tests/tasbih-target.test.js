const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { parseTasbihTarget } = require('./support/script-core.js');

const source = fs.readFileSync(path.join(__dirname, '..', 'phase7.js'), 'utf8');

function createElement(id) {
    const attributes = {};
    return {
        id,
        textContent: '',
        attributes,
        setAttribute(name, value) { attributes[name] = String(value); },
        classList: { toggle() {} },
        appendChild(element) { elements[element.id] = element; }
    };
}

const elements = { tasbihCount: createElement('tasbihCount') };
elements.tasbihPanel = {
    querySelector: selector => (selector === '.text-center' ? createElement('panelContent') : null),
    querySelectorAll: () => []
};

function createContext(navigator) {
    const listeners = {};
    const context = {
        navigator,
        parseTasbihTarget,
        TASBIH_TARGET_MAX: 10000,
        userSettings: { tasbihTarget: 33, currentDhikr: 'SubhanAllah' },
        saveSettings() {},
        document: {
            addEventListener(type, listener) { listeners[type] = listener; },
            getElementById: id => elements[id] || null,
            querySelectorAll: () => [],
            createElement: () => createElement('tasbihStatus')
        },
        localStorage: { getItem: () => null, setItem() {} }
    };
    vm.createContext(context);
    vm.runInContext('var tasbihCount = 0;', context);
    vm.runInContext(source, context);
    listeners.DOMContentLoaded();
    return context;
}

const status = () => elements.tasbihStatus.textContent;
const vibrations = [];
const context = createContext({ vibrate: duration => vibrations.push(duration) });
const run = code => vm.runInContext(code, context);

// Only #tasbihStatus may announce, so each count update is spoken once.
assert.deepEqual(
    { role: elements.tasbihStatus.attributes.role, live: elements.tasbihStatus.attributes['aria-live'], atomic: elements.tasbihStatus.attributes['aria-atomic'] },
    { role: 'status', live: 'polite', atomic: 'true' },
    'the status should be the polite, atomic live region'
);
run('incrementTasbih(); resetTasbih();');
assert.deepEqual(elements.tasbihCount.attributes, {}, 'the visible count should not be a second live region or carry an aria-label');

run('setDhikr("Alhamdulillah"); for (let i = 0; i < 32; i++) incrementTasbih();');
assert.equal(status(), 'Alhamdulillah: 32 of 33', 'below the target the status should stay short');
assert.deepEqual(vibrations, [], 'vibration should wait for the target');

run('incrementTasbih();');
assert.equal(status(), 'Alhamdulillah: 33 of 33. Target of 33 reached.', 'reaching the target should name the dhikr and target');
assert.deepEqual(vibrations, [200], 'reaching the target should vibrate once when supported');

run('incrementTasbih();');
assert.equal(run('tasbihCount'), 34, 'the counter should keep counting after the target');
assert.equal(status(), 'Alhamdulillah: 34 of 33', 'the target message should only be announced once');
assert.deepEqual(vibrations, [200], 'vibration should not repeat past the target');

run('setTasbihTarget(99); resetTasbih(); for (let i = 0; i < 99; i++) incrementTasbih();');
assert.equal(status(), 'Alhamdulillah: 99 of 99. Target of 99 reached.', 'the message should reflect the selected target');

// A custom target, typed in the form.
let prevented = 0;
const submit = value => {
    elements.tasbihCustomTarget.value = value;
    context.submitCustomTasbihTarget({ preventDefault() { prevented += 1; } });
};
const custom = elements.tasbihCustomTarget = Object.assign(createElement('tasbihCustomTarget'), { value: '' });
const message = elements.tasbihTargetMessage = createElement('tasbihTargetMessage');
run('resetTasbih();');
submit('7');
assert.equal(status(), 'Alhamdulillah: 0 of 7');
assert.equal(custom.value, '7', 'the field should show the custom target');
for (const value of ['', '0', '-3', '2.5', '10001', 'abc']) {
    submit(value);
    assert.equal(run('userSettings.tasbihTarget'), 7, `"${value}" should leave the target alone`);
    assert.equal(message.textContent, 'Enter a whole number from 1 to 10000.');
    assert.equal(custom.attributes['aria-invalid'], 'true');
}
run('incrementTasbih();');
assert.equal(custom.value, 'abc', 'counting should not clear what is being typed');
submit('7');
assert.equal(message.textContent, '', 'a valid target should clear the message');
assert.equal(custom.attributes['aria-invalid'], 'false');
submit('12');
run('setTasbihTarget(99);');
assert.equal(custom.value, '', 'a preset should clear the field');
submit('0');
run('setTasbihTarget(99);');
assert.equal(custom.value, '', 'choosing the current target again should clear the field');
assert.equal(message.textContent, '', 'and its message');
assert.equal(custom.attributes['aria-invalid'], 'false');
assert.equal(prevented, 10, 'the form should never load a new page');

const noVibrate = createContext({});
assert.doesNotThrow(() => vm.runInContext('resetTasbih(); for (let i = 0; i < 33; i++) incrementTasbih();', noVibrate), 'vibration should stay optional');
assert.match(status(), /Target of 33 reached\.$/u, 'the target message should not depend on vibration support');

console.log('Tasbih target announcement tests passed');
