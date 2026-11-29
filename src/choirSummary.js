import './choir.css';
import {buildSummary, t} from './choirLogic';
import {formatIsoDate, getJson, setupLanguage, showMessage} from './choirPage';

const SHORT_DATE_OPTIONS = {day: '2-digit', month: '2-digit'};
const FULL_DATE_OPTIONS = {day: 'numeric', month: 'long', year: 'numeric'};
const MARK = '✓';

const container = document.getElementById('choir-summary');

let lang = 'en';
let data = null; // answer of the "summary" endpoint; null until loaded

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
    row.appendChild(createCell('th', t(lang, 'nameColumn')));
    for (const date of summary.dates) {
        const cell = createCell('th', formatIsoDate(date, lang, SHORT_DATE_OPTIONS), 'choir-mark-cell');
        cell.title = formatIsoDate(date, lang, FULL_DATE_OPTIONS);
        row.appendChild(cell);
    }
    return row;
}

function createGroupRows(group, columnCount) {
    const header = document.createElement('tr');
    header.className = 'choir-voice-row';
    const cell = createCell('th', t(lang, `voice${group.voice}`));
    cell.colSpan = columnCount;
    header.appendChild(cell);
    const rows = [header];
    for (const member of group.rows) {
        const row = document.createElement('tr');
        row.appendChild(createCell('th', member.name, 'choir-member-name'));
        for (const marked of member.marks) {
            row.appendChild(createCell('td', marked ? MARK : '', 'choir-mark-cell'));
        }
        rows.push(row);
    }
    return rows;
}

function render() {
    if (!data) {
        return;
    }
    const summary = buildSummary(data, lang);
    if (summary.dates.length === 0 || summary.groups.length === 0) {
        showMessage(container, t(lang, 'noData'));
        return;
    }
    const table = document.createElement('table');
    table.className = 'choir-summary';
    const head = document.createElement('thead');
    head.appendChild(createHeaderRow(summary));
    table.appendChild(head);
    const body = document.createElement('tbody');
    for (const group of summary.groups) {
        for (const row of createGroupRows(group, summary.dates.length + 1)) {
            body.appendChild(row);
        }
    }
    table.appendChild(body);
    container.textContent = '';
    container.appendChild(table);
}

function onLanguageChange(newLang) {
    lang = newLang;
    render();
}

function start() {
    lang = setupLanguage('titleSummary', onLanguageChange);
    getJson('summary')
        .then((response) => {
            data = {
                rehearsals: response.rehearsals || [],
                members: response.members || [],
                attendance: response.attendance || [],
            };
            render();
        })
        .catch(() => showMessage(container, t(lang, 'loadError')));
}

start();
