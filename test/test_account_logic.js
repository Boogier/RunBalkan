import {
    afterConfirm,
    confirmErrorKey,
    feedInfoText,
    formatFeedDate,
    googleCalendarUrl,
    initialAction,
    isLocalPath,
    isValidEmail,
    loginError,
    loginRequestBody,
    parseHashToken,
    parseReturnParam,
    safeFeedUrl,
    t,
    webcalUrl,
} from '~/accountLogic';

const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ';

suite('account - isValidEmail');

test('accepts ordinary addresses and trims', () => {
    for (const text of ['a@b.co', 'first.last+tag@example.com', '  me@site.rs  ']) {
        assert.isTrue(isValidEmail(text), text);
    }
});

test('rejects malformed, empty and too long addresses', () => {
    const tooLong = `${'a'.repeat(250)}@b.co`;
    for (const text of ['', '   ', 'abc', 'a@b', '@b.co', 'a@@b.co', 'a b@c.de', 'a@b .de', tooLong, null, undefined]) {
        assert.isFalse(isValidEmail(text), String(text));
    }
});

suite('account - isLocalPath');

test('accepts paths of this site with query and hash', () => {
    for (const path of ['/', '/races.html', '/races.html?x=1#c=RS&t=Trail', '/#m=10/44.8/20.4&l=O']) {
        assert.isTrue(isLocalPath(path), path);
    }
});

test('rejects other hosts, protocol-relative and backslash forms', () => {
    const bad = ['', 'races.html', '//evil.com', '/\\evil.com', 'https://evil.com', 'data:text/html,x', '\\evil.com'];
    for (const path of bad) {
        assert.isFalse(isLocalPath(path), path);
    }
});

test('rejects control characters (a tab would turn "/<tab>/host" into "//host")', () => {
    for (const path of ['/\t/evil.com', '/a\nb', '/a\u0000b', '/a\u007Fb']) {
        assert.isFalse(isLocalPath(path), JSON.stringify(path));
    }
});

test('rejects non-strings and paths longer than 2000 characters', () => {
    assert.isFalse(isLocalPath(null));
    assert.isFalse(isLocalPath(undefined));
    assert.isFalse(isLocalPath(5));
    assert.isTrue(isLocalPath(`/${'a'.repeat(1999)}`));
    assert.isFalse(isLocalPath(`/${'a'.repeat(2000)}`));
});

suite('account - parseHashToken');

test('reads the token of the link', () => {
    assert.equal(parseHashToken(`#token=${TOKEN}`), TOKEN);
    assert.equal(parseHashToken(`token=${TOKEN}`), TOKEN);
});

test('returns null when it is absent or malformed', () => {
    for (const hash of [
        '',
        '#',
        '#token=',
        '#token=short',
        `#token=${TOKEN}x`,
        `#token=${TOKEN.slice(1)}!`,
        '#lang=ru',
    ]) {
        assert.isNull(parseHashToken(hash), hash);
    }
    assert.isNull(parseHashToken(null));
});

suite('account - parseReturnParam');

test('reads a valid return path', () => {
    assert.equal(parseReturnParam('?return=%2Fraces.html%23c%3DRS'), '/races.html#c=RS');
});

test('ignores an absent or foreign return', () => {
    for (const search of ['', '?x=1', '?return=', '?return=https%3A%2F%2Fevil.com', '?return=%2F%2Fevil.com']) {
        assert.isNull(parseReturnParam(search), search);
    }
});

suite('account - initialAction');

test('a token in the hash means confirm', () => {
    assert.deepEqual(initialAction(`#token=${TOKEN}`), {type: 'confirm', token: TOKEN});
});

test('no hash means ask who is signed in', () => {
    assert.deepEqual(initialAction(''), {type: 'me', dirtyHash: false});
});

test('a malformed token is asked about but flagged to be removed from the address', () => {
    assert.deepEqual(initialAction('#token=bad'), {type: 'me', dirtyHash: true});
});

suite('account - requests and errors');

test('loginRequestBody trims the e-mail and drops a foreign return path', () => {
    assert.deepEqual(loginRequestBody(' a@b.co ', 'ru', '/races.html'), {
        email: 'a@b.co',
        lang: 'ru',
        returnTo: '/races.html',
    });
    assert.deepEqual(loginRequestBody('a@b.co', 'en', '//evil.com'), {email: 'a@b.co', lang: 'en', returnTo: null});
    assert.deepEqual(loginRequestBody('a@b.co', 'sr', null), {email: 'a@b.co', lang: 'sr', returnTo: null});
});

