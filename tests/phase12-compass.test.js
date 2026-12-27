const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'phase5.js'), 'utf8');

function createHarness({ supported = true, permission = 'granted', qiblaHidden = false } = {}) {
    const listeners = {};
    const docListeners = {};
    let permissionCalls = 0;
    const elements = {
        enableCompass: { disabled: false, textContent: '', addEventListener() {} },
        retryCompass: { disabled: false, addEventListener(type, handler) { this.handler = handler; } },
        compassStatus: { textContent: '', className: '' },
        compass: { style: {} },
        qiblaArrow: { style: {} },
        qiblaPanel: { classList: { contains: name => name === 'hidden' && qiblaHidden } }
    };
    const Orientation = {
        async requestPermission() {
            permissionCalls += 1;
            return permission;
        }
    };
    const windowObject = {
        ...(supported ? { DeviceOrientationEvent: Orientation } : {}),
        addEventListener(type, handler) { (listeners[type] ||= []).push(handler); },
        removeEventListener(type, handler) {
            listeners[type] = (listeners[type] || []).filter(item => item !== handler);
        }
    };
    const documentObject = {
        hidden: false,
        visibilityState: 'visible',
        addEventListener(type, handler) {
            if (type === 'DOMContentLoaded') this.ready = handler;
            (docListeners[type] ||= []).push(handler);
        },
        getElementById(id) { return elements[id] || null; }
    };
    const context = {
        document: documentObject,
        window: windowObject,
        qiblaAngle: 125,
        renderFixedQiblaDirection() { elements.qiblaArrow.style.transform = 'fixed-bearing'; }
    };
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'phase5.js' });
    return {
        context,
        windowObject,
        documentObject,
        listeners,
        docListeners,
        elements,
        getPermissionCalls: () => permissionCalls,
        ready: () => context.document.ready()
    };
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

    // Tab switching & visibility pause/resume lifecycle (no re-prompt, no duplicates, clears stale samples).
    const lifecycle = createHarness();
    lifecycle.ready();
    await lifecycle.context.enableDeviceCompass();
    assert.equal(lifecycle.getPermissionCalls(), 1);
    for (let i = 0; i < 4; i++) lifecycle.context.phase5HandleOrientation({ webkitCompassHeading: 10, timeStamp: 100 + i });
    assert.match(lifecycle.elements.compassStatus.textContent, /calibrating/i);

    lifecycle.context.phase5SetQiblaActive(false);
    assert.equal(lifecycle.listeners.deviceorientation.length, 0, 'leaving Qibla pauses deviceorientation');
    assert.equal(lifecycle.listeners.deviceorientationabsolute.length, 0, 'leaving Qibla pauses deviceorientationabsolute');
    assert.equal(lifecycle.elements.qiblaArrow.style.transform, 'fixed-bearing', 'fixed bearing preserved while paused');
    assert.match(lifecycle.elements.compassStatus.textContent, /paused/i);

    lifecycle.context.phase5SetQiblaActive(true);
    assert.equal(lifecycle.listeners.deviceorientation.length, 1, 'returning to Qibla resumes listeners');
    assert.equal(lifecycle.listeners.deviceorientationabsolute.length, 1);
    assert.equal(lifecycle.getPermissionCalls(), 1, 'resume must not prompt for permission again');
    // Stale samples were cleared on pause, so one reading starts fresh calibration.
    lifecycle.context.phase5HandleOrientation({ webkitCompassHeading: 10, timeStamp: 200 });
    assert.match(lifecycle.elements.compassStatus.textContent, /calibrating/i);

    // Returning again while active never attaches duplicate listeners.
    lifecycle.context.phase5SetQiblaActive(true);
    assert.equal(lifecycle.listeners.deviceorientation.length, 1);
    assert.equal(lifecycle.listeners.deviceorientationabsolute.length, 1);

    // Document hidden pauses listeners and visible resumes them.
    lifecycle.documentObject.hidden = true;
    lifecycle.documentObject.visibilityState = 'hidden';
    lifecycle.docListeners.visibilitychange[0]();
    assert.equal(lifecycle.listeners.deviceorientation.length, 0, 'hidden document pauses listeners');
    assert.equal(lifecycle.listeners.deviceorientationabsolute.length, 0);
    assert.equal(lifecycle.elements.qiblaArrow.style.transform, 'fixed-bearing');

    lifecycle.documentObject.hidden = false;
    lifecycle.documentObject.visibilityState = 'visible';
    lifecycle.docListeners.visibilitychange[0]();
    assert.equal(lifecycle.listeners.deviceorientation.length, 1, 'visible document resumes listeners when Qibla is active');
    assert.equal(lifecycle.listeners.deviceorientationabsolute.length, 1);

    // Explicitly disabling stops auto-resume on tab return or visibility change.
    lifecycle.context.disableDeviceCompass();
    lifecycle.context.phase5SetQiblaActive(false);
    lifecycle.context.phase5SetQiblaActive(true);
    assert.equal(lifecycle.listeners.deviceorientation.length, 0, 'disabled compass must not resume automatically');

    // Starting inactive does not attach listeners until Qibla becomes active.
    const inactive = createHarness({ qiblaHidden: true });
    inactive.ready();
    await inactive.context.enableDeviceCompass();
    assert.equal((inactive.listeners.deviceorientation || []).length, 0, 'inactive Qibla should stay paused on enable');
    inactive.context.phase5SetQiblaActive(true);
    assert.equal(inactive.listeners.deviceorientation.length, 1, 'activating Qibla attaches listeners after enable');

    console.log('Phase 12 compass calibration and lifecycle tests passed');
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
