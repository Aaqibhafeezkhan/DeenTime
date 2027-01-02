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
node tests/phase12-features.test.js
node tests/phase12-compass.test.js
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
- named prayer locations can be saved, activated, renamed, removed, and restored from a settings backup
- importing a settings backup first shows its version, date, categories and changes, with location, timezone and calculation changes highlighted; Cancel and Escape change nothing, and only the selected categories are restored
- Hijri and Gregorian dates remain aligned around month/year boundaries
- Tasbih state persists, built-in and custom dhikr keep separate counts, custom entries can be added/renamed/removed, haptics can be disabled, and reset clears local state
- Names search and name detail interaction work with keyboard input
- browser zoom remains available
- with the OS reduced-motion setting enabled (for example, Windows "Show animations in Windows" off, or macOS "Reduce motion"), reload the app: the loading screen still shows "Loading prayer times..." with a ring that does not keep spinning, and the prayer card and countdown settle without looping
- service-worker shell fallback works after a successful online load
- block the Tailwind and Font Awesome CDNs or reload offline after a cached shell: verify that local fallback styles preserve readable prayer information and usable buttons, tabs, settings and the fixed Qibla direction
- core app works after the network is disabled
- **App status** in the settings changes between online and offline with the network, names the saved version, and says when a newer version is available
- notification permission remains optional

## Release verification

1. Run `npm test`.
2. Inspect `manifest.json` and all referenced icons.
3. Open DeenTime in a clean browser session.
4. Load once online, then disable the network and reload.
5. Confirm the prayer-time and worship-tool core experience remains available.
6. Confirm the GitHub Pages deployment workflow is the only workflow and runs on pushes to `main`.
7. Confirm `VERSION` and `CACHE_VERSION` match.
