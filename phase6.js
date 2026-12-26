const hijriMonthNames = [
    'Muharram',
    'Safar',
    'Rabi al-Awwal',
    'Rabi al-Thani',
    'Jumada al-Awwal',
    'Jumada al-Thani',
    'Rajab',
    'Shaban',
    'Ramadan',
    'Shawwal',
    'Dhu al-Qadah',
    'Dhu al-Hijjah'
];

const gregorianMonthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
];

function getGregorianDateParts(date) {
    return getTimeZoneDateParts(date);
}

function gregorianDateToJulianDay(year, month, day) {
    let adjustedYear = year;
    let adjustedMonth = month;

    if (adjustedMonth <= 2) {
        adjustedYear -= 1;
        adjustedMonth += 12;
    }

    const century = Math.floor(adjustedYear / 100);
    const correction = 2 - century + Math.floor(century / 4);

    return Math.floor(365.25 * (adjustedYear + 4716))
        + Math.floor(30.6001 * (adjustedMonth + 1))
        + day + correction - 1524.5;
}

function julianDayToHijri(julianDay) {
    const jd = Math.floor(julianDay) + 0.5;
    const islamicEpoch = 1948439.5;
    const daysSinceEpoch = jd - islamicEpoch;
    const year = Math.floor((30 * daysSinceEpoch + 10646) / 10631);
    const month = Math.min(12, Math.ceil((daysSinceEpoch - (29 + islamicYearStart(year))) / 29.5) + 1);
    const day = Math.floor(jd - islamicToJulianDay(year, month, 1)) + 1;

    return {
        day,
        month,
        monthName: hijriMonthNames[month - 1],
        year
    };
}

function islamicYearStart(year) {
    return Math.floor((354 * (year - 1)) + Math.floor((3 + 11 * year) / 30));
}

function islamicToJulianDay(year, month, day) {
    return day
        + Math.ceil(29.5 * (month - 1))
        + (year - 1) * 354
        + Math.floor((3 + 11 * year) / 30)
        + 1948439.5 - 1;
}

function gregorianToHijri(date) {
    const parts = getGregorianDateParts(date);
    // The user's display adjustment moves the day before the conversion, so months and years roll over as usual.
    return julianDayToHijri(
        gregorianDateToJulianDay(parts.year, parts.month, parts.day) + userSettings.hijriAdjustment
    );
}

function formatHijriDate(hijri) {
    return `${hijri.day} ${hijri.monthName} ${hijri.year} AH`;
}

