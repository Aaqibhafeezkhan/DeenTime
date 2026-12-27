const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
const scope = 'https://deentime.test/app/';
const CACHE_VERSION = 'deentime-v1.1.0';
const CORE_CACHE = `${CACHE_VERSION}-core`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const STAMP_HEADER = 'x-deentime-cached-at';
const DAY_MS = 24 * 60 * 60 * 1000;

function keyOf(request) {
    return typeof request === 'string' ? request : request.url;
}

function createStore() {
    const entries = new Map();
    return {
        entries,
        async put(request, response) {
            entries.set(keyOf(request), response);
        },
        async match(request) {
            const response = entries.get(keyOf(request));
            return response ? response.clone() : undefined;
        },
        async delete(request) {
            return entries.delete(keyOf(request));
        },
        async keys() {
            return [...entries.keys()].map(url => ({ url }));
        },
        async add() {},
        async addAll() {}
    };
}

function loadWorker({ fetchImpl } = {}) {
    const listeners = {};
    const stores = new Map();
    const openCache = name => {
        if (!stores.has(name)) stores.set(name, createStore());
        return stores.get(name);
    };
    const sandbox = {
        URL,
        Headers,
        Response,
        Date,
        registration: { scope },
        location: new URL(scope),
        addEventListener: (type, fn) => { listeners[type] = fn; },
        fetch: fetchImpl || (async () => new Response('network', { status: 200 })),
        caches: {
            open: async name => openCache(name),
            keys: async () => [...stores.keys()],
            delete: async name => stores.delete(name),
            match: async request => {
                for (const store of stores.values()) {
                    const response = store.entries.get(keyOf(request));
                    if (response) return response.clone();
                }
                return undefined;
            }
        },
        clients: { claim: async () => {}, matchAll: async () => [] }
    };
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(source, sandbox, { filename: 'service-worker.js' });
    return { listeners, stores, openCache };
}

async function fetchThrough(worker, url) {
    let responsePromise;
    const tasks = [];
    const request = { url, method: 'GET', mode: 'cors', destination: '' };
    worker.listeners.fetch({
        request,
        respondWith: promise => { responsePromise = promise; },
        waitUntil: promise => { tasks.push(promise); }
    });
    const response = await responsePromise;
    await Promise.all(tasks);
    return response;
}

function stampedResponse(body, cachedAt) {
    const headers = { [STAMP_HEADER]: String(cachedAt) };
    return new Response(body, { status: 200, headers });
}

(async () => {
    // 1. Count cap: the 20 newest external entries remain; the 5 oldest are evicted.
    {
        const worker = loadWorker();
        await worker.openCache(CORE_CACHE).put({ url: scope + 'index.html' }, new Response('shell', { status: 200 }));
        const urls = Array.from({ length: 25 }, (_, index) => `https://cdn.example.com/file-${index}.css`);
        for (const url of urls) {
            await fetchThrough(worker, url);
        }
        const runtime = worker.openCache(RUNTIME_CACHE);
        assert.equal(runtime.entries.size, 20, 'runtime cache must keep at most 20 external entries');
        for (const url of urls.slice(0, 5)) {
            assert.equal(runtime.entries.has(url), false, `oldest entry ${url} was not evicted`);
        }
        for (const url of urls.slice(5)) {
            assert.equal(runtime.entries.has(url), true, `recent entry ${url} was evicted too early`);
        }
        assert.equal(worker.openCache(CORE_CACHE).entries.has(scope + 'index.html'), true, 'core shell asset was deleted with runtime entries');
    }

    // 2. Age cap: expired and untimestamped runtime entries are removed; fresh ones stay.
    {
        const worker = loadWorker();
        const runtime = worker.openCache(RUNTIME_CACHE);
        const now = Date.now();
        const fresh = 'https://cdn.example.com/fresh.css';
        const expired = 'https://cdn.example.com/expired.css';
        const legacy = 'https://cdn.example.com/legacy.css';
        await runtime.put({ url: fresh }, stampedResponse('fresh', now - 2 * DAY_MS));
        await runtime.put({ url: expired }, stampedResponse('expired', now - 8 * DAY_MS));
        await runtime.put({ url: legacy }, new Response('legacy', { status: 200 }));

        await fetchThrough(worker, 'https://cdn.example.com/new.css');

        assert.equal(runtime.entries.has(fresh), true, 'fresh runtime entry was evicted');
        assert.equal(runtime.entries.has(expired), false, 'expired runtime entry was kept');
        assert.equal(runtime.entries.has(legacy), false, 'runtime entry without a timestamp was kept');
        assert.equal(runtime.entries.has('https://cdn.example.com/new.css'), true, 'new runtime entry was not cached');
    }

    // 3. Offline fallback still returns a fresh cached external response when the network fails.
    {
        const worker = loadWorker({ fetchImpl: async () => { throw new TypeError('network down'); } });
        const runtime = worker.openCache(RUNTIME_CACHE);
        const url = 'https://cdn.example.com/offline.css';
        await runtime.put({ url }, stampedResponse('cached-body', Date.now()));

        const response = await fetchThrough(worker, url);
        assert.ok(response, 'cached external response was not used as the offline fallback');
        assert.equal(response.status, 200);
        assert.equal(await response.text(), 'cached-body');

        const missing = await fetchThrough(worker, 'https://cdn.example.com/not-cached.css');
        assert.equal(missing, undefined, 'uncached external request should fall through to the network failure');
    }

    console.log('Runtime cache bounds, age and offline fallback tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
