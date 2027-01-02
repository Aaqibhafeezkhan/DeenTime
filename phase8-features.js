const phase8PrayerOrder = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
const phase8BackupSchema = 'deentime.settings.backup';
let phase8TimetableOffset = 0;
let phase8TimetableSelection = null;
let phase8Ready = false;
let phase8ReminderTimers = [];
let phase8MidnightTimer = null;

const phase8BackupGroups = {
    locationCalculation: ['location', 'locationName', 'timeZone', 'savedLocations', 'calcMethod', 'madhab', 'highLats', 'perPrayerMinuteAdjustments'],
    appearance: ['timeFormat', 'theme', 'hijriAdjustment'],
    tasbih: ['tasbihTarget', 'currentDhikr', 'tasbihCounts', 'customDhikrs', 'hapticsEnabled'],
    reminders: ['reminderLeadMinutes', 'reminderPrayers', 'quietHours']
};

function phase8SelectedBackupCategories() {
    const allControls = typeof document.querySelectorAll === 'function'
        ? [...document.querySelectorAll('[data-backup-category]')]
        : [];
    if (!allControls.length) return Object.keys(phase8BackupGroups);
    const selected = allControls.filter(input => input.checked).map(input => input.value);
    return [...new Set(selected.filter(key => Object.hasOwn(phase8BackupGroups, key)))];
}

function phase8CreateSettingsBackup(categories = phase8SelectedBackupCategories()) {
    const selected = [...new Set(categories)].filter(key => Object.hasOwn(phase8BackupGroups, key));
    if (!selected.length) throw new Error('Select at least one settings category to export.');
    const settings = {};
    for (const category of selected) {
        for (const key of phase8BackupGroups[category]) {
            settings[key] = key === 'location' ? { ...userSettings.location }
                : key === 'reminderPrayers' ? { ...userSettings.reminderPrayers }
                : key === 'perPrayerMinuteAdjustments' ? (typeof normalizePrayerMinuteAdjustments === 'function' ? normalizePrayerMinuteAdjustments(userSettings.perPrayerMinuteAdjustments) : { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 })
                : key === 'quietHours' ? (typeof normalizeQuietHours === 'function' ? normalizeQuietHours(userSettings.quietHours) : { enabled: false, start: '22:00', end: '06:00' })
                : key === 'tasbihCounts' ? { ...(userSettings.tasbihCounts && typeof userSettings.tasbihCounts === 'object' && !Array.isArray(userSettings.tasbihCounts) ? userSettings.tasbihCounts : {}) }
                : key === 'savedLocations' ? (Array.isArray(userSettings.savedLocations) ? userSettings.savedLocations.map(entry => ({ name: entry.name, location: { ...entry.location }, timeZone: entry.timeZone })) : [])
                : key === 'customDhikrs' ? (Array.isArray(userSettings.customDhikrs) ? [...userSettings.customDhikrs] : [])
                : userSettings[key];
        }
    }
    return {
        schema: phase8BackupSchema,
        version: 1,
        exportedAt: new Date().toISOString(),
        categories: selected,
        settings
    };
}

// Give backup errors a stable code so callers can tell malformed files, wrong
// schemas and unsupported versions apart by more than the message text.
function phase8BackupError(code, message) {
    const error = new Error(message);
    error.code = `backup_${code}`;
    return error;
}

function phase8ValidateSavedLocations(value) {
    if (!Array.isArray(value) || value.length > 20) {
        throw new Error('The backup contains an invalid saved-location list.');
    }
    const names = new Set();
    return value.map(entry => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)
            || Object.keys(entry).some(key => !['name', 'location', 'timeZone'].includes(key))) {
            throw new Error('The backup contains an invalid saved location.');
        }
        const name = typeof entry.name === 'string' ? entry.name.trim() : '';
        const location = entry.location;
        const timeZone = typeof entry.timeZone === 'string' ? entry.timeZone.trim() : '';
        if (!name || name.length > 80 || !location || typeof location !== 'object' || Array.isArray(location)
            || Object.keys(location).some(key => !['lat', 'lng'].includes(key))
            || !Number.isFinite(location.lat) || location.lat < -90 || location.lat > 90
            || !Number.isFinite(location.lng) || location.lng < -180 || location.lng > 180
            || !isValidTimeZone(timeZone)) {
            throw new Error('The backup contains an invalid saved location.');
        }
        const key = name.toLowerCase();
        if (names.has(key)) throw new Error('The backup contains duplicate saved-location names.');
        names.add(key);
        return { name, location: { lat: Number(location.lat.toFixed(6)), lng: Number(location.lng.toFixed(6)) }, timeZone };
    });
}

