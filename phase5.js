const phase5CompassSamples = [];
let phase5LastEventTimestamp = null;

function phase5SetCompassStatus(message, tone = 'info') {
    const status = document.getElementById('compassStatus');
    if (!status) return;
    status.textContent = message;
    status.className = tone === 'error'
        ? 'text-center text-sm text-red-600 dark:text-red-400 mt-2'
        : 'text-center text-sm text-gray-500 dark:text-gray-400 mt-2';
}

function phase5StopCompass() {
    const handler = window.__deenTimeCompassHandler;
    if (handler) {
        window.removeEventListener('deviceorientation', handler);
        window.removeEventListener('deviceorientationabsolute', handler);
        window.__deenTimeCompassHandler = null;
    }
    phase5CompassSamples.length = 0;
    phase5LastEventTimestamp = null;
}

function phase5NormalizeHeading(value) {
    return ((value % 360) + 360) % 360;
}

function phase5CircularDifference(a, b) {
    return Math.abs(((a - b + 540) % 360) - 180);
}

function phase5HandleOrientation(event) {
    if (Number.isFinite(event.timeStamp) && event.timeStamp === phase5LastEventTimestamp) return;
    phase5LastEventTimestamp = event.timeStamp;

    const rawHeading = Number.isFinite(event.webkitCompassHeading)
        ? event.webkitCompassHeading
        : Number.isFinite(event.alpha) ? 360 - event.alpha : null;

    if (rawHeading === null || rawHeading < 0 || rawHeading > 360) {
        phase5CompassSamples.length = 0;
        renderFixedQiblaDirection();
        const compass = document.getElementById('compass');
        if (compass) compass.style.transform = 'rotate(0deg)';
        phase5SetCompassStatus('Compass data is unavailable. The calculated Qibla bearing remains visible.', 'error');
        return;
    }

    phase5CompassSamples.push(phase5NormalizeHeading(rawHeading));
    if (phase5CompassSamples.length > 7) phase5CompassSamples.shift();

    const x = phase5CompassSamples.reduce((sum, heading) => sum + Math.cos(heading * Math.PI / 180), 0);
    const y = phase5CompassSamples.reduce((sum, heading) => sum + Math.sin(heading * Math.PI / 180), 0);
    const average = phase5NormalizeHeading(Math.atan2(y, x) * 180 / Math.PI);
    const spread = Math.max(...phase5CompassSamples.map(heading => phase5CircularDifference(heading, average)));

    if (phase5CompassSamples.length < 5 || spread > 12) {
        renderFixedQiblaDirection();
        const compass = document.getElementById('compass');
        if (compass) compass.style.transform = 'rotate(0deg)';
        phase5SetCompassStatus(
            phase5CompassSamples.length < 5
                ? 'Calibrating compass. Hold the phone flat and move it slowly in a figure-eight.'
                : 'Compass readings are fluctuating. Move the phone in a figure-eight and keep it flat; the fixed Qibla bearing remains available.',
            'error'
        );
        return;
    }

    const rotation = (qiblaAngle - average + 360) % 360;
    const compass = document.getElementById('compass');
    const arrow = document.getElementById('qiblaArrow');
    if (compass) compass.style.transform = `rotate(${-average}deg)`;
    if (arrow) arrow.style.transform = `translate(-50%, -100%) rotate(${rotation}deg)`;
    phase5SetCompassStatus(`Compass reading is stable (±${Math.ceil(spread)}°). Keep the phone flat for best results.`);
}

function phase5AttachCompassListeners() {
    phase5StopCompass();
    const handler = phase5HandleOrientation;
    window.__deenTimeCompassHandler = handler;
    window.addEventListener('deviceorientation', handler);
    window.addEventListener('deviceorientationabsolute', handler);
    phase5SetCompassStatus('Waiting for compass readings. Hold the phone flat and move it slowly in a figure-eight.');
}

async function enableDeviceCompass() {
    const button = document.getElementById('enableCompass');
    if (!('DeviceOrientationEvent' in window)) {
        renderFixedQiblaDirection();
        phase5SetCompassStatus('Device compass is unsupported in this browser. The calculated Qibla bearing remains available.', 'error');
        return;
    }

    phase5StopCompass();
    if (button) button.disabled = true;
    try {
        const Orientation = window.DeviceOrientationEvent;
        if (typeof Orientation.requestPermission === 'function') {
            const permission = await Orientation.requestPermission();
            if (permission !== 'granted') {
                renderFixedQiblaDirection();
                phase5SetCompassStatus('Compass permission was not granted. The calculated Qibla bearing remains available.', 'error');
                return;
            }
        }
        phase5AttachCompassListeners();
    } catch (error) {
        renderFixedQiblaDirection();
        phase5SetCompassStatus('Compass permission could not be requested. The calculated Qibla bearing remains available.', 'error');
    } finally {
        if (button) button.disabled = false;
    }
}

function disableDeviceCompass() {
    phase5StopCompass();
    const compass = document.getElementById('compass');
    if (compass) compass.style.transform = 'rotate(0deg)';
    renderFixedQiblaDirection();
    phase5SetCompassStatus('Device compass is off. The calculated Qibla bearing remains available.');
}

function setupQiblaCapabilityState() {
    const enableButton = document.getElementById('enableCompass');
    const retryButton = document.getElementById('retryCompass');
    if (!enableButton) return;

    if (retryButton) retryButton.addEventListener('click', enableDeviceCompass);
    if (!('DeviceOrientationEvent' in window)) {
        enableButton.disabled = true;
        enableButton.textContent = 'Device Compass Unavailable';
        if (retryButton) retryButton.disabled = true;
        phase5SetCompassStatus('Device orientation is not supported in this browser. The calculated Qibla bearing remains available.', 'error');
    }

    window.addEventListener('pagehide', phase5StopCompass, { once: true });
}

document.addEventListener('DOMContentLoaded', setupQiblaCapabilityState);
