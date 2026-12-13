import './races.css';
import {HTML_LANG, LOCALES, isoToUtcDate} from './pageLogic';
import {flagUrl} from './racesFlags';
import {
    DISTANCE_LABEL_KEYS,
    DISTANCE_RANGES,
    TYPES,
    actualRangeStart,
    countryColor,
    formatCount,
    formatDistances,
    groupDistanceLines,
    countFavorites,
    isPast,
    linkTitle,
    matchesFilters,
    parseHash,
    parsePendingFavorite,
    safeHref,
    serializeHash,
    serializePendingFavorite,
    showCalendarPrompt,
    t,
} from './racesLogic';

// Same path in dev (webpack proxy to IIS Express) and production (public/races-api.ashx on this origin).
const API_URL = new URL('/races-api.ashx/competitions', window.location.origin).href;
const FAVORITES_API_URL = new URL('/auth-api.ashx/favorites', window.location.origin).href;
const FAVORITE_API_URL = new URL('/auth-api.ashx/favorite', window.location.origin).href;
const PENDING_FAVORITE_KEY = 'rbPendingFavorite';
const TOAST_MS = 3000;
const PULSE_DELAY_MS = 300;
const TIME_ZONE = 'Europe/Belgrade';
const LINK_ORDER = ['website', 'facebook', 'instagram', 'email'];

// 'actual': only upcoming and running races (fast first load); 'all': what the API returns by default,
// past races included. 'all' is requested when "Show past" is turned on.
const SCOPE_ACTUAL = 'actual';
const SCOPE_ALL = 'all';

// Constant icon markup; the only place where innerHTML is used (never for API data).
const SVG_OPEN = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">';
const STROKE_OPEN = '<g fill="none" stroke="currentColor" stroke-width="1.2">';
const ICONS = {
    website:
        `${SVG_OPEN}${STROKE_OPEN}<circle cx="8" cy="8" r="6.5"/>` +
        '<ellipse cx="8" cy="8" rx="3" ry="6.5"/><path d="M1.5 8h13"/></g></svg>',
    facebook:
        `${SVG_OPEN}<rect x="1" y="1" width="14" height="14" rx="3" fill="currentColor"/>` +
        '<path d="M9 15V9.2h1.8l.3-2.1H9V5.9c0-.6.2-1 1-1h1.2V3.1C11 3.1 10.4 3 9.7 3' +
        ' 8.2 3 7.2 3.9 7.2 5.6v1.5H5.4v2.1h1.8V15z" fill="#fff"/></svg>',
    instagram:
        `${SVG_OPEN}${STROKE_OPEN}<rect x="1.5" y="1.5" width="13" height="13" rx="4"/>` +
        '<circle cx="8" cy="8" r="3"/></g><circle cx="12" cy="4" r="0.9" fill="currentColor"/></svg>',
    email:
        `${SVG_OPEN}${STROKE_OPEN}<rect x="1.5" y="3" width="13" height="10" rx="1.5"/>` +
        '<path d="M2 4.2l6 5 6-5"/></g></svg>',
};

const els = {
    country: document.getElementById('filter-country'),
    countryToggle: document.getElementById('country-toggle'),
    countryMenu: document.getElementById('country-menu'),
    type: document.getElementById('filter-type'),
    typeToggle: document.getElementById('type-toggle'),
    typeMenu: document.getElementById('type-menu'),
    distance: document.getElementById('filter-distance'),
    search: document.getElementById('filter-search'),
    past: document.getElementById('filter-past'),
    fav: document.getElementById('filter-fav'),
    favCount: document.getElementById('fav-count'),
    calendar: document.getElementById('races-calendar'),
    reset: document.getElementById('filter-reset'),
    count: document.getElementById('races-count'),
    list: document.getElementById('races-list'),
    updated: document.getElementById('races-updated'),
};

