// Pure logic of the races page (no DOM): dates, filters, hash state and the i18n dictionary.

import {LANGUAGES, LOCALES, fillPlaceholders, isoToUtcDate} from './pageLogic';

const TYPES = ['Trail', 'Asphalt', 'OCR', 'Rogaine', 'Orienteering', 'Other'];

const DISTANCE_RANGES = [
    {key: '0-10', min: 0, max: 10},
    {key: '10-21.1', min: 10, max: 21.1},
    {key: '21.1-42.2', min: 21.1, max: 42.2},
    {key: '42.2-', min: 42.2, max: Infinity},
];

const DISTANCE_LABEL_KEYS = {
    '0-10': 'distUpTo10',
    '10-21.1': 'dist10to21',
    '21.1-42.2': 'dist21to42',
    '42.2-': 'dist42',
};

const COUNTRY_COLORS = {
    RS: '#c6363c',
    ME: '#a87b00',
    BA: '#1f4e9c',
    MK: '#e0601a',
    AL: '#7a1f1f',
    GE: '#8e44ad',
    TR: '#d81b60',
    HR: '#2a7ab0',
    SI: '#00897b',
    BG: '#558b2f',
    RO: '#6d4c41',
    HU: '#3949ab',
    GR: '#0097a7',
    UZ: '#00838f',
    KZ: '#039be5',
    AM: '#e65100',
};

const UNKNOWN_COUNTRY_COLOR = '#888';

function countryColor(code) {
    return COUNTRY_COLORS[code] || UNKNOWN_COUNTRY_COLOR;
}

