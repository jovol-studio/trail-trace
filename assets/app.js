import { distance, distanceBetween, validPoint, toGPX, appendPoint, compactSegments, readGPXAccuracy } from './track.mjs';
import { altitudeProfile } from './altitude.mjs';
import { mapLayers } from './map-layers.mjs';
import { captureMapPhoto } from './map-photo.mjs';
import { defaultSettings, normalizeSettings, formatDistance, coordinateRows, exportFilename } from './ui.mjs?v=20261222-altitude';

const $ = id => document.getElementById(id);
let nightMode = false;
try { nightMode = localStorage.getItem('trailtrace.theme.v1') === 'night'; } catch {}
function applyTheme() {
  document.documentElement.setAttribute('data-theme', nightMode ? 'night' : 'day');
  const label = nightMode ? 'Switch to day mode' : 'Switch to night mode';
  $('theme-button').setAttribute('aria-label', label);
  $('theme-button').setAttribute('title', label);
  $('theme-button').setAttribute('aria-pressed', String(nightMode));
  $('theme-sun').hidden = !nightMode;
  $('theme-moon').hidden = nightMode;
  $('theme-color').setAttribute('content', nightMode ? '#101b27' : '#f5f9fc');
}
applyTheme();
$('theme-button').onclick = () => {
  nightMode = !nightMode;
  applyTheme();
  try { localStorage.setItem('trailtrace.theme.v1', nightMode ? 'night' : 'day'); } catch {}
};
const routeColors = [
  { name: 'Red', color: '#EA4335' }, { name: 'Orange', color: '#FB8C00' },
  { name: 'Yellow', color: '#FBBC04' }, { name: 'Green', color: '#34A853' },
  { name: 'Blue', color: '#4285F4' }, { name: 'Indigo', color: '#3F51B5' },
  { name: 'Violet', color: '#9C27B0' }, { name: 'Brown', color: '#795548' },
  { name: 'White', color: '#FFFFFF', outline: '#263238' },
  { name: 'Black', color: '#202124', outline: '#FFFFFF' },
];
let routeColorIndex = 1;
try {
  const saved = localStorage.getItem('trailtrace.routeColor.v1');
  const index = routeColors.findIndex(entry => entry.name === saved);
  if (index >= 0) routeColorIndex = index;
} catch {}
function updateRouteColorButton() {
  const selected = routeColors[routeColorIndex];
  const next = routeColors[(routeColorIndex + 1) % routeColors.length];
  $('route-color-swatch').setAttribute('stroke', selected.color);
  $('route-color-outline').setAttribute('stroke', selected.outline || '#FFFFFF');
  const label = `Route colour: ${selected.name}. Switch to ${next.name}`;
  $('route-color-button').setAttribute('aria-label', label);
  $('route-color-button').setAttribute('title', label);
}
updateRouteColorButton();
$('route-color-button').onclick = () => {
  routeColorIndex = (routeColorIndex + 1) % routeColors.length;
  updateRouteColorButton();
  drawRoute();
  try { localStorage.setItem('trailtrace.routeColor.v1', routeColors[routeColorIndex].name); } catch {}
};
const key = 'trailtrace.v1';
let current = null, mode = 'ready', watch = null, started = 0, follow = false, wakeLock;
let map, route, endpoints, marker, accuracyCircle, baseLayer, baseLayerUrl;
let recordingSession = 0, locationRequest = 0, importRequest = 0;
let resumeOnLoad = false, migratedLegacy = false;
let savingPhoto = false, photoController = null;
let photoFile = null, photoUrl = null;
let settings = { ...defaultSettings };
try { settings = normalizeSettings(JSON.parse(localStorage.getItem('trailtrace.settings.v1') || '{}')); } catch {}
let coordinatePage = 0, coordinateSignature = '', coordinateData = [];
const pageSize = 50;
const mapStyles = Object.keys(mapLayers);
let mapStyle = 'standard';
try {
  const storedStyle = localStorage.getItem('trailtrace.mapStyle.v1');
  if (mapStyles.includes(storedStyle)) mapStyle = storedStyle;
} catch { /* Use the default style if storage is unavailable. */ }