test('error keys by status', () => {
    assert.deepEqual(loginError(400, {}), {key: 'errInvalidEmail'});
    assert.deepEqual(loginError(429, {retryAfterMinutes: 17}), {key: 'errTooManyWait', params: {minutes: 17}});
    assert.deepEqual(loginError(429, null), {key: 'errTooMany'});
    assert.deepEqual(loginError(429, {retryAfterMinutes: 'x'}), {key: 'errTooMany'});
    assert.deepEqual(loginError(500, null), {key: 'errServer'});
    assert.include(t('ru', 'errTooManyWait', {minutes: 17}), '17 мин.');
    assert.equal(confirmErrorKey(400), 'errLink');
    assert.equal(confirmErrorKey(500), 'errServer');
});

test('afterConfirm redirects only to a path of this site', () => {
    assert.deepEqual(afterConfirm({email: 'a@b.co', returnTo: '/races.html'}), {type: 'redirect', url: '/races.html'});
    assert.deepEqual(afterConfirm({email: 'a@b.co', returnTo: null}), {type: 'cabinet'});
    assert.deepEqual(afterConfirm({email: 'a@b.co', returnTo: '//evil.com'}), {type: 'cabinet'});
    assert.deepEqual(afterConfirm(null), {type: 'cabinet'});
});

suite('account - texts');

test('every text exists in all languages and fills placeholders', () => {
    for (const key of ['heading', 'intro', 'send', 'sentTitle', 'logout', 'errLink', 'errTooMany']) {
        for (const lang of ['en', 'sr', 'ru']) {
            assert.notEqual(t(lang, key), key, `${lang}/${key}`);
        }
    }
    assert.include(t('ru', 'sentText', {email: 'a@b.co'}), 'a@b.co');
    assert.equal(t('en', 'nope'), 'nope');
});

suite('account - calendar feed');

const FEED_URL = `https://run-balkan.com/calendar.ashx/${TOKEN}.ics`;

test('safeFeedUrl accepts only the address of a feed', () => {
    assert.equal(safeFeedUrl(FEED_URL), FEED_URL);
    assert.equal(
        safeFeedUrl(`http://localhost:8080/calendar.ashx/${TOKEN}.ics`),
        `http://localhost:8080/calendar.ashx/${TOKEN}.ics`
    );
    for (const bad of [
        null,
        undefined,
        '',
        42,
        `javascript:alert(1)//calendar.ashx/${TOKEN}.ics`,
        `https://run-balkan.com/calendar.ashx/short.ics`,
        `https://run-balkan.com/calendar.ashx/${TOKEN}.ics?x=1`,
        `https://run-balkan.com/other/${TOKEN}.ics`,
        `https://run-balkan.com/calendar.ashx/${TOKEN}.ics extra`,
    ]) {
        assert.isNull(safeFeedUrl(bad), String(bad));
    }
});

test('webcal and Google links', () => {
    assert.equal(webcalUrl(FEED_URL), `webcal://run-balkan.com/calendar.ashx/${TOKEN}.ics`);
    assert.equal(webcalUrl('http://localhost:8080/calendar.ashx/x.ics'), 'webcal://localhost:8080/calendar.ashx/x.ics');
    assert.equal(
        googleCalendarUrl(FEED_URL),
        `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(
            `webcal://run-balkan.com/calendar.ashx/${TOKEN}.ics`
        )}`
    );
});

test('formatFeedDate formats an ISO date-time and survives garbage', () => {
    assert.include(formatFeedDate('2026-12-13T15:52:16Z', 'en'), '2026');
    assert.equal(formatFeedDate('not a date', 'en'), '');
    assert.equal(formatFeedDate(undefined, 'ru'), '');
});

test('feedInfoText tells when the calendar last asked, or that it did not yet', () => {
    const withFetch = feedInfoText('en', {createdAt: '2026-12-01T10:00:00Z', lastFetchedAt: '2026-12-13T08:00:00Z'});
    assert.include(withFetch, 'last calendar request');
    const never = feedInfoText('en', {createdAt: '2026-12-01T10:00:00Z', lastFetchedAt: null});
    assert.include(never, 'no calendar has requested');
    assert.include(feedInfoText('ru', {createdAt: '2026-12-01T10:00:00Z', lastFetchedAt: null}), 'не запрашивал');
});

test('every calendar text exists in all languages', () => {
    for (const key of [
        'feedTitle',
        'feedIntro',
        'feedCreate',
        'feedCopy',
        'feedCopied',
        'feedGoogle',
        'feedOpen',
        'feedRenew',
        'feedRenewConfirm',
        'feedDelete',
        'feedDeleteConfirm',
        'feedHintSecret',
        'feedHintGoogle',
        'feedHintLogout',
        'feedUrlLabel',
    ]) {
        for (const lang of ['en', 'sr', 'ru']) {
            assert.notEqual(t(lang, key), key, `${lang}/${key}`);
        }
    }
});
