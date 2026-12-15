const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'phase5.js'), 'utf8');

function createHarness({ supported = true, permission = 'granted' } = {}) {
    const listeners = {};
    const elements = {
        enableCompass: { disabled: false, textContent: '', addEventListener() {} },
        retryCompass: { disabled: false, addEventListener(type, handler) { this.handler = handler; } },
        compassStatus: { textContent: '', className: '' },
        compass: { style: {} },
        qiblaArrow: { style: {} }
    };
    const Orientation = {
        async requestPermission() { return permission; }
    };
    const windowObject = {
        ...(supported ? { DeviceOrientationEvent: Orientation } : {}),
        addEventListener(type, handler) { (listeners[type] ||= []).push(handler); },
        removeEventListener(type, handler) {
            listeners[type] = (listeners[type] || []).filter(item => item !== handler);
        }
    };
    const context = {
        document: {
            addEventListener(type, handler) { if (type === 'DOMContentLoaded') this.ready = handler; },
            getElementById(id) { return elements[id] || null; }
        },
        window: windowObject,
        qiblaAngle: 125,
        renderFixedQiblaDirection() { elements.qiblaArrow.style.transform = 'fixed-bearing'; }
    };
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'phase5.js' });
    return { context, windowObject, listeners, elements, ready: () => context.document.ready() };
}

async function run() {
    const unsupported = createHarness({ supported: false });
    unsupported.ready();
    assert.equal(unsupported.elements.enableCompass.disabled, true);
    assert.match(unsupported.elements.compassStatus.textContent, /not supported/i);
    await unsupported.context.enableDeviceCompass();
    assert.match(unsupported.elements.compassStatus.textContent, /unsupported/i);
    assert.equal(unsupported.elements.qiblaArrow.style.transform, 'fixed-bearing');

    const denied = createHarness({ permission: 'denied' });
    denied.ready();
    await denied.context.enableDeviceCompass();
    assert.match(denied.elements.compassStatus.textContent, /permission was not granted/i);
    assert.equal((denied.listeners.deviceorientation || []).length, 0);

    const harness = createHarness();
    harness.ready();
    await harness.context.enableDeviceCompass();
    assert.equal(harness.listeners.deviceorientation.length, 1);
    assert.equal(harness.listeners.deviceorientationabsolute.length, 1);

    for (let i = 0; i < 4; i++) harness.context.phase5HandleOrientation({ webkitCompassHeading: 0, timeStamp: i + 1 });
    assert.match(harness.elements.compassStatus.textContent, /calibrating/i);
    harness.context.phase5HandleOrientation({ alpha: 0, timeStamp: 5 });
    assert.match(harness.elements.compassStatus.textContent, /stable/i, 'alpha=0 should normalize the valid 360° boundary to north');

    harness.context.phase5StopCompass();
    for (const [i, heading] of [0, 60, 120, 180, 240].entries()) {
        harness.context.phase5HandleOrientation({ webkitCompassHeading: heading, timeStamp: i + 10 });
    }
    assert.match(harness.elements.compassStatus.textContent, /fluctuating/i, 'noisy readings must not be presented as stable');

    await harness.context.enableDeviceCompass();
    await harness.context.enableDeviceCompass();
    assert.equal(harness.listeners.deviceorientation.length, 1, 'retry must not add duplicate listeners');
    assert.equal(harness.listeners.deviceorientationabsolute.length, 1);

    harness.context.disableDeviceCompass();
    assert.equal(harness.listeners.deviceorientation.length, 0);
    assert.equal(harness.listeners.deviceorientationabsolute.length, 0);
    assert.equal(harness.elements.qiblaArrow.style.transform, 'fixed-bearing');

    await harness.context.enableDeviceCompass();
    assert.equal(harness.listeners.deviceorientation.length, 1);
    harness.listeners.pagehide[0]();
    assert.equal(harness.listeners.deviceorientation.length, 0, 'pagehide must remove compass listeners');
    assert.equal(harness.windowObject.__deenTimeCompassHandler, null);

    console.log('Phase 12 compass calibration and lifecycle tests passed');
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
