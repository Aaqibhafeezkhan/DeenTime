const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
const scope = 'https://deentime.test/app/';
const shellUrl = scope + 'index.html';

function loadWorker({ networkResult }) {
    const listeners = {};
    const cachedShell = { cached: true, status: 200 };
    const context = {
        registration: { scope },
        location: new URL(scope),
        addEventListener: (type, fn) => { listeners[type] = fn; },
        fetch: async () => networkResult(),
        caches: {
            open: async () => ({ put: async () => {}, addAll: async () => {} }),
            keys: async () => [],
            match: async url => (String(url) === shellUrl ? cachedShell : undefined)
        },
        clients: { claim: async () => {}, matchAll: async () => [] },
        Response,
        URL
    };
    context.self = context;
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'service-worker.js' });
    return { listeners, cachedShell };
}

async function navigate(networkResult) {
    const worker = loadWorker({ networkResult });
    let responsePromise = null;
    const request = { url: scope + 'names', method: 'GET', mode: 'navigate', destination: 'document' };
    worker.listeners.fetch({
        request,
        respondWith: promise => { responsePromise = promise; }
    });
    const response = await responsePromise;
    return { response, cachedShell: worker.cachedShell };
}

(async () => {
    // Rejected navigation fetch: cached app shell.
    const rejected = await navigate(async () => { throw new TypeError('network down'); });
    assert.equal(rejected.response, rejected.cachedShell, 'Expected rejected navigation to fall back to cached app shell');

    // HTTP 5xx navigation response: cached app shell.
    const serverError = await navigate(async () => new Response('boom', { status: 503 }));
    assert.equal(serverError.response, serverError.cachedShell, 'Expected 5xx navigation response to fall back to cached app shell');

    // HTTP 4xx navigation response: unchanged.
    const clientError = await navigate(async () => new Response('missing', { status: 404 }));
    assert.equal(clientError.response.status, 404, 'Expected 4xx navigation response to be returned unchanged');

    // Successful navigation response: unchanged.
    const ok = await navigate(async () => new Response('page', { status: 200 }));
    assert.equal(ok.response.status, 200, 'Expected successful navigation response to be returned unchanged');

    console.log('Navigation fallback checks passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
