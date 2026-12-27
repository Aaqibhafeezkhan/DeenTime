const phase7TasbihTargets = [33, 99, 100];
const phase7TasbihStorageKey = 'deenTimeTasbihState';

function createTasbihState(source = {}) {
    const target = parseTasbihTarget(source.target) ?? 33;
    const count = Number.isInteger(Number(source.count)) && Number(source.count) >= 0 ? Number(source.count) : 0;
    const dhikr = typeof source.dhikr === 'string' && source.dhikr.trim() ? source.dhikr : 'SubhanAllah';
    return { count, target, dhikr };
}

function phase7TasbihReducer(state, action) {
    const current = createTasbihState(state);
    if (action.type === 'increment') return { ...current, count: current.count + 1 };
    if (action.type === 'reset') return { ...current, count: 0 };
    if (action.type === 'target') return { ...current, target: parseTasbihTarget(action.value) ?? current.target };
    if (action.type === 'dhikr' && typeof action.value === 'string' && action.value.trim()) return { ...current, dhikr: action.value };
    return current;
}

function phase7ReadTasbihState() {
    try {
        const saved = localStorage.getItem(phase7TasbihStorageKey);
        return saved ? createTasbihState(JSON.parse(saved)) : createTasbihState(userSettings);
    } catch (error) {
        return createTasbihState(userSettings);
    }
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
    const state = phase7TasbihReducer({ count: tasbihCount, target: userSettings.tasbihTarget, dhikr: userSettings.currentDhikr }, { type: 'target', value: target });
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
function incrementTasbih() {
    const state = phase7TasbihReducer({ count: tasbihCount, target: userSettings.tasbihTarget, dhikr: userSettings.currentDhikr }, { type: 'increment' });
    phase7PersistTasbihState(state, true);
    if (state.count === state.target && navigator.vibrate) navigator.vibrate(200);
}

function resetTasbih() {
    const state = phase7TasbihReducer({ count: tasbihCount, target: userSettings.tasbihTarget, dhikr: userSettings.currentDhikr }, { type: 'reset' });
    phase7PersistTasbihState(state, true);
}

function setDhikr(dhikr) {
    const state = phase7TasbihReducer({ count: tasbihCount, target: userSettings.tasbihTarget, dhikr: userSettings.currentDhikr }, { type: 'dhikr', value: dhikr });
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