let competitions = [];
let countryItems = []; // [{code, label}] sorted by label; the options of the country filter
let updatedAt = null;
let loaded = false;
let loadedScope = null; // scope of the data in `competitions`
let pendingScope = null; // scope of the request in flight
let requestId = 0;
let state = parseHash(window.location.hash.slice(1));
let lang = 'en';
// Signed in is judged by the readable marker cookie of the sign-in (auth-api.ashx); the server decides for real.
let signedIn = /(?:^|;\s*)rbAuth=1(?:;|$)/u.test(document.cookie);
let favorites = new Set(); // ids of the starred competitions of the signed-in visitor
let calendarFeed = null; // does the visitor have a calendar feed (true/false); null = unknown
let popover = null;
let popoverAnchor = null;
let toast = null;
let toastTimer = 0;

function todayIso() {
    return new Date().toLocaleDateString('sv-SE', {timeZone: TIME_ZONE});
}

function formatIsoDate(iso, options) {
    const date = isoToUtcDate(iso);
    return date ? date.toLocaleDateString(LOCALES[lang], {...options, timeZone: 'UTC'}) : iso;
}

function capitalize(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

// The language is one for the whole site: the menu (public/site-menu.js) owns it and announces its changes.
const siteMenu = window.RunBalkanSiteMenu;

function countryLabel(code, fallbackName) {
    if (typeof Intl.DisplayNames === 'function') {
        try {
            const label = new Intl.DisplayNames([LOCALES[lang]], {type: 'region'}).of(code);
            if (label) {
                return label;
            }
        } catch (e) {
            // Unknown region code: fall through to the API name.
        }
    }
    return fallbackName || code;
}

function updateHash() {
    const serialized = serializeHash({...state, lang});
    const url = serialized ? `#${serialized}` : window.location.pathname + window.location.search;
    window.history.replaceState(null, '', url);
}

function readControls() {
    state = {
        ...state,
        distance: els.distance.value,
        query: els.search.value,
        past: els.past.checked,
        favoritesOnly: els.fav.checked,
    };
}

function setOptionText(select, value, text) {
    for (const option of select.options) {
        if (option.value === value) {
            option.textContent = text;
        }
    }
}

function createCountryOption(code, labelText, flagCode) {
    const label = document.createElement('label');
    label.className = 'country-option';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = code;
    label.appendChild(input);
    const url = flagCode ? flagUrl(flagCode) : null;
    if (url) {
        const flag = document.createElement('img');
        flag.className = 'race-flag';
        flag.src = url;
        flag.alt = '';
        label.appendChild(flag);
    }
    label.appendChild(document.createTextNode(labelText));
    return label;
}

// Shows the selected countries on the toggle button and keeps the checkboxes in step with the state.
function syncCountryControl() {
    for (const input of els.countryMenu.querySelectorAll('input')) {
        input.checked = input.value ? state.countries.includes(input.value) : state.countries.length === 0;
    }
    let text = t(lang, 'allCountries');
    if (state.countries.length === 1) {
        const item = countryItems.find((i) => i.code === state.countries[0]);
        text = item ? item.label : countryLabel(state.countries[0]);
    } else if (state.countries.length > 1) {
        text = `${t(lang, 'countries')}: ${state.countries.length}`;
    }
    els.countryToggle.textContent = text;
}

// Same dropdown with checkboxes as the country filter, over the fixed list of race types.
function syncTypeControl() {
    for (const input of els.typeMenu.querySelectorAll('input')) {
        input.checked = input.value ? state.types.includes(input.value) : state.types.length === 0;
    }
    let text = t(lang, 'allTypes');
    if (state.types.length === 1) {
        text = t(lang, `type${state.types[0]}`);
    } else if (state.types.length > 1) {
        text = `${t(lang, 'types')}: ${state.types.length}`;
    }
    els.typeToggle.textContent = text;
}

function buildTypeOptions() {
    els.typeMenu.textContent = '';
    els.typeMenu.appendChild(createCountryOption('', t(lang, 'allTypes'), null));
    for (const type of TYPES) {
        els.typeMenu.appendChild(createCountryOption(type, t(lang, `type${type}`), null));
    }
    syncTypeControl();
}

function buildCountryOptions() {
    const names = new Map();
    for (const competition of competitions) {
        if (competition.country && !names.has(competition.country.code)) {
            names.set(competition.country.code, competition.country.name);
        }
    }
    countryItems = [...names].map(([code, countryName]) => ({code, label: countryLabel(code, countryName)}));
    countryItems.sort((a, b) => a.label.localeCompare(b.label, LOCALES[lang]));

    els.countryMenu.textContent = '';
    els.countryMenu.appendChild(createCountryOption('', t(lang, 'allCountries'), null));
    for (const item of countryItems) {
        els.countryMenu.appendChild(createCountryOption(item.code, item.label, item.code));
    }
    if (loaded) {
        state.countries = state.countries.filter((code) => names.has(code));
    }
    syncCountryControl();
}

function writeControls() {
    syncCountryControl();
    syncTypeControl();
    els.distance.value = state.distance;
    els.search.value = state.query;
    els.past.checked = state.past;
    els.fav.checked = state.favoritesOnly && signedIn;
}

function applyStaticTexts() {
    for (const el of document.querySelectorAll('[data-i18n]')) {
        el.textContent = t(lang, el.dataset.i18n);
    }
    for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
        el.placeholder = t(lang, el.dataset.i18nPlaceholder);
    }
    for (const el of document.querySelectorAll('[data-i18n-aria]')) {
        el.setAttribute('aria-label', t(lang, el.dataset.i18nAria));
    }
    buildTypeOptions();
    setOptionText(els.distance, '', t(lang, 'anyDistance'));
    for (const range of DISTANCE_RANGES) {
        setOptionText(els.distance, range.key, t(lang, DISTANCE_LABEL_KEYS[range.key]));
    }
}

