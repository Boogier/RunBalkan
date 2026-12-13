// Pure logic of the account page (no DOM): input checks, the link token, the return path, which request to
// start with, error keys and the i18n dictionary.

import {LOCALES, fillPlaceholders} from './pageLogic';

const MAX_EMAIL_LENGTH = 254;
const MAX_RETURN_LENGTH = 2000;
// 32 random bytes as base64url, the same pattern as in public/auth-api.ashx.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/u;

function isValidEmail(text) {
    const email = String(text || '').trim();
    return email.length > 0 && email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
}

// Only a path of this site: it starts with one "/" and has no control characters (browsers drop tabs and line
// breaks from a URL, so "/<tab>/host" would become "//host"). The same rule as in public/auth-api.ashx.
function isLocalPath(value) {
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_RETURN_LENGTH) {
        return false;
    }
    if (value[0] !== '/' || value[1] === '/' || value[1] === '\\') {
        return false;
    }
    return !CONTROL_CHARS.test(value);
}

// The token of the e-mailed link: "#token=<43 characters>". Null when there is none or it is malformed.
function parseHashToken(hash) {
    const params = new URLSearchParams(String(hash || '').replace(/^#/u, ''));
    const token = params.get('token');
    return token !== null && TOKEN_PATTERN.test(token) ? token : null;
}

// "?return=/races.html#d=..." (the page the visitor came from); null when absent or not a path of this site.
function parseReturnParam(search) {
    const value = new URLSearchParams(String(search || '')).get('return');
    return isLocalPath(value) ? value : null;
}

// What the page does first: exchange the token of a link, or ask who is signed in.
function initialAction(hash) {
    const token = parseHashToken(hash);
    if (token) {
        return {type: 'confirm', token};
    }
    // A malformed token is still removed from the address, but there is nothing to exchange.
    return {type: 'me', dirtyHash: /(^|[#&])token=/u.test(String(hash || ''))};
}

function loginRequestBody(email, lang, returnTo) {
    return {email: String(email).trim(), lang, returnTo: isLocalPath(returnTo) ? returnTo : null};
}

// The error of a failed login request as {key, params}. A 429 carries retryAfterMinutes: too many unused links
// were requested in the last hour, and the visitor is told how long to wait.
function loginError(httpStatus, data) {
    if (httpStatus === 400) {
        return {key: 'errInvalidEmail'};
    }
    if (httpStatus === 429) {
        const minutes = Number(data && data.retryAfterMinutes);
        return Number.isInteger(minutes) && minutes > 0
            ? {key: 'errTooManyWait', params: {minutes}}
            : {key: 'errTooMany'};
    }
    return {key: 'errServer'};
}

function confirmErrorKey(httpStatus) {
    return httpStatus === 400 ? 'errLink' : 'errServer';
}

// Where a successful confirmation leads: the returnTo of the answer if it is a path of this site, else the cabinet.
function afterConfirm(answer) {
    const returnTo = answer && answer.returnTo;
    return isLocalPath(returnTo) ? {type: 'redirect', url: returnTo} : {type: 'cabinet'};
}

// The address of the calendar feed (public/calendar.ashx): <site>/calendar.ashx/<43-character token>.ics
const FEED_URL_PATTERN = /^https?:\/\/[^\s/]+\/calendar\.ashx\/[A-Za-z0-9_-]{43}\.ics$/u;

// The feed address of the server's answer, or null when it does not look like one (it goes into links).
function safeFeedUrl(url) {
    return typeof url === 'string' && FEED_URL_PATTERN.test(url) ? url : null;
}

// The same address for calendar apps that subscribe through the webcal scheme.
function webcalUrl(url) {
    return String(url).replace(/^https?:\/\//u, 'webcal://');
}

function googleCalendarUrl(url) {
    return `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl(url))}`;
}

function formatFeedDate(iso, lang) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    return date.toLocaleDateString(LOCALES[lang] || LOCALES.en, {day: 'numeric', month: 'short', year: 'numeric'});
}

const STRINGS = {
    pageTitle: {
        en: 'Run-Balkan: Account',
        sr: 'Run-Balkan: Moj nalog',
        ru: 'Run-Balkan: Личный кабинет',
    },
    heading: {en: 'Account', sr: 'Moj nalog', ru: 'Личный кабинет'},
    intro: {
        en: 'Signing in is optional. Enter your e-mail and we will send a one-time link; no password is needed.',
        sr: 'Prijava je opciona. Unesite e-poštu i poslaćemo vam jednokratnu vezu; lozinka nije potrebna.',
        ru: 'Вход необязателен. Введите e-mail, и мы пришлём одноразовую ссылку; пароль не нужен.',
    },
    emailLabel: {en: 'E-mail', sr: 'E-pošta', ru: 'E-mail'},
    send: {en: 'Send link', sr: 'Pošalji vezu', ru: 'Отправить ссылку'},
    sending: {en: 'Sending…', sr: 'Slanje…', ru: 'Отправка…'},
    loading: {en: 'Loading…', sr: 'Učitavanje…', ru: 'Загрузка…'},
    confirming: {en: 'Signing you in…', sr: 'Prijavljivanje…', ru: 'Выполняется вход…'},
    sentTitle: {en: 'Check your mail', sr: 'Proverite e-poštu', ru: 'Проверьте почту'},
    sentText: {
        en: 'We sent a sign-in link to {email}. It is valid for 30 minutes.',
        sr: 'Poslali smo vezu za prijavu na {email}. Važi 30 minuta.',
        ru: 'Мы отправили ссылку для входа на {email}. Она действует 30 минут.',
    },
    useOther: {en: 'Use another address', sr: 'Koristi drugu adresu', ru: 'Другой адрес'},
    signedIn: {en: 'You are signed in as', sr: 'Prijavljeni ste kao', ru: 'Вы вошли как'},
    logout: {en: 'Log out', sr: 'Odjavi se', ru: 'Выйти'},
    errInvalidEmail: {
        en: 'This e-mail address does not look valid.',
        sr: 'Ova adresa e-pošte nije ispravna.',
        ru: 'Этот адрес e-mail выглядит неверным.',
    },
    errTooMany: {
        en: 'Too many sign-in attempts. Please wait and try again later.',
        sr: 'Previše pokušaja prijave. Sačekajte i pokušajte kasnije.',
        ru: 'Слишком много попыток входа. Подождите и попробуйте позже.',
    },
    errTooManyWait: {
        en:
            'Too many sign-in attempts: several links were sent and not used. ' +
            'Please wait {minutes} min and try again, or use a link you already received.',
        sr:
            'Previše pokušaja prijave: poslato je nekoliko veza koje nisu iskorišćene. ' +
            'Sačekajte {minutes} min i pokušajte ponovo ili iskoristite vezu koju ste već dobili.',
        ru:
            'Слишком много попыток входа: отправлено несколько ссылок, которые не были использованы. ' +
            'Подождите {minutes} мин. и попробуйте снова или воспользуйтесь уже полученной ссылкой.',
    },
    errServer: {
        en: 'Something went wrong. Try again later.',
        sr: 'Nešto je pošlo naopako. Pokušajte kasnije.',
        ru: 'Что-то пошло не так. Попробуйте позже.',
    },
    feedTitle: {
        en: 'Calendar of favorite races',
        sr: 'Kalendar omiljenih trka',
        ru: 'Календарь избранных соревнований',
    },
    feedIntro: {
        en:
            'Subscribe in Google, Apple or Outlook Calendar to see your favorite races and their registration ' +
            'deadlines there. The calendar updates itself.',
        sr:
            'Pretplatite se u Google, Apple ili Outlook kalendaru da biste u njemu videli omiljene trke i rokove ' +
            'za prijavu. Kalendar se sam ažurira.',
        ru:
            'Подпишитесь в Google, Apple или Outlook Календаре, чтобы видеть там избранные соревнования и сроки ' +
            'регистрации. Календарь обновляется сам.',
    },
    feedCreate: {en: 'Create link', sr: 'Napravi vezu', ru: 'Создать ссылку'},
    feedUrlLabel: {en: 'Calendar link', sr: 'Veza kalendara', ru: 'Ссылка на календарь'},
    feedCopy: {en: 'Copy', sr: 'Kopiraj', ru: 'Копировать'},
    feedCopied: {en: 'Copied', sr: 'Kopirano', ru: 'Скопировано'},
    feedGoogle: {en: 'Add to Google Calendar', sr: 'Dodaj u Google kalendar', ru: 'Добавить в Google Календарь'},
    feedOpen: {en: 'Open in calendar app', sr: 'Otvori u aplikaciji kalendara', ru: 'Открыть в приложении календаря'},
    feedInfo: {
        en: 'Connected {created}; last calendar request: {fetched}',
        sr: 'Povezano {created}; poslednji zahtev kalendara: {fetched}',
        ru: 'Подключено {created}; последний запрос календаря: {fetched}',
    },
    feedInfoNever: {
        en: 'Connected {created}; no calendar has requested the link yet',
        sr: 'Povezano {created}; nijedan kalendar još nije tražio vezu',
        ru: 'Подключено {created}; календарь ещё не запрашивал ссылку',
    },
    feedRenew: {en: 'Create a new link', sr: 'Napravi novu vezu', ru: 'Создать новую ссылку'},
    feedRenewConfirm: {
        en: 'Calendars subscribed with the old link will stop updating. Create a new link?',
        sr: 'Kalendari pretplaćeni starom vezom prestaće da se ažuriraju. Napraviti novu vezu?',
        ru: 'Календари, подписанные по старой ссылке, перестанут обновляться. Создать новую ссылку?',
    },
    feedDelete: {en: 'Turn off', sr: 'Isključi', ru: 'Отключить'},
    feedDeleteConfirm: {
        en: 'The link will stop working and calendars will stop updating. Turn the calendar off?',
        sr: 'Veza će prestati da radi i kalendari će prestati da se ažuriraju. Isključiti kalendar?',
        ru: 'Ссылка перестанет работать, а календари перестанут обновляться. Отключить календарь?',
    },
    feedHintSecret: {
        en: 'Do not publish this link: anyone who has it can see your favorites.',
        sr: 'Ne objavljujte ovu vezu: ko je ima, može da vidi vaše omiljene trke.',
        ru: 'Не публикуйте эту ссылку: любой, у кого она есть, видит ваше избранное.',
    },
    feedHintGoogle: {
        en: 'Google Calendar refreshes subscriptions only every few hours.',
        sr: 'Google kalendar osvežava pretplate tek na nekoliko sati.',
        ru: 'Google Календарь обновляет подписки раз в несколько часов.',
    },
    feedHintLogout: {
        en: 'Logging out does not turn the calendar off.',
        sr: 'Odjava ne isključuje kalendar.',
        ru: 'Выход из аккаунта календарь не отключает.',
    },
    errLink: {
        en: 'The link is not valid or has expired. Request a new one.',
        sr: 'Veza nije ispravna ili je istekla. Zatražite novu.',
        ru: 'Ссылка недействительна или устарела. Запросите новую.',
    },
};

function t(lang, key, params) {
    const entry = STRINGS[key];
    if (!entry) {
        return key;
    }
    return fillPlaceholders(entry[lang] || entry.en || key, params);
}

// The line under the feed address: when it was connected and when a calendar app last requested it.
function feedInfoText(lang, feed) {
    const created = formatFeedDate(feed.createdAt, lang);
    const fetched = feed.lastFetchedAt ? formatFeedDate(feed.lastFetchedAt, lang) : '';
    return fetched ? t(lang, 'feedInfo', {created, fetched}) : t(lang, 'feedInfoNever', {created});
}

export {
    afterConfirm,
    confirmErrorKey,
    feedInfoText,
    formatFeedDate,
    googleCalendarUrl,
    safeFeedUrl,
    webcalUrl,
    initialAction,
    isLocalPath,
    isValidEmail,
    loginError,
    loginRequestBody,
    parseHashToken,
    parseReturnParam,
    t,
};
