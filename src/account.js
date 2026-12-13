import './account.css';
import {
    afterConfirm,
    confirmErrorKey,
    feedInfoText,
    googleCalendarUrl,
    initialAction,
    isValidEmail,
    loginError,
    loginRequestBody,
    parseReturnParam,
    safeFeedUrl,
    t,
    webcalUrl,
} from './accountLogic';

const API = '/auth-api.ashx';

const els = {
    status: document.getElementById('account-status'),
    error: document.getElementById('account-error'),
    form: document.getElementById('account-form'),
    email: document.getElementById('account-email'),
    send: document.getElementById('account-send'),
    sent: document.getElementById('account-sent'),
    sentText: document.getElementById('account-sent-text'),
    other: document.getElementById('account-other'),
    cabinet: document.getElementById('account-cabinet'),
    cabinetEmail: document.getElementById('account-cabinet-email'),
    logout: document.getElementById('account-logout'),
    feedOff: document.getElementById('feed-off'),
    feedOn: document.getElementById('feed-on'),
    feedCreate: document.getElementById('feed-create'),
    feedUrl: document.getElementById('feed-url'),
    feedCopy: document.getElementById('feed-copy'),
    feedGoogle: document.getElementById('feed-google'),
    feedOpen: document.getElementById('feed-open'),
    feedInfo: document.getElementById('feed-info'),
    feedRenew: document.getElementById('feed-renew'),
    feedDelete: document.getElementById('feed-delete'),
};

const COPIED_MS = 2000;

// The language is one for the whole site: the menu (public/site-menu.js) owns it and announces its changes.
const siteMenu = window.RunBalkanSiteMenu;

// What is on the screen: 'loading', 'confirming', 'form', 'sent' or 'cabinet'; only the text parts that are
// not static are kept here so that a language change can redraw them.
let view = 'loading';
let sentEmail = '';
let cabinetEmail = '';
let errorKey = null;
let errorParams = null;
let busy = false;
// The calendar feed of the signed-in visitor: undefined while loading, null when there is none,
// otherwise {url, createdAt, lastFetchedAt}.
let feed;
let copiedTimer = 0;

function lang() {
    return siteMenu.getLang();
}

// The page to go back to after signing in: the ?return= parameter, which the menu fills in.
function returnPath() {
    return parseReturnParam(window.location.search);
}

function renderFeed() {
    const hasFeed = Boolean(feed);
    els.feedOff.hidden = feed !== null;
    els.feedOn.hidden = !hasFeed;
    if (!hasFeed) {
        return;
    }
    els.feedUrl.value = feed.url;
    els.feedUrl.setAttribute('aria-label', t(lang(), 'feedUrlLabel'));
    els.feedGoogle.href = googleCalendarUrl(feed.url);
    els.feedOpen.href = webcalUrl(feed.url);
    els.feedInfo.textContent = feedInfoText(lang(), feed);
}

function applyTexts() {
    for (const el of document.querySelectorAll('[data-i18n]')) {
        el.textContent = t(lang(), el.dataset.i18n);
    }
    renderFeed();
    els.email.setAttribute('aria-label', t(lang(), 'emailLabel'));
    els.sentText.textContent = t(lang(), 'sentText', {email: sentEmail});
    els.cabinetEmail.textContent = cabinetEmail;

    const statusKey = {loading: 'loading', confirming: 'confirming'}[view];
    els.status.hidden = !statusKey;
    els.status.textContent = statusKey ? t(lang(), statusKey) : '';
    els.error.hidden = !errorKey;
    els.error.textContent = errorKey ? t(lang(), errorKey, errorParams) : '';
    els.send.textContent = t(lang(), busy ? 'sending' : 'send');
}

function show(newView) {
    view = newView;
    // The marker cookie may have changed with the last answer
    siteMenu.refresh();
    els.form.hidden = view !== 'form';
    els.sent.hidden = view !== 'sent';
    els.cabinet.hidden = view !== 'cabinet';
    applyTexts();
}

function showError(key, params) {
    errorKey = key;
    errorParams = params || null;
    applyTexts();
}

