const MAX_SAVED_LOCATIONS = 20;

const userSettings = {
    location: { lat: 21.4225, lng: 39.8262 },
    calcMethod: 'MWL',
    madhab: 'Standard',
    hijriAdjustment: 0,
    highLats: '',
    notifications: false,
    timeFormat: '24h',
    theme: 'auto',
    tasbihTarget: 33,
    currentDhikr: 'SubhanAllah',
    tasbihCounts: {},
    customDhikrs: [],
    hapticsEnabled: true,
    locationName: 'Makkah, Saudi Arabia',
    timeZone: 'Asia/Riyadh',
    savedLocations: [],
    reminderLeadMinutes: 5,
    reminderPrayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true },
    perPrayerMinuteAdjustments: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
    quietHours: { enabled: false, start: '22:00', end: '06:00' }
};

let prayerTimesCalc = new PrayTimes('MWL');
let currentPrayerTimes = {};
let nextPrayerTimeout = null;
let countdownInterval = null;
let calendarOffset = 0;
let tasbihCount = 0;
let qiblaAngle = 0;
let nameDialogTrigger = null;
let compassListener = null;
let themeMediaQuery = null;
let themeMediaQueryListener = null;

const prayerNames = {
    fajr: { name: 'Fajr', icon: 'fa-cloud-sun', color: 'from-blue-400 to-blue-600' },
    sunrise: { name: 'Sunrise', icon: 'fa-sun', color: 'from-orange-400 to-orange-600' },
    dhuhr: { name: 'Dhuhr', icon: 'fa-sun', color: 'from-yellow-400 to-yellow-600' },
    asr: { name: 'Asr', icon: 'fa-cloud', color: 'from-orange-300 to-orange-500' },
    maghrib: { name: 'Maghrib', icon: 'fa-moon', color: 'from-purple-400 to-purple-600' },
    isha: { name: 'Isha', icon: 'fa-star', color: 'from-indigo-400 to-indigo-600' }
};

function initApp() {
    loadSettings();
    initConnectionStatus();
    initServiceWorker();
    setupEventListeners();
    initTheme();
    updateCurrentTime();
    window.setInterval(updateCurrentTime, 1000);
    window.setInterval(checkNotificationPermissionState, 5000);
    renderNamesOfAllah();
    updateLocationDisplay();
    calculatePrayerTimes();
}

function initTheme() {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const isAuto = userSettings.theme === 'auto';
    if (themeMediaQuery && themeMediaQueryListener) {
        if (themeMediaQuery.removeEventListener) themeMediaQuery.removeEventListener('change', themeMediaQueryListener);
        else if (themeMediaQuery.removeListener) themeMediaQuery.removeListener(themeMediaQueryListener);
    }
    themeMediaQuery = isAuto ? mediaQuery : null;
    themeMediaQueryListener = isAuto ? event => applyTheme(event.matches) : null;
    if (themeMediaQueryListener) {
        if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', themeMediaQueryListener);
        else if (mediaQuery.addListener) mediaQuery.addListener(themeMediaQueryListener);
    }
    applyTheme(userSettings.theme === 'dark' || (isAuto && mediaQuery.matches));
}

function applyTheme(isDark) {
    document.documentElement.classList.toggle('dark', isDark);
    updateThemeIcon(isDark);
}

function updateThemeIcon(isDark) {
    const icon = document.querySelector('#themeToggle i');
    icon.className = isDark ? 'fas fa-sun' : 'fas fa-moon';
}

function toggleTheme() {
    const isDark = document.documentElement.classList.toggle('dark');
    userSettings.theme = isDark ? 'dark' : 'light';
    updateThemeIcon(isDark);
    saveSettings();
}

function formatTimeForDisplay(date = new Date(), timeZone = userSettings.timeZone || getBrowserTimeZone(), timeFormat = userSettings.timeFormat || '24h') {
    return new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: timeFormat === '24h' ? 'h23' : 'h12' }).format(date);
}

function updateCurrentTime() {
    const now = new Date();
    const timeZone = userSettings.timeZone || getBrowserTimeZone();
    const timeStr = formatTimeForDisplay(now, timeZone, userSettings.timeFormat);
    document.getElementById('currentTime').textContent = timeStr;

    const dateStr = now.toLocaleDateString('en-US', {
        timeZone,
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    });
    document.getElementById('currentDate').textContent = dateStr;

    const dateParts = getTimeZoneDateParts(now, timeZone);
    const hijriDate = new Date(Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day, 12));
    const hijri = gregorianToHijri(hijriDate);
    document.getElementById('hijriDate').textContent = `${hijri.day} ${hijri.monthName} ${hijri.year} AH`;
}

function gregorianToHijri(date) {
    const jd = Math.floor((date.getTime() - Date.UTC(1970, 0, 1)) / 86400000) + 2440588;
    const l = jd - 1948440 + 10632;
    const n = Math.floor((l - 1) / 10631);
    const j = l - 10631 * n + 354;
    const j1 = (Math.floor((10985 - j) / 5316)) * (Math.floor((50 * j) / 17719)) + (Math.floor(j / 5670)) * (Math.floor((43 * j) / 15238));
    const j2 = j - (Math.floor((30 - j1) / 15)) * (Math.floor((17719 * j1) / 50)) - (Math.floor(j1 / 16)) * (Math.floor((15238 * j1) / 43)) + 29;
    const m = Math.floor((24 * j2) / 709);
    const d = j2 - Math.floor((709 * m) / 24);
    const y = 30 * n + j1 - 30;
    
    const months = ['Muharram', 'Safar', 'Rabi al-Awwal', 'Rabi al-Thani', 'Jumada al-Awwal', 'Jumada al-Thani', 'Rajab', 'Shaban', 'Ramadan', 'Shawwal', 'Dhu al-Qadah', 'Dhu al-Hijjah'];
    return { day: d, month: m, monthName: months[m - 1], year: y };
}

let pendingLocationRequest = null;

function detectLocation() {
    const request = Symbol();
    pendingLocationRequest = request;
    if (!navigator.geolocation) {
        pendingLocationRequest = null;
        updateLocationText('Geolocation is not supported by this browser. Enter coordinates manually in location settings.');
        return;
    }

    updateLocationText('Detecting location...');
    navigator.geolocation.getCurrentPosition(
        position => {
            if (pendingLocationRequest !== request) return;
            pendingLocationRequest = null;
            userSettings.location = {
                lat: Number(position.coords.latitude.toFixed(6)),
                lng: Number(position.coords.longitude.toFixed(6))
            };
            userSettings.locationName = formatCoordinates(userSettings.location);
            saveSettings();
            syncSettingsControls();
            updateLocationDisplay();
            refreshLocationDependentFeatures();
        },
        error => {
            if (pendingLocationRequest !== request) return;
            pendingLocationRequest = null;
            const message = error?.code === 1
                ? 'Location permission denied. Allow access or enter coordinates manually.'
                : error?.code === 3
                    ? 'Location request timed out. Enter coordinates manually or try again.'
                    : 'Location unavailable. Enter coordinates manually or try again.';
            calculatePrayerTimes();
            updateLocationText(`${userSettings.locationName || formatCoordinates(userSettings.location)} — ${message}`);
        },
        { timeout: 10000, enableHighAccuracy: false, maximumAge: 300000 }
    );
}

