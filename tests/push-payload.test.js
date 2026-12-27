const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
const scope = 'https://deentime.test/app/';

// Sends one push with this text to the real service worker and returns what it shows.
async function push(text) {
    const listeners = {};
    const shown = [];
    const context = {
        registration: {
            scope,
            showNotification: async (title, options) => { shown.push({ title, ...options }); }
        },
        location: new URL(scope),
        addEventListener: (type, fn) => { listeners[type] = fn; },
        URL,
        caches: {}
    };
    context.self = context;
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'service-worker.js' });

    let pending = null;
    listeners.push({
        data: text === null ? null : { json: () => vm.runInContext('JSON.parse', context)(text) },
        waitUntil: promise => { pending = promise; }
    });
    if (text !== null) assert.ok(pending, `Expected waitUntil for ${text}`);
    await pending;
    return shown;
}

const fields = ({ title, body, tag }) => ({ title, body, tag });
const defaults = { title: 'DeenTime', body: 'Prayer reminder', tag: 'prayer' };

(async () => {
    const valid = { title: 'Fajr', body: 'Fajr starts in 10 minutes', tag: 'fajr' };
    const [notification] = await push(JSON.stringify(valid));
    assert.deepEqual(fields(notification), valid, 'Expected a valid payload to be shown as sent');
    assert.equal(notification.icon, scope + 'icons/icon-192x192.png');
    assert.equal(notification.badge, scope + 'icons/icon-72x72.png');
    assert.equal(notification.requireInteraction, true);

    const partial = await push('{"title":"Asr"}');
    assert.deepEqual(fields(partial[0]), { ...defaults, title: 'Asr' }, 'Expected defaults for missing fields');

    for (const text of [
        '', '{', 'Fajr', 'null', '5', 'true', '"Fajr"', '[]', '[{"title":"Fajr"}]', '{}',
        '{"title":5,"body":{"a":1},"tag":["x"]}', '{"title":null,"body":false,"tag":0}', '{"title":"","body":"","tag":""}'
    ]) {
        const shown = await push(text);
        assert.equal(shown.length, 1, `Expected one notification for ${text}`);
        assert.deepEqual(fields(shown[0]), defaults, `Expected the defaults for ${text}`);
    }

    const [atLimit] = await push(JSON.stringify({ title: 'a'.repeat(100), body: 'b'.repeat(500), tag: 'c'.repeat(100) }));
    assert.deepEqual(fields(atLimit), { title: 'a'.repeat(100), body: 'b'.repeat(500), tag: 'c'.repeat(100) });

    const [long] = await push(JSON.stringify({ title: '🕌'.repeat(101), body: 'b'.repeat(501), tag: 'c'.repeat(101) }));
    assert.equal(long.title, '🕌'.repeat(99) + '…', 'Expected the title to be cut between characters');
    assert.equal(long.body, 'b'.repeat(499) + '…');
    assert.equal(long.tag, 'c'.repeat(99) + '…');

    assert.deepEqual(await push(null), [], 'Expected no notification for a push without data');

    console.log('Push payload checks passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
