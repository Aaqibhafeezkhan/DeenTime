const phase7TasbihTargets = [33, 99, 100];
const phase7TasbihStorageKey = 'deenTimeTasbihState';

function phase7ParseTasbihCount(value) {
    const count = Number(value);
    return Number.isInteger(count) && count >= 0 ? count : 0;
}

function phase7NormalizeTasbihCounts(source) {
    const counts = {};
    if (!source || typeof source !== 'object' || Array.isArray(source)) return counts;
    const available = phase7GetDhikrNames();
    for (const [dhikr, value] of Object.entries(source)) {
        if (typeof dhikr !== 'string' || !available.includes(dhikr) || !dhikr.trim() || dhikr.length > 100) continue;
        if (dhikr === '__proto__' || dhikr === 'constructor' || dhikr === 'prototype') continue;
        counts[dhikr] = phase7ParseTasbihCount(value);
    }
    return counts;
}

function createTasbihState(source = {}) {
    const target = parseTasbihTarget(source.target) ?? 33;
    const dhikr = typeof source.dhikr === 'string' && source.dhikr.trim() ? source.dhikr : 'SubhanAllah';
    const hasCounts = Boolean(source.counts) && typeof source.counts === 'object' && !Array.isArray(source.counts);
    const counts = phase7NormalizeTasbihCounts(source.counts);
    if (!hasCounts) {
        // Migrate the single legacy count to the previously selected dhikr.
        counts[dhikr] = phase7ParseTasbihCount(source.count);
    }
    const count = Object.hasOwn(counts, dhikr) ? counts[dhikr] : 0;
    return { count, target, dhikr, counts };
}

function phase7TasbihReducer(state, action) {
    const current = createTasbihState(state);
    if (action.type === 'increment') {
        const count = current.count + 1;
        return { ...current, count, counts: { ...current.counts, [current.dhikr]: count } };
    }
    if (action.type === 'reset') {
        return { ...current, count: 0, counts: { ...current.counts, [current.dhikr]: 0 } };
    }
    if (action.type === 'target') return { ...current, target: parseTasbihTarget(action.value) ?? current.target };
    if (action.type === 'dhikr' && typeof action.value === 'string' && action.value.trim()) {
        return {
            ...current,
            dhikr: action.value,
            count: Object.hasOwn(current.counts, action.value) ? current.counts[action.value] : 0
        };
    }
    return current;
}

// The current state from the live values, keeping every dhikr's count when the
// settings copy of the counts exists. Without it the legacy single count is
// migrated to the selected dhikr.
function phase7CurrentTasbihState() {
    const state = {
        count: typeof tasbihCount === 'number' ? tasbihCount : 0,
        target: userSettings.tasbihTarget,
        dhikr: userSettings.currentDhikr
    };
    if (userSettings.tasbihCounts && typeof userSettings.tasbihCounts === 'object' && !Array.isArray(userSettings.tasbihCounts)) {
        state.counts = userSettings.tasbihCounts;
    }
    return state;
}

function phase7ReadTasbihState() {
    try {
        const saved = localStorage.getItem(phase7TasbihStorageKey);
        if (saved) {
            const state = createTasbihState(JSON.parse(saved));
            if (phase7GetDhikrNames().includes(state.dhikr)) return state;
        }
    } catch (error) {
        // Fall through to the settings copy when storage is missing or unreadable.
    }
    return createTasbihState(phase7CurrentTasbihState());
}

function phase7WriteTasbihState(state) {
    try {
        localStorage.setItem(phase7TasbihStorageKey, JSON.stringify(state));
    } catch (error) {
        return false;
    }
    return true;
}


function phase7GetDhikrNames() {
    const builtIn = typeof TASBIH_DHIKRS !== 'undefined'
        ? TASBIH_DHIKRS
        : ['SubhanAllah', 'Alhamdulillah', 'Allahu Akbar'];
    const custom = Array.isArray(userSettings.customDhikrs) ? userSettings.customDhikrs : [];
    return [...builtIn, ...custom];
}

function phase7SetCustomDhikrMessage(message, error = false) {
    const status = document.getElementById('customDhikrMessage');
    if (!status) return;
    status.textContent = message;
    status.className = error
        ? 'mt-2 text-xs text-red-600 dark:text-red-400'
        : 'mt-2 text-xs text-teal-600 dark:text-teal-400';
}

