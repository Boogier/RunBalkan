// Pure logic shared by the races and choir pages (no DOM): languages, locales, ISO dates, placeholders.

const LANGUAGES = ['en', 'sr', 'ru'];
const LOCALES = {en: 'en-GB', sr: 'sr-Latn-RS', ru: 'ru-RU'};
// Value of <html lang>; the text is Latin, the dates keep the Latin-script locale from LOCALES.
const HTML_LANG = {en: 'en', sr: 'sr', ru: 'ru'};

const SERBIAN_LIKE = ['sr', 'hr', 'bs', 'cnr', 'mk'];

// The first browser language that maps to ru or sr wins; otherwise en.
function detectLanguage(navigatorLanguages) {
    for (const tag of navigatorLanguages || []) {
        const primary = String(tag).toLowerCase().split('-')[0];
        if (primary === 'ru') {
            return 'ru';
        }
        if (SERBIAN_LIKE.includes(primary)) {
            return 'sr';
        }
    }
    return 'en';
}

function fillPlaceholders(template, params) {
    return template.replace(/\{(\w+)\}/gu, (match, paramName) => {
        const known = params && paramName in params;
        return known ? String(params[paramName]) : match;
    });
}

function parseIsoDate(s) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(s || '');
    return match ? {y: Number(match[1]), m: Number(match[2]), d: Number(match[3])} : null;
}

function isoToUtcDate(s) {
    const parts = parseIsoDate(s);
    return parts ? new Date(Date.UTC(parts.y, parts.m - 1, parts.d)) : null;
}

export {HTML_LANG, LANGUAGES, LOCALES, detectLanguage, fillPlaceholders, isoToUtcDate};
