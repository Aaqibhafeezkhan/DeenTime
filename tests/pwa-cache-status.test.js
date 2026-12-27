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

// Service worker persists activation timestamp across worker restarts.
function createSharedCacheStorage() {
    const stores = new Map();
    const getStore = name => {
        if (!stores.has(name)) stores.set(name, new Map());
        return stores.get(name);
    };
    return {
        async open(name) {
            const store = getStore(name);
            return {
                async put(key, response) { store.set(String(key), response); },
                async match(key) { return store.get(String(key)); },
                async delete(key) { return store.delete(String(key)); },
                async keys() { return [...store.keys()]; }
            };
        },
        async keys() { return [...stores.keys()]; },
        async delete(name) { return stores.delete(name); }
    };
}

function loadServiceWorker(sharedCaches, sentMessages) {
    const handlers = {};
    const self = {
        registration: { scope: 'https://deentime.test/' },
        location: { origin: 'https://deentime.test' },
        clients: {
            claim: async () => {},
            matchAll: async () => [{ postMessage: msg => sentMessages.push(msg) }]
        },
        skipWaiting: async () => {},
        addEventListener: (type, fn) => { handlers[type] = fn; }
    };
    const context = {
        self,
        caches: sharedCaches,
        URL,
        Headers,
        Response: class {
            constructor(body, init = {}) {
                this.body = String(body);
                this.headers = new Headers(init.headers || {});
            }
            async json() { return JSON.parse(this.body); }
        },
        Date,
        console
    };
    vm.createContext(context);
    vm.runInContext(read('service-worker.js'), context, { filename: 'service-worker.js' });
    return handlers;
}

(async () => {
    const sharedCaches = createSharedCacheStorage();
    const firstMessages = [];
    const firstWorker = loadServiceWorker(sharedCaches, firstMessages);
    let waitPromise = null;
    firstWorker.activate({ waitUntil: p => { waitPromise = p; } });
    await waitPromise;
    assert.equal(firstMessages.length, 1);
    assert.equal(firstMessages[0].type, 'DEENTIME_SW_UPDATED');
    assert.ok(firstMessages[0].updatedAt, 'activate should broadcast an ISO updatedAt timestamp');
    const persistedTimestamp = firstMessages[0].updatedAt;

    // Simulate a cold restart with a brand-new service worker global context.
    const restartedMessages = [];
    const restartedWorker = loadServiceWorker(sharedCaches, restartedMessages);
    const versionReplies = [];
    restartedWorker.message({
        data: { type: 'DEENTIME_GET_VERSION' },
        source: { postMessage: msg => versionReplies.push(msg) },
        waitUntil: p => { waitPromise = p; }
    });
    await waitPromise;
    assert.equal(versionReplies.length, 1);
    assert.equal(versionReplies[0].type, 'DEENTIME_VERSION');
    assert.equal(versionReplies[0].updatedAt, persistedTimestamp, 'DEENTIME_VERSION must retain persisted updatedAt after worker restart');

    console.log('PWA cache status tests passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
