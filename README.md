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
- Header Reset is disabled while recording and when no current trip exists. After stopping, it deletes the current recording from local storage and clears its name, route, coordinates, and timer. Display settings remain.
- One current recording saved locally, including its name, coordinates, elapsed time, follow state, and running/stopped/paused state. Refresh restores it automatically; a running recording starts listening for GPS again.
- GPX track/route import, GPX export, and trip naming. Import and Export sit together below the recording button.
- Follow mode and fit-to-route controls. Before recording, Follow requests your current location and centres the map without adding a track point.
- Mobile: square map above recording controls and timestamped coordinates.
- Desktop (900 px and wider): map on the left; recording controls and coordinates stacked on the right.
- The icon-only layers button cycles Standard → CyclOSM → Humanitarian → OSM France → OSM Germany → Terrain → Light → Dark → Muted → Warm → Blueprint. The first six are distinct tile renderings. The remaining five are colour treatments of Standard; switching between them reuses its loaded tiles. Route and marker colours remain unchanged. The selection is remembered, and the route, centre, and zoom are preserved.
- Header About/Share dialog and Settings for kilometres/miles, GPS filtering, and screen wake lock.
- Responsive sky-blue and orange theme with favicon and home-screen icons.

## Practical limits

Allow location access and keep the page visible while recording. Browsers can suspend GPS when the screen locks or the page goes into the background; this is not a native background tracker. Reloads and gaps over 60 seconds begin a new route segment. If a recording was running, its timer includes the time away from the page; no coordinates are invented for that interval. If location permission is denied on resume, the recording pauses and retains its coordinates. The timer counts time while recording is active, including time stationary or waiting for GPS; it does not detect movement.

Fixes with reported accuracy worse than the selected limit (100 m by default) are excluded. GPS drift can still affect distance. Routes connect recorded coordinates directly, without road snapping or navigation guidance.

The current recording remains in local storage for this browser and origin. Clearing site data removes them; export GPX for backups. If browser storage is unavailable, recording continues in memory without a storage banner; export GPX before leaving. This version is intended for short to moderate trips; very long recordings can exceed browser storage or affect rendering performance.

The map uses [Leaflet 1.9.4](https://leafletjs.com/download), loaded from jsDelivr, and OpenStreetMap / OpenStreetMap France tiles with provider-specific attribution. The interface uses system fonts. Those services receive ordinary network requests (including the visible map tile area); GPS records are not uploaded by the app. Map loading needs internet access. Do not prefetch or bulk-download the public tile service.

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
  map-layers.mjs
  icons/
tests/
scripts/
  generate-icons.py
```

This follows the static `assets/`, `assets/icons/`, manifest, and `tests/` structure used by PhotoArtify, PhotoGrid, and WeatherSnap. No build is required. The icon source is `assets/icons/trail-trace.svg`; the optional Python script regenerates matching PNG/ICO assets using Pillow.

The single-recording snapshot uses version 2 of the `trailtrace.v1` storage entry. The old unfinished draft (or most recent saved trip) is migrated into the current recording; there is no trip library. Reset deletes that recording entry. Settings use `trailtrace.settings.v1`. Sharing sends only the app URL, never a route. Localhost previews cannot be shared to another device; deploy over HTTPS first. The manifest provides home-screen presentation, not offline maps or background tracking.

## Map layers and hosting

`assets/map-layers.mjs` defines the tile URLs, native zoom limits, and credits. Only the selected tile source is loaded; Standard colour treatments reuse the same tiles. Higher zooms can scale existing tiles up to zoom 20; the app does not request tiles beyond a provider's native limit. Switching layers does not restart recording or change coordinates. Tile errors appear over the map, and you can cycle to another layer.

- [Standard tile policy](https://operations.osmfoundation.org/policies/tiles/): visible attribution, valid browser referrer, normal caching, and no bulk downloads.
- [CyclOSM](https://github.com/cyclosm/cyclosm-cartocss-style): cycling-focused cartography hosted by OpenStreetMap France.
- [OpenTopoMap](https://opentopomap.org/): the Terrain layer adds contour lines and hill shading without an API key. Credits include OpenStreetMap, SRTM, and OpenTopoMap (CC-BY-SA). Native tiles stop at zoom 17; closer views scale them. This community service may be slow or unavailable; switch to another layer if needed.
- [OSM France tile service policy](https://www.openstreetmap.fr/usage/): public, non-profit use with moderate traffic and visible attribution. For private/intranet, commercial, or higher-volume deployments, arrange a suitable provider or self-hosted tiles. Community tile services have no availability guarantee.
- OpenCycleMap and Transport need your own [Thunderforest API key](https://www.thunderforest.com/docs/map-tiles-api/). MapTiler maps need a [MapTiler API key](https://docs.maptiler.com/cloud/api/maps/). These keyed services are not part of the built-in cycle; no keys from OpenStreetMap's website are reused.

OSM Germany provides global tiles with its own symbols and German/local labels. Its [usage conditions](https://openstreetmap.de/germanstyle.html) permit non-commercial embedding and limited small commercial uses, restrict traffic, and prohibit bulk/offline tile downloads. The layer has native tiles through zoom 18; closer views scale those tiles.

## Map photo export

The camera button between Reset and Settings enables once the current track contains a point. It prepares a PNG preview of the visible map extent and route, with the app icon and trip name on a translucent banner over an added map strip below the original viewport, with map credits preserved. Controls are omitted. Appearance filters are included, including on browsers without canvas filter support. The map has a 4096-pixel long edge (4096 × 4096 for the square map), with additional map height for the translucent branding and attribution. Only the tiles needed for that extra bottom strip are requested, at the current tile zoom. The original viewport and route stay above the banner. Routes, text, and branding render at export resolution; existing raster map tiles are enlarged, so their underlying detail does not increase. Both PNG and GPX downloads use the local export time: `YYYYMMDDHHmmss-TrailTrace.png` or `.gpx`. Wait for tiles to load before saving; providers must permit cross-origin image export. If a provider blocks export, the app displays an error and suggests another appearance. Recording continues during capture.

Route endpoints use circular S (orange) and E (blue) markers. Endpoints within 15 metres, or within 36 screen pixels at the current zoom, collapse to a single blue dot. Markers update when zoom changes and are included in map photo exports.

On iPhone, tap the camera, then **Save to Photos**, then **Save Image** in the native share sheet. The second tap keeps native sharing within a fresh user gesture after the high-resolution render finishes. File sharing requires a supported browser and secure context (HTTPS). When unavailable, the preview supports the browser’s touch-and-hold image options, and an explicit **Save to Drive** button (browser download destination) remains available. Cancelling sharing keeps the preview and never automatically downloads to Files. The app cannot confirm which share destination was selected.

GPX exports preserve known horizontal GPS accuracy in metres using `<extensions><tt:accuracy>…</tt:accuracy></extensions>` (namespace `urn:trailtrace:gpx:1`). Import restores these values regardless of XML prefix. Missing or invalid accuracy remains “Not recorded”; older exports cannot recover accuracy that was omitted.
