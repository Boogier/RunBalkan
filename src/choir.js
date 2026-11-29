import './choir.css';
import {
    VOICES,
    attendanceView,
    belgradeTodayIso,
    isValidEmail,
    isValidName,
    isValidPhone,
    isValidSearch,
    memberName,
    normalizeName,
    rehearsalStatus,
    t,
} from './choirLogic';
import {capitalize, formatIsoDate, getJson, postForm, setupLanguage, showMessage} from './choirPage';

// The "Mark another person" button is hidden for now; set to true to bring it back.
const SHOW_MARK_ANOTHER = false;
const SEARCH_DELAY_MS = 250;
// Suggestions appear once at least one of the name fields has this many characters.
const MIN_SEARCH_LENGTH = 2;
const DATE_OPTIONS = {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'};

const els = {
    date: document.getElementById('choir-date'),
    status: document.getElementById('choir-status'),
    place: document.getElementById('choir-place'),
    comment: document.getElementById('choir-comment'),
    main: document.getElementById('choir-main'),
};

// Late-bound calls: the handlers above need loadToday/renderToday, defined below (no-use-before-define).
const app = {reload: null, render: null};

let lang = 'en';
let loadFailed = false;
let loadedOnDay = null; // Belgrade date, by the phone's clock, when `today` was loaded
let today = null; // last answer of the "today" endpoint
let cookiesLost = false; // the server accepted a member, but the last answer has none
let thanksKey = null; // text shown after a successful mark, until the next load
// true after the server accepted a member; if the next 'today' has none, the browser did not keep the cookie
let expectMember = false;
let requestId = 0;
let searchRequestId = 0;
let searchTimer = null;

function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) {
        element.className = className;
    }
    if (text !== undefined) {
        element.textContent = text;
    }
    return element;
}

function createButton(text, className, onClick) {
    const button = createElement('button', className, text);
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
}

function showSaveError(button) {
    button.disabled = false;
    let error = els.main.querySelector('.choir-save-error');
    if (!error) {
        error = createElement('p', 'choir-error choir-save-error');
        els.main.appendChild(error);
    }
    error.textContent = t(lang, 'saveError');
}

function setMainButtonsDisabled(disabled) {
    for (const button of els.main.querySelectorAll('button')) {
        button.disabled = disabled;
    }
}

// The member cookie is HttpOnly: only the server can clear it.
function forgetMember(button) {
    setMainButtonsDisabled(true);
    function fail() {
        if (today) {
            setMainButtonsDisabled(false);
            showSaveError(button);
        }
    }
    postForm('forget', {})
        .then((result) => (result.status === 200 ? app.reload() : fail()))
        .catch(fail);
}

function onNotMe(clickEvent) {
    if (window.confirm(t(lang, 'confirmNotMe', {name: memberName(today.member)}))) {
        forgetMember(clickEvent.currentTarget);
    }
}

function onMarkAnother(clickEvent) {
    forgetMember(clickEvent.currentTarget);
}

function onMarkResult(clickedButton, result) {
    // A reload started meanwhile (for example "I am not X"); its answer will redraw the page.
    if (!today) {
        return;
    }
    const kind = result.data && result.data.status;
    if (result.status === 200 && (kind === 'marked' || kind === 'alreadyMarked')) {
        thanksKey = kind === 'marked' ? 'thanksMarked' : 'alreadyMarked';
        today = {...today, attended: true};
        app.render();
    } else if (result.status === 404 || result.status === 409) {
        app.reload();
    } else {
        setMainButtonsDisabled(false);
        showSaveError(clickedButton);
    }
}

function onIWasHere(clickEvent) {
    const button = clickEvent.currentTarget;
    setMainButtonsDisabled(true);
    postForm('attendance', {memberId: today.member.id})
        .then((result) => onMarkResult(button, result))
        .catch(() => {
            if (today) {
                setMainButtonsDisabled(false);
                showSaveError(button);
            }
        });
}

