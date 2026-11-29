import {detectLanguage} from '~/pageLogic';

suite('page - detectLanguage');
[
    [['ru-RU'], 'ru'],
    [['sr-Latn-RS'], 'sr'],
    [['hr'], 'sr'],
    [['bs-BA'], 'sr'],
    [['cnr'], 'sr'],
    [['mk'], 'sr'],
    [['de-DE', 'ru'], 'ru'],
    [['de-DE', 'en-US'], 'en'],
    [[], 'en'],
    [undefined, 'en'],
].forEach(([input, expected]) => {
    test(`${JSON.stringify(input)} -> ${expected}`, () => {
        assert.equal(detectLanguage(input), expected);
    });
});