function phase7ValidateCustomDhikrName(value, excluding = '') {
    const name = typeof value === 'string' ? value.trim() : '';
    if (!name) return { name, error: 'Enter a dhikr name.' };
    if (name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) {
        return { name, error: 'Dhikr names must be 60 characters or fewer and contain no control characters.' };
    }
    if (['__proto__', 'constructor', 'prototype'].includes(name.toLowerCase())) {
        return { name, error: 'That dhikr name cannot be used.' };
    }
    const duplicate = phase7GetDhikrNames().some(existing =>
        existing.toLowerCase() === name.toLowerCase()
        && existing.toLowerCase() !== excluding.toLowerCase()
    );
    if (duplicate) return { name, error: 'A dhikr with that name already exists.' };
    return { name, error: '' };
}

function phase7RenderDhikrControls() {
    const container = document.getElementById('customDhikrList');
    if (!container) return;
    container.replaceChildren();
    const custom = Array.isArray(userSettings.customDhikrs) ? userSettings.customDhikrs : [];
    custom.forEach(name => {
        const row = document.createElement('div');
        row.className = 'flex flex-wrap items-center gap-2';
        const select = document.createElement('button');
        select.type = 'button';
        select.textContent = name;
        select.className = 'dhikr-btn px-4 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 text-sm font-medium';
        select.setAttribute('aria-pressed', String(userSettings.currentDhikr === name));
        select.addEventListener('click', () => setDhikr(name));

        const rename = document.createElement('button');
        rename.type = 'button';
        rename.textContent = 'Rename';
        rename.className = 'px-2 py-2 rounded-lg border border-gray-200 dark:border-gray-600 text-xs';
        rename.setAttribute('aria-label', 'Rename ' + name);
        rename.addEventListener('click', () => renameCustomDhikr(name));

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = 'Remove';
        remove.className = 'px-2 py-2 rounded-lg border border-gray-200 dark:border-gray-600 text-xs';
        remove.setAttribute('aria-label', 'Remove ' + name);
        remove.addEventListener('click', () => removeCustomDhikr(name));

        row.append(select, rename, remove);
        container.appendChild(row);
    });
}

function addCustomDhikr(value) {
    const input = document.getElementById('customDhikrName');
    const requested = value === undefined ? input?.value : value;
    const { name, error } = phase7ValidateCustomDhikrName(requested);
    if (error) {
        phase7SetCustomDhikrMessage(error, true);
        return false;
    }
    userSettings.customDhikrs = Array.isArray(userSettings.customDhikrs) ? userSettings.customDhikrs : [];
    if (userSettings.customDhikrs.length >= 20) {
        phase7SetCustomDhikrMessage('You can add up to 20 custom dhikr entries.', true);
        return false;
    }
    userSettings.customDhikrs.push(name);
    if (input && value === undefined) input.value = '';
    phase7RenderDhikrControls();
    if (typeof saveSettings === 'function') saveSettings();
    phase7SetCustomDhikrMessage(name + ' added.');
    return true;
}

function renameCustomDhikr(oldName, requestedName) {
    const custom = Array.isArray(userSettings.customDhikrs) ? userSettings.customDhikrs : [];
    const index = custom.indexOf(oldName);
    if (index < 0) return false;
    const proposed = requestedName === undefined ? window.prompt('Rename custom dhikr', oldName) : requestedName;
    if (proposed === null || proposed === undefined) return false;
    const { name, error } = phase7ValidateCustomDhikrName(proposed, oldName);
    if (error) {
        phase7SetCustomDhikrMessage(error, true);
        return false;
    }

    const counts = { ...(userSettings.tasbihCounts || {}) };
    if (Object.hasOwn(counts, oldName)) {
        counts[name] = counts[oldName];
        delete counts[oldName];
    }
    custom[index] = name;
    userSettings.tasbihCounts = counts;
    if (userSettings.currentDhikr === oldName) {
        const state = { ...phase7CurrentTasbihState(), dhikr: name, counts };
        state.count = Object.hasOwn(counts, name) ? counts[name] : 0;
        phase7PersistTasbihState(state, true);
    } else {
        phase7PersistTasbihState(phase7CurrentTasbihState(), true);
    }
    phase7RenderDhikrControls();
    phase7SetCustomDhikrMessage('Renamed to ' + name + '.');
    return true;
}

