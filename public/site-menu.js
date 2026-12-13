/*
 * Shared menu and language switch of the site: the map page and the content pages (races, events, about, donate).
 *
 * A static page puts <nav id="site-menu" class="site-menu"></nav> where the menu belongs and loads this script
 * (in <head>, so that the language is known before the content is drawn) and /site-menu.css. The map page creates
 * its nav later and calls window.RunBalkanSiteMenu.mount(nav).
 *
 * The language (en, sr or ru) is one for the whole site: it is kept in localStorage, set as <html lang> and
 * announced to the page by the 'runbalkan:langchange' event on window (detail.lang). Static texts are written in
 * all languages as elements with data-l="en|sr|ru" (site-menu.css shows the matching ones); <html> may carry
 * data-title-en/-sr/-ru for the document title. Pages that draw their texts by script listen to the event.
 */
(function () {
    'use strict';

    const LANGS = ['en', 'sr', 'ru'];
    const STORAGE_KEY = 'runBalkanLang';
    // Before the shared language the races page kept its own.
    const STORED_KEYS = [STORAGE_KEY, 'runBalkanRacesLang'];
    const LANG_EVENT = 'runbalkan:langchange';
    const SERBIAN_LIKE = ['sr', 'hr', 'bs', 'cnr', 'mk'];

    const ITEMS = [
        {path: '/', labels: {en: 'Run-Balkan', sr: 'Run-Balkan', ru: 'Run-Balkan'}},
        {path: '/races.html', labels: {en: 'Races', sr: 'Trke', ru: 'Соревнования'}},
        {
            path: '/events.html',
            labels: {en: 'Cultural events', sr: 'Kulturni događaji', ru: 'Культурные события'},
        },
        {path: '/about.html', labels: {en: 'About', sr: 'O sajtu', ru: 'О сайте'}},
        {path: '/donate.html', labels: {en: 'Donate', sr: 'Podrži', ru: 'Поддержать'}},
        {
            path: 'https://t.me/boogier',
            external: true,
            labels: {en: 'Contact', sr: 'Kontakt', ru: 'Связаться'},
        },
        // Optional sign-in. The label depends on the rbAuth=1 marker cookie of public/auth-api.ashx (it grants
        // nothing, it only tells the menu that a session probably exists)
        {
            path: '/account.html',
            account: true,
            labels: {en: 'Log in', sr: 'Prijava', ru: 'Войти'},
            signedInLabels: {en: 'My account', sr: 'Moj nalog', ru: 'Личный кабинет'},
        },
    ];
    const MENU_LABELS = {en: 'Site menu', sr: 'Meni sajta', ru: 'Меню сайта'};
    const LANG_LABELS = {en: 'Language', sr: 'Jezik', ru: 'Язык'};
    const TOGGLE_LABELS = {en: 'Menu', sr: 'Meni', ru: 'Меню'};

    const navs = [];

    function readStoredLang() {
        try {
            for (const key of STORED_KEYS) {
                const stored = window.localStorage.getItem(key);
                if (LANGS.includes(stored)) {
                    return stored;
                }
            }
        } catch (e) {
            // Storage may be unavailable (private mode).
        }
        return null;
    }

    function storeLang(value) {
        try {
            window.localStorage.setItem(STORAGE_KEY, value);
        } catch (e) {
            // The language still works for this page view.
        }
    }

    // The first browser language that maps to ru or sr wins; otherwise en.
    function detectLang() {
        for (const tag of window.navigator.languages || []) {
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

    let lang = readStoredLang() || detectLang();

    function applyLang() {
        const root = document.documentElement;
        root.lang = lang;
        const title = root.getAttribute(`data-title-${lang}`);
        if (title) {
            document.title = title;
        }
    }

    function currentPath() {
        const path = window.location.pathname.replace(/index\.html$/u, '');
        return path === '' ? '/' : path;
    }

    function setOpen(nav, isOpen) {
        nav.classList.toggle('is-open', isOpen);
        const toggle = nav.querySelector('.site-menu-toggle');
        if (toggle) {
            toggle.setAttribute('aria-expanded', String(isOpen));
        }
    }

    function ignoreClick(clickEvent) {
        clickEvent.preventDefault();
        // On a phone the menu is folded: a tap on the current page just folds it back
        setOpen(clickEvent.currentTarget.closest('nav'), false);
    }

    function isSignedIn() {
        return /(?:^|;\s*)rbAuth=1(?:;|$)/u.test(document.cookie);
    }

    // The account page sends the visitor back to the page the link was used on. The map's hash changes all the
    // time, so the address is read when the link is used, not when the menu is drawn.
    function setReturnHref(clickEvent) {
        const link = clickEvent.currentTarget;
        const here = window.location.pathname + window.location.search + window.location.hash;
        link.href = `${link.dataset.accountPath}?return=${encodeURIComponent(here)}`;
    }

    function createLink(item, path) {
        const link = document.createElement('a');
        link.href = item.path;
        const labels = item.account && isSignedIn() ? item.signedInLabels : item.labels;
        link.textContent = labels[lang];
        // The map page has <base target="_blank">
        link.target = item.external ? '_blank' : '_self';
        if (item.external) {
            link.rel = 'noopener noreferrer';
        }
        if (item.path === path) {
            link.setAttribute('aria-current', 'page');
            // A reload would only lose the hash state (map view, filters)
            link.addEventListener('click', ignoreClick);
        } else if (item.account) {
            link.dataset.accountPath = item.path;
            ['click', 'auxclick', 'contextmenu', 'focus'].forEach(function (eventName) {
                link.addEventListener(eventName, setReturnHref);
            });
        }
        return link;
    }

    function createLangSwitch() {
        const group = document.createElement('span');
        group.className = 'site-menu-lang';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', LANG_LABELS[lang]);
        LANGS.forEach(function (code, index) {
            if (index > 0) {
                group.appendChild(document.createTextNode('·'));
            }
            const button = document.createElement('button');
            button.type = 'button';
            button.dataset.lang = code;
            button.textContent = code.toUpperCase();
            button.setAttribute('aria-pressed', String(code === lang));
            button.classList.toggle('is-active', code === lang);
            group.appendChild(button);
        });
        return group;
    }

    // Shown only where the menu is folded (a narrow screen, see site-menu.css)
    function createToggle(nav) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'site-menu-toggle';
        toggle.textContent = '☰';
        toggle.setAttribute('aria-label', TOGGLE_LABELS[lang]);
        toggle.setAttribute('aria-expanded', String(nav.classList.contains('is-open')));
        return toggle;
    }

    function render(nav) {
        const path = currentPath();
        nav.textContent = '';
        nav.setAttribute('aria-label', MENU_LABELS[lang]);
        nav.appendChild(createToggle(nav));
        // The links wrap inside their own box, the language switch stays in the top right corner
        const links = document.createElement('div');
        links.className = 'site-menu-links';
        ITEMS.forEach(function (item) {
            links.appendChild(createLink(item, path));
        });
        nav.appendChild(links);
        nav.appendChild(createLangSwitch());
    }

    // options.persist === false: show the language without making it the visitor's choice (a language in a link)
    function setLang(newLang, options) {
        if (!LANGS.includes(newLang)) {
            return;
        }
        if (!options || options.persist !== false) {
            storeLang(newLang);
        }
        if (newLang === lang) {
            return;
        }
        lang = newLang;
        applyLang();
        navs.forEach(render);
        window.dispatchEvent(new window.CustomEvent(LANG_EVENT, {detail: {lang}}));
    }

    function onNavClick(clickEvent) {
        const nav = clickEvent.currentTarget;
        if (clickEvent.target.closest('.site-menu-toggle')) {
            setOpen(nav, !nav.classList.contains('is-open'));
            return;
        }
        const button = clickEvent.target.closest('button[data-lang]');
        if (button) {
            setLang(button.dataset.lang);
        }
    }

    function mount(nav) {
        navs.push(nav);
        nav.addEventListener('click', onNavClick);
        render(nav);
    }

    function init() {
        const nav = document.getElementById('site-menu');
        if (nav) {
            mount(nav);
        }
    }

    applyLang();
    // The sign-in state may change without a page load (the account page): redraw the labels
    function refresh() {
        navs.forEach(render);
    }

    window.RunBalkanSiteMenu = {mount, setLang, refresh, getLang: () => lang, LANG_EVENT};

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
