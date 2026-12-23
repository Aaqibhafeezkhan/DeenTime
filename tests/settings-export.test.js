const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'phase8-features.js'), 'utf8');

function load({ clickThrows = false } = {}) {
    const timers = [];
    const revoked = [];
    const removed = [];
    const status = { textContent: '', className: '' };
    const link = {
        remove() { removed.push(this); },
        click() { if (clickThrows) throw new Error('download blocked'); },
    };
    const context = {
        Blob: class { constructor(parts, options) { this.parts = parts; this.options = options; } },
        URL: {
            createObjectURL() { return 'blob:settings-1'; },
            revokeObjectURL(url) { revoked.push(url); },
        },
        document: {
            body: { appendChild(node) { node.attached = true; return node; } },
            createElement() { return link; },
            getElementById(id) { return id === 'settingsBackupStatus' ? status : null; },
            addEventListener() {},
        },
        setTimeout(callback, delay) { timers.push({ callback, delay }); return timers.length; },
        calculatePrayerTimes() {},
        console,
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    vm.runInContext('phase8CreateSettingsBackup = () => ({ schema: "deentime.settings.backup", version: 1 });', context);
    return { context, timers, revoked, removed, status, link };
}

// Successful export: the URL must survive until the deferred timer fires.
{
    const env = load();
    env.context.phase8ExportSettings();
    assert.deepEqual(env.revoked, [], 'object URL was revoked synchronously before the download could start');
    assert.equal(env.timers.length, 1, 'expected exactly one deferred revoke');
    assert.equal(env.timers[0].delay, 1000);
    assert.equal(env.removed.length, 1, 'temporary anchor was not removed');
    assert.equal(env.status.textContent, 'Settings backup downloaded.');

    env.timers[0].callback();
    assert.deepEqual(env.revoked, ['blob:settings-1'], 'object URL was not revoked after the deferred timer');

    // Running the deferred callback again must not revoke a second time.
    env.timers[0].callback();
    assert.equal(env.revoked.length, 1, 'object URL was revoked more than once');
}

// Failure while starting the download: anchor removed and URL revoked immediately, no timer left behind.
{
    const env = load({ clickThrows: true });
    assert.doesNotThrow(() => env.context.phase8ExportSettings());
    assert.deepEqual(env.revoked, ['blob:settings-1'], 'object URL was not cleaned up after the download failed');
    assert.equal(env.removed.length, 1, 'temporary anchor was not removed after the download failed');
    assert.equal(env.timers.length, 0, 'a deferred revoke was scheduled after the download failed');
    assert.equal(env.status.className, 'mt-2 text-xs text-red-600 dark:text-red-400');
    assert.equal(env.status.textContent, 'Settings backup could not be downloaded.');
}

console.log('Settings export deferred revoke and failure cleanup tests passed');
