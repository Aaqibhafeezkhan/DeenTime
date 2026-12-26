const phase8PrayerOrder = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
const phase8BackupSchema = 'deentime.settings.backup';
let phase8TimetableOffset = 0;
let phase8TimetableSelection = null;
let phase8Ready = false;
let phase8ReminderTimers = [];
let phase8MidnightTimer = null;

function phase8CreateSettingsBackup() {
    return {
        schema: phase8BackupSchema,
        version: 1,
        exportedAt: new Date().toISOString(),
        settings: {
            location: { lat: userSettings.location.lat, lng: userSettings.location.lng },
            locationName: userSettings.locationName,
            timeZone: userSettings.timeZone,
            calcMethod: userSettings.calcMethod,
            madhab: userSettings.madhab,
            hijriAdjustment: userSettings.hijriAdjustment,
            timeFormat: userSettings.timeFormat,
            theme: userSettings.theme,
            tasbihTarget: userSettings.tasbihTarget,
            currentDhikr: userSettings.currentDhikr,
            reminderLeadMinutes: userSettings.reminderLeadMinutes,
            reminderPrayers: { ...userSettings.reminderPrayers }
        }
    };
}

function phase8ValidateSettingsBackup(payload) {
    const topLevel = ['schema', 'version', 'exportedAt', 'settings'];
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)
        || Object.keys(payload).some(key => !topLevel.includes(key))
        || payload.schema !== phase8BackupSchema || payload.version !== 1
        || (payload.exportedAt !== undefined && (typeof payload.exportedAt !== 'string' || Number.isNaN(Date.parse(payload.exportedAt))))
        || !payload.settings || typeof payload.settings !== 'object' || Array.isArray(payload.settings)) {
        throw new Error('This is not a supported DeenTime settings backup.');
    }
    const allowed = ['location', 'locationName', 'timeZone', 'calcMethod', 'madhab', 'hijriAdjustment', 'timeFormat', 'theme', 'tasbihTarget', 'currentDhikr', 'reminderLeadMinutes', 'reminderPrayers'];
    const source = payload.settings;
    if (!Object.keys(source).length || Object.keys(source).some(key => !allowed.includes(key))) throw new Error('The backup contains unsupported settings.');

    const next = {
        ...userSettings,
        location: { ...userSettings.location },
        reminderPrayers: { ...userSettings.reminderPrayers }
    };
    if (Object.hasOwn(source, 'location')) {
        const value = source.location;
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || Object.keys(value).some(key => !['lat', 'lng'].includes(key))
            || !Number.isFinite(value.lat) || value.lat < -90 || value.lat > 90
            || !Number.isFinite(value.lng) || value.lng < -180 || value.lng > 180) {
            throw new Error('The backup contains invalid location coordinates.');
        }
        next.location = { lat: value.lat, lng: value.lng };
        if (!Object.hasOwn(source, 'locationName')) next.locationName = formatCoordinates(next.location);
    }
    if (Object.hasOwn(source, 'locationName')) {
        if (typeof source.locationName !== 'string' || !source.locationName.trim() || source.locationName.length > 120) throw new Error('The backup contains an invalid location name.');
        next.locationName = source.locationName;
    }
    if (Object.hasOwn(source, 'timeZone')) {
        if (!isValidTimeZone(source.timeZone)) throw new Error('The backup contains an invalid IANA timezone.');
        next.timeZone = source.timeZone;
    }
    if (Object.hasOwn(source, 'calcMethod')) {
        if (!CALCULATION_METHODS.includes(source.calcMethod)) throw new Error('The backup contains an unsupported calculation method.');
        next.calcMethod = source.calcMethod;
    }
    if (Object.hasOwn(source, 'madhab')) {
        if (!MADHABS.includes(source.madhab)) throw new Error('The backup contains an unsupported madhab.');
        next.madhab = source.madhab;
    }
    if (Object.hasOwn(source, 'hijriAdjustment')) {
        if (!HIJRI_ADJUSTMENTS.includes(source.hijriAdjustment)) throw new Error('The backup contains an unsupported Hijri date adjustment.');
        next.hijriAdjustment = source.hijriAdjustment;
    }
    if (Object.hasOwn(source, 'timeFormat')) {
        if (!TIME_FORMATS.includes(source.timeFormat)) throw new Error('The backup contains an unsupported time format.');
        next.timeFormat = source.timeFormat;
    }
    if (Object.hasOwn(source, 'theme')) {
        if (!THEMES.includes(source.theme)) throw new Error('The backup contains an unsupported theme.');
        next.theme = source.theme;
    }
    if (Object.hasOwn(source, 'tasbihTarget')) {
        if (typeof source.tasbihTarget !== 'number' || parseTasbihTarget(source.tasbihTarget) === null) throw new Error('The backup contains an unsupported Tasbih target.');
        next.tasbihTarget = source.tasbihTarget;
    }
    if (Object.hasOwn(source, 'currentDhikr')) {
        if (!['SubhanAllah', 'Alhamdulillah', 'Allahu Akbar'].includes(source.currentDhikr)) throw new Error('The backup contains an unsupported dhikr.');
        next.currentDhikr = source.currentDhikr;
    }
    if (Object.hasOwn(source, 'reminderLeadMinutes')) {
        if (![0, 5, 10].includes(source.reminderLeadMinutes)) throw new Error('The backup contains an unsupported reminder lead time.');
        next.reminderLeadMinutes = source.reminderLeadMinutes;
    }
    if (Object.hasOwn(source, 'reminderPrayers')) {
        const value = source.reminderPrayers;
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || Object.keys(value).some(key => !phase8PrayerOrder.includes(key))
            || Object.values(value).some(item => typeof item !== 'boolean')) {
            throw new Error('The backup contains invalid prayer reminder selections.');
        }
        next.reminderPrayers = { ...next.reminderPrayers, ...value };
    }
    return next;
}