function applyUpdated() {
    if (!updatedAt) {
        els.updated.textContent = '';
        return;
    }
    const date = new Date(updatedAt).toLocaleDateString(LOCALES[lang], {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
    els.updated.textContent = t(lang, 'updated', {date});
}

function createMessage(key) {
    const p = document.createElement('p');
    p.className = 'races-message';
    p.textContent = t(lang, key);
    return p;
}

function createDateCell(competition) {
    const cell = document.createElement('div');
    cell.className = 'race-date';
    cell.textContent = formatIsoDate(competition.startDate, {weekday: 'short', day: 'numeric', month: 'short'});
    if (competition.registrationDeadline) {
        const reg = document.createElement('div');
        reg.className = 'race-reg';
        const date = formatIsoDate(competition.registrationDeadline, {day: 'numeric', month: 'short'});
        reg.textContent = t(lang, 'regTill', {date});
        cell.appendChild(reg);
    }
    return cell;
}

function setStarState(button, isFavorite) {
    button.textContent = isFavorite ? '★' : '☆';
    button.setAttribute('aria-pressed', String(isFavorite));
    const title = t(lang, isFavorite ? 'favoriteRemove' : 'favoriteAdd');
    button.title = title;
    button.setAttribute('aria-label', title);
}

function createStarButton(competition) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'race-star';
    button.dataset.id = String(competition.id);
    setStarState(button, favorites.has(competition.id));
    return button;
}

function updateStars(id) {
    for (const button of els.list.querySelectorAll('.race-star')) {
        if (button.dataset.id === String(id)) {
            setStarState(button, favorites.has(id));
        }
    }
}

function updateFavCount() {
    if (!signedIn) {
        els.favCount.textContent = '';
        return;
    }
    const count = countFavorites(competitions, state, todayIso(), favorites);
    els.favCount.textContent = ` (${count})`;
}

function createNameCell(competition) {
    const cell = document.createElement('div');
    cell.className = 'race-name';
    // Name links to the website; without one, fall back to Facebook, then Instagram.
    let href = null;
    for (const type of ['website', 'facebook', 'instagram']) {
        for (const link of competition.links.filter((l) => l.type === type)) {
            href = href || safeHref(link);
        }
    }
    let el;
    if (href) {
        el = document.createElement('a');
        el.href = href;
        el.target = '_blank';
        el.rel = 'noopener noreferrer';
    } else {
        el = document.createElement('span');
    }
    el.textContent = competition.name;
    el.title = competition.description ? `${competition.name}\n\n${competition.description}` : competition.name;
    cell.appendChild(createStarButton(competition));
    // The badge goes first so that the ellipsis of a long name never hides it.
    if (competition.cancelled) {
        const badge = document.createElement('span');
        badge.className = 'race-cancelled';
        badge.textContent = t(lang, 'cancelled');
        cell.appendChild(badge);
    }
    cell.appendChild(el);
    return cell;
}

function createPlaceCell(competition) {
    const cell = document.createElement('div');
    cell.className = 'race-place';
    if (competition.country) {
        const {code, name: countryName} = competition.country;
        const label = countryLabel(code, countryName);
        const url = flagUrl(code);
        if (url) {
            const flag = document.createElement('img');
            flag.className = 'race-flag';
            flag.src = url;
            flag.alt = code;
            flag.title = label;
            cell.appendChild(flag);
        } else {
            const badge = document.createElement('span');
            badge.className = 'race-country';
            badge.textContent = code;
            badge.style.backgroundColor = countryColor(code);
            badge.title = label;
            cell.appendChild(badge);
        }
    }
    if (competition.city) {
        cell.appendChild(document.createTextNode(competition.city));
    }
    return cell;
}

function createTypeCell(competition) {
    const cell = document.createElement('div');
    cell.className = 'race-type';
    const badge = document.createElement('span');
    const known = TYPES.includes(competition.type);
    badge.className = `race-badge race-badge--${known ? competition.type.toLowerCase() : 'other'}`;
    badge.textContent = known ? t(lang, `type${competition.type}`) : competition.type;
    cell.appendChild(badge);
    return cell;
}

function createDistancesCell(competition) {
    const cell = document.createElement('div');
    cell.className = 'race-distances';
    for (const line of groupDistanceLines(formatDistances(competition.distances))) {
        const lineEl = document.createElement('div');
        lineEl.className = 'race-distance-line';
        if (line.description) {
            lineEl.textContent = line.description;
            cell.appendChild(lineEl);
            continue;
        }
        lineEl.textContent = `${line.kms.join(', ')} ${t(lang, 'km')}`;
        if (line.gain) {
            const gain = document.createElement('small');
            gain.className = 'race-gain';
            gain.textContent = ` ${line.gain}`;
            lineEl.appendChild(gain);
        }
        cell.appendChild(lineEl);
    }
    return cell;
}

function createLinkEl(link) {
    const href = safeHref(link);
    if (!href) {
        return null;
    }
    const a = document.createElement('a');
    a.className = 'race-link';
    a.href = href;
    const title = linkTitle(lang, link);
    a.title = title;
    a.setAttribute('aria-label', title);
    if (link.type !== 'email') {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
    }
    a.innerHTML = ICONS[link.type];
    return a;
}

function createLinksCell(competition) {
    const cell = document.createElement('div');
    cell.className = 'race-links';
    for (const type of LINK_ORDER) {
        for (const link of competition.links.filter((l) => l.type === type)) {
            const el = createLinkEl(link);
            if (el) {
                cell.appendChild(el);
            }
        }
    }
    return cell;
}

function createRow(competition, today) {
    const row = document.createElement('div');
    const classes = ['race'];
    if (isPast(competition, today)) {
        classes.push('race--past');
    }
    if (competition.cancelled) {
        classes.push('race--cancelled');
    }
    row.className = classes.join(' ');
    row.appendChild(createDateCell(competition));
    row.appendChild(createNameCell(competition));
    row.appendChild(createPlaceCell(competition));
    row.appendChild(createTypeCell(competition));
    row.appendChild(createDistancesCell(competition));
    row.appendChild(createLinksCell(competition));
    return row;
}

function createMonthHeader(competition) {
    const header = document.createElement('div');
    header.className = 'races-month';
    header.textContent = capitalize(formatIsoDate(competition.startDate, {month: 'long', year: 'numeric'}));
    return header;
}

function hasActiveFilters() {
    return Boolean(
        state.countries.length ||
            state.types.length ||
            state.distance ||
            state.query ||
            state.past ||
            state.favoritesOnly
    );
}

// Makes the calendar line pulse. It waits for the next frame and a short pause, so the pulse does not run out
// while the browser is still busy building the list (right after a page load).
function pulseCalendarPrompt() {
    els.calendar.classList.remove('is-pulsing');
    window.requestAnimationFrame(() => {
        window.setTimeout(() => {
            if (!els.calendar.hidden) {
                els.calendar.classList.add('is-pulsing');
            }
        }, PULSE_DELAY_MS);
    });
}

function onCalendarAnimationEnd(e) {
    if (e.animationName === 'races-calendar-pulse') {
        els.calendar.classList.remove('is-pulsing');
    }
}

function render() {
    els.reset.disabled = !hasActiveFilters();
    if (!loaded) {
        return;
    }
    const today = todayIso();
    // A link with the favorites filter means nothing to a visitor who is not signed in.
    const effective = signedIn ? state : {...state, favoritesOnly: false};
    const shown = competitions.filter((competition) => matchesFilters(competition, effective, today, favorites));
    const fragment = document.createDocumentFragment();
    let currentMonth = '';
    for (const competition of shown) {
        const month = competition.startDate.slice(0, 7);
        if (month !== currentMonth) {
            currentMonth = month;
            fragment.appendChild(createMonthHeader(competition));
        }
        fragment.appendChild(createRow(competition, today));
    }
    if (shown.length === 0) {
        const noFavorites = effective.favoritesOnly && favorites.size === 0;
        fragment.appendChild(createMessage(noFavorites ? 'favoritesEmpty' : 'noMatch'));
    }
    els.list.textContent = '';
    els.list.appendChild(fragment);
    els.count.textContent = t(lang, 'total', {count: formatCount(lang, shown.length)});
    updateFavCount();
    const showPrompt = showCalendarPrompt({favoritesOnly: state.favoritesOnly, signedIn, calendarFeed});
    const appears = showPrompt && els.calendar.hidden;
    els.calendar.hidden = !showPrompt;
    if (appears) {
        pulseCalendarPrompt();
    }
}

function applyLanguage() {
    document.documentElement.lang = HTML_LANG[lang];
    document.title = t(lang, 'pageTitle');
    applyStaticTexts();
    buildCountryOptions();
    applyUpdated();
    render();
}

function onSiteLangChange(langEvent) {
    if (langEvent.detail.lang === lang) {
        return;
    }
    lang = langEvent.detail.lang;
    updateHash();
    applyLanguage();
}

function showError() {
    els.list.textContent = '';
    els.list.appendChild(createMessage('loadError'));
}

function onDataLoaded(data, scope) {
    competitions = Array.isArray(data.competitions) ? data.competitions : [];
    updatedAt = data.updatedAt || null;
    loaded = true;
    loadedScope = scope;
    pendingScope = null;
    buildCountryOptions();
    applyUpdated();
    writeControls();
    render();
}

// The first day of the range for a scope (null = no lower bound). Computed once per load and used for both
// the races and the favorites, so that around midnight the two cannot disagree by a day.
function rangeFrom(scope) {
    return scope === SCOPE_ACTUAL ? actualRangeStart(todayIso()) : null;
}

function withFrom(baseUrl, from) {
    const url = new URL(baseUrl);
    if (from) {
        url.searchParams.set('from', from);
    }
    return url.href;
}

function showLoading() {
    els.list.textContent = '';
    els.list.appendChild(createMessage('loading'));
    els.count.textContent = '';
}

function setSignedOut() {
    signedIn = false;
    favorites = new Set();
    calendarFeed = null;
    if (typeof siteMenu.refresh === 'function') {
        siteMenu.refresh();
    }
    render();
}

function postFavorite(id, isFavorite) {
    return fetch(FAVORITE_API_URL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({competitionId: id, favorite: isFavorite}),
    });
}