function formatCoordinates(location) {
    if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) {
        return 'Location unavailable';
    }
    return `Lat ${location.lat.toFixed(4)}, Lng ${location.lng.toFixed(4)}`;
}

function updateLocationDisplay() {
    updateLocationText(userSettings.locationName || formatCoordinates(userSettings.location));
}

function updateLocationText(text) {
    document.getElementById('locationText').textContent = text;
}

function getBrowserTimeZone() {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function getTimeZoneOffsetHours(timeZone, date) {
    try {
        const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date);
        const value = parts.find(part => part.type === 'timeZoneName')?.value || 'GMT';
        const match = value.match(/GMT([+-])(\d{2})(?::(\d{2}))?/);
        if (!match) return 0;
        const sign = match[1] === '+' ? 1 : -1;
        return sign * (Number(match[2]) + Number(match[3] || 0) / 60);
    } catch (error) {
        return 0;
    }
}

function isValidTimeZone(timeZone) {
    if (typeof timeZone !== 'string' || !timeZone.trim()) return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone }).format();
        return true;
    } catch (error) {
        return false;
    }
}

function getTimeZoneDateParts(date, timeZone = userSettings.timeZone || getBrowserTimeZone()) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return { year: Number(values.year), month: Number(values.month), day: Number(values.day) };
}

function zonedTimeToDate(year, month, day, hour, minute, timeZone) {
    const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    const firstOffset = getTimeZoneOffsetHours(timeZone, new Date(utcGuess));
    const firstResult = new Date(utcGuess - firstOffset * 60 * 60 * 1000);
    const actualOffset = getTimeZoneOffsetHours(timeZone, firstResult);
    return actualOffset === firstOffset ? firstResult : new Date(utcGuess - actualOffset * 60 * 60 * 1000);
}

function addDaysInTimeZone(date, days, timeZone = userSettings.timeZone || getBrowserTimeZone()) {
    const parts = getTimeZoneDateParts(date, timeZone);
    const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days, 12, 0, 0));
    return zonedTimeToDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate(), 12, 0, timeZone);
}

function getPrayerMinuteAdjustment(key) {
    const value = userSettings.perPrayerMinuteAdjustments?.[key];
    return Number.isInteger(value) && value >= -30 && value <= 30 ? value : 0;
}

function formatAdjustedPrayerTime(time, offset) {
    const [hour, minute] = parseTime(time);
    const total = ((hour * 60 + minute + offset) % 1440 + 1440) % 1440;
    const adjustedHour = Math.floor(total / 60);
    const adjustedMinute = total % 60;
    const minuteText = String(adjustedMinute).padStart(2, '0');
    if (userSettings.timeFormat === '12h') {
        const displayHour = adjustedHour % 12 || 12;
        return `${displayHour}:${minuteText} ${adjustedHour < 12 ? 'AM' : 'PM'}`;
    }
    return `${String(adjustedHour).padStart(2, '0')}:${minuteText}`;
}

function getPrayerTargetDate(key, date, adjustedTime) {
    const [hour, minute] = parseTime(adjustedTime);
    const adjustedMinutes = hour * 60 + minute;
    const offset = getPrayerMinuteAdjustment(key);
    let baseMinutes = adjustedMinutes - offset;
    while (baseMinutes < 0) baseMinutes += 1440;
    while (baseMinutes >= 1440) baseMinutes -= 1440;
    const dayShift = Math.floor((baseMinutes + offset) / 1440);
    const localDate = addDaysInTimeZone(date, dayShift, userSettings.timeZone);
    const parts = getTimeZoneDateParts(localDate, userSettings.timeZone);
    return zonedTimeToDate(parts.year, parts.month, parts.day, hour, minute, userSettings.timeZone);
}

function normalizePrayerMinuteAdjustments(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    return Object.fromEntries(['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].map(key => {
        const minutes = source[key];
        return [key, Number.isInteger(minutes) && minutes >= -30 && minutes <= 30 ? minutes : 0];
    }));
}

function normalizeQuietHours(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const validTime = time => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
    return {
        enabled: source.enabled === true,
        start: validTime(source.start) ? source.start : '22:00',
        end: validTime(source.end) ? source.end : '06:00'
    };
}

function getPrayerTimesForDate(date) {
    const timeZone = userSettings.timeZone || getBrowserTimeZone();
    const parts = getTimeZoneDateParts(date, timeZone);
    const timezoneOffset = getTimeZoneOffsetHours(timeZone, date);
    const times = prayerTimesCalc.getTimes(
        [parts.year, parts.month, parts.day],
        [userSettings.location.lat, userSettings.location.lng],
        timezoneOffset,
        0,
        userSettings.timeFormat
    );
    for (const key of ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha']) {
        times[key] = formatAdjustedPrayerTime(times[key], getPrayerMinuteAdjustment(key));
    }
    return times;
}

function calculatePrayerTimes() {
    const times = getPrayerTimesForDate(new Date());
    currentPrayerTimes = {
        fajr: times.fajr,
        sunrise: times.sunrise,
        dhuhr: times.dhuhr,
        asr: times.asr,
        maghrib: times.maghrib,
        isha: times.isha
    };
    renderPrayerTimes();
    updateNextPrayer();
    calculateQibla();
    updateLocationDisplay();
    const loading = document.getElementById('loading');
    if (loading) loading.style.display = 'none';
}

function renderPrayerTimes() {
    const container = document.getElementById('prayerTimes');
    container.innerHTML = '';
    const now = new Date();
    const timeZone = userSettings.timeZone || getBrowserTimeZone();
    const parts = getTimeZoneDateParts(now, timeZone);

    Object.entries(currentPrayerTimes).forEach(([key, time]) => {
        const info = prayerNames[key];
        const prayerDate = getPrayerTargetDate(key, now, time);
        const difference = prayerDate.getTime() - now.getTime();
        const isActive = Math.abs(difference) < 30 * 60 * 1000;
        const isPast = difference < -30 * 60 * 1000;

        const row = document.createElement('div');
        row.className = `flex items-center justify-between p-4 ${isActive ? 'bg-teal-50 dark:bg-teal-900/30' : ''} ${isPast ? 'opacity-60' : ''}`;
        row.innerHTML = `
            <div class="flex items-center gap-3">
                <div class="w-10 h-10 rounded-full bg-gradient-to-br ${info.color} flex items-center justify-center text-white">
                    <i class="fas ${info.icon}"></i>
                </div>
                <div>
                    <p class="font-semibold text-gray-800 dark:text-white">${info.name}</p>
                    ${isActive ? '<span class="text-xs text-teal-600 font-medium">Current</span>' : ''}
                </div>
            </div>
            <span class="text-xl font-bold text-gray-800 dark:text-white">${time}</span>
        `;
        container.appendChild(row);
    });
}

