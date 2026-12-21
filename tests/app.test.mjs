import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { File } from 'node:buffer';
import * as track from '../assets/track.mjs';
import * as ui from '../assets/ui.mjs';
import { altitudeProfile } from '../assets/altitude.mjs';
import { mapLayers } from '../assets/map-layers.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../assets/app.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
function harness(storageFails = false, withMap = false, options = {}) {
  class Element {
    constructor() { this.children = []; this.events = {}; this.value = ''; this.textContent = ''; this.hidden = false; this.checked = false; this.classList = { add() {}, toggle() {} }; }
    append(...children) { for (const child of children) this.children.push(...(child?.fragment ? child.children : [child])); }
    replaceChildren(...children) { this.children = []; this.append(...children); }
    addEventListener(name, fn) { this.events[name] = fn; }
    setAttribute(name, value) { (this.attributes ||= {})[name] = value; }
    removeAttribute(name) { delete this[name]; }
    focus() {}
    select() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const elements = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([,id]) => [id, new Element()]));
  const stored = options.stored || new Map();
  const windowEvents = {};
  const clock = options.clock || { now: 100000 };
  class ClockDate extends Date { constructor(...args) { super(...(args.length ? args : [clock.now])); } static now() { return clock.now; } }
  let watchCalls = 0, watchError;

  let positionCallback, locateCallback, locateError, timer, uuid = 0;
  const tileLayers = [];
  const removedLayers = [];
  const map = { events: {}, pixelScale: 100000, latLngToContainerPoint([lat, lon]) { return { lat, lon, distanceTo: other => Math.hypot(lat - other.lat, lon - other.lon) * this.pixelScale }; }, fitBounds() {}, views: [], setView(center, zoom) { this.views.push({ center, zoom }); return this; }, getZoom: () => 14, on(name, callback) { this.events[name] = callback; }, removeLayer(layer) { removedLayers.push(layer); }, invalidateSize() {} };
  const groups = [];
  const layer = (kind, options) => ({ kind, options, children: [], addTo(parent) { parent?.children?.push(this); return this; }, clearLayers() { this.children = []; }, getBounds() { return {}; } });
  const L = withMap ? { map: () => map, control: { zoom: layer }, tileLayer: (url, options) => { const tile = { url, options, events: {}, on(name, fn) { this.events[name] = fn; return this; }, addTo() { return this; } }; tileLayers.push(tile); return tile; }, featureGroup: () => { const group = layer(); groups.push(group); return group; }, polyline: (points, options) => layer('line', options), divIcon: options => options, marker: (position, options) => layer('label', options), circleMarker: (position, options) => layer('dot', options), circle: layer } : undefined;
  const document = {
    documentElement: new Element(),
    getElementById: id => { assert.ok(elements[id], `Missing DOM id ${id}`); return elements[id]; },
    createElement: () => new Element(),
    createElementNS: () => new Element(),
    createDocumentFragment: () => Object.assign(new Element(), { fragment: true }),
    createTextNode: text => ({ textContent: text }),
    querySelectorAll: () => [elements['about-dialog'], elements['settings-dialog']],
    addEventListener() {}, visibilityState: 'visible',
  };
  const localStorage = {
    getItem: key => { if (storageFails) throw new Error('Blocked'); return stored.get(key) || null; },
    setItem: (key, value) => { if (storageFails) throw new Error('Blocked'); stored.set(key, value); },
    removeItem: key => { if (storageFails) throw new Error('Blocked'); stored.delete(key); },
  };
  vm.runInNewContext(source, {
    ...track, ...ui, altitudeProfile, mapLayers, document, localStorage, AbortController,
    captureMapPhoto: options.captureMapPhoto || (async () => new Blob(['test PNG bytes'], { type: 'image/png' })), File,
    window: { isSecureContext: true, addEventListener(name, callback) { windowEvents[name] = callback; }, L }, L,
    ResizeObserver: class { observe() {} },
    navigator: { ...options.navigator, geolocation: { getCurrentPosition(callback, error) { locateCallback = callback; locateError = error; }, watchPosition(callback, error) { watchCalls++; positionCallback = callback; watchError = error; return 1; }, clearWatch() {} } },
    crypto: { randomUUID: () => `trip-${++uuid}` },
    setInterval: callback => { timer = callback; }, setTimeout, clearTimeout, Date: ClockDate, URL, Blob,
    confirm: () => true, location: { href: 'https://example.test/trail-trace/', hostname: 'example.test', protocol: 'https:' },
  });
  return { elements, stored, map, groups, tileLayers, removedLayers, clock, windowEvents, get watchCalls() { return watchCalls; }, watchError: code => watchError({ code }), locate: (lat, lon) => locateCallback({ coords: { latitude: lat, longitude: lon, accuracy: 15 } }), locateError: code => locateError({ code }), tick: () => timer(), position: (time, lat = 0, accuracy = 10) => positionCallback({ timestamp: time, coords: { latitude: lat, longitude: 0, accuracy, altitude: null } }) };
}