function showToast(key) {
    if (!toast) {
        toast = document.createElement('div');
        toast.className = 'races-toast';
        toast.setAttribute('role', 'status');
        document.body.appendChild(toast);
    }
    toast.textContent = t(lang, key);
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
        toast.hidden = true;
    }, TOAST_MS);
}

function setFavorite(id, isFavorite) {
    if (isFavorite) {
        favorites.add(id);
    } else {
        favorites.delete(id);
    }
    updateStars(id);
    if (state.favoritesOnly) {
        render();
    } else {
        updateFavCount();
    }
}

function readPendingFavorite() {
    try {
        return parsePendingFavorite(window.localStorage.getItem(PENDING_FAVORITE_KEY), Date.now());
    } catch {
        return null;
    }
}

function writePendingFavorite(id) {
    try {
        if (id) {
            window.localStorage.setItem(PENDING_FAVORITE_KEY, serializePendingFavorite(id, Date.now()));
        }
    } catch {
        // Storage is blocked: the visitor just stars the race again after signing in.
    }
}

function clearPendingFavorite() {
    try {
        window.localStorage.removeItem(PENDING_FAVORITE_KEY);
    } catch {
        // Nothing to clear.
    }
}

// A star clicked before signing in is applied once, after the visitor came back signed in.
function applyPendingFavorite() {
    const id = readPendingFavorite();
    if (!signedIn || id === null) {
        return;
    }
    clearPendingFavorite();
    postFavorite(id, true)
        .then((response) => {
            if (response.ok) {
                setFavorite(id, true);
                showToast('favoriteAdded');
            } else if (response.status !== 404) {
                showToast('favoriteError');
            }
        })
        .catch(() => showToast('favoriteError'));
}

