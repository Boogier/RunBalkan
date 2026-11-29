import './choir.css';
import {t} from './choirLogic';
import {capitalize, formatIsoDate, getJson, setupLanguage, showMessage} from './choirPage';

const DATE_OPTIONS = {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'};

const container = document.getElementById('choir-calendar');

let lang = 'en';
let rehearsals = null; // answer of the "rehearsals" endpoint; null until loaded

function createRow(rehearsal) {
    const row = document.createElement('div');
    row.className = 'choir-rehearsal';
    const date = document.createElement('div');
    date.className = 'choir-rehearsal-date';
    const dateText = capitalize(formatIsoDate(rehearsal.date, lang, DATE_OPTIONS));
    // The time is missing while the rehearsal has none set yet.
    date.textContent = rehearsal.time ? `${dateText}, ${rehearsal.time}` : dateText;
    row.appendChild(date);
    if (rehearsal.cancelled) {
        const cancelled = document.createElement('div');
        cancelled.className = 'choir-rehearsal-cancelled';
        cancelled.textContent = t(lang, 'cancelled');
        row.appendChild(cancelled);
    }
    if (rehearsal.comment) {
        const comment = document.createElement('div');
        comment.className = 'choir-comment';
        comment.textContent = rehearsal.comment;
        row.appendChild(comment);
    }
    if (rehearsal.place) {
        const place = document.createElement('div');
        place.className = 'choir-rehearsal-place';
        place.textContent = rehearsal.place;
        row.appendChild(place);
    }
    return row;
}

function render() {
    if (!rehearsals) {
        return;
    }
    if (rehearsals.length === 0) {
        showMessage(container, t(lang, 'noRehearsals'));
        return;
    }
    container.textContent = '';
    for (const rehearsal of rehearsals) {
        container.appendChild(createRow(rehearsal));
    }
}

function onLanguageChange(newLang) {
    lang = newLang;
    render();
}

function start() {
    lang = setupLanguage('titleCalendar', onLanguageChange);
    getJson('rehearsals')
        .then((data) => {
            rehearsals = Array.isArray(data.rehearsals) ? data.rehearsals : [];
            render();
        })
        .catch(() => showMessage(container, t(lang, 'loadError')));
}

start();