function removeCustomDhikr(name, confirmed = false) {
    const custom = Array.isArray(userSettings.customDhikrs) ? userSettings.customDhikrs : [];
    const index = custom.indexOf(name);
    if (index < 0) return false;
    if (!confirmed && !window.confirm('Remove ' + name + '? Its saved count will also be deleted.')) return false;
    custom.splice(index, 1);
    const counts = { ...(userSettings.tasbihCounts || {}) };
    delete counts[name];
    userSettings.tasbihCounts = counts;

    if (userSettings.currentDhikr === name) {
        const fallback = 'SubhanAllah';
        const state = {
            ...phase7CurrentTasbihState(),
            dhikr: fallback,
            count: Object.hasOwn(counts, fallback) ? counts[fallback] : 0,
            counts
        };
        phase7PersistTasbihState(state, true);
    } else {
        phase7PersistTasbihState(phase7CurrentTasbihState(), true);
    }
    phase7RenderDhikrControls();
    phase7SetCustomDhikrMessage(name + ' removed.');
    return true;
}

function setTasbihHaptics(enabled) {
    userSettings.hapticsEnabled = enabled === true;
    const toggle = document.getElementById('tasbihHaptics');
    if (toggle) toggle.checked = userSettings.hapticsEnabled;
    if (typeof saveSettings === 'function') saveSettings();
}

function phase7ApplyTasbihState(state, keepTypedTarget = false) {
    const next = createTasbihState(state);
    tasbihCount = next.count;
    userSettings.tasbihTarget = next.target;
    userSettings.currentDhikr = next.dhikr;
    userSettings.tasbihCounts = { ...next.counts };
    phase7RenderDhikrControls();

    const haptics = document.getElementById('tasbihHaptics');
    if (haptics) haptics.checked = userSettings.hapticsEnabled !== false;

    const count = document.getElementById('tasbihCount');
    if (count) count.textContent = String(next.count);

    document.querySelectorAll('.tasbih-target').forEach(button => {
        const active = Number(button.textContent.trim()) === next.target;
        button.classList.toggle('bg-teal-100', active);
        button.classList.toggle('dark:bg-teal-900', active);
        button.classList.toggle('text-teal-700', active);
        button.classList.toggle('dark:text-teal-300', active);
        button.classList.toggle('active', active);
        button.classList.toggle('bg-gray-100', !active);
        button.classList.toggle('dark:bg-gray-700', !active);
        button.classList.toggle('text-gray-600', !active);
        button.classList.toggle('dark:text-gray-400', !active);
        button.setAttribute('aria-pressed', String(active));
    });

    const custom = document.getElementById('tasbihCustomTarget');
    if (custom && !keepTypedTarget) {
        custom.value = phase7TasbihTargets.includes(next.target) ? '' : String(next.target);
        phase7SetTargetMessage('');
    }

    document.querySelectorAll('.dhikr-btn').forEach(button => {
        const active = button.textContent.trim() === next.dhikr;
        button.classList.toggle('bg-teal-100', active);
        button.classList.toggle('dark:bg-teal-900', active);
        button.classList.toggle('text-teal-700', active);
        button.classList.toggle('dark:text-teal-300', active);
        button.classList.toggle('active', active);
        button.classList.toggle('bg-gray-100', !active);
        button.classList.toggle('dark:bg-gray-700', !active);
        button.classList.toggle('text-gray-600', !active);
        button.classList.toggle('dark:text-gray-400', !active);
        button.setAttribute('aria-pressed', String(active));
    });

    const status = document.getElementById('tasbihStatus');
    if (status) {
        const reached = next.count === next.target ? '. Target of ' + next.target + ' reached.' : '';
        status.textContent = next.dhikr + ': ' + next.count + ' of ' + next.target + reached;
    }
}

function phase7SetTargetMessage(text) {
    const message = document.getElementById('tasbihTargetMessage');
    if (message) message.textContent = text;
    document.getElementById('tasbihCustomTarget')?.setAttribute('aria-invalid', String(Boolean(text)));
}