async function post(endpoint, body) {
    const response = await window.fetch(`${API}/${endpoint}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body || {}),
    });
    let data = null;
    try {
        data = await response.json();
    } catch (e) {
        // An error page instead of JSON: the status decides.
    }
    return {ok: response.ok, status: response.status, data};
}

function showForm() {
    show('form');
}

// The feed of the visitor; a lost session (the server says {user: null}) leads back to the sign-in form.
// feed becomes null ("no feed") only when the server says so ({url: null}); on an error or an address that is
// not accepted it stays undefined, so no "Create link" button appears (it would replace an existing feed).
async function loadFeed() {
    feed = undefined;
    renderFeed();
    try {
        const response = await window.fetch(`${API}/feed`, {credentials: 'same-origin'});
        const data = response.ok ? await response.json() : null;
        if (data && data.user === null) {
            showForm();
            return;
        }
        const url = data ? safeFeedUrl(data.url) : null;
        if (url) {
            feed = {url, createdAt: data.createdAt, lastFetchedAt: data.lastFetchedAt};
        } else if (data && data.url === null) {
            feed = null;
        } else {
            showError('errServer');
        }
    } catch (e) {
        showError('errServer');
    }
    renderFeed();
}

function showCabinet(email) {
    cabinetEmail = email;
    errorKey = null;
    show('cabinet');
    loadFeed();
    if (window.location.hash === '#calendar') {
        // The section was hidden while the page loaded, so the browser could not scroll to it.
        document.getElementById('calendar').scrollIntoView();
    }
}

function setBusy(value) {
    busy = value;
    els.send.disabled = value;
    applyTexts();
}

async function onSubmit(submitEvent) {
    submitEvent.preventDefault();
    if (busy) {
        return;
    }
    const email = els.email.value.trim();
    if (!isValidEmail(email)) {
        showError('errInvalidEmail');
        return;
    }
    errorKey = null;
    setBusy(true);
    try {
        const result = await post('login', loginRequestBody(email, lang(), returnPath()));
        if (result.ok) {
            sentEmail = email;
            show('sent');
        } else {
            const error = loginError(result.status, result.data);
            showError(error.key, error.params);
        }
    } catch (e) {
        showError('errServer');
    } finally {
        setBusy(false);
    }
}

// Creates the feed or, when there is one, replaces its address.
async function createFeed() {
    errorKey = null;
    els.feedCreate.disabled = true;
    els.feedRenew.disabled = true;
    try {
        const result = await post('feed', {action: 'create'});
        if (result.status === 401) {
            showForm();
            return;
        }
        if (result.ok) {
            await loadFeed();
        } else {
            showError('errServer');
        }
    } catch (e) {
        showError('errServer');
    } finally {
        els.feedCreate.disabled = false;
        els.feedRenew.disabled = false;
    }
}

function onFeedRenew() {
    if (window.confirm(t(lang(), 'feedRenewConfirm'))) {
        createFeed();
    }
}

async function onFeedDelete() {
    if (!window.confirm(t(lang(), 'feedDeleteConfirm'))) {
        return;
    }
    errorKey = null;
    els.feedDelete.disabled = true;
    try {
        const result = await post('feed', {action: 'delete'});
        if (result.status === 401) {
            showForm();
        } else if (result.ok) {
            feed = null;
            renderFeed();
        } else {
            showError('errServer');
        }
    } catch (e) {
        showError('errServer');
    } finally {
        els.feedDelete.disabled = false;
    }
}

function showCopied() {
    els.feedCopy.textContent = t(lang(), 'feedCopied');
    window.clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => {
        els.feedCopy.textContent = t(lang(), 'feedCopy');
    }, COPIED_MS);
}

async function onFeedCopy() {
    els.feedUrl.select();
    let copied = false;
    try {
        await window.navigator.clipboard.writeText(els.feedUrl.value);
        copied = true;
    } catch (e) {
        copied = document.execCommand('copy');
    }
    if (copied) {
        showCopied();
    }
}

async function onLogout() {
    els.logout.disabled = true;
    try {
        await post('logout');
    } catch (e) {
        // The cookies are cleared by the server; if it was unreachable, the next visit asks it again.
    }
    els.logout.disabled = false;
    cabinetEmail = '';
    errorKey = null;
    showForm();
}

function onOtherClick() {
    errorKey = null;
    showForm();
    els.email.focus();
}

// A one-time token in the address must not stay in the history, the bookmarks or a copied link.
function removeHash() {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

async function confirmToken(token) {
    show('confirming');
    removeHash();
    try {
        const result = await post('confirm', {token});
        if (!result.ok) {
            showError(confirmErrorKey(result.status));
            show('form');
            return;
        }
        const next = afterConfirm(result.data);
        if (next.type === 'redirect') {
            window.location.replace(next.url);
            return;
        }
        showCabinet(result.data.email);
    } catch (e) {
        showError('errServer');
        show('form');
    }
}

async function askWhoIsSignedIn() {
    show('loading');
    try {
        const response = await window.fetch(`${API}/me`, {credentials: 'same-origin'});
        const data = response.ok ? await response.json() : null;
        if (data && data.email) {
            showCabinet(data.email);
            return;
        }
    } catch (e) {
        // Not reachable: the form still lets the visitor try later.
    }
    showForm();
}

// The link may be opened in a tab where this page is already open: only the hash changes, the script does not rerun.
function onHashChange() {
    const action = initialAction(window.location.hash);
    if (action.type === 'confirm') {
        errorKey = null;
        confirmToken(action.token);
    }
}

function start() {
    els.form.addEventListener('submit', onSubmit);
    els.other.addEventListener('click', onOtherClick);
    els.logout.addEventListener('click', onLogout);
    els.feedCreate.addEventListener('click', createFeed);
    els.feedRenew.addEventListener('click', onFeedRenew);
    els.feedDelete.addEventListener('click', onFeedDelete);
    els.feedCopy.addEventListener('click', onFeedCopy);
    window.addEventListener(siteMenu.LANG_EVENT, applyTexts);
    window.addEventListener('hashchange', onHashChange);

    const action = initialAction(window.location.hash);
    if (action.type === 'confirm') {
        confirmToken(action.token);
        return;
    }
    if (action.dirtyHash) {
        removeHash();
        errorKey = 'errLink';
    }
    askWhoIsSignedIn();
}

start();
