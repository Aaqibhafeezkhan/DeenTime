const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

function loadPage(navigator) {
    const listeners = {};
    const elements = {};
    for (const id of ['connectionStatus', 'cacheStatus', 'updateNotice']) {
        const classes = new Set(['hidden']);
        elements[id] = { textContent: '', classList: { remove: name => classes.delete(name), contains: name => classes.has(name) } };
    }
    const context = {
        PrayTimes: class { setMethod() {} adjust() {} },
        document: { addEventListener() {}, getElementById: id => elements[id] || null, querySelector: () => null },
        window: { addEventListener: (type, fn) => { listeners[type] = fn; } },
        navigator,
        console
    };
    vm.createContext(context);
    vm.runInContext(read('script-core.js'), context, { filename: 'script-core.js' });
    context.initConnectionStatus();
    context.initServiceWorker();
    return { listeners, connection: () => elements.connectionStatus.textContent, cache: () => elements.cacheStatus.textContent, notice: elements.updateNotice };
}

function fakeServiceWorker({ controller = null, register, ready = new Promise(() => {}) } = {}) {
    const container = {
        controller,
        ready,
        addEventListener: (type, fn) => { container.send = data => fn({ data }); },
        register: register || (async () => ({ update: async () => {} }))
    };
    return container;
}

function loadWorker(caches) {
    const listeners = {};
    const context = {
        registration: { scope: 'https://deentime.test/app/' },
        addEventListener: (type, fn) => { listeners[type] = fn; },
        caches,
        URL
    };
    context.self = context;
    vm.createContext(context);
    vm.runInContext(read('service-worker.js'), context, { filename: 'service-worker.js' });
    return async data => {
        const answers = [];
        const waiting = [];
        listeners.message({ data, source: { postMessage: answer => answers.push(answer) }, waitUntil: promise => waiting.push(promise) });
        await Promise.all(waiting);
        return JSON.parse(JSON.stringify(answers));
    };
}

(async () => {
    // The connection follows the browser's events.
    const navigator = { onLine: true };
    let page = loadPage(navigator);
    assert.equal(page.connection(), 'Connection: online.');
    navigator.onLine = false;
    page.listeners.offline();
    assert.equal(page.connection(), 'Connection: offline.');
    navigator.onLine = true;
    page.listeners.online();
    assert.equal(page.connection(), 'Connection: online.');

    // Browsers without the two APIs.
    page = loadPage({});
    assert.match(page.connection(), /does not report it/);
    assert.match(page.cache(), /this browser cannot save/);

    // The page asks the active worker, and shows its answer.
    const asked = [];
    let worker = fakeServiceWorker({ controller: {}, ready: Promise.resolve({ active: { postMessage: data => asked.push(data.type) } }) });
    page = loadPage({ onLine: true, serviceWorker: worker });
    await settle();
    assert.deepEqual(asked, ['DEENTIME_GET_VERSION']);
    worker.send({ type: 'DEENTIME_VERSION', version: 'deentime-v1.1.0', saved: true });
    assert.equal(page.cache(), 'Offline use: version 1.1.0 is saved.');
    worker.send({ type: 'DEENTIME_VERSION', version: 'deentime-v1.1.0', saved: false });
    assert.equal(page.cache(), 'Offline use: some saved files are missing.');

    // An update stays visible until the reload, also if an answer arrives after it.
    worker.send({ type: 'DEENTIME_SW_UPDATED', version: 'deentime-v1.2.0' });
    assert.equal(page.cache(), 'Offline use: an update is saved. Reload to use it.');
    assert.equal(page.notice.classList.contains('hidden'), false);
    worker.send({ type: 'DEENTIME_VERSION', version: 'deentime-v1.2.0', saved: true });
    assert.match(page.cache(), /Reload to use it/);

    // On the first visit the same message is no update, but the next one is.
    worker = fakeServiceWorker();
    page = loadPage({ onLine: true, serviceWorker: worker });
    worker.send({ type: 'DEENTIME_SW_UPDATED', version: 'deentime-v1.1.0' });
    assert.equal(page.cache(), 'Offline use: version 1.1.0 is saved.');

    // Other messages, a strange version and a failed registration change nothing or stay readable.
    worker.send(null);
    worker.send({ type: 'OTHER', version: '<b>' });
    assert.equal(page.cache(), 'Offline use: version 1.1.0 is saved.');
    worker.send({ type: 'DEENTIME_VERSION', version: '<b>', saved: true });
    assert.equal(page.cache(), 'Offline use: a version is saved.');
    worker.send({ type: 'DEENTIME_SW_UPDATED', version: 'deentime-v1.2.0' });
    assert.match(page.cache(), /Reload to use it/);
    worker = fakeServiceWorker({ register: async () => { throw new Error('refused'); } });
    page = loadPage({ onLine: true, serviceWorker: worker });
    await settle();
    assert.equal(page.cache(), '', 'the text in index.html, "not saved yet", stays');

    // The worker answers with its version, and says when a file is gone or the cache cannot be read.
    const version = /CACHE_VERSION = '([^']+)'/.exec(read('service-worker.js'))[1];
    const question = { type: 'DEENTIME_GET_VERSION' };
    const names = [];
    const cacheWithout = missing => ({ open: async name => { names.push(name); return { match: async url => url === missing ? undefined : {} }; } });
    assert.deepEqual(await loadWorker(cacheWithout(null))(question), [{ type: 'DEENTIME_VERSION', version, saved: true }]);
    assert.deepEqual(names, [version + '-core']);
    const missing = 'https://deentime.test/app/icons/icon-512x512.png';
    assert.deepEqual(await loadWorker(cacheWithout(missing))(question), [{ type: 'DEENTIME_VERSION', version, saved: false }]);
    assert.deepEqual(await loadWorker({ open: async () => { throw new Error('denied'); } })(question), [{ type: 'DEENTIME_VERSION', version, saved: false }]);
    assert.deepEqual(await loadWorker(cacheWithout(null))({ type: 'OTHER' }), []);

    assert.match(read('script-core.js'), /function initApp\(\) \{[^}]*initConnectionStatus\(\);\s*initServiceWorker\(\);/);
    const index = read('index.html');
    for (const id of ['connectionStatus', 'cacheStatus']) assert.match(index, new RegExp(`id="${id}"[^>]*role="status"`));
    assert.match(index, /id="cacheStatus"[^>]*>Offline use: not saved yet\.</);
    console.log('App status tests passed');
})();
