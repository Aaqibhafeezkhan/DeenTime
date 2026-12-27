const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function loadPage(navigator) {
    const listeners = {};
    const elements = {};
    for (const id of ['connectionStatus', 'cacheStatus', 'updateNotice']) {
        const classes = new Set(['hidden']);
        const attrs = {};
        elements[id] = {
            textContent: '',
            attrs,
            setAttribute: (name, value) => { attrs[name] = value; },
            classList: { remove: name => classes.delete(name), contains: name => classes.has(name) }
        };
    }
    const context = {
        PrayTimes: class { setMethod() {} adjust() {} },
        document: { addEventListener() {}, getElementById: id => elements[id] || null, querySelector: () => null },
        window: { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); } },
        navigator,
        console
    };
    vm.createContext(context);
    vm.runInContext(read('script-core.js'), context, { filename: 'script-core.js' });
    context.initConnectionStatus();
    context.initServiceWorker();
    return {
        emit: type => (listeners[type] || []).forEach(fn => fn()),
        cache: () => elements.cacheStatus.textContent,
        state: () => elements.cacheStatus.attrs['data-cache-state']
    };
}

const worker = {
    controller: {},
    ready: Promise.resolve({ active: { postMessage() {} } }),
    addEventListener: (type, fn) => { worker.send = data => fn({ data }); },
    register: async () => ({ update: async () => {} })
};
const nav = { onLine: true, serviceWorker: worker };
const page = loadPage(nav);

// Online + cached-current with update timestamp, never exposing raw cache keys.
worker.send({
    type: 'DEENTIME_VERSION',
    version: 'deentime-v1.1.0',
    saved: true,
    updatedAt: '2026-12-27T12:34:56Z'
});
assert.equal(page.state(), 'cached-current');
assert.equal(page.cache(), 'Offline use: version 1.1.0 is saved. (updated 2026-12-27 12:34 UTC)');
assert.doesNotMatch(page.cache(), /-(core|runtime)\b/);

// Offline transition while cached.
nav.onLine = false;
page.emit('offline');
assert.equal(page.state(), 'offline');
assert.equal(page.cache(), 'Offline use: version 1.1.0 is saved (offline). (updated 2026-12-27 12:34 UTC)');

// Back online restores cached-current.
nav.onLine = true;
page.emit('online');
assert.equal(page.state(), 'cached-current');

// Update available takes precedence over subsequent version responses.
worker.send({
    type: 'DEENTIME_SW_UPDATED',
    version: 'deentime-v1.2.0',
    updatedAt: '2026-12-27T14:00:00Z'
});
assert.equal(page.state(), 'update-available');
assert.equal(page.cache(), 'Offline use: an update is saved. Reload to use it. (updated 2026-12-27 14:00 UTC)');

worker.send({ type: 'DEENTIME_VERSION', version: 'deentime-v1.2.0', saved: true });
assert.equal(page.state(), 'update-available');

console.log('PWA cache status tests passed');