const count = track => track?.segments.reduce((n, s) => n + s.length, 0) || 0;
const message = text => { $('status').textContent = text; };
const elapsed = () => (current?.elapsed || 0) + (mode === 'recording' ? Date.now() - started : 0);
const isTrack = t => t && typeof t.id === 'string' && typeof t.name === 'string' && Number.isFinite(t.elapsed) && t.elapsed >= 0 && Array.isArray(t.segments) && t.segments.every(s => Array.isArray(s) && s.every(validPoint));

try {
  const stored = JSON.parse(localStorage.getItem(key) || '{}');
  if (stored?.version === 2) {
    if (isTrack(stored.current)) {
      current = stored.current;
      mode = stored.mode === 'paused' ? 'paused' : 'stopped';
      resumeOnLoad = stored.mode === 'recording';
      if (resumeOnLoad && Number.isFinite(stored.savedAt)) current.elapsed += Math.max(0, Date.now() - stored.savedAt);
    }
    follow = stored.follow === true;
    $('trip-name').value = typeof stored.nameInput === 'string' ? stored.nameInput : current?.name || '';
  } else {
    // Migrate the old library to one current recording, preferring its unfinished draft.
    current = isTrack(stored?.draft) ? stored.draft : (Array.isArray(stored?.trips) ? stored.trips.find(isTrack) : null) || null;
    migratedLegacy = Boolean(current);
    mode = current ? 'stopped' : 'ready';
    $('trip-name').value = current?.name || '';
  }
  if (current) {
    const originalCount = count(current);
    current.segments = compactSegments(current.segments);
    if (count(current) !== originalCount) migratedLegacy = true;
    const lastPoint = current.segments.flat().at(-1);
    $('accuracy').textContent = Number.isFinite(lastPoint?.accuracy) ? `±${Math.round(lastPoint.accuracy)} m accuracy` : 'No accuracy data';
    message(resumeOnLoad ? 'Restoring recording…' : 'Previous recording restored.');
  }
} catch { /* Continue in memory when browser storage is unavailable. */ }

if (window.L) {
  map = L.map('map', { zoomControl: false, maxZoom: 20 }).setView([-33.862, 151.216], 14);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  route = L.featureGroup().addTo(map);
  endpoints = L.featureGroup().addTo(map);
  map.on('dragstart', () => setFollow(false));
  map.on('zoomend', drawEndpoints);
} else {
  $('map').classList.add('map-failure');
  $('map').textContent = 'The map could not load. Check your connection and reload. GPS recording and GPX export are still available.';
}

function applyMapStyle() {
  const definition = mapLayers[mapStyle];
  $('map-appearance').textContent = definition.name.replace(' (Standard colour style)', '');
  $('map-appearance').setAttribute('title', `Map appearance: ${definition.name}`);
  const next = mapLayers[mapStyles[(mapStyles.indexOf(mapStyle) + 1) % mapStyles.length]];
  $('map').setAttribute('data-map-layer', mapStyle);
  $('map-style').setAttribute('aria-label', `Map layer: ${definition.name}. Switch to ${next.name}`);
  $('map-style').setAttribute('title', `Map layer: ${definition.name}. Switch to ${next.name}`);
  if (map && baseLayer && baseLayerUrl === definition.url) return;
  $('map-layer-status').hidden = true;
  $('map-layer-status').textContent = '';
  if (!map) return;
  if (baseLayer) map.removeLayer(baseLayer);
  const layer = L.tileLayer(definition.url, {
    maxZoom: 20,
    maxNativeZoom: definition.maxNativeZoom,
    attribution: definition.attribution,
    subdomains: 'abc',
    keepBuffer: 1,
  });
  baseLayer = layer;
  baseLayerUrl = definition.url;
  layer.on('tileerror', () => {
    if (baseLayer !== layer) return;
    $('map-layer-status').textContent = `${mapLayers[mapStyle].name} tiles could not load. Check your connection or try another layer.`;
    $('map-layer-status').hidden = false;
  });
  layer.addTo(map);
}
$('map-style').onclick = () => {
  mapStyle = mapStyles[(mapStyles.indexOf(mapStyle) + 1) % mapStyles.length];
  applyMapStyle();
  try { localStorage.setItem('trailtrace.mapStyle.v1', mapStyle); } catch { /* Apply for this session. */ }
};
applyMapStyle();