test('start and stop toggle one button and continue the same trip without joining stopped segments', () => {
  const h = harness(), e = h.elements;
  e.record.onclick();
  h.position(1000, 0); h.position(6000, .001);
  assert.equal(e.coordinates.children.length, 2);
  assert.equal(e['coordinate-count'].textContent, '2 points');
  e.record.onclick();
  assert.equal(e.state.textContent, 'Stopped');
  assert.equal(e.record.textContent, 'Start Recording');
  h.position(3000, 20);
  assert.equal(e.coordinates.children.length, 2);
  e.record.onclick();
  assert.equal(e.record.textContent, 'Stop Recording');
  h.position(4000, 30); e.record.onclick();
  const saved = JSON.parse(h.stored.get('trailtrace.v1'));
  assert.equal(saved.current.segments.length, 2);
  assert.equal(saved.current.segments[1].length, 1);
  assert.equal(e.state.textContent, 'Stopped');
  assert.equal(saved.mode, 'stopped');
  assert.equal(saved.trips, undefined);
  assert.equal(e.coordinates.children.length, 3);
  assert.equal(e.export.disabled, false);
});

test('settings change the GPS filter and dialogs open from the header', () => {
  const h = harness(), e = h.elements;
  e['about-button'].onclick(); assert.equal(e['about-dialog'].open, true);
  e['settings-button'].onclick(); assert.equal(e['settings-dialog'].open, true);
  e['gps-accuracy'].value = '25'; e['gps-accuracy'].events.change();
  e.record.onclick(); h.position(1000, 0, 40);
  assert.equal(e.coordinates.children.length, 0);
  h.position(2000, 0, 20);
  assert.equal(e.coordinates.children.length, 1);
});

test('recording and export remain usable when storage fails without showing the removed warning', () => {
  const h = harness(true), e = h.elements;
  e.record.onclick(); h.position(1000); h.tick();
  assert.equal(e['storage-status'], undefined);
  assert.doesNotMatch(e.status.textContent, /Storage unavailable/);
  assert.equal(e.coordinates.children.length, 1);
  assert.equal(e.export.disabled, false);
});

test('coordinate list paginates recorded points and does not rebuild on timer ticks', () => {
  const h = harness(), e = h.elements;
  e.record.onclick();
  for (let i = 0; i < 55; i++) h.position(1000 + i * 5000, i / 10000);
  assert.equal(e['coordinate-page'].textContent, '2 / 2');
  assert.equal(e.coordinates.children.length, 5);
  const first = e.coordinates.children[0]; h.tick();
  assert.equal(e.coordinates.children[0], first);
  e['coordinates-prev'].onclick();
  assert.equal(e.coordinates.children.length, 50);
  assert.equal(e['coordinate-page'].textContent, '1 / 2');
});

test('reset is disabled initially and while recording, then clears a stopped trip', () => {
  const h = harness(), e = h.elements;
  assert.equal(e['reset-button'].disabled, true);
  e.record.onclick(); h.position(1000);
  assert.equal(e['reset-button'].disabled, true);
  e['reset-button'].onclick();
  assert.equal(e.state.textContent, 'Recording');
  assert.equal(e.coordinates.children.length, 1);
  e.record.onclick();
  assert.equal(e['reset-button'].disabled, false);
  e['reset-button'].onclick();
  assert.equal(e.state.textContent, 'Ready');
  assert.equal(e['reset-button'].disabled, true);
  assert.equal(e.record.textContent, 'Start Recording');
  assert.equal(e.duration.textContent, '00:00:00');
  assert.equal(e.coordinates.children.length, 0);
  assert.equal(e.export.disabled, true);
  assert.equal(h.stored.has('trailtrace.v1'), false);
  assert.equal(e.trips, undefined);
  e.record.onclick(); h.position(2000, 1); e.record.onclick();
  assert.equal(JSON.parse(h.stored.get('trailtrace.v1')).current.segments.flat().length, 1);
  assert.equal(e.coordinates.children.length, 1);
});

