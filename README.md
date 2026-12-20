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
- Pause/resume with separate route segments, so pauses do not create false connecting lines.
- Saved trips and automatic recovery of an unfinished recording using browser local storage.
- GPX track/route import, GPX export, trip naming, and deletion.
- Follow mode and fit-to-route controls.
- Responsive layout and opportunistic screen wake lock where supported.

## Practical limits

Allow location access and keep the page visible while recording. Browsers can suspend GPS when the screen locks or the page goes into the background; this is not a native background tracker. Gaps over 60 seconds begin a new route segment. The timer counts time while recording is active, including time stationary or waiting for GPS; it does not detect movement.

Fixes with reported accuracy worse than 100 m are excluded. GPS drift can still affect distance. Routes connect recorded coordinates directly, without road snapping or navigation guidance.

Trip records remain in local storage for this browser and origin. Clearing site data removes them; export GPX for backups. Storage quota errors are shown in the app. This version is intended for short to moderate trips; very long recordings can exceed browser storage or affect rendering performance.

The map uses [Leaflet 1.9.4](https://leafletjs.com/download), loaded from jsDelivr, and OpenStreetMap tiles with attribution. Google Fonts supplies the typefaces, with local fallbacks. Those services receive ordinary network requests (including the visible map tile area); GPS records are not uploaded by the app. Map loading needs internet access. Do not prefetch or bulk-download the public tile service.

## Verify route calculations

```sh
node --test track.test.mjs
```

On a real device, check permission approval/denial, movement, pause/resume, saving and reloading, and GPX export/import. Actual GPS accuracy and background behavior depend on the browser and device.
