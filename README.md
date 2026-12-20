# TrailTrace

A standalone, browser-only GPS route recorder. Plain HTML, CSS, and JavaScript; no account, backend, API key, package installation, or build step.

## Run

From this folder:

```sh
python3 -m http.server 8080
```

Open http://localhost:8080. For a phone or a public deployment, serve these files over **HTTPS** using any static hosting service. An HTTP LAN address does not normally allow geolocation.

## Features

- Live GPS route drawing with distance, elapsed recording time, point count, and reported accuracy.
- One green Start Recording / red Stop Recording toggle. Starting again continues the same timer and trip in a separate route segment.
- Header Reset is disabled while recording and when no current trip exists. After stopping, it clears the current route view and timer for a new recording. Saved trips remain.
- Saved trips and automatic recovery of an unfinished recording using browser local storage.
- GPX track/route import, GPX export, and trip naming. Import and Export sit together below the recording button.
- Follow mode and fit-to-route controls. Before recording, Follow requests your current location and centres the map without adding a track point.
- Mobile: square map above recording controls, saved trips, and timestamped coordinates.
- Desktop (900 px and wider): map on the left; recording controls, saved trips, and coordinates stacked on the right.
- Map-style button cycles Standard → Light → Dark → Muted → Warm → Blueprint and remembers the choice when storage is available. The icon-only button exposes the current and next style in its tooltip and accessible label. Alternate styles adjust the existing base-map imagery; they are not satellite or terrain layers. Routes, location markers, and attribution keep their original colours.
- Header About/Share dialog and Settings for kilometres/miles, GPS filtering, and screen wake lock.
- Responsive sky-blue and orange theme with favicon and home-screen icons.

## Practical limits

Allow location access and keep the page visible while recording. Browsers can suspend GPS when the screen locks or the page goes into the background; this is not a native background tracker. Gaps over 60 seconds begin a new route segment. The timer counts time while recording is active, including time stationary or waiting for GPS; it does not detect movement.

Fixes with reported accuracy worse than the selected limit (100 m by default) are excluded. GPS drift can still affect distance. Routes connect recorded coordinates directly, without road snapping or navigation guidance.

Trip records remain in local storage for this browser and origin. Clearing site data removes them; export GPX for backups. If browser storage is unavailable, recording continues in memory without a storage banner; export GPX before leaving. This version is intended for short to moderate trips; very long recordings can exceed browser storage or affect rendering performance.

The map uses [Leaflet 1.9.4](https://leafletjs.com/download), loaded from jsDelivr, and OpenStreetMap tiles with attribution. The interface uses system fonts. Those services receive ordinary network requests (including the visible map tile area); GPS records are not uploaded by the app. Map loading needs internet access. Do not prefetch or bulk-download the public tile service.

## Verify

```sh
node --test tests/*.test.mjs
```

On a real device, check permission approval/denial, movement, start/stop/continue, reset, saving and reloading, and GPX export/import. Actual GPS accuracy and background behavior depend on the browser and device.

## File structure

```text
index.html
site.webmanifest
assets/
  index.css
  app.js
  track.mjs
  ui.mjs
  icons/
tests/
scripts/
  generate-icons.py
```

This follows the static `assets/`, `assets/icons/`, manifest, and `tests/` structure used by PhotoArtify, PhotoGrid, and WeatherSnap. No build is required. The icon source is `assets/icons/trail-trace.svg`; the optional Python script regenerates matching PNG/ICO assets using Pillow.

Existing trips retain the `trailtrace.v1` storage key. Settings use `trailtrace.settings.v1`. Sharing sends only the app URL, never a route. Localhost previews cannot be shared to another device; deploy over HTTPS first. The manifest provides home-screen presentation, not offline maps or background tracking.