function phase8ValidateCustomDhikrs(value) {
    if (!Array.isArray(value) || value.length > 20) throw new Error('The backup contains an invalid custom dhikr list.');
    const names = new Set(['SubhanAllah', 'Alhamdulillah', 'Allahu Akbar'].map(name => name.toLowerCase()));
    return value.map(entry => {
        if (typeof entry !== 'string') throw new Error('The backup contains an invalid custom dhikr name.');
        const name = entry.trim();
        const key = name.toLowerCase();
        if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)
            || ['__proto__', 'constructor', 'prototype'].includes(key) || names.has(key)) {
            throw new Error('The backup contains an invalid or duplicate custom dhikr name.');
        }
        names.add(key);
        return name;
    });
}

function phase8ValidateSettingsBackup(payload) {
    const topLevel = ['schema', 'version', 'exportedAt', 'categories', 'settings'];
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw phase8BackupError('malformed', 'The backup file is malformed or incomplete.');
    }
    if (payload.schema !== phase8BackupSchema) {
        throw phase8BackupError('schema', 'This file is not a DeenTime settings backup.');
    }
    if (payload.version === undefined) {
        throw phase8BackupError('malformed', 'The backup file is malformed or incomplete.');
    }
    if (payload.version !== 1) {
        throw phase8BackupError('version', `This backup uses version ${String(payload.version)}, but this DeenTime version only supports backup version 1.`);
    }
    if (Object.keys(payload).some(key => !topLevel.includes(key))
        || (payload.exportedAt !== undefined && (typeof payload.exportedAt !== 'string' || Number.isNaN(Date.parse(payload.exportedAt))))
        || !payload.settings || typeof payload.settings !== 'object' || Array.isArray(payload.settings)) {
        throw phase8BackupError('malformed', 'The backup file is malformed or incomplete.');
    }
    const allowed = Object.values(phase8BackupGroups).flat();
    const source = payload.settings;
    const categories = payload.categories === undefined ? Object.keys(phase8BackupGroups) : payload.categories;
    if (!Array.isArray(categories) || !categories.length
        || new Set(categories).size !== categories.length
        || categories.some(key => !Object.hasOwn(phase8BackupGroups, key))) {
        throw phase8BackupError('schema', 'The backup contains unsupported settings categories.');
    }
    const categoryAllowed = new Set(categories.flatMap(key => phase8BackupGroups[key]));
    if (!Object.keys(source).length
        || Object.keys(source).some(key => !allowed.includes(key) || !categoryAllowed.has(key))) {
        throw phase8BackupError('schema', 'The backup contains unsupported settings.');
    }

    const next = {
        ...userSettings,
        location: { ...userSettings.location },
        savedLocations: Array.isArray(userSettings.savedLocations) ? userSettings.savedLocations.map(entry => ({ name: entry.name, location: { ...entry.location }, timeZone: entry.timeZone })) : [],
        customDhikrs: Array.isArray(userSettings.customDhikrs) ? [...userSettings.customDhikrs] : [],
        reminderPrayers: { ...userSettings.reminderPrayers }
    };
    if (Object.hasOwn(source, 'savedLocations')) {
        next.savedLocations = phase8ValidateSavedLocations(source.savedLocations);
    }
    if (Object.hasOwn(source, 'customDhikrs')) {
        next.customDhikrs = phase8ValidateCustomDhikrs(source.customDhikrs);
    }
    const availableDhikrs = ['SubhanAllah', 'Alhamdulillah', 'Allahu Akbar', ...next.customDhikrs];
    if (!availableDhikrs.includes(next.currentDhikr)) next.currentDhikr = 'SubhanAllah';
    const priorCounts = next.tasbihCounts && typeof next.tasbihCounts === 'object' && !Array.isArray(next.tasbihCounts) ? next.tasbihCounts : {};
    next.tasbihCounts = Object.fromEntries(Object.entries(priorCounts).filter(([name, count]) => availableDhikrs.includes(name) && Number.isInteger(count) && count >= 0));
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
    if (Object.hasOwn(source, 'highLats')) {
        if (!HIGH_LATITUDE_METHODS.includes(source.highLats)) throw new Error('The backup contains an unsupported high-latitude adjustment method.');
        next.highLats = source.highLats;
    }
    if (Object.hasOwn(source, 'timeFormat')) {
        if (!TIME_FORMATS.includes(source.timeFormat)) throw new Error('The backup contains an unsupported time format.');
        next.timeFormat = source.timeFormat;
    }
    if (Object.hasOwn(source, 'theme')) {
        if (!THEMES.includes(source.theme)) throw new Error('The backup contains an unsupported theme.');
        next.theme = source.theme;
    }
    if (Object.hasOwn(source, 'hapticsEnabled')) {
        if (typeof source.hapticsEnabled !== 'boolean') throw new Error('The backup contains an invalid Tasbih haptics setting.');
        next.hapticsEnabled = source.hapticsEnabled;
    }
    if (Object.hasOwn(source, 'tasbihTarget')) {
        if (typeof source.tasbihTarget !== 'number' || parseTasbihTarget(source.tasbihTarget) === null) throw new Error('The backup contains an unsupported Tasbih target.');
        next.tasbihTarget = source.tasbihTarget;
    }
    if (Object.hasOwn(source, 'currentDhikr')) {
        if (!availableDhikrs.includes(source.currentDhikr)) throw new Error('The backup contains an unsupported dhikr.');
        next.currentDhikr = source.currentDhikr;
    }
    if (Object.hasOwn(source, 'tasbihCounts')) {
        const value = source.tasbihCounts;
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || Object.keys(value).some(key => !availableDhikrs.includes(key))
            || Object.values(value).some(count => !Number.isInteger(count) || count < 0)) {
            throw new Error('The backup contains invalid Tasbih counts.');
        }
        next.tasbihCounts = { ...value };
    }
    if (Object.hasOwn(source, 'perPrayerMinuteAdjustments')) {
        const value = source.perPrayerMinuteAdjustments;
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || Object.keys(value).some(key => !['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'].includes(key))
            || Object.values(value).some(minutes => !Number.isInteger(minutes) || minutes < -30 || minutes > 30)) {
            throw new Error('The backup contains invalid per-prayer minute adjustments.');
        }
        next.perPrayerMinuteAdjustments = typeof normalizePrayerMinuteAdjustments === 'function'
            ? normalizePrayerMinuteAdjustments(value) : { ...value };
    }
    if (Object.hasOwn(source, 'quietHours')) {
        const value = source.quietHours;
        if (!value || typeof value !== 'object' || Array.isArray(value)
            || Object.keys(value).some(key => !['enabled', 'start', 'end'].includes(key))
            || typeof value.enabled !== 'boolean'
            || typeof value.start !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.start)
            || typeof value.end !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.end)) {
            throw new Error('The backup contains invalid quiet-hours settings.');
        }
        next.quietHours = { ...value };
    }
    if (Object.hasOwn(source, 'reminderLeadMinutes')) {
        if (!REMINDER_LEAD_MINUTES.includes(source.reminderLeadMinutes)) throw new Error('The backup contains an unsupported reminder lead time.');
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

    let counts;
    if (candidate.tasbihCounts && typeof candidate.tasbihCounts === 'object' && !Array.isArray(candidate.tasbihCounts)) {
        counts = { ...candidate.tasbihCounts };
    } else if (userSettings.tasbihCounts && typeof userSettings.tasbihCounts === 'object' && !Array.isArray(userSettings.tasbihCounts)) {
        counts = { ...userSettings.tasbihCounts };
    } else {
        // Backups from before per-dhikr counts kept one transient count; leave it on its dhikr.
        const legacyDhikr = typeof userSettings.currentDhikr === 'string' && userSettings.currentDhikr.trim() ? userSettings.currentDhikr : 'SubhanAllah';
        const legacyCount = Number.isInteger(Number(tasbihCount)) && Number(tasbihCount) >= 0 ? Number(tasbihCount) : 0;
        counts = { [legacyDhikr]: legacyCount };
    }
    const restoredDhikr = candidate.currentDhikr || 'SubhanAllah';
    const tasbih = { count: Object.hasOwn(counts, restoredDhikr) ? counts[restoredDhikr] : 0, target: candidate.tasbihTarget, dhikr: restoredDhikr, counts };
    candidate.tasbihCounts = counts;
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
    prayerTimesCalc.adjust({ asrMethod: userSettings.madhab === 'Hanafi' ? 2 : 1, highLats: userSettings.highLats || undefined });
    syncSettingsControls();
    initTheme();
    updateLocationDisplay();
    if (typeof phase7ApplyTasbihState === 'function') {
        phase7ApplyTasbihState(tasbih);
    }
    calculatePrayerTimes();
    if (typeof refreshHijriDates === 'function') refreshHijriDates();
    if (typeof phase8RefreshPrayerFeatures === 'function') phase8RefreshPrayerFeatures();
    phase8SyncReminderControls();
    phase8SetBackupStatus('Settings backup imported successfully.');
    return true;
}

