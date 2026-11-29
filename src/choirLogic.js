// Pure logic of the choir pages (no DOM): name rules, attendance view, summary, i18n.

import {LANGUAGES, LOCALES, fillPlaceholders} from './pageLogic';

const VOICES = [1, 2, 3, 4];

const TIME_ZONE = 'Europe/Belgrade';
const MAX_NAME_LENGTH = 50;
// Latin letters with diacritics (Latin-1 Supplement, Latin Extended-A/B; no multiplication or division sign).
const LATIN_LETTER = 'A-Za-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F';
const NAME_PATTERN = new RegExp(`^[${LATIN_LETTER}]+(?:[ '-][${LATIN_LETTER}]+)*$`, 'u');
const SEARCH_PATTERN = new RegExp(`^[${LATIN_LETTER} '-]*$`, 'u');
const MAX_EMAIL_LENGTH = 254;
const MAX_PHONE_LENGTH = 32;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;
const PHONE_PATTERN = /^\+?[0-9 ()./-]+$/u;

const STRINGS = {
    titleAttendance: {
        en: 'Choir — attendance',
        sr: 'Hor — evidencija prisustva',
        ru: 'Хор — отметка посещения',
    },
    titleCalendar: {
        en: 'Choir — rehearsal calendar',
        sr: 'Hor — kalendar proba',
        ru: 'Хор — календарь репетиций',
    },
    titleSummary: {
        en: 'Choir — attendance summary',
        sr: 'Hor — pregled prisustva',
        ru: 'Хор — посещаемость',
    },
    language: {en: 'Language', sr: 'Jezik', ru: 'Язык'},
    loading: {en: 'Loading…', sr: 'Učitavanje…', ru: 'Загрузка…'},
    loadError: {
        en: 'Could not load data. Please try again later.',
        sr: 'Nije moguće učitati podatke. Pokušajte ponovo kasnije.',
        ru: 'Не удалось загрузить данные. Попробуйте позже.',
    },
    saveError: {
        en: 'Could not save. Please try again.',
        sr: 'Nije moguće sačuvati. Pokušajte ponovo.',
        ru: 'Не удалось сохранить. Попробуйте ещё раз.',
    },
    noRehearsalToday: {en: 'No rehearsal today', sr: 'Danas nema probe', ru: 'Сегодня репетиции нет'},
    rehearsalToday: {en: 'Rehearsal today', sr: 'Danas je proba', ru: 'Сегодня репетиция'},
    rehearsalTodayAt: {
        en: 'Rehearsal today at {time}',
        sr: 'Danas je proba u {time}',
        ru: 'Сегодня репетиция в {time}',
    },
    rehearsalCancelled: {
        en: "Today's rehearsal is cancelled",
        sr: 'Današnja proba je otkazana',
        ru: 'Сегодняшняя репетиция отменена',
    },
    cancelled: {en: 'Cancelled', sr: 'Otkazano', ru: 'Отменена'},
    firstName: {en: 'First name', sr: 'Ime', ru: 'Имя'},
    lastName: {en: 'Last name', sr: 'Prezime', ru: 'Фамилия'},
    voice: {en: 'Voice', sr: 'Glas', ru: 'Голос'},
    chooseVoice: {en: 'Choose a voice', sr: 'Izaberite glas', ru: 'Выберите голос'},
    email: {en: 'E-mail (optional)', sr: 'E-pošta (nije obavezno)', ru: 'E-mail (необязательно)'},
    phone: {en: 'Phone (optional)', sr: 'Telefon (nije obavezno)', ru: 'Телефон (необязательно)'},
    emailInvalid: {en: 'Enter a valid e-mail', sr: 'Unesite ispravnu e-poštu', ru: 'Введите корректный e-mail'},
    phoneInvalid: {
        en: 'Enter a valid phone number, 6 to 15 digits',
        sr: 'Unesite ispravan broj telefona, 6 do 15 cifara',
        ru: 'Введите корректный номер телефона, от 6 до 15 цифр',
    },
    latinOnly: {en: 'Latin letters only', sr: 'Samo latinična slova', ru: 'Только латинские буквы'},
    isThisYou: {en: 'Is this you?', sr: 'Da li ste ovo vi?', ru: 'Это вы?'},
    continue: {en: 'Continue', sr: 'Nastavi', ru: 'Продолжить'},
    hello: {en: 'Hello, {name}!', sr: 'Zdravo, {name}!', ru: 'Здравствуйте, {name}!'},
    introduce: {en: 'Introduce yourself', sr: 'Predstavite se', ru: 'Представьтесь'},
    iWasHere: {
        en: 'I was at the rehearsal today',
        sr: 'Bio/la sam danas na probi',
        ru: 'Я был(а) сегодня на репетиции',
    },
    notMe: {en: 'I am not {name}', sr: 'Nisam {name}', ru: 'Я не {name}'},
    confirmNotMe: {
        en: 'Are you sure you are not {name}?',
        sr: 'Da li ste sigurni da niste {name}?',
        ru: 'Вы точно не {name}?',
    },
    thanksMarked: {en: 'Thank you, marked', sr: 'Hvala, zabeleženo', ru: 'Спасибо, отмечено'},
    alreadyMarked: {
        en: 'You have already checked in today',
        sr: 'Danas ste već zabeleženi',
        ru: 'Сегодня вы уже отметились',
    },
    markAnother: {en: 'Mark another person', sr: 'Zabeleži drugu osobu', ru: 'Отметить другого человека'},
    voice1: {en: 'Soprano', sr: 'Sopran', ru: 'Сопрано'},
    voice2: {en: 'Alto', sr: 'Alt', ru: 'Альт'},
    voice3: {en: 'Tenor', sr: 'Tenor', ru: 'Тенор'},
    voice4: {en: 'Bass', sr: 'Bas', ru: 'Бас'},
    calendarHeading: {en: 'Rehearsal calendar', sr: 'Kalendar proba', ru: 'Календарь репетиций'},
    noRehearsals: {en: 'No rehearsals scheduled', sr: 'Nema zakazanih proba', ru: 'Репетиций пока не запланировано'},
    summaryHeading: {en: 'Rehearsal attendance', sr: 'Prisustvo na probama', ru: 'Посещаемость репетиций'},
    nameColumn: {en: 'Name and Surname', sr: 'Ime i prezime', ru: 'Имя и фамилия'},
    attendanceShare: {en: 'Attendance rate', sr: 'Procenat dolazaka', ru: 'Процент посещений'},
    month: {en: 'Month', sr: 'Mesec', ru: 'Месяц'},
    yes: {en: 'Yes', sr: 'Da', ru: 'Да'},
    no: {en: 'No', sr: 'Ne', ru: 'Нет'},
    noData: {en: 'No data yet', sr: 'Još nema podataka', ru: 'Пока нет данных'},
    menuAttendance: {en: 'Check in', sr: 'Prisustvo', ru: 'Отметка'},
    menuCalendar: {en: 'Calendar', sr: 'Kalendar', ru: 'Календарь'},
    menuSummary: {en: 'Summary', sr: 'Pregled', ru: 'Итоги'},
    cookiesLost: {
        en: 'This browser did not keep your name. Allow cookies for this site or open the page with https://.',
        // eslint-disable-next-line max-len
        sr: 'Ovaj pregledač nije zapamtio vaše ime. Dozvolite kolačiće za ovaj sajt ili otvorite stranicu preko https://.',
        ru: 'Браузер не запомнил ваше имя. Разрешите cookie для этого сайта или откройте страницу по https://.',
    },
    menu: {en: 'Choir menu', sr: 'Meni hora', ru: 'Меню хора'},
};