function clearStorage() {
  try { localStorage.removeItem(key); } catch { /* Continue in memory when browser storage is unavailable. */ }
}
function persist() {
  try {
    if (!current && !$('trip-name').value.trim()) return;
    const now = Date.now();
    const snapshot = current ? { ...current, elapsed: current.elapsed + (mode === 'recording' ? Math.max(0, now - started) : 0) } : null;
    localStorage.setItem(key, JSON.stringify({ version: 2, current: snapshot, mode, savedAt: now, follow, nameInput: $('trip-name').value }));
  } catch { /* Continue in memory when browser storage is unavailable. */ }
}
function fresh() {
  const today = new Date();
  const date = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  return { id: crypto.randomUUID(), name: $('trip-name').value.trim() || `${date} My Trip`, elapsed: 0, segments: [], created: Date.now() };
}
function render() {
  $('reset-button').disabled = mode === 'recording' || !current;
  $('state').textContent = ({ ready: 'Ready', recording: 'Recording', paused: 'Paused', stopped: 'Stopped' })[mode];
  $('state').classList.toggle('live', mode === 'recording');
  $('record').textContent = mode === 'recording' ? 'Stop Recording' : 'Start Recording';
  $('record').classList.toggle('is-recording', mode === 'recording');
  $('import-button').disabled = mode === 'recording';
  $('export').disabled = !count(current);
  $('save-photo').disabled = !count(current) || savingPhoto;
  const [amount, unit] = formatDistance(distance(current?.segments || []), settings.units).split(' ');
  $('distance').replaceChildren(document.createTextNode(amount + ' '));
  const unitLabel = document.createElement('small'); unitLabel.textContent = unit; $('distance').append(unitLabel);
  $('points').textContent = count(current);
  const seconds = Math.floor(elapsed() / 1000);
  $('duration').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
  renderCoordinates();
}
function drawRoute() {
  if (!map) return;
  route.clearLayers();
  const selected = routeColors[routeColorIndex];
  for (const segment of current?.segments || []) {
    if (!segment.length) continue;
    const points = segment.map(p => [p.lat, p.lon]);
    L.polyline(points, { color: selected.outline || '#FFFFFF', weight: 8, opacity: 1 }).addTo(route);
    L.polyline(points, { color: selected.color, weight: 5, opacity: 1 }).addTo(route);
  }
}
function draw(fit = false) {
  locationRequest++;
  if (!map) return;
  drawRoute();
  const points = current?.segments.flat() || [];
  if (points.length) {
    const last = points.at(-1);
    if (marker) { map.removeLayer(marker); marker = null; }
    if (accuracyCircle) map.removeLayer(accuracyCircle);
    if (Number.isFinite(last.accuracy)) accuracyCircle = L.circle([last.lat, last.lon], { radius: last.accuracy, stroke: false, fillColor: '#149cdb', fillOpacity: .12 }).addTo(map);
    if (fit) map.fitBounds(route.getBounds(), { padding: [35, 60], maxZoom: 16 });
    else if (follow && mode === 'recording') map.setView([last.lat, last.lon], Math.max(map.getZoom(), 16));
  } else {
    if (marker) { map.removeLayer(marker); marker = null; }
    if (accuracyCircle) { map.removeLayer(accuracyCircle); accuracyCircle = null; }
  }
  drawEndpoints();
}
function drawEndpoints() {
  if (!map || !endpoints) return;
  endpoints.clearLayers();
  const points = current?.segments.flat() || [];
  if (!points.length) return;
  const first = points[0], last = points.at(-1);
  const start = [first.lat, first.lon], end = [last.lat, last.lon];
  const gap = map.latLngToContainerPoint(start).distanceTo(map.latLngToContainerPoint(end));
  // Collapse nearby locations or visually overlapping labels into one dot.
  if (distanceBetween(first, last) <= 15 || gap <= 36) {
    L.circleMarker(end, { radius: 7, color: '#fff', weight: 3, fillColor: '#149cdb', fillOpacity: 1 }).addTo(endpoints);
    return;
  }
  for (const [position, label, color, title] of [[start, 'S', '#ed8737', 'Start of route'], [end, 'E', '#149cdb', 'End of route']]) {
    const icon = L.divIcon({
      className: 'route-endpoint', iconSize: [32, 32], iconAnchor: [16, 16],
      html: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="${color}" stroke="#fff" stroke-width="3"/><text x="16" y="21" text-anchor="middle" font-family="Arial, sans-serif" font-size="15" font-weight="700" fill="#fff" stroke="none">${label}</text></svg>`,
    });
    L.marker(position, { icon, title, keyboard: false, interactive: false }).addTo(endpoints);
  }
}
function setFollow(value, save = true) { locationRequest++; follow = value; $('follow').setAttribute('title', `Follow location: ${value ? 'on' : 'off'}`); $('follow').setAttribute('aria-pressed', String(value)); if (save) persist(); }
async function keepAwake() {
  if (!settings.keepAwake) { $('wake-status').textContent = 'Screen wake lock is off.'; return; }
  if (!('wakeLock' in navigator)) { $('wake-status').textContent = 'Screen wake lock is not supported by this browser.'; return; }
  if (mode !== 'recording' || document.visibilityState !== 'visible') { $('wake-status').textContent = ''; return; }
  if (wakeLock && !wakeLock.released) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (mode !== 'recording' || !settings.keepAwake || document.visibilityState !== 'visible') { await lock.release(); return; }
    wakeLock = lock;
    $('wake-status').textContent = 'Screen wake lock is active.';
    lock.addEventListener('release', () => { $('wake-status').textContent = 'Screen wake lock was released. Keep the screen unlocked while recording.'; });
  } catch { $('wake-status').textContent = 'Screen wake lock is unavailable. Keep the screen unlocked while recording.'; }
}
function pause() {
  if (mode !== 'recording') return;
  current.elapsed = elapsed();
  mode = 'paused';
  recordingSession++;
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
  wakeLock?.release().catch(() => {});
  message('Recording paused. Resume to add a new section of your route.');
  persist(); render();
}
function start(restoring = false) {
  if (!window.isSecureContext || !navigator.geolocation) {
    if (restoring) { mode = 'paused'; persist(); render(); }
    return message(!window.isSecureContext ? 'Location access requires HTTPS or localhost.' : 'This browser does not support location access.');
  }
  importRequest++;
  if (!current) current = fresh();
  current.segments = current.segments.filter(segment => segment.length);
  current.segments.push([]);
  started = Date.now(); mode = 'recording'; setFollow(restoring ? follow : true, false);
  $('trip-name').value = current.name;
  message(restoring ? 'Recording resumed. Waiting for your location…' : 'Finding your position… Allow location access when your browser asks.');
  $('accuracy').textContent = 'Finding GPS';
  persist(); render(); draw(); keepAwake();
  const session = ++recordingSession;
  let lastPositionTime = null;
  watch = navigator.geolocation.watchPosition(position => {
    if (mode !== 'recording' || session !== recordingSession) return;
    const { latitude: lat, longitude: lon, accuracy, altitude } = position.coords;
    if (!validPoint({ lat, lon }) || !Number.isFinite(position.timestamp)) return;
    $('accuracy').textContent = `±${Math.round(accuracy)} m accuracy`;
    if (!Number.isFinite(accuracy) || accuracy > settings.maxAccuracy) return message(`GPS signal is weak. Waiting for accuracy within ${settings.maxAccuracy} m before adding points.`);
    const segment = current.segments.at(-1), previous = segment.at(-1);
    if (lastPositionTime !== null && position.timestamp <= lastPositionTime) return;
    const interrupted = lastPositionTime !== null && position.timestamp - lastPositionTime > 60000;
    lastPositionTime = position.timestamp;
    if (previous && position.timestamp - previous.time < settings.recordingInterval * 1000) return;
    // Start a new segment after suspension; do not draw a made-up connection.
    if (previous && interrupted) current.segments.push([]);
    appendPoint(current.segments.at(-1), { lat, lon, accuracy, altitude, time: position.timestamp });
    message('Recording. Keep this page visible and the screen unlocked.');
    persist(); render(); draw();
  }, error => {
    if (mode !== 'recording' || session !== recordingSession) return;
    if (error.code === 1) { pause(); message('Location permission was denied. Allow location in your browser’s site settings, then resume.'); }
    else message(error.code === 2 ? 'Location is unavailable. Waiting for a GPS signal…' : 'GPS is taking longer than expected. Still listening for your location…');
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function busy() {
  if (mode === 'recording') { message('Stop recording before opening another trip.'); return true; }
  return false;
}
$('import-button').onclick = () => $('import').click();
$('record').onclick = () => mode === 'recording' ? stop() : start();
function stop() {
  pause();
  if (count(current)) {
    current.segments = current.segments.filter(s => s.length);
  }
  mode = current ? 'stopped' : 'ready';
  message('Recording stopped. Start again to continue, or Reset for a new trip.');
  persist(); render(); draw(true);
}
$('reset-button').onclick = () => {
  if (mode === 'recording' || !current) return;
  importRequest++;
  if (mode === 'paused') stop();
  current = null; mode = 'ready'; started = 0;
  $('trip-name').value = '';
  $('accuracy').textContent = 'Awaiting GPS';
  setFollow(false, false);
  clearStorage(); render(); draw();
  message('Ready to record a new trip.');
};
$('trip-name').addEventListener('input', () => {
  if (current) current.name = $('trip-name').value.trim() || 'Untitled trip';
  if (!current && !$('trip-name').value.trim()) clearStorage();
  else persist();
  render();
});
$('fit').onclick = () => draw(true);
$('follow').onclick = () => {
  if (mode === 'recording') { setFollow(!follow); if (follow) draw(); return; }
  if (!window.isSecureContext) return message('Location access requires HTTPS or localhost.');
  if (!navigator.geolocation) return message('This browser does not support location access.');
  if (!map) return message('The map is unavailable. Check your connection and reload.');
  setFollow(true);
  const request = ++locationRequest;
  message('Finding your current location…');
  navigator.geolocation.getCurrentPosition(position => {
    if (request !== locationRequest || mode === 'recording') return;
    const { latitude: lat, longitude: lon, accuracy } = position.coords;
    if (!validPoint({ lat, lon })) return message('Could not determine your location. Try again.');
    if (marker) map.removeLayer(marker);
    marker = L.circleMarker([lat, lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#149cdb', fillOpacity: 1 }).addTo(map);
    if (accuracyCircle) { map.removeLayer(accuracyCircle); accuracyCircle = null; }
    if (Number.isFinite(accuracy) && accuracy >= 0) accuracyCircle = L.circle([lat, lon], { radius: accuracy, stroke: false, fillColor: '#149cdb', fillOpacity: .12 }).addTo(map);
    map.setView([lat, lon], Math.max(map.getZoom(), 16));
    message('Map centred on your location. Recording has not started.');
  }, error => {
    if (request !== locationRequest || mode === 'recording') return;
    setFollow(false);
    message(error.code === 1 ? 'Location permission was denied. Allow location in your browser’s site settings.' : error.code === 3 ? 'Location request timed out. Tap Follow to try again.' : 'Your location is unavailable. Tap Follow to try again.');
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
};
$('export').onclick = () => {
  if (!count(current)) return;
  const url = URL.createObjectURL(new Blob([toGPX(current)], { type: 'application/gpx+xml' }));
  const a = document.createElement('a'); a.href = url; a.download = exportFilename('gpx'); a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('save-photo').onclick = async () => {
  if (!count(current) || savingPhoto) return;
  if (!map) return message('The map is unavailable. Reload it before saving a photo.');
  const name = current.name;
  const filename = exportFilename('png');
  const controller = new AbortController();
  photoController = controller;
  savingPhoto = true;
  $('save-photo').setAttribute('aria-busy', 'true');
  $('save-photo').setAttribute('aria-label', 'Preparing map photo');
  $('save-photo').setAttribute('title', 'Preparing map photo…');
  render();
  $('photo-preview').hidden = true;
  $('photo-actions').hidden = true;
  $('photo-loading').hidden = false;
  $('photo-status').textContent = '';
  $('photo-altitude-option').hidden = $('altitude-panel').hidden;
  if ($('altitude-panel').hidden) $('photo-altitude').checked = false;
  if (!$('photo-dialog').open) $('photo-dialog').showModal();
  try {
    let routeBottom = -Infinity;
    let routeTop = Infinity;
    for (const segment of current.segments) for (const point of segment) {
      const y = map.latLngToContainerPoint([point.lat, point.lon]).y;
      if (Number.isFinite(y)) {
        routeBottom = Math.max(routeBottom, y);
        routeTop = Math.min(routeTop, y);
      }
    }
    const blob = await captureMapPhoto($('map'), name, { map, layer: baseLayer, signal: controller.signal, routeBottom, routeTop, altitudeSegments: $('photo-altitude').checked ? current.segments : undefined });
    if (controller.signal.aborted || photoController !== controller || !$('photo-dialog').open) return;
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    photoFile = new File([blob], filename, { type: 'image/png' });
    photoUrl = URL.createObjectURL(photoFile);
    $('photo-preview').src = photoUrl;
    $('photo-download').href = photoUrl;
    $('photo-download').download = filename;
    let canShare = false;
    try { canShare = !!navigator.share && !!navigator.canShare?.({ files: [photoFile] }); } catch {}
    $('photo-share').hidden = !canShare;
    $('photo-share').disabled = false;
    $('photo-status').textContent = canShare
      ? ''
      : 'On iPhone, touch and hold the preview to see image saving options. You can also download the PNG.';
    $('photo-preview').hidden = false;
    $('photo-actions').hidden = false;
  } catch (error) {
    if (photoController === controller && !controller.signal.aborted && $('photo-dialog').open) $('photo-status').textContent = error.name === 'SecurityError' ? 'This map provider blocks photo export. Try Standard or another appearance.' : error.message || 'Could not save the map photo. Try again.';
  } finally {
    if (photoController !== controller) return;
    photoController = null;
    $('photo-loading').hidden = true;
    savingPhoto = false;
    $('save-photo').setAttribute('aria-busy', 'false');
    $('save-photo').setAttribute('aria-label', 'Save map photo');
    $('save-photo').setAttribute('title', 'Save map photo');
    render();
  }
};
$('photo-altitude').addEventListener('change', () => {
  if (!$('photo-dialog').open) return;
  photoController?.abort();
  photoController = null;
  savingPhoto = false;
  return $('save-photo').onclick();
});
$('photo-share').onclick = async () => {
  if (!photoFile || $('photo-share').disabled) return;
  $('photo-share').disabled = true;
  try {
    // The PNG is already prepared: invoke sharing directly within this tap.
    await navigator.share({ files: [photoFile] });
    $('photo-status').textContent = 'Share sheet closed. Choose Save Image there to save to Photos.';
  } catch (error) {
    $('photo-status').textContent = error.name === 'AbortError'
      ? 'Cancelled. Your photo is ready to save when you are.'
      : 'Could not open sharing. Try again, or touch and hold the preview for image saving options.';
  } finally {
    $('photo-share').disabled = false;
  }
};
$('photo-dialog').addEventListener('close', () => {
  photoController?.abort();
  photoController = null;
  savingPhoto = false;
  $('photo-loading').hidden = true;
  $('save-photo').setAttribute('aria-busy', 'false');
  $('save-photo').setAttribute('aria-label', 'Save map photo');
  $('save-photo').setAttribute('title', 'Save map photo');
  render();
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = null; photoFile = null;
  $('photo-preview').removeAttribute('src');
  $('photo-download').removeAttribute('href');
});
$('import').addEventListener('change', async event => {
  const file = event.target.files[0]; event.target.value = '';
  if (!file || busy()) return;
  if (file.size > 10 * 1024 * 1024) return message('Choose a GPX file smaller than 10 MB.');
  const request = ++importRequest;
  try {
    const doc = new DOMParser().parseFromString(await file.text(), 'application/xml');
    if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'gpx') throw new Error('Invalid GPX');
    const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
    const readPoint = node => {
      const lat = node.getAttribute('lat'), lon = node.getAttribute('lon');
      if (!lat?.trim() || !lon?.trim()) throw new Error('Missing coordinates');
      const elevation = all(node, 'ele')[0]?.textContent?.trim();
      const altitude = elevation ? Number(elevation) : NaN;
      const p = { lat: Number(lat), lon: Number(lon), accuracy: readGPXAccuracy(node), time: Date.parse(all(node, 'time')[0]?.textContent), altitude: Number.isFinite(altitude) ? altitude : null };
      if (!validPoint(p)) throw new Error('Invalid coordinates');
      return p;
    };
    let segments = all(doc, 'trkseg').map(s => all(s, 'trkpt').map(readPoint)).filter(s => s.length);
    if (!segments.length) segments = all(doc, 'rte').map(s => all(s, 'rtept').map(readPoint)).filter(s => s.length);
    if (!segments.length) throw new Error('No track points');
    segments = compactSegments(segments);
    // Ignore file reads superseded by recording, reset, or another import.
    if (request !== importRequest || busy()) return;
    current = { ...fresh(), name: all(all(doc, 'trk')[0] || all(doc, 'rte')[0] || doc, 'name')[0]?.textContent?.trim().slice(0, 100) || file.name.replace(/\.gpx$/i, ''), segments };
    current.elapsed = segments.reduce((sum, s) => sum + (Number.isFinite(s[0].time) && Number.isFinite(s.at(-1).time) ? Math.max(0, s.at(-1).time - s[0].time) : 0), 0);
    mode = 'stopped'; $('trip-name').value = current.name; $('accuracy').textContent = 'Imported track'; message('GPX imported.'); persist(); render(); draw(true);
  } catch { if (request === importRequest) message('Could not import this file. Use a valid GPX file containing track or route coordinates.'); }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); else if (mode === 'recording') persist(); });
window.addEventListener('pagehide', () => { if (current || $('trip-name').value.trim()) persist(); });
setInterval(() => { if (mode === 'recording') render(); }, 1000);
setupDialogs();
setFollow(follow, false);
render(); if (current) draw(true);
if (resumeOnLoad) start(true);
else if (migratedLegacy) persist();
if (map) new ResizeObserver(() => map.invalidateSize()).observe($('map'));

function renderAltitudeChart() {
  const profile = altitudeProfile(current?.segments);
  $('altitude-panel').hidden = !profile;
  const chart = $('altitude-chart');
  chart.replaceChildren();
  if (!profile) return;
  $('altitude-range').textContent = `${Math.round(profile.minAltitude)}–${Math.round(profile.maxAltitude)} m`;
  chart.setAttribute('aria-label', `Altitude over local recording time, from ${profile.minAltitude.toFixed(1)} to ${profile.maxAltitude.toFixed(1)} metres`);
  const add = (tag, attributes, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    chart.append(node);
  };
  for (const tick of profile.altitudeTicks) {
    add('line', { x1: 62, x2: 616, y1: tick.y, y2: tick.y, class: 'altitude-grid' });
    add('text', { x: 52, y: tick.y + 4, 'text-anchor': 'end' }, tick.label);
  }
  add('text', { x: 62, y: 13 }, 'Metres');
  for (const run of profile.runs) {
    if (run.length === 1) add('circle', { cx: run[0].x, cy: run[0].y, r: 3.5, class: 'altitude-point' });
    else add('polyline', { points: run.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' '), class: 'altitude-line' });
  }
  for (const tick of profile.timeTicks) add('text', { x: tick.x, y: 173, 'text-anchor': tick.x === 62 ? 'start' : tick.x === 616 ? 'end' : 'middle' }, tick.label);
  add('text', { x: 339, y: 195, 'text-anchor': 'middle' }, 'Time · local');
}

function renderCoordinates(force = false) {
  const signature = `${current?.id || ''}:${count(current)}:${current?.segments.at(-1)?.at(-1)?.time ?? ''}`;
  if (signature !== coordinateSignature) {
    const sameTrack = coordinateSignature.startsWith(`${current?.id}:`);
    const atLastPage = coordinatePage === Math.max(0, Math.ceil(coordinateData.length / pageSize) - 1);
    coordinateData = coordinateRows(current);
    renderAltitudeChart();
    coordinatePage = !sameTrack ? 0 : atLastPage ? Math.max(0, Math.ceil(coordinateData.length / pageSize) - 1) : coordinatePage;
    coordinateSignature = signature;
    force = true;
  }
  if (!force) return;
  const total = coordinateData.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  coordinatePage = Math.min(coordinatePage, pages - 1);
  $('coordinate-count').textContent = `${total} ${total === 1 ? 'point' : 'points'}`;
  $('coordinates-empty').hidden = total > 0;
  $('coordinate-table').hidden = total === 0;
  $('coordinate-pagination').hidden = pages <= 1;
  $('coordinate-page').textContent = `${coordinatePage + 1} / ${pages}`;
  $('coordinates-prev').disabled = coordinatePage === 0;
  $('coordinates-next').disabled = coordinatePage === pages - 1;
  const fragment = document.createDocumentFragment();
  for (const point of coordinateData.slice(coordinatePage * pageSize, (coordinatePage + 1) * pageSize)) {
    const row = document.createElement('tr');
    row.title = `Route segment ${point.segment}`;
    for (const value of [point.index, point.time, point.lat, point.lon, point.altitude, point.accuracy]) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    fragment.append(row);
  }
  $('coordinates').replaceChildren(fragment);
}
$('coordinates-prev').onclick = () => { coordinatePage--; renderCoordinates(true); };
$('coordinates-next').onclick = () => { coordinatePage++; renderCoordinates(true); };

function setupDialogs() {
  let shareResetTimer;
  const resetShareLabel = () => { clearTimeout(shareResetTimer); $('share-app-label').textContent = 'Share this app'; };
  $('about-button').onclick = () => { resetShareLabel(); $('share-app-status').textContent = ''; $('share-app-link').hidden = true; $('about-dialog').showModal(); };
  $('settings-button').onclick = () => { $('settings-dialog').showModal(); keepAwake(); };
  for (const dialog of document.querySelectorAll('dialog')) {
    let startedOutside = false;
    const outside = e => { const r = dialog.getBoundingClientRect(); return e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
    dialog.addEventListener('pointerdown', e => { startedOutside = outside(e); });
    dialog.addEventListener('pointercancel', () => { startedOutside = false; });
    dialog.addEventListener('close', () => { startedOutside = false; });
    dialog.addEventListener('click', e => { if (startedOutside && outside(e)) dialog.close(); });
  }
  $('distance-units').value = settings.units;
  $('gps-accuracy').value = settings.maxAccuracy;
  $('recording-interval').value = settings.recordingInterval;
  $('keep-awake').checked = settings.keepAwake;
  for (const id of ['distance-units', 'gps-accuracy', 'recording-interval', 'keep-awake']) $(id).addEventListener('change', () => {
    settings = normalizeSettings({ recordingInterval: Number($('recording-interval').value), units: $('distance-units').value, maxAccuracy: Number($('gps-accuracy').value), keepAwake: $('keep-awake').checked });
    try { localStorage.setItem('trailtrace.settings.v1', JSON.stringify(settings)); $('settings-status').textContent = 'Settings saved.'; }
    catch { $('settings-status').textContent = 'Settings apply for this session. Browser storage is unavailable.'; }
    if (!settings.keepAwake) wakeLock?.release().catch(() => {});
    keepAwake(); render();
  });
  $('share-app-button').onclick = async () => {
    const button = $('share-app-button');
    if (button.disabled) return;
    const url = location.href;
    resetShareLabel();
    button.disabled = true;
    $('share-app-label').textContent = 'Sharing…';
    $('share-app-status').textContent = '';
    $('share-app-link').hidden = true;
    try {
      const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (mobile && navigator.share) {
        try {
          await navigator.share({ title: 'TrailTrace', url });
          resetShareLabel();
          return;
        } catch (error) {
          if (error.name === 'AbortError') { resetShareLabel(); return; }
        }
      }
      await navigator.clipboard.writeText(url);
      $('share-app-label').textContent = 'Link Copied';
      shareResetTimer = setTimeout(resetShareLabel, 1000);
    } catch {
      resetShareLabel();
      $('share-app-link').value = url; $('share-app-link').hidden = false;
      $('share-app-link').focus(); $('share-app-link').select();
      $('share-app-status').textContent = 'Please copy the link below.';
    } finally {
      button.disabled = false;
    }
  };
}
