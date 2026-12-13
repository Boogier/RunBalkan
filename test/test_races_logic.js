import {
    DISTANCE_RANGES,
    PENDING_FAVORITE_TTL_MS,
    actualRangeStart,
    countFavorites,
    formatCount,
    formatDistances,
    groupDistanceLines,
    inDistanceRange,
    linkTitle,
    matchesFilters,
    parseHash,
    parsePendingFavorite,
    safeHref,
    serializeHash,
    serializePendingFavorite,
    showCalendarPrompt,
} from '~/racesLogic';

const TODAY = '2026-11-15';

function race(overrides) {
    return {
        id: 1,
        name: 'Test race',
        type: 'Trail',
        startDate: '2026-12-01',
        distances: [],
        links: [],
        country: {code: 'RS', name: 'Serbia'},
        city: null,
        ...overrides,
    };
}

function emptyState(overrides) {
    return {
        lang: null,
        countries: [],
        types: [],
        distance: '',
        query: '',
        past: false,
        favoritesOnly: false,
        ...overrides,
    };
}

function rangeByKey(key) {
    return DISTANCE_RANGES.find((range) => range.key === key);
}

suite('races - hash');
test('round trip', () => {
    const source = 'lang=sr&c=RS&t=Trail&d=21.1-42.2&q=zlatibor&past=1&fav=1';
    const parsed = parseHash(source);
    assert.deepEqual(parsed, {
        lang: 'sr',
        countries: ['RS'],
        types: ['Trail'],
        distance: '21.1-42.2',
        query: 'zlatibor',
        past: true,
        favoritesOnly: true,
    });
    assert.equal(serializeHash(parsed), source);
});
test('invalid values fall back to defaults', () => {
    const parsed = parseHash('lang=de&c=serbia&t=Road&d=5-7&past=yes');
    assert.deepEqual(parsed, emptyState());
});
test('several countries round trip', () => {
    const parsed = parseHash('c=RS,ME,BA');
    assert.deepEqual(parsed.countries, ['RS', 'ME', 'BA']);
    assert.equal(serializeHash(parsed), 'c=RS,ME,BA');
});
test('invalid and duplicate country codes are dropped', () => {
    assert.deepEqual(parseHash('c=RS,serbia,,RS,me,BA').countries, ['RS', 'BA']);
});
test('several types round trip', () => {
    const parsed = parseHash('t=Trail,OCR');
    assert.deepEqual(parsed.types, ['Trail', 'OCR']);
    assert.equal(serializeHash(parsed), 't=Trail,OCR');
});
test('rogaine type round trips', () => {
    const parsed = parseHash('t=Rogaine,Trail');
    assert.deepEqual(parsed.types, ['Rogaine', 'Trail']);
    assert.equal(serializeHash(parsed), 't=Rogaine,Trail');
});
test('orienteering type round trips', () => {
    const parsed = parseHash('t=Orienteering,Rogaine');
    assert.deepEqual(parsed.types, ['Orienteering', 'Rogaine']);
    assert.equal(serializeHash(parsed), 't=Orienteering,Rogaine');
});
test('invalid and duplicate types are dropped', () => {
    assert.deepEqual(parseHash('t=Trail,Road,,Trail,ocr,OCR').types, ['Trail', 'OCR']);
});
test('empty state serializes to an empty string', () => {
    assert.equal(serializeHash(emptyState()), '');
});