function phase7SetPersistenceWarning(failed) {
    let warning = document.getElementById('tasbihPersistenceWarning');
    if (failed && !warning) {
        const panel = document.getElementById('tasbihPanel');
        const container = panel?.querySelector('.text-center');
        if (container) {
            warning = document.createElement('p');
            warning.id = 'tasbihPersistenceWarning';
            warning.className = 'text-center text-xs text-amber-700 dark:text-amber-300 mt-2';
            warning.setAttribute('role', 'alert');
            warning.setAttribute('aria-live', 'assertive');
            container.appendChild(warning);
        }
    }
    if (!warning) return;
    warning.textContent = failed
        ? 'Could not save Tasbih progress locally. Changes stay active until you reload.'
        : '';
}

function phase7PersistTasbihState(state, keepTypedTarget) {
    const saved = phase7WriteTasbihState(state);
    phase7ApplyTasbihState(state, keepTypedTarget);
    phase7SetPersistenceWarning(!saved);
    if (typeof saveSettings === 'function') saveSettings();
}

function setTasbihTarget(target) {
    const state = phase7TasbihReducer(phase7CurrentTasbihState(), { type: 'target', value: target });
    phase7PersistTasbihState(state);
}

function submitCustomTasbihTarget(event) {
    event.preventDefault();
    const target = parseTasbihTarget(document.getElementById('tasbihCustomTarget').value);
    if (target === null) {
        phase7SetTargetMessage('Enter a whole number from 1 to ' + TASBIH_TARGET_MAX + '.');
        return;
    }
    setTasbihTarget(target);
}

// Counting, resetting the count and changing the dhikr keep a target that is being typed.
// Each dhikr keeps its own count; switching restores it and reset clears only the selected one.
function incrementTasbih() {
    const state = phase7TasbihReducer(phase7CurrentTasbihState(), { type: 'increment' });
    phase7PersistTasbihState(state, true);
    if (state.count === state.target && userSettings.hapticsEnabled !== false && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(200); } catch (error) { /* Haptics are optional. */ }
    }
}

function resetTasbih() {
    const state = phase7TasbihReducer(phase7CurrentTasbihState(), { type: 'reset' });
    phase7PersistTasbihState(state, true);
}

function setDhikr(dhikr) {
    if (!phase7GetDhikrNames().includes(dhikr)) return false;
    const state = phase7TasbihReducer(phase7CurrentTasbihState(), { type: 'dhikr', value: dhikr });
    phase7PersistTasbihState(state, true);
    return true;
}

function setupPhase7Tasbih() {
    const panel = document.getElementById('tasbihPanel');
    if (!panel) return;

    // #tasbihStatus is the only live region: it carries the count and the
    // target-reached message, so #tasbihCount stays visual and is not announced twice.
    let status = document.getElementById('tasbihStatus');
    if (!status) {
        status = document.createElement('p');
        status.id = 'tasbihStatus';
        status.className = 'text-center text-sm text-gray-500 dark:text-gray-400 mt-3';
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        status.setAttribute('aria-atomic', 'true');
        panel.querySelector('.text-center').appendChild(status);
    }

    panel.querySelectorAll('.tasbih-target').forEach(button => {
        button.setAttribute('type', 'button');
    });
    panel.querySelectorAll('.dhikr-btn').forEach(button => {
        button.setAttribute('type', 'button');
    });

    document.getElementById('tasbihTargetForm')?.addEventListener('submit', submitCustomTasbihTarget);
    document.getElementById('customDhikrForm')?.addEventListener('submit', event => {
        event.preventDefault();
        addCustomDhikr();
    });
    document.getElementById('tasbihHaptics')?.addEventListener('change', event => setTasbihHaptics(event.target.checked));

    const countButton = panel.querySelector('button[onclick="incrementTasbih()"]');
    const resetButton = panel.querySelector('button[onclick="resetTasbih()"]');
    if (countButton) countButton.setAttribute('aria-label', 'Increment Tasbih count');
    if (resetButton) resetButton.setAttribute('aria-label', 'Reset Tasbih count');

    phase7ApplyTasbihState(phase7ReadTasbihState());
}

document.addEventListener('DOMContentLoaded', setupPhase7Tasbih);
