# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

This is **Run-Balkan** (https://run-balkan.com), a web map of running events in the Balkans. It is a customized fork of the open-source **nakarte** map application (the npm `name` in package.json is still `nakarte`). The bulk of the codebase is upstream nakarte; the Balkan-specific behavior is a thin layer on top — keep that distinction in mind when changing code, since most files mirror upstream.

The core custom feature: tracks are not loaded from local files but fetched from a backend by **map viewport bounds** with a level-of-detail **tolerance**, and re-fetched as the user pans/zooms. See "Balkan track loading" below.

## Commands

```cmd
npm install                       # install deps (CI uses `yarnpkg` to install, then npm for scripts)
cp src/secrets.js.template src/secrets.js   # required once before any build/run
npm start                         # dev server at localhost:8080 (NODE_ENV=development)
npm run build                     # production build to build/ (build.cmd just sets NODE_ENV=production first)
npm run lint                      # lint:code (eslint) + lint:style (stylelint) — must pass; CI runs these
npm test                          # Karma + Mocha + Chai, single run in ChromeHeadless
npm run testdev                   # Karma in watch mode (ChromeHeadless)
```

Run a single test file by narrowing Karma's glob:

```cmd
npx cross-env NODE_ENV=testing karma start --single-run --browsers ChromeHeadless test/karma.conf.js --glob ./test/test_track_load.js
```

`secrets.js` is git-ignored and **must exist** (even as the dummy template copy) or builds fail — `src/config.js` imports it directly.

## Architecture

### Entry flow
`src/index.js` (reads `uid` cookie, sets up preconnects, logs `RELEASE_VER`) → `App.setUp()` in `src/App.js`. `setUp()` is the single wiring point: it instantiates the map and every Leaflet control, binds hash-state, and starts Balkan track loading. To add or remove a control, edit `App.js`.

### Leaflet extension pattern (do not break this)
Everything is built as Leaflet extensions, **never ES6 classes** for Leaflet objects. Use `L.Control.extend({...})` / mixins and `includes: L.Mixin.Events`. Modules live in `src/lib/` as self-contained directories named `leaflet.control.*` / `leaflet.layer.*` etc., each with an `index.js` entry point. Plain helper libs (binary-stream, cache, CORSProxy…) also live under `src/lib/`.

### Import alias
Import from `src/` via the `~/` alias (configured in `webpack/webpack.config.js` → `resolve.alias`), e.g. `import config from '~/config'`. ESLint's import resolver is webpack-aware.

### State: two systems
1. **URL hash state** (`src/lib/leaflet.hashState/`) — components implement `L.Mixin.HashState` with `serializeState()`, `unserializeState()`, `validateState()`, `stateChangeEvents`, then call `.enableHashState('<key>')`. Each control owns a short key (`m`=map view, `l`=layers, `nf`=track name filter, `p`=print, `j`=jnx, etc.). `validateState()` must reject bad input (`{valid: false}`) to avoid corrupting the hash. `src/queryToHash.js` migrates legacy `?query` params into the hash on load.
2. **Knockout observables** — UI reactivity inside controls (`ko.observable`, `ko.observableArray`, `.subscribe(...)`).

### Layers
Declared in `src/layers.js` as objects: `{title, description, isDefault, layer: L.tileLayer(url, {code, shortName, print, jnx, scaleDependent, isOverlay, ...})}`. `code` is the keyboard hotkey; `print`/`jnx` opt the layer into print and JNX export.

### Configuration & secrets
`src/config.js` holds all backend URLs and merges in `secrets.js`. Many endpoints still point at upstream nakarte infrastructure (`*.nakarte.me`); the Balkan backend is `balkanServerUrl` — `https://iorient.ru/runbalkan/` in production, `/runbalkan/` in dev (the dev server proxies `/runbalkan` to a local IIS Express on `:55971`, configured in `webpack.config.js` → `devServer.proxy`).

### Balkan track loading (the main custom feature)
Lives in `src/lib/leaflet.control.track-list/track-list.js` (methods `reloadBalkanTracks`, `loadBalkanTracks`, `updateBalkanTrack`, `loadBalkanPhotos`). `App.js` calls it on startup and on every `moveend`/`zoomend` (debounced 500ms), guarded by an incrementing `balkanTracksLoadId` so only the latest load completes (`needToComplete()` callback). Behavior:
- Fetches `config.balkanTracksUrl` (`GetTracks.aspx?wkt=1`) with `rect` (current bounds bbox), `tolerance` (LOD, from `getTolerance()`), `colors`, and `exclude` (ids of already-loaded tracks at ≤ current tolerance). Skips the fetch when the current view is already contained in `currentBounds` at adequate tolerance.
- Existing tracks are refined in place via `updateTrackSegments` (replaces polylines, keeps the track) when a finer tolerance arrives; new tracks are added via `addTrackFromBalkanData`.
- Photos load asynchronously and batched: new track ids are queued in `photosToLoad` and flushed through `loadBalkanPhotosPromise` to `config.balkanPhotosUrl` (`GetPhotos.aspx?trackIds=...`).
- Backend track JSON uses PascalCase fields (`Id`, `Photos`, `TrackId`); internal nakarte track objects use the `{name, tracks, points, color, ...}` shape.

The track **name filter** (`nameFilter` observable, hash key `nf`) and `showTooltipForFilteredTrack()` are also Balkan additions in this file.

### Site menu
The map page and the content pages (`races`, `events`, `about`, `donate`) share one menu (Run-Balkan = the map, Races, Cultural events, About, Donate, Contact), styled by `public/site-menu.css`. A static page contains `<nav id="site-menu" class="site-menu"></nav>` and loads `/site-menu.js` (`public/site-menu.js`, a classic script; `pages.css` imports the CSS). The map page loads both from `src/index.html`; its caption control (`config.caption`) holds the same `<nav>` and `App.js` calls `window.RunBalkanSiteMenu.mount()` on it. The menu also holds the EN·SR·RU language switch, and the language is one for the whole site: `site-menu.js` keeps it in localStorage `runBalkanLang` (falls back to the browser language; the old `runBalkanRacesLang` is still read), sets `<html lang>` and the title (`data-title-en/-sr/-ru` on `<html>`), redraws the menu and fires `runbalkan:langchange` on `window` (`detail.lang`). Static texts (`about`, `donate`) are written three times as `data-l="en|sr|ru"` elements that `site-menu.css` shows or hides by `<html lang>`; pages that draw texts by script (`races.js`, the inline script of `events.html`) read `RunBalkanSiteMenu.getLang()` and listen to the event. The races hash key `lang` stays: it is shown through `setLang(lang, {persist: false})` without replacing the visitor's choice. The map page only translates the menu; on a narrow screen (≤ 600px) every menu, on the map and on the content pages, is folded to one line (a ☰ button and the languages) and the ☰ button unfolds the links (`.is-open` on the nav; the button exists in every menu but `site-menu.css` shows it only on a narrow screen). The choir pages keep their own language (`runBalkanChoirLang`). Add a menu item in `ITEMS` of `site-menu.js`. `track.html` keeps its "Back to Map" link.

### Races page
`src/races.html` + `src/races.js` (webpack entry `races`, like `track`) shows Clean competitions from the Trcara DB fetched from `/races-api.ashx/competitions` (`?from=yyyy-MM-dd&to=yyyy-MM-dd`), an inline C# 5 handler `public/races-api.ashx` served by run-balkan.com itself, like the choir API (PathInfo, no URL Rewrite; the dev server proxies `/races-api.ashx` to IIS Express on port 8092). It calls `dbo.sp_GetPublishedCompetitions` of the separate Trcara database (repo Trcara) with plain SqlClient; the connection string is the plain-text file `App_Data/races-db.config` (on the host created by hand and kept between deployments, locally `public/App_Data/races-db.config`, gitignored and never copied into `build/`), errors go to `App_Data/races-errors.log`. The answer is cached publicly for an hour. The wwwOrient `runbalkan/competitions` endpoint is no longer used by this page. Pure logic lives in `src/racesLogic.js` (tested by `test/test_races_logic.js`); filters and language (en/sr/ru) live in the page's own hash keys `lang`, `c`, `t`, `d`, `q`, `past`. A distance in the API JSON is `{km, elevationGainM, startDate, description}`: `km` is null for a rogaine (hours), and a non-empty `description` is shown instead of the kilometres and the gain; such a distance never matches the distance filter.

### Choir pages
`src/choir.html` (attendance), `src/choir-calendar.html` and `src/choir-summary.html` (webpack entries `choir`, `choirCalendar`, `choirSummary`) are not linked from any other page; each has a top menu that links only to the three choir pages. Their API is `public/choir-api.ashx`, an inline C# 5 handler served by run-balkan.com itself. It is called as `/choir-api.ashx/<endpoint>` (today, members, member, attendance, forget, rehearsals, summary); the host has no URL Rewrite, hence PathInfo. Data lives in a SQL Server database on the same hosting, schema `choir`, created by `sql/init.sql` (safe to run again; it does nothing when the schema exists). `init.sql` is never edited; schema changes go only into a new numbered idempotent script in `sql/migrations/`, and a new database is created by `init.sql` followed by all migrations (see `sql/README.md`); rehearsals are entered by hand. After migration 004 `choir.Rehearsals.[Date]` is a `smalldatetime` (Belgrade date and start time to the minute; 00:00 means no time set, the API then sends `time: null`), `[Day]` is its persisted calendar day with the unique index (one rehearsal per day, looked up by day), `Cancelled` hides the check-in (the API answers 409 to a mark) and keeps the rehearsal out of the summary. After migration 005 `Place` (optional, up to 200 characters) is shown on the attendance page and in the calendar. The connection string is the plain-text file `App_Data/choir-db.config`. On the host it is created by hand and kept between deployments. Give it a SQL user that has only `execute` on schema `choir` when the hosting allows it; otherwise it holds the owner login of a shared database, which is one more reason the file must never be served or committed. Locally it is `public/App_Data/choir-db.config`, which is gitignored and never copied into `build/`. Errors are appended to `App_Data/choir-errors.log`. Members may have an optional e-mail and phone (`choir.Members.Email/Phone`, set by `POST members`, filled in for an existing member only when empty); no endpoint ever returns them, because the API is open. The member and the device live only in HttpOnly cookies set by the handler (`choirMember`, `choirDevice`, SameSite=Lax, 400 days, refreshed by `today`). A mark is saved only when the page's member equals the cookie's member, otherwise 409. Cross-site POSTs are rejected. The handler avoids `Request.Form` / `QueryString` / `Cookies`, so ASP.NET request validation cannot throw. In dev the webpack dev server proxies `/choir-api.ashx` to IIS Express on port 8092, which serves `public/`, and drops the `Origin` header so that a phone on the LAN passes the same-site check. `npm run start:iis` (`scripts/start-with-iis.js`) starts IIS Express on port 8092 and then `npm start`, and stops IIS Express together with the dev server; to start IIS Express by hand use `"C:\Program Files\IIS Express\iisexpress.exe" /path:<repo>\public /port:8092` before `npm start`. The dev server reads its `proxy` settings only at startup, so restart it after changing them. The attendance page reloads "today" when it becomes visible on a new Belgrade day. Pure logic lives in `src/choirLogic.js` (tested by `test/test_choir_logic.js`); the language works like on the races page (`#lang`, localStorage `runBalkanChoirLang`).

### Build script
`scripts/build.js` (run by `npm run build`) computes `RELEASE_VER` from git (`<date>-<branch>-<commit>[-dirty]`), injects it via webpack `DefinePlugin`, runs webpack, and prints gzipped asset sizes with diffs vs. the previous build. `NODE_ENV` must be one of `production|development|testing` or webpack aborts. `public/` is copied verbatim into `build/` (static pages: about.html, donate.html, robots.txt, web.config, choir-api.ashx; App_Data is never copied).

## Conventions

- **Commits**: reference a single GitHub issue as `#123` in the first line (upstream nakarte convention; this fork is less strict but keep commits focused).
- **ESLint** is modular under `eslint_rules/`: `base.js` + `imports.js` are the baseline; `relax_*.js` and `imports_relax_*.js` loosen rules for legacy, vendored, protobuf, and test files; `legacy_files_list.js` lists files exempt from prettier/strict rules. New `src/` code is held to the full prettier + import ruleset — don't add files to the legacy list to dodge lint.
- **Encoding/coords**: geodata is UTF-8 (`utf8.encode()` before embedding in XML). For features crossing the 180° meridian use the wrap helpers in `~/lib/leaflet.fixes`.
- **Vendored code** lives under `src/vendored/` and is intentionally exempt from most lint rules — don't reformat it.