function parseTime(timeStr) {
    if (!timeStr || typeof timeStr !== 'string') return [0, 0];

    const trimmed = timeStr.trim();
    const hasPeriod = trimmed.includes('AM') || trimmed.includes('PM');

    if (hasPeriod) {
        const [time, period] = trimmed.split(' ');
        let [h, m] = time.split(':').map(Number);
        if (period === 'PM' && h !== 12) h += 12;
        if (period === 'AM' && h === 12) h = 0;
        return [h, m];
    } else {
        const [h, m] = trimmed.split(':').map(Number);
        return [h || 0, m || 0];
    }
}

function getNextPrayerTarget(now = new Date(), todays = currentPrayerTimes, tomorrows = null) {
    const timeZone = userSettings.timeZone || getBrowserTimeZone();
    const today = getTimeZoneDateParts(now, timeZone);
    const candidates = Object.entries(todays || {}).map(([name, time]) => ({
        name, time, target: getPrayerTargetDate(name, now, time)
    })).filter(item => item.target > now).sort((a, b) => a.target - b.target);
    if (candidates.length) return candidates[0];
    const tomorrowDate = addDaysInTimeZone(now, 1, timeZone);
    const tomorrowParts = getTimeZoneDateParts(tomorrowDate, timeZone);
    const tomorrowTimes = tomorrows || getPrayerTimesForDate(tomorrowDate);
    if (!tomorrowTimes || !tomorrowTimes.fajr) return null;
    return { name: 'fajr', time: tomorrowTimes.fajr, target: getPrayerTargetDate('fajr', tomorrowDate, tomorrowTimes.fajr) };
}

function updateNextPrayer() {
    const now = new Date();
    const next = getNextPrayerTarget(now);
    if (!next) return;
    document.getElementById('nextPrayerName').textContent = prayerNames[next.name].name;
    document.getElementById('nextPrayerTime').textContent = next.time;
    updateCountdown(Math.max(0, Math.ceil((next.target.getTime() - now.getTime()) / 60000)));
    if (countdownInterval) clearInterval(countdownInterval);
    countdownInterval = setInterval(updateNextPrayer, 60000);
}

