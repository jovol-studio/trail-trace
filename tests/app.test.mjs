import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as track from '../assets/track.mjs';
import * as ui from '../assets/ui.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const source = readFileSync(new URL('../assets/app.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
function harness(storageFails = false, withMap = false) {
  class Element {
    constructor() { this.children = []; this.events = {}; this.value = ''; this.textContent = ''; this.hidden = false; this.checked = false; this.classList = { add() {}, toggle() {} }; }
    append(...children) { for (const child of children) this.children.push(...(child?.fragment ? child.children : [child])); }
    replaceChildren(...children) { this.children = []; this.append(...children); }
    addEventListener(name, fn) { this.events[name] = fn; }
    setAttribute(name, value) { (this.attributes ||= {})[name] = value; }
    showModal() { this.open = true; }
    close() { this.open = false; }
  }
  const elements = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([,id]) => [id, new Element()]));
  const stored = new Map();
  let positionCallback, locateCallback, locateError, timer, uuid = 0;
  const map = { views: [], setView(center, zoom) { this.views.push({ center, zoom }); return this; }, getZoom: () => 14, on() {}, removeLayer() {}, invalidateSize() {} };
  const layer = () => ({ addTo() { return this; }, clearLayers() {} });
  const L = withMap ? { map: () => map, control: { zoom: layer }, tileLayer: layer, featureGroup: layer, circleMarker: layer, circle: layer } : undefined;
  const document = {
    getElementById: id => { assert.ok(elements[id], `Missing DOM id ${id}`); return elements[id]; },
    createElement: () => new Element(),
    createDocumentFragment: () => Object.assign(new Element(), { fragment: true }),
    createTextNode: text => ({ textContent: text }),
    querySelectorAll: () => [elements['about-dialog'], elements['settings-dialog']],
    addEventListener() {}, visibilityState: 'visible',
  };
  const localStorage = {
    getItem: key => { if (storageFails) throw new Error('Blocked'); return stored.get(key) || null; },
    setItem: (key, value) => { if (storageFails) throw new Error('Blocked'); stored.set(key, value); },
  };
  vm.runInNewContext(source, {
    ...track, ...ui, document, localStorage,
    window: { isSecureContext: true, addEventListener() {}, L }, L,
    ResizeObserver: class { observe() {} },
    navigator: { geolocation: { getCurrentPosition(callback, error) { locateCallback = callback; locateError = error; }, watchPosition(callback) { positionCallback = callback; return 1; }, clearWatch() {} } },
    crypto: { randomUUID: () => `trip-${++uuid}` },
    setInterval: callback => { timer = callback; }, setTimeout, Date, URL, Blob,
    confirm: () => true, location: { href: 'https://example.test/trail-trace/', hostname: 'example.test', protocol: 'https:' },
  });
  return { elements, stored, map, locate: (lat, lon) => locateCallback({ coords: { latitude: lat, longitude: lon, accuracy: 15 } }), locateError: code => locateError({ code }), tick: () => timer(), position: (time, lat = 0, accuracy = 10) => positionCallback({ timestamp: time, coords: { latitude: lat, longitude: 0, accuracy, altitude: null } }) };
}

test('start and stop toggle one button and continue the same trip without joining stopped segments', () => {
  const h = harness(), e = h.elements;
  e.record.onclick();
  h.position(1000, 0); h.position(2000, .001);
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
  assert.equal(saved.trips[0].segments.length, 2);
  assert.equal(saved.trips[0].segments[1].length, 1);
  assert.equal(e.state.textContent, 'Stopped');
  assert.equal(saved.trips.length, 1);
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
  for (let i = 0; i < 55; i++) h.position(1000 + i * 1000, i / 10000);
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
  const saved = JSON.parse(h.stored.get('trailtrace.v1'));
  assert.equal(saved.trips.length, 1);
  assert.equal(saved.draft, null);
  assert.equal(e.trips.children[0].children.length, 1);
  e.record.onclick(); h.position(2000, 1); e.record.onclick();
  assert.equal(JSON.parse(h.stored.get('trailtrace.v1')).trips.length, 2);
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

test('map styles cycle and wrap without changing the trip or map position', () => {
  const h = harness(false, true), e = h.elements;
  assert.equal(e['map-style-label'], undefined);
  assert.match(e['map-style'].attributes['aria-label'], /Map style: Standard/);
  e['map-style'].onclick();
  assert.equal(e.map.attributes['data-map-style'], 'light');
  assert.match(e['map-style'].attributes['aria-label'], /Map style: Light/);
  e['map-style'].onclick();
  assert.equal(e.map.attributes['data-map-style'], 'dark');
  for (const style of ['muted', 'warm', 'blueprint', 'standard']) {
    e['map-style'].onclick();
    assert.equal(e.map.attributes['data-map-style'], style);
  }
  assert.equal(h.stored.get('trailtrace.mapStyle.v1'), 'standard');
  assert.equal(h.map.views.length, 1);
  assert.equal(e.state.textContent, 'Ready');
  assert.equal(e.coordinates.children.length, 0);
});
test('map style still switches when storage is unavailable', () => {
  const h = harness(true);
  h.elements['map-style'].onclick();
  assert.equal(h.elements.map.attributes['data-map-style'], 'light');
});