const STRINGS = {
    pageTitle: {
        en: 'Running events in the Balkans — Run-Balkan',
        sr: 'Trke na Balkanu — Run-Balkan',
        ru: 'Беговые соревнования на Балканах — Run-Balkan',
    },
    heading: {
        en: 'Running events in the Balkans and near',
        sr: 'Trke na Balkanu i u okolini',
        ru: 'Беговые соревнования на Балканах и рядом',
    },
    updated: {en: 'Updated {date}', sr: 'Ažurirano {date}', ru: 'Обновлено {date}'},
    allCountries: {en: 'All countries', sr: 'Sve zemlje', ru: 'Все страны'},
    allTypes: {en: 'All types', sr: 'Svi tipovi', ru: 'Все типы'},
    anyDistance: {en: 'Any distance', sr: 'Sve distance', ru: 'Любая дистанция'},
    distUpTo10: {en: 'Up to 10 km', sr: 'Do 10 km', ru: 'До 10 км'},
    dist10to21: {en: '10–21 km', sr: '10–21 km', ru: '10–21 км'},
    dist21to42: {en: '21–42 km', sr: '21–42 km', ru: '21–42 км'},
    dist42: {en: 'Ultra 42+ km', sr: 'Ultra 42+ km', ru: 'Ультра 42+ км'},
    country: {en: 'Country', sr: 'Zemlja', ru: 'Страна'},
    countries: {en: 'Countries', sr: 'Zemlje', ru: 'Страны'},
    type: {en: 'Type', sr: 'Tip', ru: 'Тип'},
    types: {en: 'Types', sr: 'Tipovi', ru: 'Типы'},
    distance: {en: 'Distance', sr: 'Distanca', ru: 'Дистанция'},
    search: {en: 'Search by name or city', sr: 'Pretraga po nazivu ili gradu', ru: 'Поиск по названию или городу'},
    showPast: {en: 'Show past', sr: 'Prikaži prošle', ru: 'Показать прошедшие'},
    resetFilters: {en: 'Reset filters', sr: 'Resetuj filtere', ru: 'Сбросить фильтр'},
    total: {en: 'Total: {count}', sr: 'Ukupno: {count}', ru: 'Всего {count}'},
    noMatch: {
        en: 'No races match these filters.',
        sr: 'Nema trka za izabrane filtere.',
        ru: 'Нет соревнований по этим фильтрам.',
    },
    loading: {en: 'Loading…', sr: 'Učitavanje…', ru: 'Загрузка…'},
    loadError: {
        en: 'Could not load races. Please try again later.',
        sr: 'Nije moguće učitati trke. Pokušajte ponovo kasnije.',
        ru: 'Не удалось загрузить соревнования. Попробуйте позже.',
    },
    regTill: {en: 'reg. till {date}', sr: 'prijave do {date}', ru: 'рег. до {date}'},
    cancelled: {en: 'Cancelled', sr: 'Otkazano', ru: 'Отменено'},
    km: {en: 'km', sr: 'km', ru: 'км'},
    sources: {en: 'Sources:', sr: 'Izvori:', ru: 'Источники:'},
    website: {en: 'Website', sr: 'Sajt', ru: 'Сайт'},
    facebook: {en: 'Facebook', sr: 'Facebook', ru: 'Facebook'},
    instagram: {en: 'Instagram', sr: 'Instagram', ru: 'Instagram'},
    email: {en: 'Email', sr: 'Email', ru: 'Почта'},
    typeTrail: {en: 'Trail', sr: 'Trail', ru: 'Трейл'},
    typeAsphalt: {en: 'Asphalt', sr: 'Asfalt', ru: 'Асфальт'},
    typeOCR: {en: 'OCR', sr: 'OCR', ru: 'OCR'},
    typeRogaine: {en: 'Rogaine', sr: 'Rogejning', ru: 'Рогейн'},
    typeOrienteering: {en: 'Orienteering', sr: 'Orijentiring', ru: 'Ориентирование'},
    typeOther: {en: 'Other', sr: 'Ostalo', ru: 'Другое'},
    favoritesOnly: {en: 'Favorites', sr: 'Omiljeno', ru: 'Избранное'},
    favoriteAdd: {en: 'Add to favorites', sr: 'Dodaj u omiljeno', ru: 'Добавить в избранное'},
    favoriteRemove: {en: 'Remove from favorites', sr: 'Ukloni iz omiljenog', ru: 'Убрать из избранного'},
    favoritesEmpty: {
        en: 'No favorites yet. Tap the star next to a race to add it.',
        sr: 'Još nema omiljenih. Dodirnite zvezdicu pored trke da je dodate.',
        ru: 'Пока ничего нет. Нажмите звезду у соревнования, чтобы добавить его.',
    },
    favoriteAdded: {en: 'Added to favorites', sr: 'Dodato u omiljeno', ru: 'Добавлено в избранное'},
    favoriteError: {
        en: 'Could not save the favorite. Please try again.',
        sr: 'Nije moguće sačuvati omiljeno. Pokušajte ponovo.',
        ru: 'Не удалось сохранить избранное. Попробуйте ещё раз.',
    },
    favoriteLoginText: {
        en: 'Log in to save favorite races. We will e-mail you a link, no password needed.',
        sr: 'Prijavite se da biste sačuvali omiljene trke. Poslaćemo vam link na e-poštu, bez lozinke.',
        ru: 'Войдите, чтобы сохранять избранные соревнования. Пришлём ссылку на почту, пароль не нужен.',
    },
    calendarPrompt: {
        en: 'Add your favorites to your calendar →',
        sr: 'Dodajte omiljene u svoj kalendar →',
        ru: 'Добавить избранное в свой календарь →',
    },
    favoriteLogin: {en: 'Log in', sr: 'Prijava', ru: 'Войти'},
    favoriteNotNow: {en: 'Not now', sr: 'Ne sada', ru: 'Не сейчас'},
};

const COUNT_FORMS = {
    en: {one: '{n} race', other: '{n} races'},
    sr: {one: '{n} trka', few: '{n} trke', other: '{n} trka'},
    ru: {one: '{n} соревнование', few: '{n} соревнования', many: '{n} соревнований', other: '{n} соревнования'},
};

function t(lang, key, params) {
    const entry = STRINGS[key];
    if (!entry) {
        return key;
    }
    return fillPlaceholders(entry[lang] || entry.en || key, params);
}

function formatCount(lang, n) {
    const forms = COUNT_FORMS[lang] || COUNT_FORMS.en;
    const category = new Intl.PluralRules(LOCALES[lang] || LOCALES.en).select(n);
    return fillPlaceholders(forms[category] || forms.other, {n});
}

// Country codes are separated by commas ('RS,ME'); a single code is the legacy one-country form.
function parseCountries(value) {
    const codes = (value || '').split(',').filter((code) => /^[A-Z]{2}$/u.test(code));
    return [...new Set(codes)];
}