test('Follow centres the map before recording without creating a trip or GPS record', () => {
  const h = harness(false, true), e = h.elements;
  e.follow.onclick(); h.locate(-33.8, 151.2);
  assert.equal(h.map.views.at(-1).center[0], -33.8);
  assert.equal(h.map.views.at(-1).center[1], 151.2);
  assert.equal(e.state.textContent, 'Ready');
  assert.equal(e.coordinates.children.length, 0);
  assert.equal(e.duration.textContent, '00:00:00');
  assert.equal(h.stored.has('trailtrace.v1'), false);
  e.follow.onclick(); h.locate(-34, 151);
  assert.equal(h.map.views.at(-1).center[0], -34);
});
test('Follow reports location denial without starting a recording', () => {
  const h = harness(false, true);
  h.elements.follow.onclick(); h.locateError(1);
  assert.match(h.elements.status.textContent, /permission was denied/);
  assert.equal(h.elements.state.textContent, 'Ready');
});
test('a delayed Follow fix does not override a newly started recording', () => {
  const h = harness(false, true);
  h.elements.follow.onclick(); h.elements.record.onclick();
  const views = h.map.views.length;
  h.locate(-33, 151);
  assert.equal(h.map.views.length, views);
  assert.equal(h.elements.state.textContent, 'Recording');
});

test('layer button swaps tile sources and attribution without moving the map or changing the recording', () => {
  const h = harness(false, true), e = h.elements;
  assert.equal(e['map-style-label'], undefined);
  assert.match(e['map-style'].attributes['aria-label'], /Map layer: Standard/);
  assert.equal(h.tileLayers.length, 1);
  for (const id of ['cyclosm', 'humanitarian', 'france', 'germany', 'terrain', 'light', 'dark', 'muted', 'warm', 'blueprint', 'standard']) {
    const previous = h.tileLayers.at(-1);
    e['map-style'].onclick();
    assert.equal(e.map.attributes['data-map-layer'], id);
    assert.equal(e['map-appearance'].textContent, mapLayers[id].name.replace(' (Standard colour style)', ''));
    if (previous.url !== mapLayers[id].url) assert.equal(h.removedLayers.at(-1), previous);
    else assert.equal(h.tileLayers.at(-1), previous);
    assert.equal(h.tileLayers.at(-1).url, mapLayers[id].url);
    assert.equal(h.tileLayers.at(-1).options.attribution, mapLayers[id].attribution);
    assert.equal(h.tileLayers.at(-1).options.maxNativeZoom, mapLayers[id].maxNativeZoom);
  }
  assert.equal(h.stored.get('trailtrace.mapStyle.v1'), 'standard');
  assert.equal(h.map.views.length, 1);
  assert.equal(e.state.textContent, 'Ready');
  assert.equal(e.coordinates.children.length, 0);
});
test('map layer still switches when storage is unavailable', () => {
  const h = harness(true, true);
  h.elements['map-style'].onclick();
  assert.equal(h.elements.map.attributes['data-map-layer'], 'cyclosm');
  assert.equal(h.tileLayers.at(-1).url, mapLayers.cyclosm.url);
});
test('unknown preferences fall back to Standard and real layers restore on reload', () => {
  const stored = new Map([['trailtrace.mapStyle.v1', 'unknown']]);
  const h = harness(false, true, { stored });
  assert.equal(h.tileLayers[0].url, mapLayers.standard.url);
  h.elements['map-style'].onclick();
  const restored = harness(false, true, { stored });
  assert.equal(restored.tileLayers.length, 1);
  assert.equal(restored.tileLayers[0].url, mapLayers.cyclosm.url);
});
test('tile failures show a map warning and obsolete layer errors are ignored', () => {
  const h = harness(false, true), e = h.elements;
  const oldLayer = h.tileLayers[0];
  oldLayer.events.tileerror();
  assert.equal(e['map-layer-status'].hidden, false);
  assert.match(e['map-layer-status'].textContent, /Standard tiles could not load/);
  e['map-style'].onclick();
  assert.equal(e['map-layer-status'].hidden, true);
  oldLayer.events.tileerror();
  assert.equal(e['map-layer-status'].hidden, true);
  h.tileLayers.at(-1).events.tileerror();
  assert.match(e['map-layer-status'].textContent, /CyclOSM/);
});

