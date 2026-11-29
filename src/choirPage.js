// DOM and network helpers shared by the three choir pages.

import {parseLangHash, t} from './choirLogic';
import {HTML_LANG, LOCALES, detectLanguage, isoToUtcDate} from './pageLogic';

// Same path in dev (webpack proxy to IIS Express) and production (public/choir-api.ashx),
// so the API's HttpOnly cookies are first-party.
const API_BASE = '/choir-api.ashx/';
const LANG_STORAGE_KEY = 'runBalkanChoirLang';

// The cookies carry the identity, and browsers before 2018 default to credentials 'omit'.
function getJson(path, params) {
    const url = new URL(API_BASE + path, window.location.origin);
    for (const [key, value] of Object.entries(params || {})) {
        if (value !== null && value !== undefined) {
            url.searchParams.set(key, value);
        }
    }
    return fetch(url.href, {credentials: 'same-origin'}).then((response) => {
        if (!response.ok) {
            const error = new Error(`HTTP ${response.status}`);
            error.status = response.status;
            throw error;
        }
        return response.json();
    });
}

// Form-encoded body, read by Web API form binding.
// Resolves with the status and the parsed JSON (null when the body is not JSON); only network errors reject.
function postForm(path, fields) {
    return fetch(API_BASE + path, {
        method: 'POST',
        body: new URLSearchParams(fields),
        credentials: 'same-origin',
    }).then((response) =>
        response
            .json()
            .catch(() => null)
            .then((data) => ({status: response.status, data}))
    );
}

// Storage may be unavailable (private mode); callers work without it.
function readStorage(key) {
    try {
        return window.localStorage.getItem(key);
    } catch (e) {
        return null;
    }
}

function writeStorage(key, value) {
    try {
        window.localStorage.setItem(key, value);
    } catch (e) {
        // Ignored: see readStorage.
    }
}

function readStoredLang() {
    const stored = readStorage(LANG_STORAGE_KEY);
    return stored && LOCALES[stored] ? stored : null;
}

function storeLang(value) {
    writeStorage(LANG_STORAGE_KEY, value);
}

function applyLanguage(lang, titleKey) {
    document.documentElement.lang = HTML_LANG[lang];
    document.title = t(lang, titleKey);
    for (const el of document.querySelectorAll('[data-i18n]')) {
        el.textContent = t(lang, el.dataset.i18n);
    }
    document.getElementById('choir-menu').setAttribute('aria-label', t(lang, 'menu'));
    const langSwitch = document.getElementById('lang-switch');
    langSwitch.setAttribute('aria-label', t(lang, 'language'));
    for (const button of langSwitch.querySelectorAll('button[data-lang]')) {
        const active = button.dataset.lang === lang;
        button.setAttribute('aria-pressed', String(active));
        button.classList.toggle('is-active', active);
    }
}

// Picks the language (hash, then storage, then the browser), applies it and wires the EN/SR/RU switch.
// Returns the initial language; onChange(lang) is called after every later change.
function setupLanguage(titleKey, onChange) {
    let lang = parseLangHash(window.location.hash) || readStoredLang() || detectLanguage(window.navigator.languages);
    applyLanguage(lang, titleKey);

    document.getElementById('lang-switch').addEventListener('click', (clickEvent) => {
        const button = clickEvent.target.closest('button[data-lang]');
        if (button) {
            lang = button.dataset.lang;
            storeLang(lang);
            window.history.replaceState(null, '', `#lang=${lang}`);
            applyLanguage(lang, titleKey);
            onChange(lang);
        }
    });
    window.addEventListener('hashchange', () => {
        const hashLang = parseLangHash(window.location.hash);
        if (hashLang && hashLang !== lang) {
            lang = hashLang;
            applyLanguage(lang, titleKey);
            onChange(lang);
        }
    });
    return lang;
}

function formatIsoDate(iso, lang, options) {
    const date = isoToUtcDate(iso);
    return date ? date.toLocaleDateString(LOCALES[lang], {...options, timeZone: 'UTC'}) : iso;
}

function capitalize(s) {
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function showMessage(container, text) {
    const p = document.createElement('p');
    p.className = 'choir-message';
    p.textContent = text;
    container.textContent = '';
    container.appendChild(p);
}

export {capitalize, formatIsoDate, getJson, postForm, setupLanguage, showMessage};