function phase8ExportSettings() {
    let backup;
    try {
        backup = phase8CreateSettingsBackup();
    } catch (error) {
        phase8SetBackupStatus(error.message || 'Select one or more categories to export.', true);
        return;
    }
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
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

function phase8SelectedRestoreCategories() {
    const allControls = typeof document.querySelectorAll === 'function'
        ? [...document.querySelectorAll('[data-restore-category]')]
        : [];
    if (!allControls.length) return Object.keys(phase8BackupGroups);
    const selected = allControls.filter(input => input.checked).map(input => input.value);
    return [...new Set(selected.filter(key => Object.hasOwn(phase8BackupGroups, key)))];
}

const phase8CategoryLabels = {
    locationCalculation: 'Location & calculation',
    appearance: 'Appearance',
    tasbih: 'Tasbih',
    reminders: 'Reminders'
};

// The preview highlights changes to these settings because they can move the prayer times.
const phase8HighlightedFields = ['location', 'locationName', 'timeZone', 'calcMethod', 'madhab', 'highLats', 'perPrayerMinuteAdjustments'];

// Label and readable value for each setting in the restore preview.
const phase8PreviewFields = {
    location: ['Coordinates', value => formatCoordinates(value)],
    locationName: ['Location name', value => value],
    timeZone: ['Timezone', value => value],
    savedLocations: ['Saved locations', value => `${value.length} saved`],
    calcMethod: ['Calculation method', value => phase8OptionLabel('calcMethod', value)],
    madhab: ['Madhab', value => phase8OptionLabel('madhab', value)],
    highLats: ['High-latitude adjustment', value => phase8OptionLabel('highLatitudeAdjustment', value) || 'None'],
    perPrayerMinuteAdjustments: ['Minute adjustments', value => phase8PrayerOrder
        .filter(key => value[key])
        .map(key => `${prayerNames[key].name} ${value[key] > 0 ? '+' : ''}${value[key]}`)
        .join(', ') || 'None'],
    timeFormat: ['Time format', value => value],
    theme: ['Theme', value => value],
    hijriAdjustment: ['Hijri date adjustment', value => phase8OptionLabel('hijriAdjustment', value)],
    tasbihTarget: ['Tasbih target', value => String(value)],
    currentDhikr: ['Selected dhikr', value => value],
    tasbihCounts: ['Tasbih counts', value => `${Object.values(value).reduce((sum, count) => sum + count, 0)} in total`],
    customDhikrs: ['Custom dhikr', value => `${value.length} saved`],
    hapticsEnabled: ['Tasbih haptics', value => value ? 'On' : 'Off'],
    reminderLeadMinutes: ['Reminder lead time', value => phase8OptionLabel('reminderLeadTime', value)],
    reminderPrayers: ['Prayer reminders', value => phase8PrayerOrder
        .filter(key => value[key])
        .map(key => prayerNames[key].name)
        .join(', ') || 'None'],
    quietHours: ['Quiet hours', value => value.enabled ? `${value.start} to ${value.end}` : 'Off']
};

function phase8OptionLabel(id, value) {
    const option = [...(document.getElementById(id)?.options || [])].find(item => item.value === String(value));
    return option ? option.textContent.trim() : String(value);
}

// A dhikr without a count is the same as a count of 0, and key order does not matter.
function phase8ComparableSetting(key, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value);
    return JSON.stringify(Object.entries(value)
        .filter(([, item]) => key !== 'tasbihCounts' || item !== 0)
        .sort(([a], [b]) => (a < b ? -1 : 1)));
}