test('refresh restores stopped coordinates, name and timer without restarting GPS', () => {
  const h = harness(), e = h.elements;
  e['trip-name'].value = 'Morning walk'; e['trip-name'].events.input();
  e.record.onclick(); h.position(1000, -33);
  h.clock.now += 9000; e.record.onclick();
  h.clock.now += 120000;
  const restored = harness(false, false, { stored: h.stored, clock: h.clock });
  assert.equal(restored.elements.state.textContent, 'Stopped');
  assert.equal(restored.elements['trip-name'].value, 'Morning walk');
  assert.equal(restored.elements.duration.textContent, '00:00:09');
  assert.equal(restored.elements.coordinates.children.length, 1);
  assert.equal(restored.watchCalls, 0);
});
test('refresh resumes a running recording, including the elapsed reload interval', () => {
  const h = harness(), e = h.elements;
  e.record.onclick(); h.position(1000, -33);
  h.clock.now += 9000; h.windowEvents.pagehide();
  h.clock.now += 3000;
  const restored = harness(false, false, { stored: h.stored, clock: h.clock });
  assert.equal(restored.elements.state.textContent, 'Recording');
  assert.equal(restored.elements.record.textContent, 'Stop Recording');
  assert.equal(restored.elements.duration.textContent, '00:00:12');
  assert.equal(restored.elements.coordinates.children.length, 1);
  assert.equal(restored.watchCalls, 1);
  restored.position(14000, -34);
  const saved = JSON.parse(h.stored.get('trailtrace.v1'));
  assert.equal(saved.current.segments.length, 2);
  assert.equal(saved.current.segments[0].length, 1);
  assert.equal(saved.current.segments[1].length, 1);
  restored.elements.record.onclick();
  h.clock.now += 5000;
  const stopped = harness(false, false, { stored: h.stored, clock: h.clock });
  assert.equal(stopped.elements.duration.textContent, '00:00:12');
  assert.equal(stopped.watchCalls, 0);
});
test('reset removes all recording data and refresh starts empty', () => {
  const h = harness();
  h.elements.record.onclick(); h.position(1000);
  h.elements.record.onclick(); h.elements['reset-button'].onclick();
  h.windowEvents.pagehide();
  assert.equal(h.stored.has('trailtrace.v1'), false);
  const restored = harness(false, false, { stored: h.stored });
  assert.equal(restored.elements.state.textContent, 'Ready');
  assert.equal(restored.elements.coordinates.children.length, 0);
  assert.equal(restored.elements['trip-name'].value, '');
  assert.equal(restored.watchCalls, 0);
});
test('location denial on automatic resume pauses without losing existing coordinates', () => {
  const h = harness(); h.elements.record.onclick(); h.position(1000);
  const restored = harness(false, false, { stored: h.stored });
  restored.watchError(1);
  assert.equal(restored.elements.state.textContent, 'Paused');
  assert.equal(restored.elements.coordinates.children.length, 1);
  assert.equal(JSON.parse(h.stored.get('trailtrace.v1')).mode, 'paused');
});
test('old library migrates its unfinished draft into the single current recording', () => {
  const track = { id: 'old-draft', name: 'Recovered', elapsed: 5000, segments: [[{ lat: 1, lon: 2, time: 1000 }]] };
  const stored = new Map([['trailtrace.v1', JSON.stringify({ draft: track, trips: [{ ...track, id: 'older' }] })]]);
  const h = harness(false, false, { stored });
  assert.equal(h.elements['trip-name'].value, 'Recovered');
  assert.equal(h.elements.state.textContent, 'Stopped');
  assert.equal(h.elements.coordinates.children.length, 1);
  const migrated = JSON.parse(stored.get('trailtrace.v1'));
  assert.equal(migrated.version, 2);
  assert.equal(migrated.current.id, 'old-draft');
  assert.equal(migrated.trips, undefined);
});