function phase8SetBackupStatus(message, error = false) {
    const status = document.getElementById('settingsBackupStatus');
    if (!status) return;
    status.textContent = message;
    status.className = error ? 'mt-2 text-xs text-red-600 dark:text-red-400' : 'mt-2 text-xs text-teal-600 dark:text-teal-400';
}

function phase8RestoreSettingsStorage(previousValue) {
    try {
        if (previousValue === null) window.localStorage.removeItem(SETTINGS_STORAGE_KEY);
        else window.localStorage.setItem(SETTINGS_STORAGE_KEY, previousValue);
        return true;
    } catch (error) {
        return false;
    }
}

function phase8ApplySettingsBackup(settings) {
    const candidate = { ...settings, notifications: userSettings.notifications };
    let previousSettings;
    try {
        previousSettings = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    } catch (error) {
        phase8SetBackupStatus('Settings could not be saved. Your current settings were left unchanged.', true);
        return false;
    }
    if (!safeStorageSet(SETTINGS_STORAGE_KEY, JSON.stringify(candidate))) {
        phase8SetBackupStatus('Settings could not be saved. Your current settings were left unchanged.', true);
        return false;
    }

    const tasbih = { count: tasbihCount, target: candidate.tasbihTarget, dhikr: candidate.currentDhikr };
    if (typeof phase7WriteTasbihState === 'function') {
        let tasbihSaved = false;
        try {
            tasbihSaved = phase7WriteTasbihState(tasbih) !== false;
        } catch (error) {
            tasbihSaved = false;
        }
        if (!tasbihSaved) {
            const restored = phase8RestoreSettingsStorage(previousSettings);
            phase8SetBackupStatus(
                restored
                    ? 'Tasbih state could not be saved. Your previous settings were restored.'
                    : 'Tasbih state could not be saved and previous settings could not be restored. Restore your backup before continuing.',
                true
            );
            return false;
        }
    }

    Object.assign(userSettings, candidate);
    prayerTimesCalc.setMethod(userSettings.calcMethod);
    prayerTimesCalc.adjust({ asrMethod: userSettings.madhab === 'Hanafi' ? 2 : 1 });
    syncSettingsControls();
    initTheme();
    updateLocationDisplay();
    if (typeof phase7ApplyTasbihState === 'function') {
        phase7ApplyTasbihState(tasbih);
    }
    calculatePrayerTimes();
    if (typeof refreshHijriDates === 'function') refreshHijriDates();
    phase8SyncReminderControls();
    phase8SetBackupStatus('Settings backup imported successfully.');
    return true;
}

