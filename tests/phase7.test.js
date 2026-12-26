const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { normalizeSettings, parseTasbihTarget } = require('./support/script-core.js');

const context = { parseTasbihTarget, document: { addEventListener() {} } };
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'phase7.js'), 'utf8'), context);
const createState = source => ({ ...context.createTasbihState(source) });
const reduce = (current, action) => ({ ...context.phase7TasbihReducer(current, action) });

for (const [saved, target] of [[250, 250], [33, 33], ["99", 99], [0, 33], [10001, 33], ["x", 33], [undefined, 33]]) {
    assert.equal(normalizeSettings({ tasbihTarget: saved }).tasbihTarget, target, "saved settings keep a valid target only");
}

let state = createState({ count: 32, target: 33, dhikr: 'SubhanAllah' });
state = reduce(state, { type: 'increment' });
assert.deepEqual(state, { count: 33, target: 33, dhikr: 'SubhanAllah' });

state = reduce(state, { type: 'target', value: 99 });
assert.equal(state.target, 99);
assert.equal(state.count, 33);

state = reduce(state, { type: 'dhikr', value: 'Alhamdulillah' });
assert.equal(state.dhikr, 'Alhamdulillah');

state = reduce(state, { type: 'reset' });
assert.deepEqual(state, { count: 0, target: 99, dhikr: 'Alhamdulillah' });

assert.deepEqual(createState({ count: -1, target: 0, dhikr: '' }), { count: 0, target: 33, dhikr: 'SubhanAllah' });
assert.equal(createState({ target: 42 }).target, 42, 'a custom target is kept');
assert.equal(reduce(state, { type: 'target', value: '42' }).target, 42);

for (const value of [1, 33, 99, 100, 10000, '250', ' 7 ']) assert.equal(parseTasbihTarget(value), Number(value), `${JSON.stringify(value)} should be accepted`);
for (const value of [0, -1, 1.5, 10001, NaN, Infinity, '', ' ', 'abc', '1.5', null, undefined, true, [33], {}]) {
    assert.equal(parseTasbihTarget(value), null, `${JSON.stringify(value)} should be rejected`);
    assert.deepEqual(reduce(state, { type: 'target', value }), state, 'a rejected target leaves the state as it was');
}
assert.deepEqual(reduce(state, { type: 'dhikr', value: '' }), state);

console.log('Phase 7 Tasbih state tests passed');