// The list is cached by the browser for an hour, the favorites are not. After the loader merges a duplicate the
// favorites already name the new master, which a cached list does not have yet: fetch the list once, bypassing
// the cache (this also refreshes the cached copy).
let staleReloadRequestId = 0;

function reloadIfListIsStale(from, id) {
    if (!loaded || id !== requestId || staleReloadRequestId === id) {
        return;
    }
    const known = new Set(competitions.map((competition) => competition.id));
    if (![...favorites].some((favoriteId) => !known.has(favoriteId))) {
        return;
    }
    staleReloadRequestId = id;
    fetch(withFrom(API_URL, from), {cache: 'reload'})
        .then((response) => {
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            return response.json();
        })
        .then((data) => {
            if (id === requestId) {
                onDataLoaded(data, loadedScope);
            }
        })
        .catch(() => {
            // Keep the cached list; the stars of unknown competitions simply stay hidden.
        });
}

function loadFavorites(from, id) {
    if (!signedIn) {
        return;
    }
    fetch(withFrom(FAVORITES_API_URL, from), {credentials: 'same-origin'})
        .then((response) => {
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            return response.json();
        })
        .then((data) => {
            if (id !== requestId) {
                return;
            }
            if (Array.isArray(data.ids)) {
                favorites = new Set(data.ids);
                calendarFeed = typeof data.calendarFeed === 'boolean' ? data.calendarFeed : null;
                render();
                applyPendingFavorite();
                reloadIfListIsStale(from, id);
            } else {
                setSignedOut();
            }
        })
        .catch(() => {
            // The races stay usable without the stars; the next load tries again.
        });
}

