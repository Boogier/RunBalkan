import {
    attendanceView,
    belgradeTodayIso,
    buildSummary,
    isValidEmail,
    isValidName,
    isValidPhone,
    isValidSearch,
    normalizeName,
    parseLangHash,
    rehearsalStatus,
    t,
} from '~/choirLogic';

suite('choir - normalizeName');

test('trims and collapses inner whitespace', () => {
    assert.equal(normalizeName('  Ivan   \t Petrov '), 'Ivan Petrov');
});

test('maps the typographic apostrophe to a plain one', () => {
    assert.equal(normalizeName('O\u2019Neil'), "O'Neil");
});

test('composes a decomposed letter (NFC)', () => {
    assert.equal(normalizeName('C\u030Ca'), '\u010Ca');
});

test('handles missing values', () => {
    assert.equal(normalizeName(undefined), '');
    assert.equal(normalizeName(null), '');
});

suite('choir - isValidName');

test('accepts Latin names with diacritics, hyphens, apostrophes and spaces', () => {
    for (const text of ['Ivan', 'Đorđe', 'Anne-Marie', "O'Neil", 'Mary Ann', 'Šćepanović']) {
        assert.isTrue(isValidName(text), text);
    }
});

test('rejects empty, non-Latin, digits, misplaced separators and the multiplication sign', () => {
    const bad = ['', 'Иван', 'Ivan2', '-Ivan', 'Ivan-', 'Ivan  Petrov', 'a×b'];
    for (const text of bad) {
        assert.isFalse(isValidName(text), text);
    }
});

test('rejects more than 50 characters', () => {
    assert.isTrue(isValidName('a'.repeat(50)));
    assert.isFalse(isValidName('a'.repeat(51)));
});

suite('choir - isValidSearch');

test('accepts empty text and a name that is still being typed', () => {
    for (const text of ['', 'pet', 'Ann-']) {
        assert.isTrue(isValidSearch(text), text);
    }
});

test('rejects Cyrillic and LIKE wildcards', () => {
    for (const text of ['Пет', '50%', 'a_b']) {
        assert.isFalse(isValidSearch(text), text);
    }
});

suite('choir - isValidEmail');

test('accepts ordinary addresses', () => {
    for (const text of ['ivan@example.com', 'a.b+c@mail.example.rs', 'x@y.z']) {
        assert.isTrue(isValidEmail(text), text);
    }
});

test('rejects addresses without a domain, with spaces or with two @', () => {
    for (const text of ['', 'ivan', 'ivan@example', '@example.com', 'iv an@example.com', 'a@b@example.com']) {
        assert.isFalse(isValidEmail(text), text);
    }
});

test('rejects more than 254 characters', () => {
    assert.isTrue(isValidEmail(`${'a'.repeat(240)}@example.com`));
    assert.isFalse(isValidEmail(`${'a'.repeat(250)}@example.com`));
});

suite('choir - isValidPhone');

test('accepts international and local formats', () => {
    for (const text of ['+381 64 123 4567', '064/123-4567', '(011) 123 456', '+38164.123.4567']) {
        assert.isTrue(isValidPhone(text), text);
    }
});

test('rejects letters, too few or too many digits and a misplaced plus', () => {
    for (const text of ['', '064 abc 4567', '12345', '1234567890123456', '064+123456', 'x']) {
        assert.isFalse(isValidPhone(text), text);
    }
});

suite('choir - attendanceView');

test('picks the view from the answer of the server', () => {
    const rehearsal = {date: '2026-11-28', comment: null};
    const member = {id: 1, firstName: 'Ivan', lastName: 'Petrov', voice: 3};
    assert.equal(attendanceView({rehearsal: null, member: null, attended: false}), 'noRehearsal');
    assert.equal(attendanceView({rehearsal, member: null, attended: false}), 'register');
    assert.equal(attendanceView({rehearsal, member, attended: true}), 'alreadyMarked');
    assert.equal(attendanceView({rehearsal, member, attended: false}), 'greet');
});

test('reports a lost cookie when a member was expected but the answer has none', () => {
    const rehearsal = {date: '2026-11-28', comment: null};
    const member = {id: 1, firstName: 'Ivan', lastName: 'Petrov', voice: 3};
    assert.equal(attendanceView({rehearsal, member: null, attended: false}, true), 'cookiesLost');
    assert.equal(attendanceView({rehearsal, member, attended: false}, true), 'greet');
});

