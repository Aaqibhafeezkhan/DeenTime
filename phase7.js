const phase7TasbihTargets = [33, 99, 100];
const phase7TasbihStorageKey = 'deenTimeTasbihState';

function phase7ParseTasbihCount(value) {
    const count = Number(value);
    return Number.isInteger(count) && count >= 0 ? count : 0;
}

function phase7NormalizeTasbihCounts(source) {
    const counts = {};
    if (!source || typeof source !== 'object' || Array.isArray(source)) return counts;
    for (const [dhikr, value] of Object.entries(source)) {
        if (typeof dhikr !== 'string' || !dhikr.trim() || dhikr.length > 100) continue;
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
        if (saved) return createTasbihState(JSON.parse(saved));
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

function phase7ApplyTasbihState(state, keepTypedTarget = false) {
    const next = createTasbihState(state);
    tasbihCount = next.count;
    userSettings.tasbihTarget = next.target;
    userSettings.currentDhikr = next.dhikr;
    userSettings.tasbihCounts = { ...next.counts };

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
    if (state.count === state.target && navigator.vibrate) navigator.vibrate(200);
}

function resetTasbih() {
    const state = phase7TasbihReducer(phase7CurrentTasbihState(), { type: 'reset' });
    phase7PersistTasbihState(state, true);
}

function setDhikr(dhikr) {
    const state = phase7TasbihReducer(phase7CurrentTasbihState(), { type: 'dhikr', value: dhikr });
    phase7PersistTasbihState(state, true);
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

    const countButton = panel.querySelector('button[onclick="incrementTasbih()"]');
    const resetButton = panel.querySelector('button[onclick="resetTasbih()"]');
    if (countButton) countButton.setAttribute('aria-label', 'Increment Tasbih count');
    if (resetButton) resetButton.setAttribute('aria-label', 'Reset Tasbih count');

    phase7ApplyTasbihState(phase7ReadTasbihState());
}

document.addEventListener('DOMContentLoaded', setupPhase7Tasbih);