function phase8DescribeChange(key, before, after) {
    const [label, format] = phase8PreviewFields[key];
    // Names come from the file, so keep each one on a single line.
    const [from, to] = [before, after].map(value => format(value).replace(/\s+/gu, ' ').trim());
    // Isolate each value so two Arabic names do not swap places around the arrow.
    return `${label}: \u2068${from}\u2069 \u2192 \u2068${to}\u2069${from === to ? ' (details differ)' : ''}`;
}

// Read-only: compares the current settings with the validated ones and returns the text to show.
function phase8BuildRestorePreview(payload, selectedCategories, next) {
    const current = phase8CreateSettingsBackup(Object.keys(phase8BackupGroups)).settings;
    const highlightedChanges = [];
    const otherChanges = [];
    const categories = Object.entries(phase8BackupGroups).map(([category, keys]) => {
        const label = phase8CategoryLabels[category];
        const count = keys.filter(key => Object.hasOwn(payload.settings, key)).length;
        if (!count) return `${label}: not in this backup`;
        const inBackup = `${label}: ${count} ${count === 1 ? 'setting' : 'settings'} in backup`;
        if (!selectedCategories.includes(category)) return `${inBackup}, not selected`;
        const changed = keys.filter(key => phase8ComparableSetting(key, current[key]) !== phase8ComparableSetting(key, next[key]));
        for (const key of changed) {
            (phase8HighlightedFields.includes(key) ? highlightedChanges : otherChanges)
                .push(phase8DescribeChange(key, current[key], next[key]));
        }
        return `${inBackup}, ${changed.length} will change`;
    });
    const exported = payload.exportedAt === undefined
        ? 'export date not recorded'
        : `exported ${new Intl.DateTimeFormat('en-US', {
            timeZone: userSettings.timeZone, year: 'numeric', month: 'short', day: 'numeric',
            hour: '2-digit', minute: '2-digit', hourCycle: userSettings.timeFormat === '24h' ? 'h23' : 'h12', timeZoneName: 'short'
        }).format(new Date(payload.exportedAt))}`;
    return { summary: `Backup version ${payload.version}, ${exported}.`, categories, highlightedChanges, otherChanges };
}

