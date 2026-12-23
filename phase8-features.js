const phase8PrayerOrder = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
const phase8BackupSchema = 'deentime.settings.backup';
let phase8TimetableOffset = 0;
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
    const allowed = ['location', 'locationName', 'timeZone', 'calcMethod', 'madhab', 'timeFormat', 'theme', 'tasbihTarget', 'currentDhikr', 'reminderLeadMinutes', 'reminderPrayers'];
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
    if (Object.hasOwn(source, 'timeFormat')) {
        if (!TIME_FORMATS.includes(source.timeFormat)) throw new Error('The backup contains an unsupported time format.');
        next.timeFormat = source.timeFormat;
    }
    if (Object.hasOwn(source, 'theme')) {
        if (!THEMES.includes(source.theme)) throw new Error('The backup contains an unsupported theme.');
        next.theme = source.theme;
    }
    if (Object.hasOwn(source, 'tasbihTarget')) {
        if (![33, 99, 100].includes(source.tasbihTarget)) throw new Error('The backup contains an unsupported Tasbih target.');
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

function phase8ApplySettingsBackup(settings) {
    const candidate = { ...settings, notifications: userSettings.notifications };
    if (!safeStorageSet(SETTINGS_STORAGE_KEY, JSON.stringify(candidate))) {
        phase8SetBackupStatus('Settings could not be saved. Your current settings were left unchanged.', true);
        return false;
    }
    Object.assign(userSettings, candidate);
    prayerTimesCalc.setMethod(userSettings.calcMethod);
    prayerTimesCalc.adjust({ asrMethod: userSettings.madhab === 'Hanafi' ? 2 : 1 });
    syncSettingsControls();
    initTheme();
    updateLocationDisplay();
    if (typeof phase7ApplyTasbihState === 'function') {
        phase7ApplyTasbihState({ count: tasbihCount, target: userSettings.tasbihTarget, dhikr: userSettings.currentDhikr });
    }
    calculatePrayerTimes();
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

function phase8RenderTimetable() {
    const heading = document.getElementById('prayerTimetableHeading');
    const location = document.getElementById('prayerTimetableLocation');
    const container = document.getElementById('prayerTimetableTable');
    if (!heading || !container) return;

    const nowParts = getTimeZoneDateParts(new Date(), userSettings.timeZone);
    const anchor = new Date(Date.UTC(nowParts.year, nowParts.month - 1 + phase8TimetableOffset, 1, 12));
    const year = anchor.getUTCFullYear();
    const month = anchor.getUTCMonth();
    heading.textContent = `${new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(anchor)} ${year} prayer timetable`;
    if (location) location.textContent = `${userSettings.locationName || formatCoordinates(userSettings.location)} · ${userSettings.timeZone} · ${userSettings.calcMethod} · ${userSettings.madhab}`;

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
    for (let day = 1; day <= phase8DaysInMonth(year, month); day++) {
        const localNoon = zonedTimeToDate(year, month + 1, day, 12, 0, userSettings.timeZone);
        const times = getPrayerTimesForDate(localNoon);
        const row = document.createElement('tr');
        row.className = 'border-t border-gray-100 dark:border-gray-700';
        const dateCell = document.createElement('th');
        dateCell.scope = 'row';
        dateCell.className = 'px-3 py-2 whitespace-nowrap font-medium';
        dateCell.textContent = new Intl.DateTimeFormat('en-US', { timeZone: userSettings.timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(localNoon);
        row.appendChild(dateCell);
        for (const key of phase8PrayerOrder) {
            const cell = document.createElement('td');
            cell.className = 'px-3 py-2 whitespace-nowrap';
            cell.textContent = times[key];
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
    document.getElementById('previousPrayerMonth')?.addEventListener('click', () => {
        phase8TimetableOffset -= 1;
        phase8RenderTimetable();
    });
    document.getElementById('nextPrayerMonth')?.addEventListener('click', () => {
        phase8TimetableOffset += 1;
        phase8RenderTimetable();
    });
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