function updateCountdown(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    const s = 0;
    document.getElementById('countdown').textContent = 
        `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function calculateQibla() {
    const makkahLat = 21.4225;
    const makkahLng = 39.8262;
    const userLat = userSettings.location.lat * Math.PI / 180;
    const userLng = userSettings.location.lng * Math.PI / 180;
    const makkahLatRad = makkahLat * Math.PI / 180;
    const makkahLngRad = makkahLng * Math.PI / 180;
    
    const y = Math.sin(makkahLngRad - userLng);
    const x = Math.cos(userLat) * Math.tan(makkahLatRad) - Math.sin(userLat) * Math.cos(makkahLngRad - userLng);
    
    let angle = Math.atan2(y, x) * 180 / Math.PI;
    angle = (angle + 360) % 360;
    qiblaAngle = angle;
    
    document.getElementById('qiblaDegree').textContent = `${Math.round(angle)}°`;
    document.getElementById('qiblaArrow').style.transform = 
        `translate(-50%, -100%) rotate(${angle}deg)`;
}

function setCompassStatus(message) {
    const status = document.getElementById('compassStatus');
    if (status) status.textContent = message;
}
function renderFixedQiblaDirection() {
    const arrow = document.getElementById('qiblaArrow');
    if (arrow) arrow.style.transform = `translate(-50%, -100%) rotate(${qiblaAngle}deg)`;
}
async function enableDeviceCompass() {
    const OrientationEvent = window.DeviceOrientationEvent;
    if (!OrientationEvent) {
        renderFixedQiblaDirection();
        setCompassStatus('Device compass is unavailable. Fixed Qibla direction remains available.');
        return;
    }
    if (typeof OrientationEvent.requestPermission === 'function') {
        try {
            const permission = await OrientationEvent.requestPermission();
            if (permission !== 'granted') {
                renderFixedQiblaDirection();
                setCompassStatus('Compass permission was not granted. Fixed Qibla direction remains available.');
                return;
            }
        } catch (error) {
            renderFixedQiblaDirection();
            setCompassStatus('Compass permission is unavailable. Fixed Qibla direction remains available.');
            return;
        }
    }
    disableDeviceCompass();
    compassListener = event => {
        const heading = Number.isFinite(event.webkitCompassHeading) ? event.webkitCompassHeading : Number.isFinite(event.alpha) ? event.alpha : null;
        if (heading === null || heading < 0 || heading >= 360) {
            renderFixedQiblaDirection();
            setCompassStatus('Compass heading is unavailable. Fixed Qibla direction remains available.');
            return;
        }
        const rotation = (qiblaAngle - heading + 360) % 360;
        const compass = document.getElementById('compass');
        const arrow = document.getElementById('qiblaArrow');
        if (compass) compass.style.transform = `rotate(${-heading}deg)`;
        if (arrow) arrow.style.transform = `translate(-50%, -100%) rotate(${rotation}deg)`;
        setCompassStatus('Device compass active.');
    };
    window.addEventListener('deviceorientation', compassListener);
    window.addEventListener('deviceorientationabsolute', compassListener);
    setCompassStatus('Device compass active.');
}
function disableDeviceCompass() {
    if (compassListener) {
        window.removeEventListener('deviceorientation', compassListener);
        window.removeEventListener('deviceorientationabsolute', compassListener);
        compassListener = null;
    }
    renderFixedQiblaDirection();
    setCompassStatus('Fixed Qibla direction remains available without the device compass.');
}

function showTab(tab) {
    const panels = ['qiblaPanel', 'calendarPanel', 'tasbihPanel', 'namesPanel', 'prayerTimetablePanel', 'fastingSummaryPanel'];
    panels.forEach(panel => document.getElementById(panel)?.classList.add('hidden'));

    if (tab === 'qibla') document.getElementById('qiblaPanel')?.classList.remove('hidden');
    else if (tab === 'calendar') {
        document.getElementById('calendarPanel')?.classList.remove('hidden');
        renderCalendar();
    } else if (tab === 'tasbih') document.getElementById('tasbihPanel')?.classList.remove('hidden');
    else if (tab === 'names') document.getElementById('namesPanel')?.classList.remove('hidden');
    else if (tab === 'timetable') {
        document.getElementById('prayerTimetablePanel')?.classList.remove('hidden');
        phase8RenderTimetable();
    } else if (tab === 'fasting') {
        document.getElementById('fastingSummaryPanel')?.classList.remove('hidden');
        phase8RenderFastingSummary();
    }

    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.remove('text-teal-600', 'dark:text-teal-400');
        btn.classList.add('text-gray-400', 'dark:text-gray-500');
    });
    if (typeof phase5SetQiblaActive === 'function') phase5SetQiblaActive(tab === 'qibla');
}

function showMain() {
    ['qiblaPanel', 'calendarPanel', 'tasbihPanel', 'namesPanel', 'prayerTimetablePanel', 'fastingSummaryPanel'].forEach(panel =>
        document.getElementById(panel)?.classList.add('hidden'));
    
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.remove('text-teal-600', 'dark:text-teal-400');
        btn.classList.add('text-gray-400', 'dark:text-gray-500');
    });
    document.querySelector('.nav-btn').classList.add('text-teal-600', 'dark:text-teal-400');
    document.querySelector('.nav-btn').classList.remove('text-gray-400', 'dark:text-gray-500');
    if (typeof phase5SetQiblaActive === 'function') phase5SetQiblaActive(false);
}

function renderCalendar() {
    const date = new Date();
    date.setMonth(date.getMonth() + calendarOffset);
    
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'];
    document.getElementById('calendarMonth').textContent = 
        `${monthNames[date.getMonth()]} ${date.getFullYear()}`;
    
    const firstDay = new Date(date.getFullYear(), date.getMonth(), 1);
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0);
    const daysInMonth = lastDay.getDate();
    const startingDay = firstDay.getDay();
    
    const grid = document.getElementById('calendarGrid');
    grid.innerHTML = '';
    
    const dayHeaders = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
    dayHeaders.forEach(d => {
        const cell = document.createElement('div');
        cell.className = 'text-xs font-bold text-gray-400 p-2';
        cell.textContent = d;
        grid.appendChild(cell);
    });
    
    for (let i = 0; i < startingDay; i++) {
        grid.appendChild(document.createElement('div'));
    }
    
    const today = new Date();
    for (let d = 1; d <= daysInMonth; d++) {
        const cell = document.createElement('div');
        const isToday = calendarOffset === 0 && d === today.getDate();
        const hijri = gregorianToHijri(new Date(date.getFullYear(), date.getMonth(), d));
        
        cell.className = `p-2 rounded-lg ${isToday ? 'bg-teal-500 text-white' : 'hover:bg-gray-100 dark:hover:bg-gray-700'} cursor-pointer`;
        cell.innerHTML = `
            <div class="font-bold">${d}</div>
            <div class="text-xs opacity-70">${hijri.day}</div>
        `;
        grid.appendChild(cell);
    }
}

function changeMonth(delta) {
    calendarOffset += delta;
    renderCalendar();
}

function setTasbihTarget(target) {
    userSettings.tasbihTarget = target;
    document.querySelectorAll('.tasbih-target').forEach(btn => {
        btn.classList.remove('bg-teal-100', 'dark:bg-teal-900', 'text-teal-700', 'dark:text-teal-300', 'active');
        btn.classList.add('bg-gray-100', 'dark:bg-gray-700', 'text-gray-600', 'dark:text-gray-400');
    });
    event.target.classList.remove('bg-gray-100', 'dark:bg-gray-700', 'text-gray-600', 'dark:text-gray-400');
    event.target.classList.add('bg-teal-100', 'dark:bg-teal-900', 'text-teal-700', 'dark:text-teal-300', 'active');
}

function incrementTasbih() {
    tasbihCount++;
    document.getElementById('tasbihCount').textContent = tasbihCount;
    
    if (tasbihCount >= userSettings.tasbihTarget) {
        if (navigator.vibrate) navigator.vibrate(200);
    }
}

function resetTasbih() {
    tasbihCount = 0;
    document.getElementById('tasbihCount').textContent = '0';
}

function setDhikr(dhikr) {
    userSettings.currentDhikr = dhikr;
    document.querySelectorAll('.dhikr-btn').forEach(btn => {
        btn.classList.remove('bg-teal-100', 'dark:bg-teal-900', 'text-teal-700', 'dark:text-teal-300', 'active');
        btn.classList.add('bg-gray-100', 'dark:bg-gray-700', 'text-gray-600', 'dark:text-gray-400');
    });
    event.target.classList.remove('bg-gray-100', 'dark:bg-gray-700', 'text-gray-600', 'dark:text-gray-400');
    event.target.classList.add('bg-teal-100', 'dark:bg-teal-900', 'text-teal-700', 'dark:text-teal-300', 'active');
}

function renderNamesOfAllah() {
    const container = document.getElementById('namesList');
    if (!container || !Array.isArray(namesOfAllah)) return;
    // Compare without case or combining marks so "Raḥmān" finds "Rahman" and harakat don't block Arabic matches.
    const normalize = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
    const query = (document.getElementById('namesSearch')?.value || '').trim();
    const normalizedQuery = normalize(query);
    const filtered = namesOfAllah.filter(name =>
        normalize(name.en).includes(normalizedQuery) ||
        normalize(name.meaning).includes(normalizedQuery) ||
        normalize(name.ar).includes(normalizedQuery)
    );

    container.innerHTML = '';
    filtered.forEach(name => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'name-card text-left bg-gradient-to-br from-teal-50 to-emerald-50 dark:from-gray-700 dark:to-gray-800 rounded-lg p-3 hover:shadow-md transition focus-visible:ring-2 focus-visible:ring-teal-500';
        button.setAttribute('aria-label', `Name ${name.number}: ${name.en}, ${name.meaning}`);

        const number = document.createElement('span');
        number.className = 'text-xs font-semibold text-teal-600 dark:text-teal-400';
        number.textContent = String(name.number).padStart(2, '0');

        const arabic = document.createElement('p');
        arabic.className = 'text-lg font-bold text-teal-700 dark:text-teal-300 mt-1';
        arabic.dir = 'rtl';
        arabic.lang = 'ar';
        arabic.textContent = name.ar;

        const english = document.createElement('p');
        english.className = 'text-xs font-semibold text-gray-700 dark:text-gray-200 mt-1';
        english.textContent = name.en;

        const meaning = document.createElement('p');
        meaning.className = 'text-xs text-gray-500 dark:text-gray-400 mt-1';
        meaning.textContent = name.meaning;

        button.append(number, arabic, english, meaning);
        button.addEventListener('click', () => openNameDetails(name, button));
        container.appendChild(button);
    });

    const resultCount = document.getElementById('namesResultCount');
    if (resultCount) resultCount.textContent = query ? `${filtered.length} of ${namesOfAllah.length} names shown` : `${namesOfAllah.length} names`;

    const emptyState = document.getElementById('namesEmptyState');
    if (emptyState) {
        const hideEmpty = !query || filtered.length > 0;
        emptyState.classList.toggle('hidden', hideEmpty);
        emptyState.textContent = hideEmpty ? '' : 'No names match this search. Try a different word, or clear the search to see all 99 names.';
    }
}

function openNameDetails(name, trigger = document.activeElement) {
    const dialog = document.getElementById('nameDetailDialog');
    if (!dialog) return;
    document.getElementById('nameDetailNumber').textContent = `Name ${name.number}`;
    document.getElementById('nameDetailArabic').textContent = name.ar;
    document.getElementById('nameDetailEnglish').textContent = name.en;
    document.getElementById('nameDetailMeaning').textContent = name.meaning;
    if (typeof dialog.showModal === 'function') {
        dialog.showModal();
    } else {
        nameDialogTrigger = trigger;
        // A <dialog> without `open` stays hidden by the browser's default styles.
        dialog.setAttribute('open', '');
        dialog.removeAttribute('hidden');
        document.getElementById('closeNameDialog')?.focus();
    }
}

function closeNameDetails() {
    const dialog = document.getElementById('nameDetailDialog');
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
        dialog.close();
        return;
    }
    dialog.removeAttribute('open');
    dialog.setAttribute('hidden', '');
    // Without showModal() the browser does not restore focus, so return it to the name button.
    nameDialogTrigger?.focus?.();
    nameDialogTrigger = null;
}

function getNameDialogFocusables(dialog) {
    return [...dialog.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
        .filter(element => !element.disabled);
}

function handleNameDialogKeydown(event) {
    if (event.key === 'Tab') {
        // showModal() already traps focus natively; only the fallback needs wrapping by hand.
        const dialog = document.getElementById('nameDetailDialog');
        if (!dialog || typeof dialog.showModal === 'function') return;
        const focusable = getNameDialogFocusables(dialog);
        if (focusable.length === 0) return;
        const index = focusable.indexOf(document.activeElement);
        let next;
        if (event.shiftKey) next = index <= 0 ? focusable.length - 1 : index - 1;
        else next = index === -1 || index === focusable.length - 1 ? 0 : index + 1;
        event.preventDefault();
        focusable[next].focus();
        return;
    }
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeNameDetails();
}

function setupNameDialog() {
    document.getElementById('closeNameDialog')?.addEventListener('click', closeNameDetails);
    document.getElementById('nameDetailDialog')?.addEventListener('keydown', handleNameDialogKeydown);
}

function setupEventListeners() {
    document.getElementById('themeToggle')?.addEventListener('click', toggleTheme);
    document.getElementById('enableCompass')?.addEventListener('click', enableDeviceCompass);
    document.getElementById('disableCompass')?.addEventListener('click', disableDeviceCompass);

    document.getElementById('calcMethod')?.addEventListener('change', event => {
        if (!CALCULATION_METHODS.includes(event.target.value)) return;
        userSettings.calcMethod = event.target.value;
        prayerTimesCalc.setMethod(event.target.value);
        prayerTimesCalc.adjust({ asrMethod: userSettings.madhab === 'Hanafi' ? 2 : 1, highLats: userSettings.highLats || undefined });
        saveSettings();
        calculatePrayerTimes();
    });

    document.getElementById('highLatitudeAdjustment')?.addEventListener('change', event => {
        if (!HIGH_LATITUDE_METHODS.includes(event.target.value)) return;
        userSettings.highLats = event.target.value;
        prayerTimesCalc.adjust({ asrMethod: userSettings.madhab === 'Hanafi' ? 2 : 1, highLats: userSettings.highLats || undefined });
        saveSettings();
        calculatePrayerTimes();
    });

    document.getElementById('madhab')?.addEventListener('change', event => {
        if (!MADHABS.includes(event.target.value)) return;
        userSettings.madhab = event.target.value;
        prayerTimesCalc.adjust({ asrMethod: event.target.value === 'Hanafi' ? 2 : 1, highLats: userSettings.highLats || undefined });
        saveSettings();
        calculatePrayerTimes();
    });

    document.getElementById('hijriAdjustment')?.addEventListener('change', event => {
        const adjustment = Number(event.target.value);
        if (!HIJRI_ADJUSTMENTS.includes(adjustment)) return;
        userSettings.hijriAdjustment = adjustment;
        saveSettings();
        refreshHijriDates();
    });

    document.getElementById('timeFormat')?.addEventListener('change', event => {
        userSettings.timeFormat = event.target.checked ? '24h' : '12h';
        saveSettings();
        calculatePrayerTimes();
        updateCurrentTime();
    });

    document.getElementById('notifications')?.addEventListener('change', async event => {
        if (!event.target.checked) {
            userSettings.notifications = false;
            saveSettings();
            updateNotificationStatus();
            if (typeof phase8ScheduleReminders === 'function') phase8ScheduleReminders();
            return;
        }

        if (!('Notification' in window)) {
            event.target.checked = false;
            userSettings.notifications = false;
            updateNotificationStatus('Browser notifications are not supported.');
            return;
        }

        try {
            const permission = Notification.permission === 'default'
                ? await Notification.requestPermission()
                : Notification.permission;
            userSettings.notifications = permission === 'granted';
            event.target.checked = userSettings.notifications;
            saveSettings();
            updateNotificationStatus(userSettings.notifications
                ? 'Permission enabled. Reminders run only while DeenTime is open.'
                : 'Permission was not granted. Prayer calculations remain available.');
            if (typeof phase8ScheduleReminders === 'function') phase8ScheduleReminders();
        } catch (error) {
            event.target.checked = false;
            userSettings.notifications = false;
            saveSettings();
            updateNotificationStatus('Notification permission could not be requested. Prayer calculations remain available.');
            if (typeof phase8ScheduleReminders === 'function') phase8ScheduleReminders();
        }
    });

    document.getElementById('detectLocationButton')?.addEventListener('click', detectLocation);
    document.getElementById('saveLocationSettings')?.addEventListener('click', saveLocationSettings);
    document.getElementById('saveNamedLocation')?.addEventListener('click', saveNamedLocation);
    document.getElementById('resetSettings')?.addEventListener('click', resetSettings);
    document.getElementById('namesSearch')?.addEventListener('input', renderNamesOfAllah);
    setupNameDialog();
    document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => showTab(button.dataset.tab)));

    syncSettingsControls();
    updateNotificationStatus();
}

function syncSettingsControls() {
    const calcMethod = document.getElementById('calcMethod');
    const madhab = document.getElementById('madhab');
    const hijriAdjustment = document.getElementById('hijriAdjustment');
    const highLatitudeAdjustment = document.getElementById('highLatitudeAdjustment');
    const timeFormat = document.getElementById('timeFormat');
    const notifications = document.getElementById('notifications');
    if (calcMethod) calcMethod.value = userSettings.calcMethod;
    if (madhab) madhab.value = userSettings.madhab;
    if (hijriAdjustment) hijriAdjustment.value = String(userSettings.hijriAdjustment);
    if (highLatitudeAdjustment) highLatitudeAdjustment.value = userSettings.highLats;
    if (timeFormat) timeFormat.checked = userSettings.timeFormat === '24h';
    if (notifications) notifications.checked = userSettings.notifications;

    const latitudeInput = document.getElementById('latitudeInput');
    const longitudeInput = document.getElementById('longitudeInput');
    const timezoneInput = document.getElementById('timezoneInput');
    if (latitudeInput) latitudeInput.value = userSettings.location.lat.toFixed(6);
    if (longitudeInput) longitudeInput.value = userSettings.location.lng.toFixed(6);
    if (timezoneInput) timezoneInput.value = userSettings.timeZone;
    renderSavedLocations();
}

function saveLocationSettings() {
    const latitudeValue = document.getElementById('latitudeInput')?.value.trim();
    const longitudeValue = document.getElementById('longitudeInput')?.value.trim();
    const latitude = Number(latitudeValue);
    const longitude = Number(longitudeValue);
    const timeZone = document.getElementById('timezoneInput')?.value.trim();

    // Number('') is 0, so empty fields must be rejected before conversion
    // or clearing them would silently save location 0, 0.
    if (!latitudeValue || !longitudeValue || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        setSettingsMessage('Enter a valid latitude and longitude.', true);
        return;
    }

    if (!isValidTimeZone(timeZone)) {
        setSettingsMessage('Enter a valid IANA timezone, for example Asia/Kolkata.', true);
        return;
    }

    pendingLocationRequest = null;
    userSettings.location = { lat: Number(latitude.toFixed(6)), lng: Number(longitude.toFixed(6)) };
    userSettings.locationName = formatCoordinates(userSettings.location);
    userSettings.timeZone = timeZone;
    saveSettings();
    syncSettingsControls();
    updateLocationDisplay();
    refreshLocationDependentFeatures();
    setSettingsMessage('Prayer location saved.');
}

function setSettingsMessage(message, error = false) {
    const element = document.getElementById('locationSettingsMessage');
    if (!element) return;
    element.textContent = message;
    element.className = error ? 'mt-2 text-xs text-red-600 dark:text-red-400' : 'mt-2 text-xs text-teal-600 dark:text-teal-400';
}

function resetSettings() {
    if (!window.confirm('Reset DeenTime settings stored on this device? This restores the default location, clears saved locations, calculation method, madhab, Hijri date adjustment, high-latitude adjustment, per-prayer minute adjustments, quiet-hours settings, time format, theme, reminder lead time and selected prayer reminders, Tasbih target and dhikr, turns notifications off, and clears all of your Tasbih counts.')) return;
    pendingLocationRequest = null;
    safeStorageRemove(SETTINGS_STORAGE_KEY);
    safeStorageRemove(LEGACY_SETTINGS_STORAGE_KEY);
    Object.assign(userSettings, getDefaultSettings());
    prayerTimesCalc.setMethod(userSettings.calcMethod);
    prayerTimesCalc.adjust({ asrMethod: userSettings.madhab === 'Hanafi' ? 2 : 1, highLats: userSettings.highLats || undefined });
    tasbihCount = 0;
    safeStorageRemove('deenTimeTasbihState');
    saveSettings();
    if (typeof phase7ApplyTasbihState === 'function') phase7ApplyTasbihState({ count: 0, counts: {}, target: userSettings.tasbihTarget, dhikr: userSettings.currentDhikr });
    syncSettingsControls();
    initTheme();
    updateLocationDisplay();
    renderNamesOfAllah();
    refreshLocationDependentFeatures();
    setSettingsMessage('Local DeenTime settings were reset.');
}

function setAppStatus(id, message) {
    const element = document.getElementById(id);
    // Setting the same text again could make a screen reader repeat it.
    if (element && element.textContent !== message) element.textContent = message;
}

function updateConnectionStatus() {
    if (typeof navigator.onLine !== 'boolean') setAppStatus('connectionStatus', 'Connection: this browser does not report it.');
    else if (navigator.onLine) setAppStatus('connectionStatus', 'Connection: online.');
    else setAppStatus('connectionStatus', 'Connection: offline.');
}

function initConnectionStatus() {
    updateConnectionStatus();
    window.addEventListener('online', updateConnectionStatus);
    window.addEventListener('offline', updateConnectionStatus);
}

// 'deentime-v1.1.0' is version 1.1.0.
function getSavedVersion(cacheVersion) {
    const match = /^deentime-v(\d+(?:\.\d+)*)$/.exec(cacheVersion);
    return match ? 'version ' + match[1] : 'a version';
}

function formatCacheUpdatedAt(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime())) return '';
    return parsed.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function setCacheState(state, message) {
    const status = document.getElementById('cacheStatus');
    if (status && typeof status.setAttribute === 'function') {
        status.setAttribute('data-cache-state', state);
    }
    setAppStatus('cacheStatus', message);
}

function initServiceWorker() {
    if (!('serviceWorker' in navigator)) {
        setCacheState('unsupported', 'Offline use: this browser cannot save DeenTime.');
        return;
    }
    const worker = navigator.serviceWorker;
    // Without a controller this page came from the network, so a worker that starts now is the first one, not an update.
    let wasSaved = Boolean(worker.controller);
    let isUpdated = false;
    let savedVersion = '';
    let lastUpdatedLabel = '';
    const renderSavedStatus = () => {
        const suffix = lastUpdatedLabel ? ` (updated ${lastUpdatedLabel})` : '';
        if (isUpdated) {
            setCacheState('update-available', `Offline use: an update is saved. Reload to use it.${suffix}`);
            return;
        }
        if (!savedVersion) return;
        const offlineNote = navigator.onLine === false ? ' (offline)' : '';
        setCacheState(
            navigator.onLine === false ? 'offline' : 'cached-current',
            `Offline use: ${savedVersion} is saved${offlineNote}.${suffix}`
        );
    };
    worker.addEventListener('message', event => {
        const { type, version, saved, updatedAt } = event.data || {};
        const formattedUpdated = formatCacheUpdatedAt(updatedAt);
        if (formattedUpdated) lastUpdatedLabel = formattedUpdated;
        if (type === 'DEENTIME_SW_UPDATED') {
            document.getElementById('updateNotice')?.classList.remove('hidden');
            isUpdated = wasSaved;
            savedVersion = getSavedVersion(version);
            renderSavedStatus();
            wasSaved = true;
        } else if (type === 'DEENTIME_VERSION' && !isUpdated) {
            if (saved) {
                savedVersion = getSavedVersion(version);
                renderSavedStatus();
            } else {
                savedVersion = '';
                setCacheState('missing', 'Offline use: some saved files are missing.');
            }
        }
    });
    if (typeof window.addEventListener === 'function') {
        window.addEventListener('online', renderSavedStatus);
        window.addEventListener('offline', renderSavedStatus);
    }
    worker.register('./service-worker.js').then(registration => registration.update()).catch(() => {});
    worker.ready?.then(registration => registration.active?.postMessage({ type: 'DEENTIME_GET_VERSION' })).catch(() => {});
}

const SETTINGS_STORAGE_KEY = 'deenTimeSettings';
const LEGACY_SETTINGS_STORAGE_KEY = 'azaanSettings';
const CALCULATION_METHODS = ['MWL', 'ISNA', 'Egypt', 'Makkah', 'Karachi', 'Tehran', 'Jafari'];
const MADHABS = ['Standard', 'Hanafi'];
const HIJRI_ADJUSTMENTS = [-1, 0, 1];
const REMINDER_LEAD_MINUTES = [0, 5, 10, 15, 30, 60];
const TIME_FORMATS = ['12h', '24h'];
const THEMES = ['auto', 'light', 'dark'];
const HIGH_LATITUDE_METHODS = ['', 'AngleBased', 'OneSeventh', 'NightMiddle'];
const TASBIH_TARGET_MAX = 10000;

// The target as a whole number from 1 to TASBIH_TARGET_MAX, or null for anything else.
function parseTasbihTarget(value) {
    const target = typeof value === 'string' && value.trim() ? Number(value) : value;
    return Number.isInteger(target) && target >= 1 && target <= TASBIH_TARGET_MAX ? target : null;
}

const TASBIH_DHIKRS = ['SubhanAllah', 'Alhamdulillah', 'Allahu Akbar'];

function normalizeCustomDhikrs(saved) {
    if (!Array.isArray(saved)) return [];
    const seen = new Set(TASBIH_DHIKRS.map(name => name.toLowerCase()));
    const result = [];
    for (const value of saved.slice(0, 20)) {
        if (typeof value !== 'string') continue;
        const name = value.trim();
        const key = name.toLowerCase();
        if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)
            || ['__proto__', 'constructor', 'prototype'].includes(key) || seen.has(key)) continue;
        seen.add(key);
        result.push(name);
    }
    return result;
}

// Saved per-dhikr Tasbih counts: built-in and validated custom dhikr only.
function normalizeTasbihCounts(saved, customDhikrs = []) {
    const counts = {};
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return counts;
    for (const dhikr of [...TASBIH_DHIKRS, ...customDhikrs]) {
        const count = saved[dhikr];
        if (Number.isInteger(count) && count >= 0) counts[dhikr] = count;
    }
    return counts;
}

function getDefaultSettings() {
    return { location: { lat: 21.4225, lng: 39.8262 }, calcMethod: 'MWL', madhab: 'Standard', hijriAdjustment: 0, highLats: '', notifications: false, timeFormat: '24h', theme: 'auto', tasbihTarget: 33, currentDhikr: 'SubhanAllah', tasbihCounts: {}, customDhikrs: [], hapticsEnabled: true, locationName: 'Makkah, Saudi Arabia', timeZone: 'Asia/Riyadh', savedLocations: [], reminderLeadMinutes: 5, perPrayerMinuteAdjustments: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 }, quietHours: { enabled: false, start: '22:00', end: '06:00' }, reminderPrayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true } };
}

function safeStorageGet(key) { try { return window.localStorage.getItem(key); } catch (error) { return null; } }
function safeStorageSet(key, value) { try { window.localStorage.setItem(key, value); return true; } catch (error) { return false; } }
function safeStorageRemove(key) { try { window.localStorage.removeItem(key); } catch (error) {} }

function normalizeSettings(saved) {
    const defaults = getDefaultSettings();
    const source = saved && typeof saved === 'object' ? saved : {};
    const location = source.location && typeof source.location === 'object' ? source.location : {};
    const lat = Number(location.lat);
    const lng = Number(location.lng);
    const customDhikrs = normalizeCustomDhikrs(source.customDhikrs);
    const dhikrNames = [...TASBIH_DHIKRS, ...customDhikrs];
    return {
        location: { lat: Number.isFinite(lat) && lat >= -90 && lat <= 90 ? lat : defaults.location.lat, lng: Number.isFinite(lng) && lng >= -180 && lng <= 180 ? lng : defaults.location.lng },
        calcMethod: CALCULATION_METHODS.includes(source.calcMethod) ? source.calcMethod : defaults.calcMethod,
        madhab: MADHABS.includes(source.madhab) ? source.madhab : defaults.madhab,
        hijriAdjustment: HIJRI_ADJUSTMENTS.includes(source.hijriAdjustment) ? source.hijriAdjustment : defaults.hijriAdjustment,
        highLats: HIGH_LATITUDE_METHODS.includes(source.highLats) ? source.highLats : defaults.highLats,
        notifications: source.notifications === true,
        timeFormat: TIME_FORMATS.includes(source.timeFormat) ? source.timeFormat : defaults.timeFormat,
        theme: THEMES.includes(source.theme) ? source.theme : defaults.theme,
        tasbihTarget: parseTasbihTarget(source.tasbihTarget) ?? defaults.tasbihTarget,
        currentDhikr: dhikrNames.includes(source.currentDhikr) ? source.currentDhikr : defaults.currentDhikr,
        tasbihCounts: normalizeTasbihCounts(source.tasbihCounts, customDhikrs),
        customDhikrs,
        hapticsEnabled: typeof source.hapticsEnabled === 'boolean' ? source.hapticsEnabled : defaults.hapticsEnabled,
        locationName: typeof source.locationName === 'string' && source.locationName.trim() ? source.locationName : defaults.locationName,
        timeZone: isValidTimeZone(source.timeZone) ? source.timeZone : defaults.timeZone,
        savedLocations: normalizeSavedLocations(source.savedLocations),
        reminderLeadMinutes: REMINDER_LEAD_MINUTES.includes(Number(source.reminderLeadMinutes)) ? Number(source.reminderLeadMinutes) : defaults.reminderLeadMinutes,
        perPrayerMinuteAdjustments: normalizePrayerMinuteAdjustments(source.perPrayerMinuteAdjustments),
        quietHours: normalizeQuietHours(source.quietHours),
        reminderPrayers: {
            fajr: typeof source.reminderPrayers?.fajr === 'boolean' ? source.reminderPrayers.fajr : defaults.reminderPrayers.fajr,
            dhuhr: typeof source.reminderPrayers?.dhuhr === 'boolean' ? source.reminderPrayers.dhuhr : defaults.reminderPrayers.dhuhr,
            asr: typeof source.reminderPrayers?.asr === 'boolean' ? source.reminderPrayers.asr : defaults.reminderPrayers.asr,
            maghrib: typeof source.reminderPrayers?.maghrib === 'boolean' ? source.reminderPrayers.maghrib : defaults.reminderPrayers.maghrib,
            isha: typeof source.reminderPrayers?.isha === 'boolean' ? source.reminderPrayers.isha : defaults.reminderPrayers.isha
        }
    };
}


function normalizeSavedLocation(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
        || Object.keys(value).some(key => !['name', 'location', 'timeZone'].includes(key))) return null;
    const name = typeof value.name === 'string' ? value.name.trim() : '';
    const location = value.location;
    const timeZone = typeof value.timeZone === 'string' ? value.timeZone.trim() : '';
    if (!name || name.length > 80 || !location || typeof location !== 'object' || Array.isArray(location)
        || Object.keys(location).some(key => !['lat', 'lng'].includes(key))
        || !Number.isFinite(location.lat) || location.lat < -90 || location.lat > 90
        || !Number.isFinite(location.lng) || location.lng < -180 || location.lng > 180
        || !isValidTimeZone(timeZone)) return null;
    return {
        name,
        location: { lat: Number(location.lat.toFixed(6)), lng: Number(location.lng.toFixed(6)) },
        timeZone
    };
}

function normalizeSavedLocations(value) {
    if (!Array.isArray(value)) return [];
    const result = [];
    const names = new Set();
    for (const entry of value.slice(0, MAX_SAVED_LOCATIONS)) {
        const normalized = normalizeSavedLocation(entry);
        if (!normalized) continue;
        const key = normalized.name.toLowerCase();
        if (names.has(key)) continue;
        names.add(key);
        result.push(normalized);
    }
    return result;
}

function validateSavedLocationName(value, excludeIndex = -1) {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name) return 'Enter a name for this saved location.';
    if (name.length > 80) return 'Saved location names must be 80 characters or fewer.';
    if (userSettings.savedLocations.some((entry, index) => index !== excludeIndex && entry.name.toLowerCase() === name.toLowerCase())) {
        return 'A saved location already uses that name.';
    }
    return '';
}

function setSavedLocationsMessage(message, error = false) {
    const status = document.getElementById('savedLocationsMessage');
    if (!status) return;
    status.textContent = message;
    status.className = error ? 'mt-2 text-xs text-red-600 dark:text-red-400' : 'mt-2 text-xs text-teal-600 dark:text-teal-400';
}

function renderSavedLocations() {
    const container = document.getElementById('savedLocationsList');
    if (!container) return;
    container.replaceChildren();
    const locations = Array.isArray(userSettings.savedLocations) ? userSettings.savedLocations : [];
    if (!locations.length) {
        const empty = document.createElement('p');
        empty.className = 'text-xs text-gray-500 dark:text-gray-400';
        empty.textContent = 'No saved locations yet.';
        container.appendChild(empty);
        return;
    }

    locations.forEach((entry, index) => {
        const item = document.createElement('div');
        item.className = 'flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-lg border border-gray-200 dark:border-gray-700 p-3';
        const details = document.createElement('div');
        details.className = 'min-w-0';
        const name = document.createElement('p');
        name.className = 'font-medium text-sm text-gray-800 dark:text-gray-100';
        name.textContent = entry.name;
        const coordinates = document.createElement('p');
        coordinates.className = 'text-xs text-gray-500 dark:text-gray-400';
        coordinates.textContent = 'Lat ' + entry.location.lat.toFixed(4) + ', Lng ' + entry.location.lng.toFixed(4) + ' · ' + entry.timeZone;
        details.append(name, coordinates);
        const actions = document.createElement('div');
        actions.className = 'flex flex-wrap gap-2';
        const makeButton = (label, action) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            button.className = 'px-3 py-1 rounded-lg border border-gray-200 dark:border-gray-600 text-xs text-gray-700 dark:text-gray-200';
            button.setAttribute('aria-label', label + ' ' + entry.name);
            button.addEventListener('click', action);
            return button;
        };
        actions.append(
            makeButton('Use', () => activateSavedLocation(index)),
            makeButton('Rename', () => renameSavedLocation(index)),
            makeButton('Remove', () => removeSavedLocation(index))
        );
        item.append(details, actions);
        container.appendChild(item);
    });
}

function saveNamedLocation() {
    const input = document.getElementById('savedLocationName');
    const name = input?.value || '';
    const validationMessage = validateSavedLocationName(name);
    if (validationMessage) {
        setSavedLocationsMessage(validationMessage, true);
        return false;
    }
    if (userSettings.savedLocations.length >= MAX_SAVED_LOCATIONS) {
        setSavedLocationsMessage('You can save up to ' + MAX_SAVED_LOCATIONS + ' locations on this device.', true);
        return false;
    }
    const entry = normalizeSavedLocation({ name, location: userSettings.location, timeZone: userSettings.timeZone });
    if (!entry) {
        setSavedLocationsMessage('The current location or timezone is invalid and cannot be saved.', true);
        return false;
    }
    userSettings.savedLocations.push(entry);
    saveSettings();
    if (input) input.value = '';
    renderSavedLocations();
    setSavedLocationsMessage(entry.name + ' saved on this device.');
    return true;
}

function activateSavedLocation(index) {
    const entry = userSettings.savedLocations[index];
    if (!entry) return false;
    pendingLocationRequest = null;
    userSettings.location = { ...entry.location };
    userSettings.locationName = entry.name;
    userSettings.timeZone = entry.timeZone;
    saveSettings();
    syncSettingsControls();
    updateLocationDisplay();
    refreshLocationDependentFeatures();
    setSavedLocationsMessage(entry.name + ' is now active.');
    return true;
}

function renameSavedLocation(index, requestedName) {
    const entry = userSettings.savedLocations[index];
    if (!entry) return false;
    const proposed = requestedName === undefined ? window.prompt('Rename saved location', entry.name) : requestedName;
    if (proposed === null || proposed === undefined) return false;
    const validationMessage = validateSavedLocationName(proposed, index);
    if (validationMessage) {
        setSavedLocationsMessage(validationMessage, true);
        return false;
    }
    entry.name = proposed.trim();
    saveSettings();
    renderSavedLocations();
    setSavedLocationsMessage('Saved location renamed to ' + entry.name + '.');
    return true;
}

function removeSavedLocation(index, confirmed = false) {
    const entry = userSettings.savedLocations[index];
    if (!entry) return false;
    if (!confirmed && !window.confirm('Remove ' + entry.name + ' from saved locations?')) return false;
    userSettings.savedLocations.splice(index, 1);
    saveSettings();
    renderSavedLocations();
    setSavedLocationsMessage(entry.name + ' removed from saved locations.');
    return true;
}

function refreshLocationDependentFeatures() {
    calculatePrayerTimes();
    if (document.getElementById('currentTime') && document.getElementById('currentDate') && document.getElementById('hijriDate')) {
        updateCurrentTime();
    }
    if (typeof refreshHijriDates === 'function') refreshHijriDates();
    if (typeof phase8RefreshPrayerFeatures === 'function') phase8RefreshPrayerFeatures();
}

function updateSettingsStorageStatus(saved) {
    const status = document.getElementById('settingsStorageStatus');
    if (!status) return;
    if (saved) {
        status.textContent = '';
        status.classList?.add('hidden');
        return;
    }
    const message = 'Preferences could not be saved in this browser. Your changes are active for this session only.';
    if (status.textContent !== message) status.textContent = message;
    status.classList?.remove('hidden');
}

function saveSettings() {
    const saved = safeStorageSet(SETTINGS_STORAGE_KEY, JSON.stringify(userSettings));
    updateSettingsStorageStatus(saved);
    return saved;
}

function loadSettings() {
    const raw = safeStorageGet(SETTINGS_STORAGE_KEY) || safeStorageGet(LEGACY_SETTINGS_STORAGE_KEY);
    let saved = null;
    try { saved = raw ? JSON.parse(raw) : null; } catch (error) { saved = null; }
    Object.assign(userSettings, normalizeSettings(saved));
    prayerTimesCalc.setMethod(userSettings.calcMethod);
    prayerTimesCalc.adjust({ asrMethod: userSettings.madhab === 'Hanafi' ? 2 : 1, highLats: userSettings.highLats || undefined });
}

function updateNotificationStatus(message) {
    const status = document.getElementById('notificationStatus');
    if (!status) return;
    if (message) { status.textContent = message; return; }
    if (!('Notification' in window)) { status.textContent = 'Not supported by this browser.'; return; }
    status.textContent = Notification.permission === 'granted' ? 'Browser permission enabled.' : 'No browser permission granted.';
}

function checkNotificationPermissionState() {
    if (!userSettings.notifications || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') {
        userSettings.notifications = false;
        const toggle = document.getElementById('notifications');
        if (toggle) toggle.checked = false;
        saveSettings();
        updateNotificationStatus();
        if (typeof phase8ScheduleReminders === 'function') phase8ScheduleReminders();
    }
}

document.addEventListener('DOMContentLoaded', initApp);
