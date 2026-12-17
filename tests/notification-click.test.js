const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
const scope = 'https://deentime.test/app/';

function loadWorker(windowClients) {
    const listeners = {};
    const focused = [];
    const opened = [];
    const fakeClients = {
        matchAll: async () => windowClients.map(client => ({
            url: client.url,
            focus: async () => { focused.push(client.url); return client; }
        })),
        openWindow: async url => { opened.push(url); return null; }
    };
    const context = {
        registration: { scope },
        location: new URL(scope),
        addEventListener: (type, fn) => { listeners[type] = fn; },
        clients: fakeClients,
        URL,
        caches: {}
    };
    context.self = context;
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'service-worker.js' });
    return { listeners, focused, opened };
}

async function clickNotification(windowClients) {
    const worker = loadWorker(windowClients);
    let pending = null;
    const event = {
        notification: { close() {} },
        waitUntil: promise => { pending = promise; }
    };
    worker.listeners.notificationclick(event);
    await pending;
    return worker;
}

(async () => {
    // Existing same-origin app window: focus it, do not open a duplicate.
    const existing = await clickNotification([
        { url: scope + 'index.html' },
        { url: 'https://other.test/page' }
    ]);
    assert.deepEqual(existing.focused, [scope + 'index.html'], 'Expected existing app window to be focused');
    assert.deepEqual(existing.opened, [], 'Expected no new window when an app window exists');

    // No suitable client: open a new app window.
    const none = await clickNotification([{ url: 'https://other.test/page' }]);
    assert.deepEqual(none.focused, [], 'Expected no focus when no app window exists');
    assert.deepEqual(none.opened, [scope], 'Expected a new app window when none exists');

    console.log('Notification click window handling checks passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
