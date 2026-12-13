'use strict';

const path = require('path');

function resolveApp(relativePath) {
    return path.resolve(__dirname, '..', relativePath);
}

// config after eject: we're in ./config/
module.exports = {
    appBuild: resolveApp('build'),
    appPublic: resolveApp('public'),
    appIndexJs: resolveApp('src/index.js'),
    appIndexHtml: resolveApp('src/index.html'),
    appTrackJs: resolveApp('src/track.js'),
    appTrackHtml: resolveApp('src/track.html'),
    appRacesJs: resolveApp('src/races.js'),
    appRacesHtml: resolveApp('src/races.html'),
    appAccountJs: resolveApp('src/account.js'),
    appAccountHtml: resolveApp('src/account.html'),
    appChoirJs: resolveApp('src/choir.js'),
    appChoirHtml: resolveApp('src/choir.html'),
    appChoirCalendarJs: resolveApp('src/choirCalendar.js'),
    appChoirCalendarHtml: resolveApp('src/choir-calendar.html'),
    appChoirSummaryJs: resolveApp('src/choirSummary.js'),
    appChoirSummaryHtml: resolveApp('src/choir-summary.html'),
    appSrc: resolveApp('src'),
};