function phase8ExportSettings() {
    const blob = new Blob([JSON.stringify(phase8CreateSettingsBackup(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    let revoked = false;
    const revoke = () => {
        if (revoked) return;
        revoked = true;
        URL.revokeObjectURL(url);
    };
    let link = null;
    try {
        link = document.createElement('a');
        link.href = url;
        link.download = 'deentime-settings-backup.json';
        document.body.appendChild(link);
        link.click();
    } catch (error) {
        revoke();
        phase8SetBackupStatus('Settings backup could not be downloaded.', true);
        return;
    } finally {
        if (link) link.remove();
    }
    // Keep the URL alive until the browser has taken the download reference.
    setTimeout(revoke, 1000);
    phase8SetBackupStatus('Settings backup downloaded.');
}

async function phase8ImportSettingsFile(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;
    try {
        if (file.size > 1048576) throw new Error('The backup file is larger than 1 MB.');
        const validated = phase8ValidateSettingsBackup(JSON.parse(await file.text()));
        if (!window.confirm('Apply the settings in this backup? Your current settings will be replaced, but browser permission grants and the Tasbih count will not be imported.')) {
            phase8SetBackupStatus('Import cancelled. Your settings were not changed.');
            return;
        }
        phase8ApplySettingsBackup(validated);
    } catch (error) {
        phase8SetBackupStatus(error.message || 'The selected backup could not be imported.', true);
    } finally {
        input.value = '';
    }
}

function phase8NormalizeReminderSettings() {
    if (![0, 5, 10].includes(userSettings.reminderLeadMinutes)) userSettings.reminderLeadMinutes = 5;
    const selected = userSettings.reminderPrayers && typeof userSettings.reminderPrayers === 'object' ? userSettings.reminderPrayers : {};
    userSettings.reminderPrayers = Object.fromEntries(phase8PrayerOrder.map(key => [key, typeof selected[key] === 'boolean' ? selected[key] : true]));
}

function phase8SyncReminderControls() {
    const lead = document.getElementById('reminderLeadTime');
    if (lead) lead.value = String(userSettings.reminderLeadMinutes);
    document.querySelectorAll('[data-reminder-prayer]').forEach(input => {
        input.checked = Boolean(userSettings.reminderPrayers[input.dataset.reminderPrayer]);
    });
}

function phase8ClearReminderTimers() {
    phase8ReminderTimers.forEach(timer => clearTimeout(timer));
    phase8ReminderTimers = [];
}

function phase8ScheduleReminders() {
    phase8ClearReminderTimers();
    if (!userSettings.notifications || !('Notification' in window) || Notification.permission !== 'granted') return;

    const now = new Date();
    const leadMilliseconds = userSettings.reminderLeadMinutes * 60000;
    for (let dayOffset = 0; dayOffset < 3; dayOffset++) {
        const localDay = addDaysInTimeZone(now, dayOffset, userSettings.timeZone);
        const parts = getTimeZoneDateParts(localDay, userSettings.timeZone);
        const times = getPrayerTimesForDate(localDay);
        for (const key of phase8PrayerOrder) {
            if (!userSettings.reminderPrayers[key]) continue;
            const [hour, minute] = parseTime(times[key]);
            const prayerAt = zonedTimeToDate(parts.year, parts.month, parts.day, hour, minute, userSettings.timeZone);
            const delay = prayerAt.getTime() - leadMilliseconds - now.getTime();
            if (delay <= 0 || delay > 2147483647) continue;
            phase8ReminderTimers.push(setTimeout(() => {
                try {
                    if (Date.now() <= prayerAt.getTime() && userSettings.notifications && Notification.permission === 'granted' && userSettings.reminderPrayers[key]) {
                        new Notification(`${prayerNames[key].name} prayer`, {
                            body: leadMilliseconds ? `Your ${prayerNames[key].name} prayer time is approaching.` : `It is time for ${prayerNames[key].name} prayer.`,
                            tag: `deentime-${key}-${parts.year}-${parts.month}-${parts.day}`
                        });
                    }
                } catch (error) {
                    updateNotificationStatus('A prayer reminder could not be displayed. Check your browser notification settings.');
                }
                phase8ScheduleReminders();
            }, delay));
        }
    }
}

function phase8ScheduleMidnightRefresh() {
    if (phase8MidnightTimer) clearTimeout(phase8MidnightTimer);
    const tomorrow = addDaysInTimeZone(new Date(), 1, userSettings.timeZone);
    const parts = getTimeZoneDateParts(tomorrow, userSettings.timeZone);
    const midnight = zonedTimeToDate(parts.year, parts.month, parts.day, 0, 0, userSettings.timeZone);
    phase8MidnightTimer = setTimeout(phase8RefreshPrayerFeatures, Math.max(1000, midnight.getTime() - Date.now() + 1000));
}

function phase8DaysInMonth(year, monthIndex) {
    return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function phase8GetTimetableAnchor() {
    if (phase8TimetableSelection) {
        return new Date(Date.UTC(phase8TimetableSelection.year, phase8TimetableSelection.month, 1, 12));
    }
    const nowParts = getTimeZoneDateParts(new Date(), userSettings.timeZone);
    return new Date(Date.UTC(nowParts.year, nowParts.month - 1 + phase8TimetableOffset, 1, 12));
}

function phase8SelectTimetableMonth(year, monthIndex) {
    if (!Number.isInteger(year) || year < 1000 || year > 9999
        || !Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) return false;
    phase8TimetableSelection = { year, month: monthIndex };
    const input = document.getElementById('prayerTimetableMonth');
    if (input) input.value = String(year).padStart(4, '0') + '-' + String(monthIndex + 1).padStart(2, '0');
    phase8RenderTimetable();
    return true;
}

function phase8ShiftTimetableMonth(offset) {
    if (!Number.isInteger(offset)) return false;
    const current = phase8GetTimetableAnchor();
    const next = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + offset, 1, 12));
    return phase8SelectTimetableMonth(next.getUTCFullYear(), next.getUTCMonth());
}

function phase8GetTimetableRows(year, monthIndex) {
    const rows = [];
    for (let day = 1; day <= phase8DaysInMonth(year, monthIndex); day++) {
        const localNoon = zonedTimeToDate(year, monthIndex + 1, day, 12, 0, userSettings.timeZone);
        const times = getPrayerTimesForDate(localNoon);
        rows.push({
            date: new Intl.DateTimeFormat('en-US', {
                timeZone: userSettings.timeZone,
                weekday: 'short',
                month: 'short',
                day: 'numeric'
            }).format(localNoon),
            times
        });
    }
    return rows;
}

function phase8CsvCell(value) {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function phase8BuildTimetableCsv(year, monthIndex) {
    const rows = phase8GetTimetableRows(year, monthIndex);
    const header = ['Date', 'Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
    const lines = [header].concat(rows.map(row => [
        row.date,
        ...phase8PrayerOrder.map(key => row.times[key])
    ]));
    return lines.map(line => line.map(phase8CsvCell).join(',')).join('\r\n') + '\r\n';
}

function phase8SetTimetableStatus(message, error = false) {
    const status = document.getElementById('prayerTimetableActionStatus');
    if (!status) return;
    status.textContent = message;
    status.className = error
        ? 'mt-2 text-xs text-red-600 dark:text-red-400'
        : 'mt-2 text-xs text-teal-600 dark:text-teal-400';
}

function phase8ExportTimetableCsv() {
    const anchor = phase8GetTimetableAnchor();
    const year = anchor.getUTCFullYear();
    const monthIndex = anchor.getUTCMonth();
    const month = String(monthIndex + 1).padStart(2, '0');
    let url = '';
    let link = null;
    try {
        const blob = new Blob([phase8BuildTimetableCsv(year, monthIndex)], { type: 'text/csv;charset=utf-8' });
        url = URL.createObjectURL(blob);
        link = document.createElement('a');
        link.href = url;
        link.download = 'deentime-prayer-times-' + year + '-' + month + '.csv';
        document.body.appendChild(link);
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        phase8SetTimetableStatus('Monthly prayer timetable exported.');
    } catch (error) {
        if (url) URL.revokeObjectURL(url);
        phase8SetTimetableStatus('The monthly timetable could not be exported.', true);
    } finally {
        if (link) link.remove();
    }
}

function phase8SendTestNotification() {
    const status = document.getElementById('notificationStatus');
    const setStatus = message => {
        if (status) status.textContent = message;
    };
    if (!('Notification' in window)) {
        setStatus('This browser does not support notifications.');
        return Promise.resolve(false);
    }
    return (async () => {
        try {
            let permission = Notification.permission;
            if (permission === 'default') permission = await Notification.requestPermission();
            if (permission !== 'granted') {
                setStatus(permission === 'denied'
                    ? 'Notifications are blocked. Allow them in your browser site settings to receive a test notification.'
                    : 'Notification permission was not granted.');
                return false;
            }
            new Notification('DeenTime test notification', {
                body: 'Notifications are working in this browser.'
            });
            setStatus('Test notification sent. Prayer reminder settings were not changed.');
            return true;
        } catch (error) {
            setStatus('The test notification could not be displayed. Check your browser notification settings.');
            return false;
        }
    })();
}

function phase8RenderTimetable() {
    const heading = document.getElementById('prayerTimetableHeading');
    const location = document.getElementById('prayerTimetableLocation');
    const container = document.getElementById('prayerTimetableTable');
    if (!heading || !container) return;

    const anchor = phase8GetTimetableAnchor();
    const year = anchor.getUTCFullYear();
    const month = anchor.getUTCMonth();
    const monthInput = document.getElementById('prayerTimetableMonth');
    if (monthInput) monthInput.value = String(year).padStart(4, '0') + '-' + String(month + 1).padStart(2, '0');
    heading.textContent = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(anchor) + ' ' + year + ' prayer timetable';
    if (location) location.textContent = (userSettings.locationName || formatCoordinates(userSettings.location))
        + ' · ' + userSettings.timeZone + ' · ' + userSettings.calcMethod + ' · ' + userSettings.madhab;

    container.innerHTML = '';
    const table = document.createElement('table');
    table.className = 'min-w-full text-sm text-left';
    const caption = document.createElement('caption');
    caption.className = 'sr-only';
    caption.textContent = heading.textContent;
    table.appendChild(caption);
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    for (const label of ['Date', 'Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']) {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.className = 'px-3 py-2 font-semibold whitespace-nowrap';
        cell.textContent = label;
        headerRow.appendChild(cell);
    }
    thead.appendChild(headerRow);
    const tbody = document.createElement('tbody');
    for (const item of phase8GetTimetableRows(year, month)) {
        const row = document.createElement('tr');
        row.className = 'border-t border-gray-100 dark:border-gray-700';
        const dateCell = document.createElement('th');
        dateCell.scope = 'row';
        dateCell.className = 'px-3 py-2 whitespace-nowrap font-medium';
        dateCell.textContent = item.date;
        row.appendChild(dateCell);
        for (const key of phase8PrayerOrder) {
            const cell = document.createElement('td');
            cell.className = 'px-3 py-2 whitespace-nowrap';
            cell.textContent = item.times[key];
            row.appendChild(cell);
        }
        tbody.appendChild(row);
    }
    table.append(thead, tbody);
    container.appendChild(table);
}
function phase8GetFastingSchedule(now = new Date()) {
    const todayParts = getTimeZoneDateParts(now, userSettings.timeZone);
    const today = zonedTimeToDate(todayParts.year, todayParts.month, todayParts.day, 12, 0, userSettings.timeZone);
    const todayTimes = getPrayerTimesForDate(today);
    const [maghribHour, maghribMinute] = parseTime(todayTimes.maghrib);
    const maghribAt = zonedTimeToDate(todayParts.year, todayParts.month, todayParts.day, maghribHour, maghribMinute, userSettings.timeZone);
    const fastingDate = now.getTime() >= maghribAt.getTime() ? addDaysInTimeZone(today, 1, userSettings.timeZone) : today;
    const parts = getTimeZoneDateParts(fastingDate, userSettings.timeZone);
    const times = getPrayerTimesForDate(fastingDate);
    const [fajrHour, fajrMinute] = parseTime(times.fajr);
    const [iftarHour, iftarMinute] = parseTime(times.maghrib);
    return {
        date: fastingDate,
        dateParts: parts,
        fajrAt: zonedTimeToDate(parts.year, parts.month, parts.day, fajrHour, fajrMinute, userSettings.timeZone),
        maghribAt: zonedTimeToDate(parts.year, parts.month, parts.day, iftarHour, iftarMinute, userSettings.timeZone),
        fajr: times.fajr,
        maghrib: times.maghrib
    };
}

function phase8RenderFastingSummary() {
    const schedule = phase8GetFastingSchedule();
    const date = document.getElementById('fastingSummaryDate');
    const suhoor = document.getElementById('fastingSuhoorTime');
    const iftar = document.getElementById('fastingIftarTime');
    const context = document.getElementById('fastingSummaryContext');
    if (date) date.textContent = new Intl.DateTimeFormat('en-US', { timeZone: userSettings.timeZone, dateStyle: 'full' }).format(schedule.date);
    if (suhoor) suhoor.textContent = schedule.fajr;
    if (iftar) iftar.textContent = schedule.maghrib;
    if (context) context.textContent = `Times are calculated for ${userSettings.locationName || formatCoordinates(userSettings.location)} using ${userSettings.calcMethod}, ${userSettings.madhab}, and ${userSettings.timeZone}. DeenTime does not determine whether a date is Ramadan.`;
}

function phase8RefreshPrayerFeatures() {
    if (!phase8Ready) return;
    phase8RenderTimetable();
    phase8RenderFastingSummary();
    phase8ScheduleReminders();
    phase8ScheduleMidnightRefresh();
}

function phase8Init() {
    phase8NormalizeReminderSettings();
    phase8SyncReminderControls();
    document.getElementById('reminderLeadTime')?.addEventListener('change', event => {
        userSettings.reminderLeadMinutes = Number(event.target.value);
        saveSettings();
        phase8ScheduleReminders();
    });
    document.querySelectorAll('[data-reminder-prayer]').forEach(input => {
        input.addEventListener('change', () => {
            userSettings.reminderPrayers[input.dataset.reminderPrayer] = input.checked;
            saveSettings();
            phase8ScheduleReminders();
        });
    });
    document.getElementById('previousPrayerMonth')?.addEventListener('click', () => phase8ShiftTimetableMonth(-1));
    document.getElementById('nextPrayerMonth')?.addEventListener('click', () => phase8ShiftTimetableMonth(1));
    document.getElementById('prayerTimetableMonth')?.addEventListener('change', event => {
        const match = /^(\d{4})-(\d{2})$/.exec(event.target.value);
        if (match) phase8SelectTimetableMonth(Number(match[1]), Number(match[2]) - 1);
        else phase8RenderTimetable();
    });
    document.getElementById('exportPrayerTimetableCsv')?.addEventListener('click', phase8ExportTimetableCsv);
    document.getElementById('printPrayerTimetable')?.addEventListener('click', () => window.print());
    document.getElementById('sendTestNotification')?.addEventListener('click', phase8SendTestNotification);
    document.getElementById('exportSettingsButton')?.addEventListener('click', phase8ExportSettings);
    document.getElementById('importSettingsFile')?.addEventListener('change', phase8ImportSettingsFile);
    phase8Ready = true;
    phase8RefreshPrayerFeatures();
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) phase8RefreshPrayerFeatures();
    });
    window.addEventListener('pagehide', () => {
        phase8ClearReminderTimers();
        if (phase8MidnightTimer) clearTimeout(phase8MidnightTimer);
    }, { once: true });
}

const phase8OriginalCalculatePrayerTimes = calculatePrayerTimes;
calculatePrayerTimes = function() {
    phase8OriginalCalculatePrayerTimes();
    phase8RefreshPrayerFeatures();
};

document.addEventListener('DOMContentLoaded', phase8Init);
