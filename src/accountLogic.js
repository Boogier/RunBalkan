// Pure logic of the account page (no DOM): input checks, the link token, the return path, which request to
// start with, error keys and the i18n dictionary.

import {fillPlaceholders} from './pageLogic';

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

export {
    afterConfirm,
    confirmErrorKey,
    initialAction,
    isLocalPath,
    isValidEmail,
    loginError,
    loginRequestBody,
    parseHashToken,
    parseReturnParam,
    t,
};
