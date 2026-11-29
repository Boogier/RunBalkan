import './choir.css';
import {belgradeTodayIso, buildSummary, formatDotDate, monthOf, summaryMonths, t} from './choirLogic';
import {capitalize, formatIsoDate, getJson, setupLanguage, showMessage} from './choirPage';
import {LOCALES} from './pageLogic';

const MONTH_OPTIONS = {month: 'long', year: 'numeric'};
const SHARE_OPTIONS = {style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2};

const container = document.getElementById('choir-summary');
const monthSelect = document.getElementById('choir-month');

let lang = 'en';
let data = null; // answer of the "summary" endpoint; null until loaded
let todayIso = belgradeTodayIso(new Date());
let months = [];
let month = '';

function createCell(tag, text, className) {
    const cell = document.createElement(tag);
    cell.textContent = text;
    if (className) {
        cell.className = className;
    }
    return cell;
}

function createHeaderRow(summary) {
    const row = document.createElement('tr');
    row.appendChild(createCell('th', t(lang, 'nameColumn'), 'choir-member-name'));
    row.appendChild(createCell('th', t(lang, 'voice')));
    for (const date of summary.dates) {
        row.appendChild(createCell('th', formatDotDate(date)));
    }
    row.appendChild(createCell('th', t(lang, 'attendanceShare')));
    return row;
}

function createMemberRow(member) {
    const row = document.createElement('tr');
    row.appendChild(createCell('td', member.name, 'choir-member-name'));
    row.appendChild(createCell('td', t(lang, `voice${member.voice}`)));
    for (const marked of member.marks) {
        row.appendChild(createCell('td', t(lang, marked ? 'yes' : 'no'), marked ? 'choir-yes' : 'choir-no'));
    }
    const share = member.share === null ? '' : member.share.toLocaleString(LOCALES[lang], SHARE_OPTIONS);
    row.appendChild(createCell('td', share, 'choir-share'));
    return row;
}

function renderMonthSelect() {
    monthSelect.textContent = '';
    for (const value of months) {
        const label = formatIsoDate(`${value}-01`, lang, MONTH_OPTIONS);
        const option = createCell('option', capitalize(label));
        option.value = value;
        monthSelect.appendChild(option);
    }
    monthSelect.value = month;
    monthSelect.disabled = false;
}

function render() {
    if (!data) {
        return;
    }
    renderMonthSelect();
    const summary = buildSummary(data, lang, month);
    if (summary.dates.length === 0 || summary.rows.length === 0) {
        showMessage(container, t(lang, 'noData'));
        return;
    }
    const table = document.createElement('table');
    table.className = 'choir-summary';
    const head = document.createElement('thead');
    head.appendChild(createHeaderRow(summary));
    table.appendChild(head);
    const body = document.createElement('tbody');
    for (const member of summary.rows) {
        body.appendChild(createMemberRow(member));
    }
    table.appendChild(body);
    container.textContent = '';
    container.appendChild(table);
}

function onLanguageChange(newLang) {
    lang = newLang;
    render();
}

monthSelect.addEventListener('change', () => {
    month = monthSelect.value;
    render();
});

function start() {
    lang = setupLanguage('titleSummary', onLanguageChange);
    getJson('summary')
        .then((response) => {
            data = {
                rehearsals: response.rehearsals || [],
                members: response.members || [],
                attendance: response.attendance || [],
            };
            // The server's "today" is the Belgrade date, the default month follows it.
            todayIso = response.today || todayIso;
            months = summaryMonths(data.rehearsals, todayIso);
            month = monthOf(todayIso);
            render();
        })
        .catch(() => showMessage(container, t(lang, 'loadError')));
}

start();