test('colour styles restore and cycle without reloading Standard tiles', () => {
  const stored = new Map([['trailtrace.mapStyle.v1', 'light']]);
  const h = harness(false, true, { stored });
  assert.equal(h.elements.map.attributes['data-map-layer'], 'light');
  assert.equal(h.tileLayers[0].url, mapLayers.standard.url);
  for (const id of ['dark', 'muted', 'warm', 'blueprint', 'standard']) {
    h.elements['map-style'].onclick();
    assert.equal(h.elements.map.attributes['data-map-layer'], id);
    assert.equal(h.tileLayers.length, 1);
    assert.equal(h.removedLayers.length, 0);
  }
});

test('photo button requires points and becomes disabled again after reset', async () => {
  const h = harness(), e = h.elements;
  assert.equal(e['save-photo'].disabled, true);
  await e['save-photo'].onclick();
  e.record.onclick();
  assert.equal(e['save-photo'].disabled, true);
  h.position(1000);
  assert.equal(e['save-photo'].disabled, false);
  await e['save-photo'].onclick();
  assert.match(e.status.textContent, /map is unavailable/i);
  e.record.onclick();
  assert.equal(e['save-photo'].disabled, false);
  e['reset-button'].onclick();
  assert.equal(e['save-photo'].disabled, true);
});

test('route endpoints switch between a dot and S/E labels, including zoom changes and reset', () => {
  const h = harness(false, true), e = h.elements;
  e.record.onclick();
  h.position(1000, 0);
  const endpoints = h.groups[1];
  assert.deepEqual(endpoints.children.map(child => child.kind), ['dot']);
  h.position(6000, .001);
  assert.deepEqual(endpoints.children.map(child => child.kind), ['label', 'label']);
  assert.match(endpoints.children[0].options.icon.html, />S<\/text>/);
  assert.match(endpoints.children[1].options.icon.html, />E<\/text>/);
  h.map.pixelScale = 1000;
  h.map.events.zoomend();
  assert.deepEqual(endpoints.children.map(child => child.kind), ['dot']);
  h.map.pixelScale = 100000;
  h.map.events.zoomend();
  assert.equal(endpoints.children.length, 2);
  // A loop returning within 15 metres collapses even when zoomed far in.
  h.map.pixelScale = 10000000;
  h.position(11000, .00005);
  assert.deepEqual(endpoints.children.map(child => child.kind), ['dot']);
  e.record.onclick();
  e['reset-button'].onclick();
  assert.equal(endpoints.children.length, 0);
});

test('the two stationary points from the reported recording restore as a single dot', () => {
  const current = { id: 'stationary', name: 'My Trip', elapsed: 8000, segments: [[
    { lat: -33.770716, lon: 151.076959, time: 1000, accuracy: 40 },
    { lat: -33.770762, lon: 151.077026, time: 1500, accuracy: 35 },
  ]] };
  const stored = new Map([['trailtrace.v1', JSON.stringify({ version: 2, current, mode: 'stopped' })]]);
  const h = harness(false, true, { stored });
  assert.deepEqual(h.groups[1].children.map(child => child.kind), ['dot']);
  assert.equal(h.elements.coordinates.children.length, 2);
});

test('boot and pagehide on an empty tab do not wipe saved recording data', () => {
  const current = { id: 'boot-check', name: 'Walk', elapsed: 4000, segments: [[{ lat: -33.862, lon: 151.216, time: 1000, accuracy: 15 }]] };
  const raw = JSON.stringify({ version: 2, current, mode: 'recording', savedAt: 100000, follow: true, nameInput: 'Walk' });
  const stored = new Map([['trailtrace.v1', raw]]);
  const origSetItem = Map.prototype.set;
  const writes = [];
  stored.set = function (k, v) { if (k === 'trailtrace.v1') writes.push(JSON.parse(v).mode); return origSetItem.call(this, k, v); };
  const h = harness(false, false, { stored });
  assert.deepEqual(writes, ['recording']);
  assert.equal(h.elements.state.textContent, 'Recording');
  assert.equal(h.elements.coordinates.children.length, 1);

  const empty = harness();
  empty.stored.set('trailtrace.v1', raw);
  empty.windowEvents.pagehide();
  assert.equal(empty.stored.get('trailtrace.v1'), raw);
  empty.elements.follow.onclick();
  assert.equal(empty.stored.get('trailtrace.v1'), raw);

  const corrupt = new Map([['trailtrace.v1', '{not json']]);
  const bad = harness(false, false, { stored: corrupt });
  bad.windowEvents.pagehide();
  assert.equal(corrupt.get('trailtrace.v1'), '{not json');
});