function closePopover() {
    if (!popover || popover.hidden) {
        return;
    }
    popover.hidden = true;
    if (popoverAnchor && popoverAnchor.isConnected) {
        popoverAnchor.focus();
    }
    popoverAnchor = null;
}

function onPopoverLoginClick() {
    writePendingFavorite(Number(popover.dataset.id));
    const back = window.location.pathname + window.location.search + window.location.hash;
    window.location.href = `/account.html?return=${encodeURIComponent(back)}`;
}

function buildPopover() {
    popover = document.createElement('div');
    popover.className = 'fav-popover';
    popover.setAttribute('role', 'dialog');
    popover.hidden = true;
    const text = document.createElement('p');
    text.dataset.role = 'text';
    const actions = document.createElement('div');
    actions.className = 'fav-popover-actions';
    const login = document.createElement('button');
    login.type = 'button';
    login.className = 'fav-popover-login';
    login.dataset.role = 'login';
    login.addEventListener('click', onPopoverLoginClick);
    const later = document.createElement('button');
    later.type = 'button';
    later.dataset.role = 'later';
    later.addEventListener('click', closePopover);
    actions.append(login, later);
    popover.append(text, actions);
    document.body.appendChild(popover);
}

// Asks a signed-out visitor to log in; id (optional) is the race to star afterwards.
function openLoginPrompt(anchor, id) {
    if (!popover) {
        buildPopover();
    }
    popover.dataset.id = id ? String(id) : '';
    popover.setAttribute('aria-label', t(lang, 'favoriteLogin'));
    popover.querySelector('[data-role="text"]').textContent = t(lang, 'favoriteLoginText');
    popover.querySelector('[data-role="login"]').textContent = t(lang, 'favoriteLogin');
    popover.querySelector('[data-role="later"]').textContent = t(lang, 'favoriteNotNow');
    popoverAnchor = anchor;
    popover.style.top = '';
    popover.style.left = '';
    popover.hidden = false;
    if (window.matchMedia('(min-width: 860px)').matches) {
        const rect = anchor.getBoundingClientRect();
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - popover.offsetWidth - 8));
        popover.style.left = `${left}px`;
        popover.style.top = `${Math.min(rect.bottom + 4, window.innerHeight - popover.offsetHeight - 8)}px`;
    }
    popover.querySelector('[data-role="login"]').focus();
}