suite('races - distance ranges');
[
    [10, '0-10'],
    [21.1, '10-21.1'],
    [42.2, '21.1-42.2'],
    [42.3, '42.2-'],
].forEach(([km, key]) => {
    test(`${km} km is in ${key}`, () => {
        assert.isTrue(inDistanceRange(km, rangeByKey(key)));
    });
});
test('race with distances 5 and 50', () => {
    const competition = race({distances: [{km: 5}, {km: 50}]});
    assert.isTrue(matchesFilters(competition, emptyState({distance: '0-10'}), TODAY));
    assert.isTrue(matchesFilters(competition, emptyState({distance: '42.2-'}), TODAY));
    assert.isFalse(matchesFilters(competition, emptyState({distance: '21.1-42.2'}), TODAY));
});
test('description-only distance (rogaine hours) never matches a km range', () => {
    const competition = race({distances: [{km: null, description: '6 hours'}]});
    for (const range of ['0-10', '10-21.1', '21.1-42.2', '42.2-']) {
        assert.isFalse(matchesFilters(competition, emptyState({distance: range}), TODAY));
    }
    assert.isTrue(matchesFilters(competition, emptyState(), TODAY));
});
test('no distances fails a distance filter but passes without it', () => {
    const competition = race({distances: []});
    assert.isFalse(matchesFilters(competition, emptyState({distance: '0-10'}), TODAY));
    assert.isTrue(matchesFilters(competition, emptyState(), TODAY));
});

suite('races - matchesFilters');
test('past races are hidden unless requested', () => {
    const competition = race({startDate: '2026-11-01'});
    assert.isFalse(matchesFilters(competition, emptyState(), TODAY));
    assert.isTrue(matchesFilters(competition, emptyState({past: true}), TODAY));
});
test('multi-day race whose distance starts today is not past', () => {
    const competition = race({startDate: '2026-11-14', distances: [{km: 10, startDate: TODAY}]});
    assert.isTrue(matchesFilters(competition, emptyState(), TODAY));
});
test('country and type filters', () => {
    const competition = race();
    assert.isTrue(matchesFilters(competition, emptyState({countries: ['RS'], types: ['Trail']}), TODAY));
    assert.isFalse(matchesFilters(competition, emptyState({countries: ['ME']}), TODAY));
    assert.isFalse(matchesFilters(competition, emptyState({types: ['OCR']}), TODAY));
    assert.isFalse(matchesFilters(race({country: null}), emptyState({countries: ['RS']}), TODAY));
});
test('several countries match any of them', () => {
    const competition = race();
    assert.isTrue(matchesFilters(competition, emptyState({countries: ['ME', 'RS']}), TODAY));
    assert.isFalse(matchesFilters(competition, emptyState({countries: ['ME', 'BA']}), TODAY));
});
test('several types match any of them', () => {
    const competition = race();
    assert.isTrue(matchesFilters(competition, emptyState({types: ['OCR', 'Trail']}), TODAY));
    assert.isFalse(matchesFilters(competition, emptyState({types: ['OCR', 'Asphalt']}), TODAY));
});
test('query is diacritic-insensitive', () => {
    assert.isTrue(matchesFilters(race({city: 'Čačak'}), emptyState({query: 'cacak'}), TODAY));
    assert.isTrue(matchesFilters(race({city: 'Đerdap'}), emptyState({query: 'djerdap'}), TODAY));
    assert.isFalse(matchesFilters(race({city: 'Niš'}), emptyState({query: 'cacak'}), TODAY));
});

suite('races - actualRangeStart');
test('goes back by the lookback window', () => {
    assert.equal(actualRangeStart('2026-11-21', 14), '2026-11-07');
    assert.equal(actualRangeStart('2026-11-21', 0), '2026-11-21');
});
test('crosses month and year boundaries', () => {
    assert.equal(actualRangeStart('2026-01-05', 14), '2025-12-22');
    assert.equal(actualRangeStart('2026-03-05', 14), '2026-02-19');
});
test('by default the range starts today', () => {
    assert.equal(actualRangeStart('2026-11-21'), '2026-11-21');
});
test('invalid date gives null', () => {
    assert.isNull(actualRangeStart('garbage'));
    assert.isNull(actualRangeStart(undefined));
});

