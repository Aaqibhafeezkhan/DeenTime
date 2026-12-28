const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('phase8-features.js', 'utf8');

function createEnv({ notificationMock, serviceWorker } = {}) {
    const status = { textContent: '' };
    const timers = [];
    const context = {
        userSettings: {
            timeZone: 'UTC',
            notifications: true,
            reminderLeadMinutes: 0,
            quietHours: { enabled: false, start: '22:00', end: '06:00' },
            reminderPrayers: { fajr: true, dhuhr: false, asr: false, maghrib: false, isha: false }
        },
        prayerNames: {
            fajr: { name: 'Fajr' },
            dhuhr: { name: 'Dhuhr' },
            asr: { name: 'Asr' },
            maghrib: { name: 'Maghrib' },
            isha: { name: 'Isha' }
        },
        document: {
            getElementById(id) { return id === 'notificationStatus' ? status : null; },
            addEventListener() {},
            querySelectorAll() { return []; }
        },
        window: notificationMock ? { Notification: notificationMock } : {},
        navigator: serviceWorker ? { serviceWorker } : {},
        Notification: notificationMock,
        getTimeZoneDateParts() { return { year: 2026, month: 12, day: 27 }; },
        calculatePrayerTimes() {},
        updateNotificationStatus() {},
        addDaysInTimeZone(date) { return date; },
        getPrayerTimesForDate() { return { fajr: '23:59', dhuhr: '12:00', asr: '15:00', maghrib: '18:00', isha: '20:00' }; },
        parseTime(value) { return String(value).split(':').map(Number); },
        zonedTimeToDate(y, m, d, h, min) { return new Date(Date.now() + 60000); },
        formatTimeForDisplay(date, timeZone, timeFormat) {
            return new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: timeFormat === '24h' ? 'h23' : 'h12' }).format(date);
        },
        setTimeout(fn) { timers.push(fn); return timers.length; },
        clearTimeout() {},
        console
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    return { context, status, timers };
}

(async () => {
    // 1. Prefers ServiceWorkerRegistration.showNotification() and does not duplicate via window Notification.
    const swCalls = [];
    const winCalls = [];
    function NotificationOk(title, options) { winCalls.push({ title, options }); }
    NotificationOk.permission = 'granted';
    NotificationOk.requestPermission = async () => 'granted';

    const swEnv = createEnv({
        notificationMock: NotificationOk,
        serviceWorker: {
            ready: Promise.resolve({
                showNotification: async (title, options) => { swCalls.push({ title, options }); }
            })
        }
    });
    assert.equal(await swEnv.context.phase8SendTestNotification(), true);
    assert.equal(swCalls.length, 1);
    assert.equal(winCalls.length, 0, 'must not display a duplicate page Notification when SW succeeds');
    assert.equal(swCalls[0].title, 'DeenTime test notification');
    assert.equal(swCalls[0].options.tag, 'deentime-test');

    // Scheduled reminder uses the same SW path and respects tags (3-day lookahead).
    swEnv.context.phase8ScheduleReminders();
    assert.equal(swEnv.timers.length, 3);
    swEnv.timers[0]();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(swCalls.length, 2);
    assert.equal(winCalls.length, 0);
    assert.equal(swCalls[1].options.tag, 'deentime-fajr-2026-12-27');

    // 2. Falls back to window Notification when service worker registration rejects.
    const fallbackCalls = [];
    function NotificationFallback(title, options) { fallbackCalls.push({ title, options }); }
    NotificationFallback.permission = 'granted';
    NotificationFallback.requestPermission = async () => 'granted';
    const failSwEnv = createEnv({
        notificationMock: NotificationFallback,
        serviceWorker: {
            ready: Promise.reject(new Error('SW unavailable'))
        }
    });
    assert.equal(await failSwEnv.context.phase8SendTestNotification(), true);
    assert.equal(fallbackCalls.length, 1, 'should fall back once to page Notification when SW rejects');

    // 3. Denied permission displays nothing.
    const deniedSw = [];
    function NotificationDenied() {}
    NotificationDenied.permission = 'denied';
    NotificationDenied.requestPermission = async () => 'denied';
    const deniedEnv = createEnv({
        notificationMock: NotificationDenied,
        serviceWorker: {
            ready: Promise.resolve({ showNotification: async (t, o) => deniedSw.push({ t, o }) })
        }
    });
    assert.equal(await deniedEnv.context.phase8SendTestNotification(), false);
    assert.equal(deniedSw.length, 0);

    // 4. Neither path available returns null / false.
    const noneEnv = createEnv({});
    assert.equal(await noneEnv.context.phase8ShowNotification('Test', {}), null);
    assert.equal(await noneEnv.context.phase8SendTestNotification(), false);
    assert.match(noneEnv.status.textContent, /does not support notifications/u);

    console.log('Phase 8 service-worker notification tests passed');
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
