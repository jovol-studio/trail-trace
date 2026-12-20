import { distance, validPoint, toGPX } from './track.mjs';
import { defaultSettings, normalizeSettings, formatDistance, coordinateRows } from './ui.mjs';

const $ = id => document.getElementById(id);
const key = 'trailtrace.v1';
let trips = [], current = null, mode = 'ready', watch = null, started = 0, follow = false, wakeLock;
let map, route, marker, accuracyCircle;
let recordingSession = 0, locationRequest = 0;
let settings = { ...defaultSettings };
try { settings = normalizeSettings(JSON.parse(localStorage.getItem('trailtrace.settings.v1') || '{}')); } catch {}
let coordinatePage = 0, coordinateSignature = '', coordinateData = [];
const pageSize = 50;
const mapStyles = ['standard', 'light', 'dark', 'muted', 'warm', 'blueprint'];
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
  trips = Array.isArray(stored.trips) ? stored.trips.filter(isTrack) : [];
  if (isTrack(stored.draft)) { current = stored.draft; mode = 'paused'; $('trip-name').value = current.name; message('Your unfinished trip was recovered. Resume when you’re ready.'); }
} catch { /* Continue in memory when browser storage is unavailable. */ }

if (window.L) {
  map = L.map('map', { zoomControl: false }).setView([-33.862, 151.216], 14);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
  route = L.featureGroup().addTo(map);
  map.on('dragstart', () => setFollow(false));
} else {
  $('map').classList.add('map-failure');
  $('map').textContent = 'The map could not load. Check your connection and reload. GPS recording and GPX export are still available.';
}

function applyMapStyle() {
  const label = mapStyle[0].toUpperCase() + mapStyle.slice(1);
  const next = mapStyles[(mapStyles.indexOf(mapStyle) + 1) % mapStyles.length];
  const nextLabel = next[0].toUpperCase() + next.slice(1);
  $('map').setAttribute('data-map-style', mapStyle);
  $('map-style').setAttribute('aria-label', `Map style: ${label}. Switch to ${nextLabel}`);
  $('map-style').setAttribute('title', `Map style: ${label}. Switch to ${nextLabel}`);
}
$('map-style').onclick = () => {
  mapStyle = mapStyles[(mapStyles.indexOf(mapStyle) + 1) % mapStyles.length];
  applyMapStyle();
  try { localStorage.setItem('trailtrace.mapStyle.v1', mapStyle); } catch { /* Apply for this session. */ }
};
applyMapStyle();