test('photo sharing uses a prepared PNG on the next tap and cancellation keeps the preview', async () => {
  let shared, rejectShare;
  const h = harness(false, true, { navigator: {
    canShare: ({ files }) => files[0].type === 'image/png',
    share: data => { shared = data; return new Promise((resolve, reject) => { rejectShare = reject; }); },
  } });
  const e = h.elements;
  e.record.onclick(); h.position(1000); e.record.onclick();
  await e['save-photo'].onclick();
  assert.equal(shared, undefined);
  assert.equal(e['photo-dialog'].open, true);
  assert.equal(e['photo-share'].hidden, false);
  const pending = e['photo-share'].onclick();
  assert.equal(shared.files[0].type, 'image/png');
  assert.match(shared.files[0].name, /^\d{14}-TrailTrace\.png$/);
  assert.equal(await shared.files[0].text(), 'test PNG bytes');
  assert.equal(e['photo-share'].disabled, true);
  rejectShare(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
  await pending;
  assert.equal(e['photo-share'].disabled, false);
  assert.match(e['photo-status'].textContent, /Cancelled/);
  assert.equal(e['photo-dialog'].open, true);
  e['photo-dialog'].events.close();
  assert.equal(e['photo-preview'].src, undefined);
});

test('photo preview offers an explicit PNG download when file sharing is unsupported', async () => {
  const h = harness(false, true), e = h.elements;
  e.record.onclick(); h.position(1000); e.record.onclick();
  await e['save-photo'].onclick();
  assert.equal(e['photo-dialog'].open, true);
  assert.equal(e['photo-share'].hidden, true);
  assert.match(e['photo-download'].download, /^\d{14}-TrailTrace\.png$/);
  assert.equal(e['photo-preview'].src, e['photo-download'].href);
  assert.match(e['photo-status'].textContent, /touch and hold/);
  e['photo-dialog'].events.close();
});


test('stationary recording updates the latest timestamp with only two retained points', () => {
  const h = harness(), e = h.elements;
  e.record.onclick();
  h.position(1000); h.position(6000);
  const oldRow = e.coordinates.children[1];
  h.position(11000); h.position(16000);
  assert.equal(e.coordinates.children.length, 2);
  assert.notEqual(e.coordinates.children[1], oldRow);
  const points = JSON.parse(h.stored.get('trailtrace.v1')).current.segments[0];
  assert.deepEqual(points.map(p => p.time), [1000, 16000]);
  h.position(21000, .001);
  assert.equal(e.coordinates.children.length, 3);
});


test('recording interval defaults to two seconds, persists changes and accepts the first point immediately', () => {
  const h = harness(), e = h.elements;
  assert.equal(e['recording-interval'].value, 2);
  e['recording-interval'].value = '5'; e['recording-interval'].events.change();
  e.record.onclick(); h.position(1000);
  h.position(2000, .001); h.position(5999, .002);
  assert.equal(e.coordinates.children.length, 1);
  h.position(6000, .003);
  assert.equal(e.coordinates.children.length, 2);
  e['recording-interval'].value = '30'; e['recording-interval'].events.change();
  h.position(35000, .004);
  assert.equal(e.coordinates.children.length, 2);
  h.position(36000, .005);
  assert.equal(e.coordinates.children.length, 3);
  assert.equal(JSON.parse(h.stored.get('trailtrace.settings.v1')).recordingInterval, 30);
  e['recording-interval'].value = '2'; e['recording-interval'].events.change();
  h.position(37999, .006); assert.equal(e.coordinates.children.length, 3);
  h.position(38000, .007); assert.equal(e.coordinates.children.length, 4);
  e.record.onclick(); e.record.onclick(); h.position(39000, .008);
  assert.equal(e.coordinates.children.length, 5);
});


test('60 second sampling keeps a continuous route while real GPS gaps start a new segment', () => {
  const h = harness(), e = h.elements;
  e['recording-interval'].value = '60'; e['recording-interval'].events.change();
  e.record.onclick(); h.position(1000);
  for (let time = 3000; time <= 59000; time += 2000) h.position(time, .001);
  h.position(62000, .002);
  let track = JSON.parse(h.stored.get('trailtrace.v1')).current;
  assert.equal(track.segments.length, 1);
  assert.equal(track.segments[0].length, 2);
  h.position(123001, .003);
  track = JSON.parse(h.stored.get('trailtrace.v1')).current;
  assert.equal(track.segments.length, 2);
});


test('day/night toggle persists, restores, and works without storage', () => {
  const h = harness(), e = h.elements;
  assert.equal(e['theme-button'].attributes['aria-pressed'], 'false');
  e['theme-button'].onclick();
  assert.equal(e['theme-button'].attributes['aria-pressed'], 'true');
  assert.equal(e['theme-sun'].hidden, false);
  assert.equal(h.stored.get('trailtrace.theme.v1'), 'night');
  const restored = harness(false, false, { stored: h.stored });
  assert.equal(restored.elements['theme-button'].attributes['aria-pressed'], 'true');
  restored.elements['theme-button'].onclick();
  assert.equal(h.stored.get('trailtrace.theme.v1'), 'day');
  const blocked = harness(true);
  blocked.elements['theme-button'].onclick();
  assert.equal(blocked.elements['theme-button'].attributes['aria-pressed'], 'true');
});


test('photo dialog opens immediately with loading and stays closed if dismissed before completion', async () => {
  let finish;
  const h = harness(false, true, { captureMapPhoto: () => new Promise(resolve => { finish = resolve; }) });
  const e = h.elements;
  e.record.onclick(); h.position(1000); e.record.onclick();
  const pending = e['save-photo'].onclick();
  assert.equal(e['photo-dialog'].open, true);
  assert.equal(e['photo-loading'].hidden, false);
  assert.equal(e['photo-actions'].hidden, true);
  assert.equal(e['photo-preview'].hidden, true);
  e['photo-dialog'].close(); e['photo-dialog'].events.close();
  finish(new Blob(['png'], { type: 'image/png' }));
  await pending;
  assert.equal(e['photo-dialog'].open, false);
  assert.equal(e['photo-preview'].src, undefined);
  assert.equal(e['save-photo'].disabled, false);
});

test('photo capture failure is shown in the dialog and ends loading', async () => {
  const h = harness(false, true, { captureMapPhoto: async () => { throw new Error('Tile failed'); } });
  const e = h.elements;
  e.record.onclick(); h.position(1000); e.record.onclick();
  await e['save-photo'].onclick();
  assert.equal(e['photo-dialog'].open, true);
  assert.equal(e['photo-loading'].hidden, true);
  assert.equal(e['photo-status'].textContent, 'Tile failed');
  assert.equal(e['photo-actions'].hidden, true);
});


test('closing photo aborts the export and an older result cannot affect a new export', async () => {
  const requests = [];
  const h = harness(false, true, { captureMapPhoto: (map, name, source) => new Promise(resolve => requests.push({ resolve, signal: source.signal })) });
  const e = h.elements;
  e.record.onclick(); h.position(1000); e.record.onclick();
  const first = e['save-photo'].onclick();
  e['photo-dialog'].close(); e['photo-dialog'].events.close();
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(e['save-photo'].disabled, false);
  const second = e['save-photo'].onclick();
  requests[0].resolve(new Blob(['old'])); await first;
  assert.equal(e['photo-loading'].hidden, false);
  assert.equal(e['photo-preview'].src, undefined);
  requests[1].resolve(new Blob(['new'])); await second;
  assert.equal(e['photo-loading'].hidden, true);
  assert.equal(e['photo-preview'].hidden, false);
  e['photo-dialog'].events.close();
});

test('route colours cycle, outline white and black, persist, and leave the map view alone', () => {
  const h = harness(false, true), e = h.elements;
  e.record.onclick(); h.position(1000); h.position(4000, .001);
  const views = h.map.views.length;
  for (let i = 0; i < 7; i++) e['route-color-button'].onclick();
  assert.equal(h.stored.get('trailtrace.routeColor.v1'), 'White');
  assert.deepEqual(h.groups[0].children.map(line => [line.options.color, line.options.weight]), [['#263238', 8], ['#FFFFFF', 5]]);
  e['route-color-button'].onclick();
  assert.deepEqual(h.groups[0].children.map(line => line.options.color), ['#FFFFFF', '#202124']);
  assert.equal(h.map.views.length, views);
  const restored = harness(false, true, { stored: h.stored });
  assert.match(restored.elements['route-color-button'].attributes.title, /Black/);
  e['route-color-button'].onclick(); e['route-color-button'].onclick();
  assert.equal(h.stored.get('trailtrace.routeColor.v1'), 'Orange');
});

test('desktop app sharing copies the link and displays Link Copied on the button', async () => {
  let copied, shared = false;
  const h = harness(false, false, { navigator: { userAgent: 'Desktop', share: async () => { shared = true; }, clipboard: { writeText: async url => { copied = url; } } } });
  await h.elements['share-app-button'].onclick();
  assert.equal(shared, false);
  assert.equal(copied, 'https://example.test/trail-trace/');
  assert.equal(h.elements['share-app-label'].textContent, 'Link Copied');
  assert.equal(h.elements['share-app-button'].disabled, false);
  h.elements['about-button'].onclick();
  assert.equal(h.elements['share-app-label'].textContent, 'Share this app');
});

test('mobile app sharing opens native share and cancellation does not copy', async () => {
  let shared, copied = false;
  const h = harness(false, false, { navigator: { userAgent: 'iPhone', share: async data => { shared = data; throw Object.assign(new Error(), { name: 'AbortError' }); }, clipboard: { writeText: async () => { copied = true; } } } });
  await h.elements['share-app-button'].onclick();
  assert.equal(shared.title, 'TrailTrace');
  assert.equal(copied, false);
  assert.equal(h.elements['share-app-label'].textContent, 'Share this app');
});

test('clipboard failure exposes a selectable app link', async () => {
  const h = harness();
  await h.elements['share-app-button'].onclick();
  assert.equal(h.elements['share-app-link'].hidden, false);
  assert.equal(h.elements['share-app-link'].value, 'https://example.test/trail-trace/');
  assert.equal(h.elements['share-app-status'].textContent, 'Please copy the link below.');
});


test('altitude graph appears above controls for a restored track and hides after reset', () => {
  const current = { id: 'height', name: 'Hill', elapsed: 5000, segments: [[{ lat: 1, lon: 2, time: 1000, altitude: 20 }, { lat: 1.1, lon: 2, time: 6000, altitude: 30 }]] };
  const h = harness(false, false, { stored: new Map([['trailtrace.v1', JSON.stringify({ version: 2, current, mode: 'stopped' })]]) });
  assert.equal(h.elements['altitude-panel'].hidden, false);
  assert.equal(h.elements['altitude-range'].textContent, '20–30 m');
  assert.ok(h.elements['altitude-chart'].children.length > 0);
  h.elements['reset-button'].onclick();
  assert.equal(h.elements['altitude-panel'].hidden, true);
});


test('photo altitude option regenerates the preview with or without the graph', async () => {
  const sources = [];
  const current = { id: 'photo-height', name: 'Hill', elapsed: 1000, segments: [[{ lat: 1, lon: 2, time: 1000, altitude: 15 }]] };
  const h = harness(false, true, { stored: new Map([['trailtrace.v1', JSON.stringify({ version: 2, current, mode: 'stopped' })]]), captureMapPhoto: async (map, name, source) => { sources.push(source); return new Blob(['png']); } });
  const e = h.elements;
  await e['save-photo'].onclick();
  assert.equal(e['photo-altitude-option'].hidden, false);
  assert.equal(sources[0].altitudeSegments, undefined);
  e['photo-altitude'].checked = true;
  await e['photo-altitude'].events.change();
  assert.equal(sources[1].altitudeSegments[0][0].altitude, 15);
  e['photo-altitude'].checked = false;
  await e['photo-altitude'].events.change();
  assert.equal(sources[2].altitudeSegments, undefined);
  e['photo-dialog'].events.close();
});


test('restored altitude appears in the actual table cells used alongside the graph', () => {
  const current = { id: 'altitude-table', name: 'Hill', elapsed: 5000, segments: [[
    { lat: 1, lon: 2, time: 1000, altitude: 6.4, accuracy: 38 },
    { lat: 1.1, lon: 2, time: 3000, altitude: 0, accuracy: 36 },
    { lat: 1.2, lon: 2, time: 5000, altitude: null, accuracy: 37 },
  ]] };
  const h = harness(false, false, { stored: new Map([['trailtrace.v1', JSON.stringify({ version: 2, current, mode: 'stopped' })]]) });
  const rows = h.elements.coordinates.children;
  assert.deepEqual(rows.map(row => row.children[4].textContent), ['6 m', '0 m', 'Not recorded']);
  assert.deepEqual(rows.map(row => row.children[5].textContent), ['±38 m', '±36 m', '±37 m']);
  assert.equal(h.elements['altitude-panel'].hidden, false);
});