function formatGregorianDate(date) {
    return new Intl.DateTimeFormat('en-US', { timeZone: userSettings.timeZone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(date);
}

function updateCurrentTime() {
    const now = new Date();
    const timeStr = new Intl.DateTimeFormat('en-US', {
        timeZone: userSettings.timeZone,
        hour12: userSettings.timeFormat !== '24h',
        hour: '2-digit',
        minute: '2-digit'
    }).format(now);
    const currentTime = document.getElementById('currentTime');
    const currentDate = document.getElementById('currentDate');
    const hijriDate = document.getElementById('hijriDate');
    const formattedHijri = formatHijriDate(gregorianToHijri(now));
    if (currentTime) currentTime.textContent = timeStr;
    if (currentDate) currentDate.textContent = formatGregorianDate(now);
    if (hijriDate) {
        hijriDate.textContent = formattedHijri;
        hijriDate.setAttribute('aria-label', `Hijri date: ${formattedHijri}`);
    }
}

let calendarFocusDay = null;

function getCalendarKeyTarget(year, month, day, key) {
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!Object.prototype.hasOwnProperty.call(steps, key)) return null;
    const target = new Date(Date.UTC(year, month, day + steps[key]));
    const targetYear = target.getUTCFullYear();
    const targetMonth = target.getUTCMonth();
    return {
        year: targetYear,
        month: targetMonth,
        day: target.getUTCDate(),
        monthDelta: (targetYear - year) * 12 + (targetMonth - month)
    };
}

function focusCalendarDay() {
    const grid = document.getElementById('calendarGrid');
    if (!grid) return;
    let target = null;
    grid.querySelectorAll('.calendar-day').forEach(cell => {
        cell.tabIndex = -1;
        if (Number(cell.dataset.day) === calendarFocusDay) target = cell;
    });
    if (target) {
        target.tabIndex = 0;
        target.focus();
    }
}

function handleCalendarKeydown(event) {
    const cell = event.target.closest ? event.target.closest('.calendar-day') : null;
    if (!cell) return;
    const target = getCalendarKeyTarget(Number(cell.dataset.year), Number(cell.dataset.month), Number(cell.dataset.day), event.key);
    if (!target) return;
    event.preventDefault();
    if (target.monthDelta !== 0) {
        changeMonth(target.monthDelta, target.day);
    } else {
        calendarFocusDay = target.day;
    }
    focusCalendarDay();
}

function createCalendarRow() {
    const row = document.createElement('div');
    row.setAttribute('role', 'row');
    return row;
}

function renderCalendar() {
    const now = new Date();
    const nowParts = getTimeZoneDateParts(now);
    const anchor = new Date(Date.UTC(nowParts.year, nowParts.month - 1, 1, 12, 0, 0));
    anchor.setUTCMonth(anchor.getUTCMonth() + calendarOffset);
    const month = anchor.getUTCMonth();
    const year = anchor.getUTCFullYear();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const startingDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const firstDay = zonedTimeToDate(year, month + 1, 1, 12, 0, userSettings.timeZone);
    const lastDay = zonedTimeToDate(year, month + 1, daysInMonth, 12, 0, userSettings.timeZone);
    const firstHijri = gregorianToHijri(firstDay);
    const lastHijri = gregorianToHijri(lastDay);
    const heading = document.getElementById('calendarMonth');
    if (heading) heading.textContent = `${gregorianMonthNames[month]} ${year} · ${firstHijri.monthName} ${firstHijri.year} AH`;
    const grid = document.getElementById('calendarGrid');
    if (!grid) return;
    if (!grid.dataset.keyboardNav) {
        grid.dataset.keyboardNav = 'true';
        grid.addEventListener('keydown', handleCalendarKeydown);
    }
    grid.innerHTML = '';
    const todayInMonth = year === nowParts.year && month + 1 === nowParts.month;
    const focusDay = Math.min(calendarFocusDay || (todayInMonth ? nowParts.day : 1), daysInMonth);
    calendarFocusDay = focusDay;
    const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    let row = createCalendarRow();
    grid.appendChild(row);
    weekdayNames.forEach(dayName => {
        const header = document.createElement('div');
        header.className = 'text-xs font-bold text-gray-400 p-2';
        header.setAttribute('role', 'columnheader');
        header.setAttribute('aria-label', dayName);
        header.textContent = dayName.slice(0, 2);
        row.appendChild(header);
    });
    row = createCalendarRow();
    grid.appendChild(row);
    for (let i = 0; i < startingDay; i++) {
        const blank = document.createElement('div');
        blank.setAttribute('role', 'gridcell');
        blank.setAttribute('aria-hidden', 'true');
        row.appendChild(blank);
    }
    for (let day = 1; day <= daysInMonth; day++) {
        if (row.children.length === 7) {
            row = createCalendarRow();
            grid.appendChild(row);
        }
        const cellDate = zonedTimeToDate(year, month + 1, day, 12, 0, userSettings.timeZone);
        const hijri = gregorianToHijri(cellDate);
        const isToday = year === nowParts.year && month + 1 === nowParts.month && day === nowParts.day;
        const cell = document.createElement('div');
        cell.className = `calendar-day p-2 rounded-lg ${isToday ? 'bg-teal-500 text-white' : 'hover:bg-gray-100 dark:hover:bg-gray-700'}`;
        cell.setAttribute('role', 'gridcell');
        cell.setAttribute('aria-label', `${formatGregorianDate(cellDate)}, ${formatHijriDate(hijri)}`);
        cell.dataset.year = String(year);
        cell.dataset.month = String(month);
        cell.dataset.day = String(day);
        cell.tabIndex = day === focusDay ? 0 : -1;
        cell.innerHTML = `<div class="font-bold">${day}</div><div class="text-xs opacity-70">${hijri.day} ${hijri.monthName}</div>`;
        row.appendChild(cell);
    }
    if (firstHijri.month !== lastHijri.month && heading) heading.textContent = `${gregorianMonthNames[month]} ${year} · ${firstHijri.monthName}–${lastHijri.monthName} ${lastHijri.year} AH`;
}

function refreshHijriDates() {
    updateCurrentTime();
    renderCalendar();
}

function changeMonth(delta, focusDay = null) {
    calendarOffset += delta;
    calendarFocusDay = focusDay;
    renderCalendar();
}