// Race types are separated by commas ('Trail,OCR'); a single type is the legacy one-type form.
function parseTypes(value) {
    const types = (value || '').split(',').filter((type) => TYPES.includes(type));
    return [...new Set(types)];
}

function parseHash(hashString) {
    const params = new URLSearchParams((hashString || '').replace(/^#/u, ''));
    const lang = params.get('lang');
    const distance = params.get('d') || '';
    return {
        lang: LANGUAGES.includes(lang) ? lang : null,
        countries: parseCountries(params.get('c')),
        types: parseTypes(params.get('t')),
        distance: DISTANCE_RANGES.some((range) => range.key === distance) ? distance : '',
        query: params.get('q') || '',
        past: params.get('past') === '1',
        favoritesOnly: params.get('fav') === '1',
    };
}

function serializeHash(state) {
    const params = new URLSearchParams();
    if (state.lang) {
        params.set('lang', state.lang);
    }
    if (state.countries && state.countries.length) {
        params.set('c', state.countries.join(','));
    }
    if (state.types && state.types.length) {
        params.set('t', state.types.join(','));
    }
    if (state.distance) {
        params.set('d', state.distance);
    }
    if (state.query) {
        params.set('q', state.query);
    }
    if (state.past) {
        params.set('past', '1');
    }
    if (state.favoritesOnly) {
        params.set('fav', '1');
    }
    // Keep commas readable in the URL: '#c=RS,ME' instead of '#c=RS%2CME'.
    return params.toString().replace(/%2C/gu, ',');
}

// While "Show past" is off the page asks the API for races starting from today. The API filters by the start
// date of a competition, so a multi-day race that started earlier is not returned until "Show past" is on.
const ACTUAL_LOOKBACK_DAYS = 0;

// ISO date the "actual" range starts from, or null when todayIso is not a valid date.
function actualRangeStart(todayIso, lookbackDays = ACTUAL_LOOKBACK_DAYS) {
    const date = isoToUtcDate(todayIso);
    if (!date) {
        return null;
    }
    date.setUTCDate(date.getUTCDate() - lookbackDays);
    return date.toISOString().slice(0, 10);
}

// The last day of a race: the latest of its start date and the start dates of its distances.
function lastDay(competition) {
    let last = competition.startDate;
    for (const distance of competition.distances || []) {
        if (distance.startDate && distance.startDate > last) {
            last = distance.startDate;
        }
    }
    return last;
}

function isPast(competition, todayIso) {
    return lastDay(competition) < todayIso;
}

function normalizeText(s) {
    return (s || '')
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase()
        .replace(/đ/gu, 'dj');
}

function inDistanceRange(km, range) {
    if (range.key === DISTANCE_RANGES[0].key) {
        return km >= range.min && km <= range.max;
    }
    return km > range.min && km <= range.max;
}

function matchesDistance(competition, distanceKey) {
    const range = DISTANCE_RANGES.find((r) => r.key === distanceKey);
    if (!range) {
        return true;
    }
    // A distance without kilometres (a rogaine in hours) never matches a kilometre range.
    return (competition.distances || []).some(
        (d) => d.km !== null && d.km !== undefined && inDistanceRange(Number(d.km), range)
    );
}

// `favorites` is a Set of competition ids; it matters only while state.favoritesOnly is on.
function matchesFilters(competition, state, todayIso, favorites) {
    if (!state.past && isPast(competition, todayIso)) {
        return false;
    }
    if (state.favoritesOnly && !(favorites && favorites.has(competition.id))) {
        return false;
    }
    if (state.countries.length && !(competition.country && state.countries.includes(competition.country.code))) {
        return false;
    }
    if (state.types.length && !state.types.includes(competition.type)) {
        return false;
    }
    if (state.distance && !matchesDistance(competition, state.distance)) {
        return false;
    }
    if (state.query) {
        const haystack = normalizeText(`${competition.name} ${competition.city || ''}`);
        if (!haystack.includes(normalizeText(state.query.trim()))) {
            return false;
        }
    }
    return true;
}

function formatKm(km) {
    return String(Number(Math.round(Number(km) * 100) / 100));
}

// Parts like {km: '12', gain: '+400'}; the view joins them and appends the unit once at the end.
// A distance with a description (a rogaine: '6 hours') is just {description}: the text replaces km and gain.
function formatGain(elevationGainM) {
    return elevationGainM === null || elevationGainM === undefined ? '' : `+${elevationGainM}`;
}

function formatDistances(distances) {
    return (distances || [])
        .map((distance) => {
            const description = (distance.description || '').trim();
            if (description) {
                return {description};
            }
            if (distance.km === null || distance.km === undefined) {
                return null;
            }
            return {
                km: formatKm(distance.km),
                gain: formatGain(distance.elevationGainM),
            };
        })
        .filter(Boolean);
}

// Each distance with a description or a gain gets its own line; consecutive plain distances share one line.
function groupDistanceLines(parts) {
    const lines = [];
    for (const part of parts) {
        if (part.description) {
            lines.push({description: part.description});
            continue;
        }
        const last = lines[lines.length - 1];
        if (!part.gain && last && last.kms && !last.gain) {
            last.kms.push(part.km);
        } else {
            lines.push({kms: [part.km], gain: part.gain});
        }
    }
    return lines;
}

// Re-check of the API data on the client: only http(s) web links and mailto: emails are allowed.
function safeHref(link) {
    const url = link && link.url ? String(link.url) : '';
    if (link && ['website', 'facebook', 'instagram'].includes(link.type)) {
        return /^https?:\/\//iu.test(url) ? url : null;
    }
    if (link && link.type === 'email') {
        return /^mailto:/iu.test(url) ? url : null;
    }
    return null;
}

// Tooltip of a link icon: "Website: host" / "Email: address"; other types keep the plain label.
function linkTitle(lang, link) {
    const label = t(lang, link.type);
    const url = link && link.url ? String(link.url) : '';
    let detail = '';
    if (link.type === 'website') {
        try {
            detail = new URL(url).hostname;
        } catch {
            detail = '';
        }
    } else if (link.type === 'email') {
        detail = url.replace(/^mailto:/iu, '').split('?')[0];
        try {
            detail = decodeURIComponent(detail);
        } catch {
            // keep the raw text
        }
    }
    return detail ? `${label}: ${detail}` : label;
}

// A star clicked while signed out is remembered in localStorage across the sign-in (the e-mailed link often opens
// in another tab, so sessionStorage would not do). It is valid for an hour, like the link itself is for 30 minutes.
const PENDING_FAVORITE_TTL_MS = 60 * 60 * 1000;

function serializePendingFavorite(competitionId, nowMs) {
    return JSON.stringify({id: competitionId, at: nowMs});
}

// The competition id to star after signing in, or null for a missing, malformed or expired record.
function parsePendingFavorite(raw, nowMs) {
    if (!raw) {
        return null;
    }
    let data;
    try {
        data = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!data || !Number.isInteger(data.id) || data.id <= 0 || !Number.isFinite(data.at)) {
        return null;
    }
    const age = nowMs - data.at;
    return age >= 0 && age <= PENDING_FAVORITE_TTL_MS ? data.id : null;
}

// The line "add your favorites to your calendar" under the list: only while the favorites filter is on, for a
// signed-in visitor who has no calendar feed yet (calendarFeed === false; null means the server did not say).
function showCalendarPrompt({favoritesOnly, signedIn, calendarFeed}) {
    return Boolean(favoritesOnly && signedIn && calendarFeed === false);
}

// The races visible when the favorites filter is on: the count shown on its chip.
function countFavorites(competitions, state, todayIso, favorites) {
    return competitions.filter(
        (competition) => favorites.has(competition.id) && (state.past || !isPast(competition, todayIso))
    ).length;
}

export {
    DISTANCE_LABEL_KEYS,
    PENDING_FAVORITE_TTL_MS,
    countFavorites,
    showCalendarPrompt,
    parsePendingFavorite,
    serializePendingFavorite,
    actualRangeStart,
    DISTANCE_RANGES,
    TYPES,
    countryColor,
    formatCount,
    formatDistances,
    groupDistanceLines,
    inDistanceRange,
    isPast,
    linkTitle,
    matchesFilters,
    parseHash,
    safeHref,
    serializeHash,
    t,
};