function renderGreet() {
    const person = memberName(today.member);
    els.main.appendChild(createElement('p', 'choir-hello', t(lang, 'hello', {name: person})));
    els.main.appendChild(createButton(t(lang, 'iWasHere'), 'choir-primary', onIWasHere));
    els.main.appendChild(createButton(t(lang, 'notMe', {name: person}), 'choir-secondary', onNotMe));
}

function renderAlreadyMarked() {
    els.main.appendChild(createElement('p', 'choir-hello', t(lang, 'hello', {name: memberName(today.member)})));
    els.main.appendChild(createElement('p', 'choir-thanks', t(lang, thanksKey || 'alreadyMarked')));
    if (SHOW_MARK_ANOTHER) {
        els.main.appendChild(createButton(t(lang, 'markAnother'), 'choir-secondary', onMarkAnother));
    }
}

function createField(labelKey, {type = 'text', maxLength = 50, autocomplete = 'off', errorKey = 'latinOnly'} = {}) {
    const label = createElement('label', 'choir-field');
    label.appendChild(createElement('span', 'choir-label', t(lang, labelKey)));
    const input = createElement('input');
    input.type = type;
    input.maxLength = maxLength;
    input.autocomplete = autocomplete;
    label.appendChild(input);
    const error = createElement('p', 'choir-error', t(lang, errorKey));
    error.hidden = true;
    return {label, input, error};
}

function createVoiceSelect() {
    const select = createElement('select', 'choir-voice');
    select.setAttribute('aria-label', t(lang, 'voice'));
    const empty = createElement('option', '', t(lang, 'chooseVoice'));
    empty.value = '';
    select.appendChild(empty);
    for (const voice of VOICES) {
        const option = createElement('option', '', t(lang, `voice${voice}`));
        option.value = String(voice);
        select.appendChild(option);
    }
    return select;
}

function formValues(form) {
    return {
        first: normalizeName(form.firstField.input.value),
        last: normalizeName(form.lastField.input.value),
        voice: form.voice.value,
        email: normalizeName(form.emailField.input.value),
        phone: normalizeName(form.phoneField.input.value),
    };
}

function updateFormState(form) {
    const values = formValues(form);
    // E-mail and phone are optional: only a filled in value is checked.
    const emailOk = !values.email || isValidEmail(values.email);
    const phoneOk = !values.phone || isValidPhone(values.phone);
    form.firstField.error.hidden = !values.first || isValidSearch(values.first);
    form.lastField.error.hidden = !values.last || isValidSearch(values.last);
    form.emailField.error.hidden = emailOk;
    form.phoneField.error.hidden = phoneOk;
    form.submit.disabled = !(
        isValidName(values.first) &&
        isValidName(values.last) &&
        values.voice &&
        emailOk &&
        phoneOk
    );
}

function selectMember(button, id) {
    button.disabled = true;
    postForm('member', {memberId: id})
        .then((result) => {
            if (result.status === 200) {
                expectMember = true;
                app.reload();
            } else {
                showSaveError(button);
            }
        })
        .catch(() => showSaveError(button));
}

function positionSuggestions(form) {
    // The dropdown is absolutely positioned inside the form, right under the active name input.
    const anchor = form.anchor || form.lastField.input;
    form.suggestions.style.top = `${anchor.offsetTop + anchor.offsetHeight}px`;
}

function openSuggestions(form) {
    if (!form.anchor || form.suggestions.childElementCount === 0) {
        return;
    }
    form.suggestions.hidden = false;
    positionSuggestions(form);
    // Keep the dropdown in view when the on-screen keyboard covers the lower part of the page.
    form.suggestions.scrollIntoView({block: 'nearest'});
}

function closeSuggestions(form) {
    form.suggestions.hidden = true;
}