// Resolves to true only when the user chooses to restore. Nothing is written here.
function phase8ConfirmRestore(preview) {
    const { summary, categories, highlightedChanges, otherChanges } = preview;
    const dialog = document.getElementById('restorePreviewDialog');
    if (typeof dialog?.showModal !== 'function') {
        return window.confirm([
            'Restore the settings in this backup?',
            summary,
            categories.join('\n'),
            highlightedChanges.length ? `LOCATION, TIMEZONE AND CALCULATION CHANGES\n${highlightedChanges.join('\n')}` : '',
            otherChanges.length ? `Other changes\n${otherChanges.join('\n')}` : '',
            highlightedChanges.length || otherChanges.length ? '' : 'No settings will change.',
            'Browser permission grants will not be imported.'
        ].filter(Boolean).join('\n\n'));
    }
    if (dialog.open) return false;
    const fillList = (id, lines) => {
        const list = document.getElementById(id);
        list.replaceChildren(...lines.map(line => {
            const item = document.createElement('li');
            item.textContent = line;
            return item;
        }));
        list.parentElement.hidden = !lines.length;
    };
    document.getElementById('restorePreviewSummary').textContent = summary;
    fillList('restorePreviewCategories', categories);
    fillList('restorePreviewHighlightedChanges', highlightedChanges);
    fillList('restorePreviewOtherChanges', otherChanges);
    document.getElementById('restorePreviewNoChanges').hidden = Boolean(highlightedChanges.length || otherChanges.length);
    // Escape keeps the previous returnValue, so clear it or an earlier "restore" would count again.
    dialog.returnValue = '';
    return new Promise(resolve => {
        dialog.addEventListener('close', () => resolve(dialog.returnValue === 'restore'), { once: true });
        dialog.showModal();
    });
}

async function phase8ImportSettingsFile(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;
    try {
        if (file.size > 1048576) throw new Error('The backup file is larger than 1 MB.');
        let payload;
        try {
            payload = JSON.parse(await file.text());
        } catch (error) {
            throw phase8BackupError('malformed', 'The backup file is malformed: it is not valid JSON.');
        }
        // Check the whole file's structure, schema and version before choosing
        // categories, so an unrelated or newer backup gets the right error.
        phase8ValidateSettingsBackup(payload);
        const availableCategories = payload.categories === undefined
            ? Object.keys(phase8BackupGroups)
            : payload.categories;
        const selectedCategories = phase8SelectedRestoreCategories()
            .filter(category => availableCategories.includes(category));
        if (!selectedCategories.length) throw new Error('Select at least one category that exists in this backup.');
        const includedFields = new Set(selectedCategories.flatMap(category => phase8BackupGroups[category]));
        const selectedPayload = {
            ...payload,
            categories: selectedCategories,
            settings: Object.fromEntries(Object.entries(payload.settings).filter(([key]) => includedFields.has(key)))
        };
        const validated = phase8ValidateSettingsBackup(selectedPayload);
        if (!await phase8ConfirmRestore(phase8BuildRestorePreview(payload, selectedCategories, validated))) {
            phase8SetBackupStatus('Import cancelled. Your settings were not changed.');
            return;
        }
        // The page keeps running behind the preview (a location request can finish, for example),
        // so merge the backup into the settings as they are now.
        phase8ApplySettingsBackup(phase8ValidateSettingsBackup(selectedPayload));
    } catch (error) {
        phase8SetBackupStatus(error.message || 'The selected backup could not be imported.', true);
    } finally {
        input.value = '';
    }
}

function phase8NormalizeReminderSettings() {
    if (!REMINDER_LEAD_MINUTES.includes(userSettings.reminderLeadMinutes)) userSettings.reminderLeadMinutes = 5;
    if (typeof normalizePrayerMinuteAdjustments === 'function')
        userSettings.perPrayerMinuteAdjustments = normalizePrayerMinuteAdjustments(userSettings.perPrayerMinuteAdjustments);
    if (typeof normalizeQuietHours === 'function')
        userSettings.quietHours = normalizeQuietHours(userSettings.quietHours);
    const selected = userSettings.reminderPrayers && typeof userSettings.reminderPrayers === 'object' ? userSettings.reminderPrayers : {};
    userSettings.reminderPrayers = Object.fromEntries(phase8PrayerOrder.map(key => [key, typeof selected[key] === 'boolean' ? selected[key] : true]));
}

function phase8SyncReminderControls() {
    const lead = document.getElementById('reminderLeadTime');
    if (lead) lead.value = String(userSettings.reminderLeadMinutes);
    const quiet = userSettings.quietHours || { enabled: false, start: '22:00', end: '06:00' };
    const enabled = document.getElementById('quietHoursEnabled');
    const start = document.getElementById('quietHoursStart');
    const end = document.getElementById('quietHoursEnd');
    if (enabled) enabled.checked = quiet.enabled;
    if (start) start.value = quiet.start;
    if (end) end.value = quiet.end;
    document.querySelectorAll('[data-prayer-minute-adjustment]').forEach(input => {
        input.value = String(userSettings.perPrayerMinuteAdjustments?.[input.dataset.prayerMinuteAdjustment] ?? 0);
    });
    document.querySelectorAll('[data-reminder-prayer]').forEach(input => {
        input.checked = Boolean(userSettings.reminderPrayers[input.dataset.reminderPrayer]);
    });
}