suite('races - formatDistances');
test('km without trailing zeros, gain with a plus sign', () => {
    const parts = formatDistances([
        {km: 12, elevationGainM: 400},
        {km: 42.2, elevationGainM: null},
    ]);
    assert.deepEqual(parts, [
        {km: '12', gain: '+400'},
        {km: '42.2', gain: ''},
    ]);
});

test('description replaces km and gain', () => {
    const parts = formatDistances([
        {km: 10, elevationGainM: 400, description: ' 2 laps '},
        {km: null, elevationGainM: null, description: '6 hours'},
        {km: 5, elevationGainM: null, description: ''},
    ]);
    assert.deepEqual(parts, [{description: '2 laps'}, {description: '6 hours'}, {km: '5', gain: ''}]);
});
test('distance without km and without description is dropped', () => {
    assert.deepEqual(formatDistances([{km: null, elevationGainM: null, description: null}]), []);
});

suite('races - groupDistanceLines');
test('each description gets its own line and breaks a run of plain distances', () => {
    assert.deepEqual(
        groupDistanceLines([
            {km: '5', gain: ''},
            {description: '6 hours'},
            {km: '10', gain: ''},
            {km: '21', gain: ''},
            {description: '12 hours'},
        ]),
        [{kms: ['5'], gain: ''}, {description: '6 hours'}, {kms: ['10', '21'], gain: ''}, {description: '12 hours'}]
    );
});
test('empty input', () => {
    assert.deepEqual(groupDistanceLines([]), []);
});
test('no gains share one line', () => {
    assert.deepEqual(
        groupDistanceLines([
            {km: '5', gain: ''},
            {km: '10', gain: ''},
        ]),
        [{kms: ['5', '10'], gain: ''}]
    );
});
test('all gains: one line per distance', () => {
    assert.deepEqual(
        groupDistanceLines([
            {km: '25', gain: '+900'},
            {km: '50', gain: '+1900'},
        ]),
        [
            {kms: ['25'], gain: '+900'},
            {kms: ['50'], gain: '+1900'},
        ]
    );
});
test('mixed distances keep the order', () => {
    assert.deepEqual(
        groupDistanceLines([
            {km: '5', gain: ''},
            {km: '10', gain: ''},
            {km: '25', gain: '+900'},
            {km: '30', gain: ''},
            {km: '50', gain: '+1900'},
        ]),
        [
            {kms: ['5', '10'], gain: ''},
            {kms: ['25'], gain: '+900'},
            {kms: ['30'], gain: ''},
            {kms: ['50'], gain: '+1900'},
        ]
    );
});

suite('races - safeHref');
test('rejects unsafe schemes', () => {
    assert.isNull(safeHref({type: 'website', url: ['javascript', 'alert(1)'].join(':')}));
    assert.isNull(safeHref({type: 'website', url: 'ftp://x'}));
});
test('accepts https and mailto', () => {
    assert.equal(safeHref({type: 'website', url: 'https://x'}), 'https://x');
    assert.equal(safeHref({type: 'email', url: 'mailto:a@b.rs'}), 'mailto:a@b.rs');
    assert.isNull(safeHref({type: 'email', url: 'a@b.rs'}));
    assert.isNull(safeHref({type: 'unknown', url: 'https://x'}));
});

suite('races - linkTitle');
test('website title shows the host', () => {
    assert.equal(linkTitle('ru', {type: 'website', url: 'https://example.rs/race/2026?x=1'}), 'Сайт: example.rs');
    assert.equal(linkTitle('en', {type: 'website', url: 'https://www.example.rs/'}), 'Website: www.example.rs');
});
test('email title shows the address', () => {
    assert.equal(linkTitle('ru', {type: 'email', url: 'mailto:info@race.rs'}), 'Почта: info@race.rs');
    assert.equal(linkTitle('en', {type: 'email', url: 'mailto:info@race.rs?subject=Hi'}), 'Email: info@race.rs');
});
test('other types and bad urls keep the plain label', () => {
    assert.equal(linkTitle('ru', {type: 'facebook', url: 'https://facebook.com/x'}), 'Facebook');
    assert.equal(linkTitle('ru', {type: 'website', url: 'not a url'}), 'Сайт');
});