function showSuggestions(form, members) {
    form.suggestions.textContent = '';
    form.suggestions.hidden = true;
    if (members.length === 0) {
        return;
    }
    form.suggestions.appendChild(createElement('p', 'choir-suggestions-title', t(lang, 'isThisYou')));
    for (const member of members) {
        const text = `${memberName(member)} (${t(lang, `voice${member.voice}`)})`;
        form.suggestions.appendChild(
            createButton(text, 'choir-suggestion', (clickEvent) => selectMember(clickEvent.currentTarget, member.id))
        );
    }
    openSuggestions(form);
}

function onFormFocusIn(form, focusEvent) {
    const target = focusEvent.target;
    if (target === form.firstField.input || target === form.lastField.input) {
        form.anchor = target;
        openSuggestions(form);
    }
}

function onFormFocusOut(form, focusEvent) {
    const next = focusEvent.relatedTarget;
    const staysInside =
        next && (next === form.firstField.input || next === form.lastField.input || form.suggestions.contains(next));
    if (!staysInside) {
        form.anchor = null;
        closeSuggestions(form);
    }
}

function onFormKeyDown(form, keyEvent) {
    if (keyEvent.key === 'Escape') {
        closeSuggestions(form);
    }
}

function runSearch(form) {
    searchRequestId += 1;
    const id = searchRequestId;
    const values = formValues(form);
    const tooShort = values.first.length < MIN_SEARCH_LENGTH && values.last.length < MIN_SEARCH_LENGTH;
    if (tooShort || !isValidSearch(values.first) || !isValidSearch(values.last)) {
        showSuggestions(form, []);
        return;
    }
    getJson('members', {firstName: values.first, lastName: values.last})
        .then((members) => {
            if (id === searchRequestId) {
                showSuggestions(form, members);
            }
        })
        .catch(() => {
            // Suggestions are optional: the form still works without them.
        });
}

function onFormInput(form) {
    updateFormState(form);
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => runSearch(form), SEARCH_DELAY_MS);
}

function onRegisterSubmit(submitEvent, form) {
    submitEvent.preventDefault();
    if (form.submit.disabled) {
        return;
    }
    const values = formValues(form);
    form.submit.disabled = true;
    postForm('members', {
        firstName: values.first,
        lastName: values.last,
        voice: values.voice,
        email: values.email,
        phone: values.phone,
    })
        .then((result) => {
            if (result.status === 200 && result.data && result.data.id) {
                expectMember = true;
                app.reload();
            } else {
                showSaveError(form.submit);
            }
        })
        .catch(() => showSaveError(form.submit));
}

function renderRegister() {
    els.main.appendChild(createElement('p', 'choir-hello', t(lang, 'introduce')));
    const element = createElement('form', 'choir-form');
    element.noValidate = true;
    const form = {
        firstField: createField('firstName'),
        lastField: createField('lastName'),
        voice: createVoiceSelect(),
        emailField: createField('email', {
            type: 'email',
            maxLength: 254,
            autocomplete: 'email',
            errorKey: 'emailInvalid',
        }),
        phoneField: createField('phone', {
            type: 'tel',
            maxLength: 32,
            autocomplete: 'tel',
            errorKey: 'phoneInvalid',
        }),
        suggestions: createElement('div', 'choir-suggestions'),
        anchor: null,
        submit: createElement('button', 'choir-primary', t(lang, 'continue')),
    };
    form.suggestions.hidden = true;
    form.submit.type = 'submit';
    form.submit.disabled = true;
    // Suggestions go right under the name inputs, so they stay above the mobile keyboard.
    const parts = [
        form.firstField.label,
        form.firstField.error,
        form.lastField.label,
        form.lastField.error,
        form.suggestions,
    ];
    for (const part of parts) {
        element.appendChild(part);
    }
    const rest = [
        form.voice,
        form.emailField.label,
        form.emailField.error,
        form.phoneField.label,
        form.phoneField.error,
        form.submit,
    ];
    for (const part of rest) {
        element.appendChild(part);
    }
    element.addEventListener('focusin', (focusEvent) => onFormFocusIn(form, focusEvent));
    element.addEventListener('focusout', (focusEvent) => onFormFocusOut(form, focusEvent));
    element.addEventListener('keydown', (keyEvent) => onFormKeyDown(form, keyEvent));
    // Keep the focus in the input while a suggestion is pressed, so the dropdown does not close before the click.
    form.suggestions.addEventListener('mousedown', (mouseEvent) => mouseEvent.preventDefault());
    element.addEventListener('input', () => onFormInput(form));
    element.addEventListener('change', () => onFormInput(form));
    element.addEventListener('submit', (submitEvent) => onRegisterSubmit(submitEvent, form));
    els.main.appendChild(element);
}