function phase8ClearReminderTimers() {
    phase8ReminderTimers.forEach(timer => clearTimeout(timer));
    phase8ReminderTimers = [];
}

function phase8IsQuietHours(date) {
    const quiet = userSettings.quietHours || { enabled: false, start: '22:00', end: '06:00' };
    if (!quiet.enabled || quiet.start === quiet.end) return false;
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: userSettings.timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(date);
    const clock = parts.find(part => part.type === 'hour').value + ':' + parts.find(part => part.type === 'minute').value;
    return quiet.start < quiet.end
        ? clock >= quiet.start && clock < quiet.end
        : clock >= quiet.start || clock < quiet.end;
}

function phase8PrayerTargetDate(key, date, time) {
    if (typeof getPrayerTargetDate === 'function') return getPrayerTargetDate(key, date, time);
    const [hour, minute] = parseTime(time);
    const parts = getTimeZoneDateParts(date, userSettings.timeZone);
    return zonedTimeToDate(parts.year, parts.month, parts.day, hour, minute, userSettings.timeZone);
}

async function phase8ShowNotification(title, options = {}) {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
        try {
            const registration = await (
                navigator.serviceWorker.ready
                || (typeof navigator.serviceWorker.getRegistration === 'function'
                    ? navigator.serviceWorker.getRegistration()
                    : null)
            );
            if (registration && typeof registration.showNotification === 'function') {
                await registration.showNotification(title, options);
                return 'service-worker';
            }
        } catch (error) {
            // Fall through to guarded page-level Notification when SW display fails.
        }
    }
    const NotificationCtor = typeof Notification === 'function'
        ? Notification
        : (typeof window !== 'undefined' && typeof window.Notification === 'function' ? window.Notification : null);
    if (NotificationCtor) {
        new NotificationCtor(title, options);
        return 'window';
    }
    return null;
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
            const prayerAt = phase8PrayerTargetDate(key, localDay, times[key]);
            const delay = prayerAt.getTime() - leadMilliseconds - now.getTime();
            if (delay <= 0 || delay > 2147483647) continue;
            phase8ReminderTimers.push(setTimeout(() => {
                try {
                    if (Date.now() <= prayerAt.getTime() && userSettings.notifications && Notification.permission === 'granted' && userSettings.reminderPrayers[key] && !phase8IsQuietHours(new Date())) {
                        const scheduled = formatTimeForDisplay(prayerAt, userSettings.timeZone, userSettings.timeFormat);
                        Promise.resolve(phase8ShowNotification(`${prayerNames[key].name} prayer`, {
                            body: leadMilliseconds ? `Your ${prayerNames[key].name} prayer time is approaching at ${scheduled}.` : `It is time for ${prayerNames[key].name} prayer at ${scheduled}.`,
                            tag: `deentime-${key}-${parts.year}-${parts.month}-${parts.day}`
                        })).catch(() => {
                            updateNotificationStatus('A prayer reminder could not be displayed. Check your browser notification settings.');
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
        const parts = getTimeZoneDateParts(localNoon, userSettings.timeZone);
        const isoDate = `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
        rows.push({
            isoDate,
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

function phase8GetCalculationContext() {
    const location = userSettings.location;
    const coords = location && Number.isFinite(location.lat) && Number.isFinite(location.lng)
        ? `${Number(location.lat).toFixed(4)}, ${Number(location.lng).toFixed(4)}`
        : (typeof formatCoordinates === 'function' ? formatCoordinates(location) : 'Location unavailable');
    const locationName = userSettings.locationName || coords;
    const highLats = userSettings.highLats || 'Default';
    const offsets = phase8PrayerOrder.map(key => {
        const raw = typeof getPrayerMinuteAdjustment === 'function'
            ? getPrayerMinuteAdjustment(key)
            : Number(userSettings.perPrayerMinuteAdjustments?.[key] || 0);
        const value = Number.isInteger(raw) && raw >= -30 && raw <= 30 ? raw : 0;
        const label = key.charAt(0).toUpperCase() + key.slice(1);
        return `${label} ${value >= 0 ? '+' : ''}${value} min`;
    }).join(', ');
    return {
        locationName,
        coordinates: coords,
        timeZone: userSettings.timeZone || 'UTC',
        calcMethod: userSettings.calcMethod || 'MWL',
        madhab: userSettings.madhab || 'Standard',
        highLats,
        offsets
    };
}

function phase8BuildTimetableCsv(year, monthIndex, options = {}) {
    const includeContext = Boolean(options && options.includeContext);
    const rows = phase8GetTimetableRows(year, monthIndex);
    const header = ['Date', 'Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
    const lines = [header].concat(rows.map(row => [
        row.isoDate,
        ...phase8PrayerOrder.map(key => row.times[key])
    ]));
    return lines.map(line => line.map(phase8CsvCell).join(',')).join('\r\n') + '\r\n';
}

function phase8EscapeIcs(value) {
    return String(value ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function phase8Utf8ByteLength(text) {
    if (typeof TextEncoder === 'function') return new TextEncoder().encode(text).length;
    if (typeof Buffer === 'function') return Buffer.byteLength(text, 'utf8');
    return unescape(encodeURIComponent(text)).length;
}

function phase8FoldIcsLine(line) {
    const text = String(line ?? '');
    if (phase8Utf8ByteLength(text) <= 75) return text;
    const lines = [];
    let current = '';
    let currentBytes = 0;
    for (const ch of text) {
        const chBytes = phase8Utf8ByteLength(ch);
        const limit = lines.length === 0 ? 75 : 74;
        if (current && currentBytes + chBytes > limit) {
            lines.push(current);
            current = ch;
            currentBytes = chBytes;
        } else {
            current += ch;
            currentBytes += chBytes;
        }
    }
    if (current) lines.push(current);
    return lines.join('\r\n ');
}

function phase8IcsUtc(date) {
    return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function phase8BuildPrayerTimesIcs(startDate, endDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) {
        throw new Error('Choose a valid date range; the end date must not be before the start date.');
    }
    const first = new Date(startDate + 'T12:00:00Z');
    const last = new Date(endDate + 'T12:00:00Z');
    if (!Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime())
        || first.toISOString().slice(0, 10) !== startDate || last.toISOString().slice(0, 10) !== endDate) {
        throw new Error('Choose valid calendar dates.');
    }
    const days = Math.round((last.getTime() - first.getTime()) / 86400000) + 1;
    if (days > 366) throw new Error('Choose a range of 366 days or fewer.');
    const events = [];
    for (let offset = 0; offset < days; offset++) {
        const utcDay = new Date(first.getTime() + offset * 86400000);
        const year = utcDay.getUTCFullYear();
        const month = utcDay.getUTCMonth() + 1;
        const day = utcDay.getUTCDate();
        const localNoon = zonedTimeToDate(year, month, day, 12, 0, userSettings.timeZone);
        const parts = getTimeZoneDateParts(localNoon, userSettings.timeZone);
        const times = getPrayerTimesForDate(localNoon);
        for (const key of phase8PrayerOrder) {
            const at = phase8PrayerTargetDate(key, localNoon, times[key]);
            const uid = `${key}-${parts.year}${String(parts.month).padStart(2, '0')}${String(parts.day).padStart(2, '0')}@${userSettings.timeZone}`;
            events.push([
                'BEGIN:VEVENT',
                'UID:' + phase8EscapeIcs(uid),
                'DTSTAMP:' + phase8IcsUtc(new Date()),
                'DTSTART:' + phase8IcsUtc(at),
                'DTEND:' + phase8IcsUtc(new Date(at.getTime() + 60000)),
                'SUMMARY:' + phase8EscapeIcs(prayerNames[key].name + ' prayer'),
                'DESCRIPTION:' + phase8EscapeIcs((() => {
                    const ctx = phase8GetCalculationContext();
                    return 'Calculated using ' + ctx.calcMethod
                        + ', ' + ctx.madhab
                        + ', high-latitude policy: ' + ctx.highLats
                        + '. Adjustments: ' + ctx.offsets
                        + '. Location: ' + ctx.locationName
                        + ' (' + ctx.coordinates + ')'
                        + '. Time zone: ' + ctx.timeZone + '.';
                })()),
                'END:VEVENT'
            ].map(phase8FoldIcsLine).join('\r\n'));
        }
    }
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DeenTime//Prayer Times//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR', ''].join('\r\n');
}

function phase8ExportPrayerTimesIcs() {
    const start = document.getElementById('prayerIcsStart')?.value;
    const end = document.getElementById('prayerIcsEnd')?.value;
    let url = '';
    let link = null;
    try {
        if (!start || !end) throw new Error('Choose a start and end date.');
        const content = phase8BuildPrayerTimesIcs(start, end);
        url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }));
        link = document.createElement('a');
        link.href = url;
        link.download = `deentime-prayer-times-${start}-to-${end}.ics`;
        document.body.appendChild(link);
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        phase8SetTimetableStatus('Prayer calendar exported.');
    } catch (error) {
        if (url) URL.revokeObjectURL(url);
        phase8SetTimetableStatus(error.message || 'Prayer calendar could not be exported.', true);
    } finally {
        if (link) link.remove();
    }
}

function phase8GetPrayerMethodComparisons(date = new Date()) {
    const parts = getTimeZoneDateParts(date, userSettings.timeZone);
    const timezoneOffset = getTimeZoneOffsetHours(userSettings.timeZone, date);
    return CALCULATION_METHODS.map(method => {
        const calculator = new PrayTimes(method);
        calculator.adjust({
            asrMethod: userSettings.madhab === 'Hanafi' ? 2 : 1,
            highLats: userSettings.highLats || undefined
        });
        const times = calculator.getTimes(
            [parts.year, parts.month, parts.day],
            [userSettings.location.lat, userSettings.location.lng],
            timezoneOffset,
            0,
            userSettings.timeFormat
        );
        return { method, times };
    });
}

function phase8RenderPrayerMethodComparisons() {
    const container = document.getElementById('prayerMethodComparisonTable');
    if (!container) return;
    container.textContent = '';
    const table = document.createElement('table');
    table.className = 'min-w-full text-sm text-left';
    const headerRow = document.createElement('tr');
    for (const label of ['Calculation method', 'Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha']) {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.textContent = label;
        cell.className = 'px-3 py-2 whitespace-nowrap';
        headerRow.appendChild(cell);
    }
    const thead = document.createElement('thead');
    thead.appendChild(headerRow);
    const tbody = document.createElement('tbody');
    for (const item of phase8GetPrayerMethodComparisons()) {
        const row = document.createElement('tr');
        row.className = 'border-t border-gray-100 dark:border-gray-700';
        const method = document.createElement('th');
        method.scope = 'row';
        method.textContent = item.method + (item.method === userSettings.calcMethod ? ' (selected)' : '');
        method.className = 'px-3 py-2 whitespace-nowrap';
        row.appendChild(method);
        for (const key of phase8PrayerOrder) {
            const cell = document.createElement('td');
            cell.className = 'px-3 py-2 whitespace-nowrap';
            cell.textContent = formatAdjustedPrayerTime(item.times[key], getPrayerMinuteAdjustment(key));
            row.appendChild(cell);
        }
        tbody.appendChild(row);
    }
    table.append(thead, tbody);
    container.appendChild(table);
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
        const includeContext = Boolean(document.getElementById('exportTimetableIncludeContext')?.checked);
        const blob = new Blob([phase8BuildTimetableCsv(year, monthIndex, { includeContext })], { type: 'text/csv;charset=utf-8' });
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
            const method = await phase8ShowNotification('DeenTime test notification', {
                body: 'Notifications are working in this browser.',
                tag: 'deentime-test'
            });
            if (!method) {
                setStatus('This browser does not support notifications.');
                return false;
            }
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
    if (location) {
        const ctx = phase8GetCalculationContext();
        location.textContent = ctx.locationName
            + ' (' + ctx.coordinates + ')'
            + ' · ' + ctx.timeZone
            + ' · ' + ctx.calcMethod
            + ' · ' + ctx.madhab
            + ' · High-lat: ' + ctx.highLats
            + ' · Offsets: ' + ctx.offsets;
    }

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
    const maghribAt = phase8PrayerTargetDate('maghrib', today, todayTimes.maghrib);
    const fastingDate = now.getTime() >= maghribAt.getTime() ? addDaysInTimeZone(today, 1, userSettings.timeZone) : today;
    const parts = getTimeZoneDateParts(fastingDate, userSettings.timeZone);
    const times = getPrayerTimesForDate(fastingDate);
    const fajrAt = phase8PrayerTargetDate('fajr', fastingDate, times.fajr);
    const fastingMaghribAt = phase8PrayerTargetDate('maghrib', fastingDate, times.maghrib);
    return {
        date: fastingDate,
        dateParts: parts,
        fajrAt,
        maghribAt: fastingMaghribAt,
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
        const leadMinutes = Number(event.target.value);
        if (!REMINDER_LEAD_MINUTES.includes(leadMinutes)) {
            phase8SyncReminderControls();
            return;
        }
        userSettings.reminderLeadMinutes = leadMinutes;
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
    document.getElementById('exportPrayerTimesIcs')?.addEventListener('click', phase8ExportPrayerTimesIcs);
    document.getElementById('comparePrayerMethods')?.addEventListener('click', () => {
        const table = document.getElementById('prayerMethodComparisonTable');
        if (!table) return;
        const shouldShow = table.classList.contains('hidden');
        if (shouldShow) phase8RenderPrayerMethodComparisons();
        table.classList.toggle('hidden', !shouldShow);
    });
    document.getElementById('quietHoursEnabled')?.addEventListener('change', event => {
        userSettings.quietHours.enabled = event.target.checked;
        saveSettings();
        phase8ScheduleReminders();
    });
    for (const [id, key] of [['quietHoursStart', 'start'], ['quietHoursEnd', 'end']]) {
        document.getElementById(id)?.addEventListener('change', event => {
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(event.target.value)) {
                phase8SyncReminderControls();
                return;
            }
            userSettings.quietHours[key] = event.target.value;
            saveSettings();
            phase8ScheduleReminders();
        });
    }
    document.querySelectorAll('[data-prayer-minute-adjustment]').forEach(input => {
        input.addEventListener('change', () => {
            const key = input.dataset.prayerMinuteAdjustment;
            const value = Number(input.value);
            if (!phase8PrayerOrder.includes(key) || !Number.isInteger(value) || value < -30 || value > 30) {
                phase8SyncReminderControls();
                return;
            }
            userSettings.perPrayerMinuteAdjustments[key] = value;
            saveSettings();
            calculatePrayerTimes();
            phase8ScheduleReminders();
        });
    });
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