test('offers no check-in for a cancelled rehearsal, even to a stranger', () => {
    const rehearsal = {date: '2026-11-28', time: '19:30', cancelled: true, comment: null};
    const member = {id: 1, firstName: 'Ivan', lastName: 'Petrov', voice: 3};
    assert.equal(attendanceView({rehearsal, member: null, attended: false}), 'noRehearsal');
    assert.equal(attendanceView({rehearsal, member, attended: false}), 'noRehearsal');
    assert.equal(attendanceView({rehearsal: {...rehearsal, cancelled: false}, member, attended: false}), 'greet');
});

suite('choir - rehearsalStatus');

test('tells no rehearsal, cancelled, with time and without time apart', () => {
    assert.deepEqual(rehearsalStatus(null), {key: 'noRehearsalToday'});
    assert.deepEqual(rehearsalStatus({time: '19:30', cancelled: true}), {key: 'rehearsalCancelled'});
    assert.deepEqual(rehearsalStatus({time: '19:30', cancelled: false}), {
        key: 'rehearsalTodayAt',
        params: {time: '19:30'},
    });
    assert.deepEqual(rehearsalStatus({time: null, cancelled: false}), {key: 'rehearsalToday'});
});

test('puts the time into the text in every language', () => {
    for (const lang of ['en', 'sr', 'ru']) {
        assert.include(t(lang, 'rehearsalTodayAt', {time: '19:30'}), '19:30');
    }
});

suite('choir - buildSummary');

test('groups by voice, sorts by last name and matches the marks', () => {
    const data = {
        rehearsals: [
            {id: 5, date: '2026-11-21'},
            {id: 3, date: '2026-11-28'},
        ],
        members: [
            {id: 1, firstName: 'Ana', lastName: 'Zivkovic', voice: 4},
            {id: 2, firstName: 'Petar', lastName: 'Babic', voice: 4},
            {id: 3, firstName: 'Mila', lastName: 'Jovic', voice: 1},
        ],
        attendance: [
            {rehearsalId: 3, memberId: 2},
            {rehearsalId: 5, memberId: 1},
            {rehearsalId: 3, memberId: 1},
        ],
    };
    const summary = buildSummary(data, 'en');
    assert.deepEqual(summary.dates, ['2026-11-21', '2026-11-28']);
    assert.deepEqual(
        summary.groups.map((group) => group.voice),
        [1, 4]
    );
    assert.deepEqual(summary.groups[0].rows, [{name: 'Jovic Mila', marks: [false, false]}]);
    assert.deepEqual(summary.groups[1].rows, [
        {name: 'Babic Petar', marks: [false, true]},
        {name: 'Zivkovic Ana', marks: [true, true]},
    ]);
});

suite('choir - belgradeTodayIso');

test('uses the Belgrade date in winter (UTC+1)', () => {
    assert.equal(belgradeTodayIso(new Date('2026-11-28T23:30:00Z')), '2026-11-29');
    assert.equal(belgradeTodayIso(new Date('2026-11-28T22:30:00Z')), '2026-11-28');
});

test('uses the Belgrade date in summer (UTC+2)', () => {
    assert.equal(belgradeTodayIso(new Date('2026-07-15T22:30:00Z')), '2026-07-16');
});

suite('choir - t');

test('fills placeholders', () => {
    assert.equal(t('en', 'hello', {name: 'Ivan'}), 'Hello, Ivan!');
});

test('falls back to English for an unknown language and to the key for an unknown key', () => {
    assert.equal(t('xx', 'noData'), 'No data yet');
    assert.equal(t('en', 'noSuchKey'), 'noSuchKey');
});

test('has menu labels in every language', () => {
    for (const lang of ['en', 'sr', 'ru']) {
        for (const key of ['menu', 'menuAttendance', 'menuCalendar', 'menuSummary']) {
            assert.notEqual(t(lang, key), key);
        }
    }
    assert.equal(t('ru', 'menuCalendar'), 'Календарь');
});

suite('choir - parseLangHash');

test('reads a known language only', () => {
    assert.equal(parseLangHash('#lang=sr'), 'sr');
    assert.isNull(parseLangHash('#lang=xx'));
    assert.isNull(parseLangHash(''));
});