function persist() {
  try {
    const draft = ['recording', 'paused'].includes(mode) ? { ...current, elapsed: elapsed() } : null;
    localStorage.setItem(key, JSON.stringify({ trips, draft }));
  } catch { /* Continue in memory when browser storage is unavailable. */ }
}
function fresh() {
  const today = new Date();
  const date = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  return { id: crypto.randomUUID(), name: $('trip-name').value.trim() || `${date} My Trip`, elapsed: 0, segments: [], created: Date.now() };
}
function render() {
  $('reset-button').disabled = mode === 'recording' || !current;
  $('state').textContent = ({ ready: 'Ready', recording: 'Recording', paused: 'Paused', saved: 'Stopped' })[mode];
  $('state').classList.toggle('live', mode === 'recording');
  $('record').textContent = mode === 'recording' ? 'Stop Recording' : 'Start Recording';
  $('record').classList.toggle('is-recording', mode === 'recording');
  $('import-button').disabled = mode === 'recording';
  $('export').disabled = !count(current);
  const [amount, unit] = formatDistance(distance(current?.segments || []), settings.units).split(' ');
  $('distance').replaceChildren(document.createTextNode(amount + ' '));
  const unitLabel = document.createElement('small'); unitLabel.textContent = unit; $('distance').append(unitLabel);
  $('points').textContent = count(current);
  const seconds = Math.floor(elapsed() / 1000);
  $('duration').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
  renderCoordinates();
}
function draw(fit = false) {
  locationRequest++;
  if (!map) return;
  route.clearLayers();
  for (const segment of current?.segments || []) {
    if (segment.length) L.polyline(segment.map(p => [p.lat, p.lon]), { color: '#ed8737', weight: 5, opacity: .9 }).addTo(route);
  }
  const points = current?.segments.flat() || [];
  if (points.length) {
    const first = points[0], last = points.at(-1);
    L.circleMarker([first.lat, first.lon], { radius: 6, color: '#fff', weight: 3, fillColor: '#ed8737', fillOpacity: 1 }).addTo(route);
    if (marker) map.removeLayer(marker);
    marker = L.circleMarker([last.lat, last.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#149cdb', fillOpacity: 1 }).addTo(map);
    if (accuracyCircle) map.removeLayer(accuracyCircle);
    if (Number.isFinite(last.accuracy)) accuracyCircle = L.circle([last.lat, last.lon], { radius: last.accuracy, stroke: false, fillColor: '#149cdb', fillOpacity: .12 }).addTo(map);
    if (fit) map.fitBounds(route.getBounds(), { padding: [35, 60], maxZoom: 16 });
    else if (follow && mode === 'recording') map.setView([last.lat, last.lon], Math.max(map.getZoom(), 16));
  } else {
    if (marker) { map.removeLayer(marker); marker = null; }
    if (accuracyCircle) { map.removeLayer(accuracyCircle); accuracyCircle = null; }
  }
}
function setFollow(value) { locationRequest++; follow = value; $('follow').setAttribute('title', `Follow location: ${value ? 'on' : 'off'}`); $('follow').setAttribute('aria-pressed', String(value)); }
async function keepAwake() {
  if (!settings.keepAwake) { $('wake-status').textContent = 'Screen wake lock is off.'; return; }
  if (!('wakeLock' in navigator)) { $('wake-status').textContent = 'Screen wake lock is not supported by this browser.'; return; }
  if (mode !== 'recording' || document.visibilityState !== 'visible') { $('wake-status').textContent = 'Requested when recording with this page visible.'; return; }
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
function start() {
  if (!window.isSecureContext) return message('Location access requires HTTPS or localhost. Open TrailTrace on a secure address.');
  if (!navigator.geolocation) return message('This browser does not support location access. You can still import GPX tracks.');
  if (!current) current = fresh();
  current.segments.push([]);
  started = Date.now(); mode = 'recording'; setFollow(true);
  $('trip-name').value = current.name;
  message('Finding your position… Allow location access when your browser asks.');
  $('accuracy').textContent = 'Finding GPS';
  persist(); render(); draw(); keepAwake();
  const session = ++recordingSession;
  watch = navigator.geolocation.watchPosition(position => {
    if (mode !== 'recording' || session !== recordingSession) return;
    const { latitude: lat, longitude: lon, accuracy, altitude } = position.coords;
    if (!validPoint({ lat, lon }) || !Number.isFinite(position.timestamp)) return;
    $('accuracy').textContent = `±${Math.round(accuracy)} m accuracy`;
    if (!Number.isFinite(accuracy) || accuracy > settings.maxAccuracy) return message(`GPS signal is weak. Waiting for accuracy within ${settings.maxAccuracy} m before adding points.`);
    const segment = current.segments.at(-1), previous = segment.at(-1);
    if (previous && position.timestamp <= previous.time) return;
    // Start a new segment after suspension; do not draw a made-up connection.
    if (previous && position.timestamp - previous.time > 60000) current.segments.push([]);
    current.segments.at(-1).push({ lat, lon, accuracy, altitude, time: position.timestamp });
    message('Recording. Keep this page visible and the screen unlocked.');
    persist(); render(); draw();
  }, error => {
    if (mode !== 'recording' || session !== recordingSession) return;
    if (error.code === 1) { pause(); message('Location permission was denied. Allow location in your browser’s site settings, then resume.'); }
    else message(error.code === 2 ? 'Location is unavailable. Waiting for a GPS signal…' : 'GPS is taking longer than expected. Still listening for your location…');
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function library() {
  $('trips').replaceChildren();
  if (!trips.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = 'No saved trips.'; $('trips').append(p); }
  for (const trip of trips) {
    const row = document.createElement('div'); row.className = 'trip';
    const open = document.createElement('button'); open.className = 'open-trip';
    const name = document.createElement('strong'); name.textContent = trip.name;
    const info = document.createElement('small'); info.textContent = `${formatDistance(distance(trip.segments), settings.units)} · ${count(trip)} points`;
    open.append(name, info);
    open.onclick = () => { if (busy()) return; current = trip; mode = 'saved'; $('trip-name').value = trip.name; $('accuracy').textContent = 'Saved track'; render(); draw(true); message('Saved trip opened.'); };
    row.append(open); $('trips').append(row);
  }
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
    trips = [current, ...trips.filter(trip => trip.id !== current.id)];
  }
  mode = current ? 'saved' : 'ready';
  message('Recording stopped. Start again to continue, or Reset for a new trip.');
  persist(); library(); render(); draw(true);
}
$('reset-button').onclick = () => {
  if (mode === 'recording' || !current) return;
  if (mode === 'paused') stop();
  current = null; mode = 'ready'; started = 0;
  $('trip-name').value = '';
  $('accuracy').textContent = 'Awaiting GPS';
  setFollow(false);
  persist(); render(); draw();
  message('Ready to record a new trip.');
};
$('trip-name').addEventListener('input', () => {
  if (current) { current.name = $('trip-name').value.trim() || 'Untitled trip'; persist(); render(); library(); }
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
  const a = document.createElement('a'); a.href = url; a.download = `${current.name.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 80) || 'trail'}.gpx`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('import').addEventListener('change', async event => {
  const file = event.target.files[0]; event.target.value = '';
  if (!file || busy()) return;
  if (file.size > 10 * 1024 * 1024) return message('Choose a GPX file smaller than 10 MB.');
  try {
    const doc = new DOMParser().parseFromString(await file.text(), 'application/xml');
    if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'gpx') throw new Error('Invalid GPX');
    const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
    const readPoint = node => {
      const lat = node.getAttribute('lat'), lon = node.getAttribute('lon');
      if (!lat?.trim() || !lon?.trim()) throw new Error('Missing coordinates');
      const p = { lat: Number(lat), lon: Number(lon), time: Date.parse(all(node, 'time')[0]?.textContent), altitude: all(node, 'ele')[0] ? Number(all(node, 'ele')[0].textContent) : null };
      if (!validPoint(p)) throw new Error('Invalid coordinates');
      return p;
    };
    let segments = all(doc, 'trkseg').map(s => all(s, 'trkpt').map(readPoint)).filter(s => s.length);
    if (!segments.length) segments = all(doc, 'rte').map(s => all(s, 'rtept').map(readPoint)).filter(s => s.length);
    if (!segments.length) throw new Error('No track points');
    // Another recording may have started while the file was being read.
    if (busy()) return;
    current = { ...fresh(), name: all(all(doc, 'trk')[0] || all(doc, 'rte')[0] || doc, 'name')[0]?.textContent?.trim().slice(0, 100) || file.name.replace(/\.gpx$/i, ''), segments };
    current.elapsed = segments.reduce((sum, s) => sum + (Number.isFinite(s[0].time) && Number.isFinite(s.at(-1).time) ? Math.max(0, s.at(-1).time - s[0].time) : 0), 0);
    trips.unshift(current); mode = 'saved'; $('trip-name').value = current.name; $('accuracy').textContent = 'Imported track'; message('GPX imported.'); persist(); library(); render(); draw(true);
  } catch { message('Could not import this file. Use a valid GPX file containing track or route coordinates.'); }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); else if (mode === 'recording') persist(); });
window.addEventListener('pagehide', () => { if (mode === 'recording') persist(); });
setInterval(() => { if (mode === 'recording') render(); }, 1000);
setupDialogs();
library(); render(); if (current) draw(true);
if (map) new ResizeObserver(() => map.invalidateSize()).observe($('map'));

function renderCoordinates(force = false) {
  const signature = `${current?.id || ''}:${count(current)}`;
  if (signature !== coordinateSignature) {
    const sameTrack = coordinateSignature.startsWith(`${current?.id}:`);
    const atLastPage = coordinatePage === Math.max(0, Math.ceil(coordinateData.length / pageSize) - 1);
    coordinateData = coordinateRows(current);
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
    for (const value of [point.index, point.time, point.lat, point.lon, point.accuracy]) {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    }
    fragment.append(row);
  }
  $('coordinates').replaceChildren(fragment);
}
$('coordinates-prev').onclick = () => { coordinatePage--; renderCoordinates(true); };
$('coordinates-next').onclick = () => { coordinatePage++; renderCoordinates(true); };

function setupDialogs() {
  $('about-button').onclick = () => $('about-dialog').showModal();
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
  $('keep-awake').checked = settings.keepAwake;
  for (const id of ['distance-units', 'gps-accuracy', 'keep-awake']) $(id).addEventListener('change', () => {
    settings = normalizeSettings({ units: $('distance-units').value, maxAccuracy: Number($('gps-accuracy').value), keepAwake: $('keep-awake').checked });
    try { localStorage.setItem('trailtrace.settings.v1', JSON.stringify(settings)); $('settings-status').textContent = 'Settings saved.'; }
    catch { $('settings-status').textContent = 'Settings apply for this session. Browser storage is unavailable.'; }
    if (!settings.keepAwake) wakeLock?.release().catch(() => {});
    keepAwake(); render(); library();
  });
  $('share-app-button').onclick = async () => {
    const url = new URL('./', location.href).href;
    const host = location.hostname;
    $('share-app-status').textContent = '';
    $('share-app-link').hidden = true;
    if (!['http:', 'https:'].includes(location.protocol) || host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
      $('share-app-status').textContent = 'This is a local preview. Host TrailTrace on an HTTPS address before sharing it with another device.';
      return;
    }
    try {
      if (navigator.share) { await navigator.share({ title: 'TrailTrace', url }); return; }
      await navigator.clipboard.writeText(url);
      $('share-app-status').textContent = 'App link copied.';
    } catch (error) {
      if (error.name === 'AbortError') return;
      $('share-app-link').value = url; $('share-app-link').hidden = false; $('share-app-link').focus(); $('share-app-link').select();
      $('share-app-status').textContent = 'Copy this app link to share it.';
    }
  };
}
