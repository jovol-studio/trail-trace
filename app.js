import { distance, validPoint, toGPX } from './track.mjs';

const $ = id => document.getElementById(id);
const key = 'trailtrace.v1';
let trips = [], current = null, mode = 'ready', watch = null, started = 0, follow = true, wakeLock;
let map, route, marker, accuracyCircle;
const count = track => track?.segments.reduce((n, s) => n + s.length, 0) || 0;
const message = text => { $('status').textContent = text; };
const elapsed = () => (current?.elapsed || 0) + (mode === 'recording' ? Date.now() - started : 0);
const isTrack = t => t && typeof t.id === 'string' && typeof t.name === 'string' && Number.isFinite(t.elapsed) && t.elapsed >= 0 && Array.isArray(t.segments) && t.segments.every(s => Array.isArray(s) && s.every(validPoint));

try {
  const stored = JSON.parse(localStorage.getItem(key) || '{}');
  trips = Array.isArray(stored.trips) ? stored.trips.filter(isTrack) : [];
  if (isTrack(stored.draft)) { current = stored.draft; mode = 'paused'; $('trip-name').value = current.name; message('Your unfinished trip was recovered. Resume when you’re ready.'); }
} catch { message('Local storage is unavailable or unreadable. Export your trip before leaving.'); }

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

function persist() {
  try {
    const draft = ['recording', 'paused'].includes(mode) ? { ...current, elapsed: elapsed() } : null;
    localStorage.setItem(key, JSON.stringify({ trips, draft }));
  } catch { message('Could not save on this device. Export GPX to keep a copy of your route.'); }
}
function fresh() {
  return { id: crypto.randomUUID(), name: $('trip-name').value.trim() || `Trip · ${new Date().toLocaleDateString()}`, elapsed: 0, segments: [], created: Date.now() };
}
function render() {
  $('state').textContent = ({ ready: 'Ready', recording: 'Recording', paused: 'Paused', saved: 'Saved' })[mode];
  $('state').classList.toggle('live', mode === 'recording');
  $('record').textContent = mode === 'recording' ? 'Ⅱ Pause recording' : mode === 'paused' ? '● Resume recording' : '● Start recording';
  $('finish').disabled = !['paused', 'recording'].includes(mode);
  $('export').disabled = !count(current);
  $('distance').innerHTML = `${(distance(current?.segments || []) / 1000).toFixed(2)} <small>km</small>`;
  $('points').textContent = count(current);
  const seconds = Math.floor(elapsed() / 1000);
  $('duration').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}