function onStarClick(clickEvent) {
    const button = clickEvent.target.closest('.race-star');
    if (!button) {
        return;
    }
    const id = Number(button.dataset.id);
    if (!signedIn) {
        openLoginPrompt(button, id);
        return;
    }
    const isFavorite = !favorites.has(id);
    setFavorite(id, isFavorite);
    postFavorite(id, isFavorite)
        .then((response) => {
            if (response.ok) {
                return;
            }
            setFavorite(id, !isFavorite);
            if (response.status === 401) {
                setSignedOut();
                openLoginPrompt(button, id);
            } else if (response.status !== 404) {
                showToast('favoriteError');
            }
        })
        .catch(() => {
            setFavorite(id, !isFavorite);
            showToast('favoriteError');
        });
}

function onFavFilterChange() {
    if (els.fav.checked && !signedIn) {
        els.fav.checked = false;
        openLoginPrompt(els.fav, null);
        return;
    }
    state = {...state, favoritesOnly: els.fav.checked};
    updateHash();
    render();
}

function loadCompetitions(scope) {
    requestId += 1;
    const id = requestId;
    loaded = false;
    loadedScope = null;
    pendingScope = scope;
    showLoading();
    const from = rangeFrom(scope);
    loadFavorites(from, id);
    fetch(withFrom(API_URL, from))
        .then((response) => {
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }
            return response.json();
        })
        .then((data) => {
            // A newer request has been started since: its answer is the one to show.
            if (id === requestId) {
                onDataLoaded(data, scope);
                reloadIfListIsStale(from, id);
            }
        })
        .catch(() => {
            if (id === requestId) {
                pendingScope = null;
                showError();
            }
        });
}

function scopeCovers(available, needed) {
    return available === SCOPE_ALL || available === needed;
}

// Loads data only when the current "Show past" state needs more than is loaded or already requested.
// Turning "Show past" off needs no request: the loaded data is filtered on the client.
function ensureData() {
    const needed = state.past ? SCOPE_ALL : SCOPE_ACTUAL;
    if (!scopeCovers(loadedScope, needed) && !scopeCovers(pendingScope, needed)) {
        loadCompetitions(needed);
    }
}

function onFiltersChanged() {
    const wasPast = state.past;
    readControls();
    updateHash();
    if (state.past !== wasPast) {
        ensureData();
    }
    render();
}

function onResetClick() {
    state = {...state, countries: [], types: [], distance: '', query: '', past: false, favoritesOnly: false};
    writeControls();
    updateHash();
    render();
}

function setMenuOpen(menu, toggle, isOpen) {
    menu.hidden = !isOpen;
    toggle.setAttribute('aria-expanded', String(isOpen));
}

