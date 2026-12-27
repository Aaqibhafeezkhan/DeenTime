const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('script-core.js', 'utf8');
const extract = name => {
    const match = source.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`, 'u'));
    assert.ok(match, `${name} is missing from script-core.js`);
    return match[0];
};
const triggerState = source.match(/^let nameDialogTrigger = null;$/mu);
assert.ok(triggerState, 'nameDialogTrigger is missing from script-core.js');

// Models a <dialog> as index.html declares it: no attributes, so it starts closed.
// Like the browser's default styles, it only shows with `open` set and `hidden` unset.
function createDialog({ native }) {
    const listeners = [];
    const attributes = new Set();
    const dialog = {
        listeners,
        addEventListener(type, listener) { listeners.push({ type, listener }); },
        removeAttribute(name) { attributes.delete(name); },
        setAttribute(name) { attributes.add(name); },
        hasAttribute(name) { return attributes.has(name); },
        isVisible() { return attributes.has('open') && !attributes.has('hidden'); }
    };
    if (native) {
        dialog.showModal = () => { attributes.add('open'); };
        dialog.close = () => { attributes.delete('open'); };
    }
    return dialog;
}

function createFocusable() {
    const element = {
        focusCount: 0,
        listeners: [],
        focus() { element.focusCount++; },
        addEventListener(type, listener) { element.listeners.push({ type, listener }); },
        click() { element.listeners.filter(entry => entry.type === 'click').forEach(entry => entry.listener()); }
    };
    return element;
}

// Read the focusable controls straight from the real dialog markup in index.html.
const indexHtml = fs.readFileSync('index.html', 'utf8');
const dialogMarkup = indexHtml.match(/<dialog id="nameDetailDialog"[\s\S]*?<\/dialog>/u);
assert.ok(dialogMarkup, 'nameDetailDialog is missing from index.html');
const markupControlIds = [...dialogMarkup[0].matchAll(/<(?:button|a|input|select|textarea)\b([^>]*)>/gu)]
    .map(match => match[1].match(/\bid="([^"]+)"/u)?.[1] ?? '');
assert.deepEqual(markupControlIds, ['closeNameDialog'], 'nameDetailDialog should contain only the Close button as a focusable control');

const focusableSelector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

function createContext(dialog) {
    const text = () => ({ textContent: '' });
    const closeButton = createFocusable();
    // A disabled control matches the selector but must be skipped by the focus trap.
    const disabledButton = createFocusable();
    disabledButton.disabled = true;
    dialog.querySelectorAll = selector => {
        assert.equal(selector, focusableSelector, 'the focus trap should query the focusable selector');
        return [closeButton, disabledButton];
    };
    const elements = {
        nameDetailDialog: dialog,
        nameDetailNumber: text(),
        nameDetailArabic: text(),
        nameDetailEnglish: text(),
        nameDetailMeaning: text(),
        closeNameDialog: closeButton
    };
    const context = { document: { activeElement: null, getElementById: id => elements[id] ?? null } };
    vm.createContext(context);
    // getNameDialogFocusables only exists once the fallback focus trap is implemented; without it, the Tab checks below fail on their own assertion.
    const functions = ['openNameDetails', 'closeNameDetails', 'getNameDialogFocusables', 'handleNameDialogKeydown', 'setupNameDialog']
        .filter(name => name !== 'getNameDialogFocusables' || source.includes('function getNameDialogFocusables('))
        .map(extract);
    vm.runInContext([triggerState[0], ...functions].join('\n'), context);
    vm.runInContext('setupNameDialog()', context);
    return { context, closeButton, disabledButton };
}

function pressKey(dialog, key, shiftKey = false) {
    const event = { key, shiftKey, defaultPrevented: false, preventDefault() { event.defaultPrevented = true; } };
    dialog.listeners.filter(entry => entry.type === 'keydown').forEach(entry => entry.listener(event));
    return event;
}

const name = { number: 1, ar: 'الرحمن', en: 'Ar-Rahman', meaning: 'The Beneficent' };

for (const native of [true, false]) {
    const label = native ? 'native dialog' : 'fallback dialog';
    const dialog = createDialog({ native });
    const { context, closeButton, disabledButton } = createContext(dialog);
    const nameButton = createFocusable();
    const open = () => vm.runInContext('openNameDetails(name, nameButton)', Object.assign(context, { name, nameButton }));
    // The native <dialog> restores focus itself; the fallback has to return it by hand.
    const expectedReturns = count => native ? 0 : count;

    assert.equal(dialog.listeners.filter(entry => entry.type === 'keydown').length, 1, `${label}: setup should add one keydown listener`);
    assert.equal(closeButton.listeners.filter(entry => entry.type === 'click').length, 1, `${label}: setup should add one close-button click listener`);

    assert.equal(dialog.isVisible(), false, `${label}: the dialog should start closed`);
    open();
    assert.equal(dialog.isVisible(), true, `${label}: opening should show the dialog`);
    assert.equal(dialog.hasAttribute('open'), true, `${label}: opening should set the open attribute`);
    if (!native) assert.equal(closeButton.focusCount, 1, 'fallback dialog: opening should move focus into the dialog');

    const other = pressKey(dialog, 'Enter');
    assert.equal(dialog.isVisible(), true, `${label}: other keys should not close the dialog`);
    assert.equal(other.defaultPrevented, false, `${label}: other keys should keep their default behavior`);

    if (!native) {
        // The fallback has no browser focus trap, so Tab and Shift+Tab must wrap inside the dialog.
        const tab = pressKey(dialog, 'Tab');
        assert.equal(tab.defaultPrevented, true, 'fallback dialog: Tab should be kept inside the dialog');
        assert.equal(closeButton.focusCount, 2, 'fallback dialog: Tab should wrap focus to the Close button');
        const shiftTab = pressKey(dialog, 'Tab', true);
        assert.equal(shiftTab.defaultPrevented, true, 'fallback dialog: Shift+Tab should be kept inside the dialog');
        assert.equal(closeButton.focusCount, 3, 'fallback dialog: Shift+Tab should wrap focus to the Close button');
        assert.equal(disabledButton.focusCount, 0, 'fallback dialog: disabled controls should be skipped by the focus trap');
    } else {
        assert.equal(pressKey(dialog, 'Tab').defaultPrevented, false, 'native dialog: Tab should keep the browser focus trap');
    }

    const escape = pressKey(dialog, 'Escape');
    assert.equal(dialog.isVisible(), false, `${label}: Escape should close the dialog`);
    assert.equal(dialog.hasAttribute('open'), false, `${label}: Escape should remove the open attribute`);
    assert.equal(escape.defaultPrevented, true, `${label}: Escape should be handled once`);
    assert.equal(nameButton.focusCount, expectedReturns(1), `${label}: Escape should return focus to the name button`);

    for (let cycle = 0; cycle < 3; cycle++) {
        open();
        closeButton.click();
        assert.equal(dialog.isVisible(), false, `${label}: clicking Close should close the dialog`);
        assert.equal(dialog.hasAttribute('open'), false, `${label}: clicking Close should remove the open attribute`);
        assert.equal(nameButton.focusCount, expectedReturns(cycle + 2), `${label}: clicking Close should return focus to the name button`);
    }
    assert.equal(dialog.listeners.length, 1, `${label}: repeated open/close cycles should not add listeners`);
    assert.equal(closeButton.listeners.length, 1, `${label}: repeated open/close cycles should not add close-button listeners`);

    open();
    pressKey(dialog, 'Escape');
    assert.equal(dialog.isVisible(), false, `${label}: Escape should still close after repeated cycles`);
}

console.log('Names detail dialog tests passed');