function renderStatus() {
    const rehearsal = rehearsalStatus(today.rehearsal);
    els.status.textContent = t(lang, rehearsal.key, rehearsal.params);
    els.status.classList.toggle('choir-status-cancelled', rehearsal.key === 'rehearsalCancelled');
    const place = today.rehearsal && today.rehearsal.place;
    els.place.textContent = place || '';
    els.place.hidden = !place;
    const comment = today.rehearsal && today.rehearsal.comment;
    els.comment.textContent = comment || '';
    els.comment.hidden = !comment;
    els.comment.classList.toggle('choir-block-end', Boolean(comment) && !place);
    els.place.classList.toggle('choir-block-end', Boolean(place));
}

function renderCookiesLost() {
    els.main.appendChild(createElement('p', 'choir-error', t(lang, 'cookiesLost')));
    renderRegister();
}

const VIEWS = {
    register: renderRegister,
    cookiesLost: renderCookiesLost,
    greet: renderGreet,
    alreadyMarked: renderAlreadyMarked,
};

function renderToday() {
    window.clearTimeout(searchTimer);
    searchRequestId += 1;
    els.date.textContent = capitalize(formatIsoDate(today.date, lang, DATE_OPTIONS));
    els.main.textContent = '';
    renderStatus();
    const view = VIEWS[attendanceView(today, cookiesLost)];
    if (view) {
        view();
    }
}

function clearTexts() {
    els.status.textContent = '';
    els.status.classList.remove('choir-status-cancelled');
    els.place.textContent = '';
    els.place.hidden = true;
    els.place.classList.remove('choir-block-end');
    els.comment.classList.remove('choir-block-end');
    els.comment.textContent = '';
    els.comment.hidden = true;
}

function loadToday() {
    requestId += 1;
    const id = requestId;
    thanksKey = null;
    today = null;
    cookiesLost = false;
    loadFailed = false;
    clearTexts();
    showMessage(els.main, t(lang, 'loading'));
    getJson('today')
        .then((data) => {
            if (id !== requestId) {
                return;
            }
            today = data;
            loadedOnDay = belgradeTodayIso(new Date());
            cookiesLost = expectMember && !data.member;
            expectMember = false;
            renderToday();
        })
        .catch(() => {
            if (id === requestId) {
                today = null;
                loadFailed = true;
                showMessage(els.main, t(lang, 'loadError'));
            }
        });
}

app.reload = loadToday;
app.render = renderToday;

function onLanguageChange(newLang) {
    lang = newLang;
    if (today) {
        renderToday();
    }
}

// A tab left open overnight (or a failed load) shows a wrong day; a half-filled form of the same day is kept.
// Both dates come from the phone's clock, so a wrong clock cannot cause a reload on every return to the tab.
function reloadIfStale() {
    if (loadFailed || (today && loadedOnDay !== belgradeTodayIso(new Date()))) {
        loadToday();
    }
}

function start() {
    lang = setupLanguage('titleAttendance', onLanguageChange);
    loadToday();
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            reloadIfStale();
        }
    });
    window.addEventListener('pageshow', (showEvent) => {
        if (showEvent.persisted) {
            reloadIfStale();
        }
    });
}

start();