function setCountryMenuOpen(isOpen) {
    setMenuOpen(els.countryMenu, els.countryToggle, isOpen);
}

function setTypeMenuOpen(isOpen) {
    setMenuOpen(els.typeMenu, els.typeToggle, isOpen);
}

// Only one dropdown is open at a time.
function onCountryToggleClick() {
    setTypeMenuOpen(false);
    setCountryMenuOpen(els.countryMenu.hidden);
}

function onTypeToggleClick() {
    setCountryMenuOpen(false);
    setTypeMenuOpen(els.typeMenu.hidden);
}

function onTypeMenuChange(changeEvent) {
    const input = changeEvent.target;
    const selected = new Set(state.types);
    if (input.checked) {
        selected.add(input.value);
    } else {
        selected.delete(input.value);
    }
    // "All types" (empty value) clears the selection; it cannot be unchecked on its own.
    state.types = input.value ? TYPES.filter((type) => selected.has(type)) : [];
    syncTypeControl();
    updateHash();
    render();
}

function onCountryMenuChange(changeEvent) {
    const input = changeEvent.target;
    const selected = new Set(state.countries);
    if (input.checked) {
        selected.add(input.value);
    } else {
        selected.delete(input.value);
    }
    // "All countries" (empty value) clears the selection; it cannot be unchecked on its own.
    state.countries = input.value ? countryItems.map((i) => i.code).filter((code) => selected.has(code)) : [];
    syncCountryControl();
    updateHash();
    render();
}

function onDocumentClick(clickEvent) {
    if (
        popover &&
        !popover.hidden &&
        !popover.contains(clickEvent.target) &&
        !clickEvent.target.closest('.race-star') &&
        !els.fav.contains(clickEvent.target)
    ) {
        closePopover();
    }
    if (!els.countryMenu.hidden && !els.country.contains(clickEvent.target)) {
        setCountryMenuOpen(false);
    }
    if (!els.typeMenu.hidden && !els.type.contains(clickEvent.target)) {
        setTypeMenuOpen(false);
    }
}

function onDocumentKeydown(keyEvent) {
    if (keyEvent.key !== 'Escape') {
        return;
    }
    closePopover();
    if (!els.countryMenu.hidden) {
        setCountryMenuOpen(false);
        els.countryToggle.focus();
    }
    if (!els.typeMenu.hidden) {
        setTypeMenuOpen(false);
        els.typeToggle.focus();
    }
}

function onHashChange() {
    const parsed = parseHash(window.location.hash.slice(1));
    const newLang = parsed.lang || lang;
    const langChanged = newLang !== lang;
    lang = newLang;
    state = parsed;
    if (langChanged) {
        siteMenu.setLang(lang, {persist: false});
    }
    ensureData();
    if (langChanged) {
        applyLanguage();
    } else {
        buildCountryOptions();
        render();
    }
    writeControls();
}

function start() {
    if (state.lang) {
        // A language in the link is shown, but does not replace the visitor's own choice.
        siteMenu.setLang(state.lang, {persist: false});
    }
    lang = siteMenu.getLang();
    applyLanguage();
    writeControls();

    for (const control of [els.distance, els.past]) {
        control.addEventListener('change', onFiltersChanged);
    }
    els.calendar.addEventListener('animationend', onCalendarAnimationEnd);
    els.countryToggle.addEventListener('click', onCountryToggleClick);
    els.countryMenu.addEventListener('change', onCountryMenuChange);
    els.typeToggle.addEventListener('click', onTypeToggleClick);
    els.typeMenu.addEventListener('change', onTypeMenuChange);
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('keydown', onDocumentKeydown);
    els.search.addEventListener('input', onFiltersChanged);
    els.fav.addEventListener('change', onFavFilterChange);
    els.list.addEventListener('click', onStarClick);
    els.reset.addEventListener('click', onResetClick);
    window.addEventListener(siteMenu.LANG_EVENT, onSiteLangChange);
    window.addEventListener('hashchange', onHashChange);

    ensureData();
}

start();
