const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'script-core.js'), 'utf8');
const listeners = new Map();
const removed = [];
const elements = {
  currentTime: { textContent: '' }, currentDate: { textContent: '' }, hijriDate: { textContent: '' },
  nextPrayerName: { textContent: '' }, nextPrayerTime: { textContent: '' }, countdown: { textContent: '' },
  qiblaDegree: { textContent: '' }, qiblaArrow: { style: {} }, compass: { style: {} },
  prayerTimes: { innerHTML: '', rows: [], appendChild(row) { this.rows.push(row); } },
  enableCompass: { textContent: '' }, compassStatus: { textContent: '' }, storageStatus: { textContent: '' },
  locationText: { textContent: '' }, loading: { style: {} }
};
const context = {
  console,
  PrayTimes: class { setMethod() {} adjust() {} getTimes() { return { fajr: '05:00', sunrise: '06:00', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' }; } },
  navigator: {},
  window: {
    DeviceOrientationEvent: function DeviceOrientationEvent() {},
    addEventListener(type, handler) { listeners.set(type, handler); },
    removeEventListener(type, handler) { removed.push({ type, handler }); listeners.delete(type); },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }
  },
  document: {
    addEventListener() {},
    getElementById(id) { return elements[id] || null; },
    createElement() { return { className: '', innerHTML: '' }; },
    querySelectorAll() { return []; },
    querySelector() { return null; }
  },
  setInterval() { return 1; }, clearInterval() {}
};
vm.createContext(context);
vm.runInContext(source, context);
const assertEqual = (actual, expected, message) => assert.equal(actual, expected, message);

// DST conversion uses the offset applicable at each instant, not a fixed winter/summer offset.
assertEqual(context.getTimeZoneOffsetHours('America/New_York', new Date('2026-03-08T06:59:00Z')), -5, 'before spring DST switch');
assertEqual(context.getTimeZoneOffsetHours('America/New_York', new Date('2026-03-08T07:01:00Z')), -4, 'after spring DST switch');
assertEqual(context.getTimeZoneOffsetHours('America/New_York', new Date('2026-11-01T05:59:00Z')), -4, 'before autumn DST switch');
assertEqual(context.getTimeZoneOffsetHours('America/New_York', new Date('2026-11-01T06:01:00Z')), -5, 'after autumn DST switch');

// The displayed clock follows the selected timezone and both user formats.
vm.runInContext("userSettings.timeZone = 'UTC';", context);
vm.runInContext("userSettings.timeFormat = '24h';", context);
assert.match(context.formatTimeForUserZone(new Date('2026-01-01T00:05:00Z')), /^00:05$/);
vm.runInContext("userSettings.timeFormat = '12h';", context);
assert.match(context.formatTimeForUserZone(new Date('2026-01-01T00:05:00Z')), /12:05\s?AM/i);
vm.runInContext("userSettings.timeZone = 'America/New_York';", context);
const dstClock = context.getTimeZoneClockParts(new Date('2026-03-08T07:01:00Z'));
assertEqual(dstClock.hour, 3);
assertEqual(dstClock.minute, 1);

// After Isha, next prayer is the following day's Fajr in the configured timezone.
context.userSettings.timeZone = 'UTC';
vm.runInContext("currentPrayerTimes = { fajr: '05:00', sunrise: '06:00', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' };", context);
const nextFajr = context.getNextPrayerOccurrence(new Date('2026-01-01T21:00:00Z'));
assertEqual(nextFajr.key, 'fajr');
assertEqual(nextFajr.date.toISOString(), '2026-01-02T05:00:00.000Z');

// The fixed Qibla calculation remains available without a sensor.
vm.runInContext("userSettings.location = { lat: 19.076, lng: 72.8777 };", context);
context.calculateQibla();
assert.match(elements.qiblaDegree.textContent, /^\d{1,3}°$/);
assert.match(elements.qiblaArrow.style.transform, /rotate\(/);

// Compass listener is registered once and removed when toggled off.
(async () => {
  await context.enableDeviceCompass();
  const handler = listeners.get('deviceorientation');
  assert.equal(typeof handler, 'function');
  handler({ alpha: 90 });
  assert.match(elements.qiblaArrow.style.transform, /rotate\(/);
  await context.enableDeviceCompass();
  assert.equal(listeners.has('deviceorientation'), false);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].handler, handler);
})().catch(error => { console.error(error); process.exitCode = 1; });

// Storage errors are reported instead of silently implying persistence.
context.window.localStorage = { getItem() { throw Error('blocked'); }, setItem() { throw Error('quota'); }, removeItem() { throw Error('blocked'); } };
assert.equal(context.safeStorageGet('settings'), null);
assert.equal(context.safeStorageSet('settings', '{}'), false);
context.saveSettings();
assert.match(elements.storageStatus.textContent, /session only/i);

// Location detection is still absent from initialization and only invoked by the button handler.
const init = source.match(/function initApp\(\) \{([\s\S]*?)\n\}/);
assert.ok(init);
assert.equal(/detectLocation\(\)/.test(init[1]), false);

// All local scripts/styles used by the initial page are included in the offline shell.
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
for (const [,url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  if (/^https?:\/\//.test(url) || url.startsWith('data:') || url.startsWith('#')) continue;
  const clean = url.split('?')[0];
  assert.ok(fs.existsSync(path.join(root, clean)), 'Missing local asset: ' + clean);
}
for (const asset of ['index.html','style.css','praytimes.js','names-of-allah.js','script-core.js','phase4.js','phase5.js','phase6.js','phase7.js','manifest.json','privacy.html','browserconfig.xml']) {
  assert.ok(worker.includes("'" + asset + "'"), 'Missing offline asset reference ' + asset);
}
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
for (const icon of manifest.icons) assert.ok(fs.existsSync(path.join(root, icon.src)), 'Manifest icon is missing: ' + icon.src);
const version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
assert.match(worker, new RegExp("CACHE_VERSION = 'deentime-v" + version.replaceAll('.', '\\.') + "'"));
assert.match(worker, /X-DeenTime-Fallback/);
console.log('Issue batch timezone, compass, storage, PWA and CDN tests passed');