function t(lang, key, params) {
    const entry = STRINGS[key];
    if (!entry) {
        return key;
    }
    return fillPlaceholders(entry[lang] || entry.en || key, params);
}

function parseLangHash(hash) {
    const params = new URLSearchParams(String(hash || '').replace(/^#/u, ''));
    const lang = params.get('lang');
    return LANGUAGES.includes(lang) ? lang : null;
}

function normalizeName(value) {
    return String(value || '')
        .trim()
        .normalize('NFC')
        .replace(/\u2019/gu, "'")
        .replace(/\s+/gu, ' ');
}

// Both checks expect an already normalized value (see normalizeName).
function isValidName(text) {
    return text.length >= 1 && text.length <= MAX_NAME_LENGTH && NAME_PATTERN.test(text);
}

function isValidSearch(text) {
    return text.length <= MAX_NAME_LENGTH && SEARCH_PATTERN.test(text);
}

// E-mail and phone are optional in the form: the form skips empty values, these checks expect a non-empty one.
function isValidEmail(text) {
    return text.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(text);
}

function isValidPhone(text) {
    if (text.length > MAX_PHONE_LENGTH || !PHONE_PATTERN.test(text)) {
        return false;
    }
    const digits = text.replace(/\D/gu, '').length;
    return digits >= 6 && digits <= 15;
}

function memberName(member) {
    return `${member.firstName} ${member.lastName}`;
}

// The same zone the server uses for "today".
function belgradeTodayIso(now) {
    return now.toLocaleDateString('sv-SE', {timeZone: TIME_ZONE});
}

// Text above the check-in: no rehearsal, cancelled, or rehearsal today (with the start time when it is set).
function rehearsalStatus(rehearsal) {
    if (!rehearsal) {
        return {key: 'noRehearsalToday'};
    }
    if (rehearsal.cancelled) {
        return {key: 'rehearsalCancelled'};
    }
    return rehearsal.time ? {key: 'rehearsalTodayAt', params: {time: rehearsal.time}} : {key: 'rehearsalToday'};
}

function attendanceView(today, expectMember) {
    // Nothing to mark on a day without a rehearsal or with a cancelled one.
    if (!today.rehearsal || today.rehearsal.cancelled) {
        return 'noRehearsal';
    }
    if (!today.member) {
        return expectMember ? 'cookiesLost' : 'register';
    }
    return today.attended ? 'alreadyMarked' : 'greet';
}

function compareMembers(a, b, lang) {
    const locale = LOCALES[lang] || LOCALES.en;
    return a.firstName.localeCompare(b.firstName, locale) || a.lastName.localeCompare(b.lastName, locale);
}

// 'YYYY-MM' of an ISO date ('YYYY-MM-DD').
function monthOf(iso) {
    return String(iso).slice(0, 7);
}

// Months to offer in the summary filter, newest first: every month that has a rehearsal, plus the current one.
function summaryMonths(rehearsals, todayIso) {
    const months = new Set(rehearsals.map((rehearsal) => monthOf(rehearsal.date)));
    months.add(monthOf(todayIso));
    return Array.from(months).sort().reverse();
}

// '2026-11-03' -> '03.11.2026'
function formatDotDate(iso) {
    return String(iso).split('-').reverse().join('.');
}

// One flat table: members ordered by voice, then by first name; the share is of the rehearsals of the month.
function buildSummary(data, lang, month) {
    const rehearsals = data.rehearsals.filter((rehearsal) => monthOf(rehearsal.date) === month);
    const marked = new Set(data.attendance.map((pair) => `${pair.rehearsalId}:${pair.memberId}`));
    const members = data.members.slice().sort((a, b) => a.voice - b.voice || compareMembers(a, b, lang));
    const rows = members.map((member) => {
        const marks = rehearsals.map((rehearsal) => marked.has(`${rehearsal.id}:${member.id}`));
        const attended = marks.filter(Boolean).length;
        return {
            name: memberName(member),
            voice: member.voice,
            marks,
            share: marks.length ? attended / marks.length : null,
        };
    });
    return {dates: rehearsals.map((rehearsal) => rehearsal.date), rows};
}

export {
    VOICES,
    attendanceView,
    belgradeTodayIso,
    buildSummary,
    formatDotDate,
    isValidEmail,
    isValidName,
    isValidPhone,
    isValidSearch,
    memberName,
    monthOf,
    normalizeName,
    parseLangHash,
    rehearsalStatus,
    summaryMonths,
    t,
};
