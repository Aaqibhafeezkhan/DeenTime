const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { normalizeSettings, parseTasbihTarget } = require('./support/script-core.js');

const context = { parseTasbihTarget, document: { addEventListener() {} } };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'phase7.js'), 'utf8'), context);
const plain = state => ({ ...state, counts: { ...state.counts } });
const createState = source => plain(context.createTasbihState(source));
const reduce = (current, action) => plain(context.phase7TasbihReducer(current, action));

for (const [saved, target] of [[250, 250], [33, 33], ["99", 99], [0, 33], [10001, 33], ["x", 33], [undefined, 33]]) {
    assert.equal(normalizeSettings({ tasbihTarget: saved }).tasbihTarget, target, "saved settings keep a valid target only");
}

let state = createState({ count: 32, target: 33, dhikr: 'SubhanAllah' });
state = reduce(state, { type: 'increment' });
assert.deepEqual(state, { count: 33, target: 33, dhikr: 'SubhanAllah', counts: { SubhanAllah: 33 } });

// Switching dhikr restores that dhikr's own count.
state = reduce(state, { type: 'dhikr', value: 'Alhamdulillah' });
assert.equal(state.dhikr, 'Alhamdulillah');
assert.equal(state.count, 0, 'a dhikr without a count yet starts at zero');
assert.deepEqual(state.counts, { SubhanAllah: 33 }, 'switching keeps the other counts');
state = reduce(state, { type: 'increment' });
state = reduce(state, { type: 'increment' });
assert.deepEqual(state, { count: 2, target: 33, dhikr: 'Alhamdulillah', counts: { SubhanAllah: 33, Alhamdulillah: 2 } });

state = reduce(state, { type: 'target', value: 99 });
assert.equal(state.target, 99);
assert.equal(state.count, 2);
assert.deepEqual(state.counts, { SubhanAllah: 33, Alhamdulillah: 2 }, 'changing the target keeps every count');

const backToSubhanAllah = reduce(state, { type: 'dhikr', value: 'SubhanAllah' });
assert.equal(backToSubhanAllah.count, 33, 'switching back restores the previous count');
assert.deepEqual(backToSubhanAllah.counts, { SubhanAllah: 33, Alhamdulillah: 2 });
assert.equal(reduce(backToSubhanAllah, { type: 'increment' }).count, 34, 'counting continues from the restored count');

// Reset clears only the selected dhikr.
const afterReset = reduce(backToSubhanAllah, { type: 'reset' });
assert.deepEqual(afterReset, { count: 0, target: 99, dhikr: 'SubhanAllah', counts: { SubhanAllah: 0, Alhamdulillah: 2 } });
assert.equal(reduce(afterReset, { type: 'dhikr', value: 'Alhamdulillah' }).count, 2, 'reset leaves the other dhikr counts alone');

// Legacy states without per-dhikr counts migrate the single count to the selected dhikr.
assert.deepEqual(createState({ count: 17, target: 99, dhikr: 'Allahu Akbar' }), { count: 17, target: 99, dhikr: 'Allahu Akbar', counts: { 'Allahu Akbar': 17 } });
assert.deepEqual(createState({ count: 5 }), { count: 5, target: 33, dhikr: 'SubhanAllah', counts: { SubhanAllah: 5 } });
assert.deepEqual(reduce({ count: 5, target: 33, dhikr: 'Alhamdulillah' }, { type: 'increment' }), { count: 6, target: 33, dhikr: 'Alhamdulillah', counts: { Alhamdulillah: 6 } });

// Stored per-dhikr counts keep valid entries and ignore invalid or dangerous ones.
const normalizedCounts = createState({
    dhikr: 'Alhamdulillah',
    counts: { SubhanAllah: 4, Alhamdulillah: '3', 'Allahu Akbar': -2, extra: 1.5 }
});
assert.deepEqual(normalizedCounts.counts, { SubhanAllah: 4, Alhamdulillah: 3, 'Allahu Akbar': 0, extra: 0 });
assert.equal(normalizedCounts.count, 3, 'the count follows the normalized value for the selected dhikr');
const dangerous = createState({ dhikr: 'SubhanAllah', counts: JSON.parse('{"__proto__":{"polluted":true},"SubhanAllah":2}') });
assert.deepEqual(dangerous.counts, { SubhanAllah: 2 });
assert.equal({}.polluted, undefined);

assert.deepEqual(createState({ count: -1, target: 0, dhikr: '' }), { count: 0, target: 33, dhikr: 'SubhanAllah', counts: { SubhanAllah: 0 } });
assert.equal(createState({ target: 42 }).target, 42, 'a custom target is kept');
assert.equal(reduce(afterReset, { type: 'target', value: '42' }).target, 42);

for (const value of [1, 33, 99, 100, 10000, '250', ' 7 ']) assert.equal(parseTasbihTarget(value), Number(value), `${JSON.stringify(value)} should be accepted`);
for (const value of [0, -1, 1.5, 10001, NaN, Infinity, '', ' ', 'abc', '1.5', null, undefined, true, [33], {}]) {
    assert.equal(parseTasbihTarget(value), null, `${JSON.stringify(value)} should be rejected`);
    assert.deepEqual(reduce(state, { type: 'target', value }), state, 'a rejected target leaves the state as it was');
}
assert.deepEqual(reduce(state, { type: 'dhikr', value: '' }), state);
assert.deepEqual(reduce(state, { type: 'dhikr', value: '   ' }), state);
assert.deepEqual(reduce(state, { type: 'unknown' }), state);

// Saved settings keep only valid built-in per-dhikr counts.
assert.deepEqual({ ...normalizeSettings({ tasbihCounts: { SubhanAllah: 3, Alhamdulillah: '2', 'Allahu Akbar': -1, other: 5, extra: 1.5 } }).tasbihCounts }, { SubhanAllah: 3 });
assert.deepEqual({ ...normalizeSettings({ tasbihCounts: ['bad'] }).tasbihCounts }, {});
assert.deepEqual({ ...normalizeSettings({}).tasbihCounts }, {});

console.log('Phase 7 Tasbih state tests passed');
