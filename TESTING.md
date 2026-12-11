# DeenTime testing

## Automated validation

Run:

~~~text
npm test
~~~

This executes:

~~~text
node tests/praytimes.test.js
node tests/phase6.test.js
node tests/phase7.test.js
node tests/phase8.test.js
node tests/phase9.test.js
node tests/phase10.test.js
node tests/phase11.test.js
node tests/timezone.test.js
~~~

A saved timezone that is empty, whitespace, or not a supported IANA identifier
falls back to the default `Asia/Riyadh` when settings load, so an invalid value
cannot break initialization or date formatting (`tests/timezone.test.js`). The
test drives `loadSettings()` with a mocked `localStorage`, covering the stored
value path — including malformed JSON — end to end.

The checks are deterministic and do not depend on live geolocation, device sensors, external APIs, or notification services.

## Manual smoke test

Serve the repository:

~~~text
python -m http.server 8000
~~~

Verify:

- prayer times render from the saved/default location and selected timezone
- calculation method, madhab, time format, and theme persist after reload
- next prayer and countdown update correctly through prayer transitions
- fixed Qibla direction works when orientation is unavailable
- location permission is requested only from the explicit location action
- manual coordinates and IANA timezone validate and persist
- Hijri and Gregorian dates remain aligned around month/year boundaries
- Tasbih state persists and reset clears local state
- Names search and name detail interaction work with keyboard input
- browser zoom remains available
- with the OS reduced-motion setting enabled (for example, Windows "Show animations in Windows" off, or macOS "Reduce motion"), reload the app: the loading screen still shows "Loading prayer times..." with a ring that does not keep spinning, and the prayer card and countdown settle without looping
- service-worker shell fallback works after a successful online load
- core app works after the network is disabled
- notification permission remains optional

## Release verification

1. Run `npm test`.
2. Inspect `manifest.json` and all referenced icons.
3. Open DeenTime in a clean browser session.
4. Load once online, then disable the network and reload.
5. Confirm the prayer-time and worship-tool core experience remains available.
6. Confirm no GitHub Actions workflow exists.
7. Confirm `VERSION` and `CACHE_VERSION` match.


## Issue-batch regression coverage

The issue batch also exercises timezone-aware current-prayer highlighting and next-prayer countdown selection, daylight-saving offset changes, next-day Fajr rollover, both time display formats, the fixed Qibla fallback, compass listener teardown, storage quota/private-mode errors, local-first geolocation initialization, manifest icon existence, offline shell assets, cache-version alignment and CDN outage fallback.