suite('races - formatCount');
[
    ['ru', 1, '1 соревнование'],
    ['ru', 3, '3 соревнования'],
    ['ru', 5, '5 соревнований'],
    ['ru', 21, '21 соревнование'],
    ['sr', 1, '1 trka'],
    ['sr', 3, '3 trke'],
    ['sr', 5, '5 trka'],
    ['en', 1, '1 race'],
    ['en', 2, '2 races'],
].forEach(([lang, n, expected]) => {
    test(`${lang} ${n}`, () => {
        assert.equal(formatCount(lang, n), expected);
    });
});

suite('races - favorites');
test('favorites filter keeps only starred races', () => {
    const favorites = new Set([2]);
    const state = emptyState({favoritesOnly: true});
    assert.isTrue(matchesFilters(race({id: 2}), state, TODAY, favorites));
    assert.isFalse(matchesFilters(race({id: 3}), state, TODAY, favorites));
    assert.isFalse(matchesFilters(race({id: 2}), state, TODAY));
});
test('favorites are ignored while the filter is off', () => {
    assert.isTrue(matchesFilters(race({id: 3}), emptyState(), TODAY, new Set([2])));
});
test('favorites filter still hides past races without "Show past"', () => {
    const favorites = new Set([1]);
    const past = race({startDate: '2026-10-01'});
    assert.isFalse(matchesFilters(past, emptyState({favoritesOnly: true}), TODAY, favorites));
    assert.isTrue(matchesFilters(past, emptyState({favoritesOnly: true, past: true}), TODAY, favorites));
});
test('favorites count follows "Show past"', () => {
    const competitions = [
        race({id: 1, startDate: '2026-12-01'}),
        race({id: 2, startDate: '2026-10-01'}),
        race({id: 3, startDate: '2026-12-02'}),
    ];
    const favorites = new Set([1, 2]);
    assert.equal(countFavorites(competitions, emptyState(), TODAY, favorites), 1);
    assert.equal(countFavorites(competitions, emptyState({past: true}), TODAY, favorites), 2);
});
test('pending favorite round trips within the lifetime', () => {
    const raw = serializePendingFavorite(42, 1000);
    assert.equal(parsePendingFavorite(raw, 1000), 42);
    assert.equal(parsePendingFavorite(raw, 1000 + PENDING_FAVORITE_TTL_MS), 42);
});
test('pending favorite expires', () => {
    const raw = serializePendingFavorite(42, 1000);
    assert.isNull(parsePendingFavorite(raw, 1001 + PENDING_FAVORITE_TTL_MS));
});
test('pending favorite from the future is rejected', () => {
    assert.isNull(parsePendingFavorite(serializePendingFavorite(42, 5000), 1000));
});
test('malformed pending favorite is ignored', () => {
    for (const raw of [null, '', 'x', '{}', '{"id":"7","at":1}', '{"id":0,"at":1}', '{"id":1.5,"at":1}', '{"id":1}']) {
        assert.isNull(parsePendingFavorite(raw, 1));
    }
});

suite('races - calendar prompt');
test('calendar prompt only for a signed-in visitor without a feed, with the favorites filter on', () => {
    assert.isTrue(showCalendarPrompt({favoritesOnly: true, signedIn: true, calendarFeed: false}));
    assert.isFalse(showCalendarPrompt({favoritesOnly: true, signedIn: true, calendarFeed: true}));
    assert.isFalse(showCalendarPrompt({favoritesOnly: true, signedIn: true, calendarFeed: null}));
    assert.isFalse(showCalendarPrompt({favoritesOnly: false, signedIn: true, calendarFeed: false}));
    assert.isFalse(showCalendarPrompt({favoritesOnly: true, signedIn: false, calendarFeed: false}));
});