function draw(fit = false) {
  if (!map) return;
  route.clearLayers();
  for (const segment of current?.segments || []) {
    if (segment.length) L.polyline(segment.map(p => [p.lat, p.lon]), { color: '#285d40', weight: 5, opacity: .9 }).addTo(route);
  }
  const points = current?.segments.flat() || [];
  if (points.length) {
    const first = points[0], last = points.at(-1);
    L.circleMarker([first.lat, first.lon], { radius: 6, color: '#fff', weight: 3, fillColor: '#285d40', fillOpacity: 1 }).addTo(route);
    if (marker) map.removeLayer(marker);
    marker = L.circleMarker([last.lat, last.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#5b91de', fillOpacity: 1 }).addTo(map);
    if (accuracyCircle) map.removeLayer(accuracyCircle);
    if (Number.isFinite(last.accuracy)) accuracyCircle = L.circle([last.lat, last.lon], { radius: last.accuracy, stroke: false, fillColor: '#5b91de', fillOpacity: .12 }).addTo(map);
    if (fit) map.fitBounds(route.getBounds(), { padding: [65, 100], maxZoom: 16 });
    else if (follow && mode === 'recording') map.setView([last.lat, last.lon], Math.max(map.getZoom(), 16));
  } else {
    if (marker) { map.removeLayer(marker); marker = null; }
    if (accuracyCircle) { map.removeLayer(accuracyCircle); accuracyCircle = null; }
  }
}
function setFollow(value) { follow = value; $('follow').textContent = `Follow ${value ? 'on' : 'off'}`; $('follow').setAttribute('aria-pressed', String(value)); }
async function keepAwake() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible' && mode === 'recording') wakeLock = await navigator.wakeLock.request('screen'); } catch { /* Recording works without wake lock. */ }
}
function pause() {
  if (mode !== 'recording') return;
  current.elapsed = elapsed();
  mode = 'paused';
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null;
  wakeLock?.release().catch(() => {});
  message('Recording paused. Resume to add a new section of your route.');
  persist(); render();
}
function start() {
  if (!window.isSecureContext) return message('Location access requires HTTPS or localhost. Open TrailTrace on a secure address.');
  if (!navigator.geolocation) return message('This browser does not support location access. You can still import GPX tracks.');
  if (mode !== 'paused') current = fresh();
  current.segments.push([]);
  started = Date.now(); mode = 'recording'; setFollow(true);
  $('trip-name').value = current.name;
  message('Finding your position… Allow location access when your browser asks.');
  $('accuracy').textContent = 'Finding GPS';
  persist(); render(); draw(); keepAwake();
  watch = navigator.geolocation.watchPosition(position => {
    if (mode !== 'recording') return;
    const { latitude: lat, longitude: lon, accuracy, altitude } = position.coords;
    if (!validPoint({ lat, lon }) || !Number.isFinite(position.timestamp)) return;
    $('accuracy').textContent = `±${Math.round(accuracy)} m accuracy`;
    if (!Number.isFinite(accuracy) || accuracy > 100) return message('GPS signal is weak. Waiting for accuracy within 100 m before adding points.');
    const segment = current.segments.at(-1), previous = segment.at(-1);
    if (previous && position.timestamp <= previous.time) return;
    // Start a new segment after suspension; do not draw a made-up connection.
    if (previous && position.timestamp - previous.time > 60000) current.segments.push([]);
    current.segments.at(-1).push({ lat, lon, accuracy, altitude, time: position.timestamp });
    message('Recording. Keep this page visible and the screen unlocked.');
    persist(); render(); draw();
  }, error => {
    if (mode !== 'recording') return;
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
    const info = document.createElement('small'); info.textContent = `${(distance(trip.segments) / 1000).toFixed(2)} km · ${count(trip)} points`;
    open.append(name, info);
    open.onclick = () => { if (busy()) return; current = trip; mode = 'saved'; $('trip-name').value = trip.name; $('accuracy').textContent = 'Saved track'; render(); draw(true); message('Saved trip opened.'); };
    const remove = document.createElement('button'); remove.className = 'delete-trip'; remove.textContent = '×'; remove.setAttribute('aria-label', `Delete ${trip.name}`);
    remove.onclick = () => { if (!confirm(`Delete “${trip.name}” from this device?`)) return; trips = trips.filter(t => t.id !== trip.id); if (current?.id === trip.id) { current = null; mode = 'ready'; $('trip-name').value = ''; render(); draw(); } persist(); library(); };
    row.append(open, remove); $('trips').append(row);
  }
}
function busy() {
  if (['recording', 'paused'].includes(mode)) { message('Finish and save your current recording before opening another trail.'); return true; }
  return false;
}
$('record').onclick = () => mode === 'recording' ? pause() : start();
$('finish').onclick = () => {
  pause();
  if (count(current)) { current.segments = current.segments.filter(s => s.length); trips.unshift(current); mode = 'saved'; message('Trip saved on this device.'); }
  else { current = null; mode = 'ready'; message('Recording ended. No GPS points were captured.'); }
  persist(); library(); render(); draw(true);
};
$('trip-name').addEventListener('input', () => {
  if (current) { current.name = $('trip-name').value.trim() || 'Untitled trip'; persist(); render(); library(); }
});
$('fit').onclick = () => draw(true);
$('follow').onclick = () => { setFollow(!follow); if (follow) draw(); };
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
    trips.unshift(current); mode = 'saved'; $('trip-name').value = current.name; $('accuracy').textContent = 'Imported track'; message('GPX imported and saved on this device.'); persist(); library(); render(); draw(true);
  } catch { message('Could not import this file. Use a valid GPX file containing track or route coordinates.'); }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); else if (mode === 'recording') persist(); });
window.addEventListener('pagehide', () => { if (mode === 'recording') persist(); });
setInterval(() => { if (mode === 'recording') render(); }, 1000);
library(); render(); if (current) draw(true);
