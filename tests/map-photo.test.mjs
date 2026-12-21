import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPixels, captureMapPhoto, extensionTiles, bannerOffset, altitudePanelOffset } from '../assets/map-photo.mjs';

test('photo filters lighten terrain and preserve alpha', () => {
  const pixels = new Uint8ClampedArray([50, 100, 150, 190]);
  filterPixels(pixels, 'saturate(0.7) brightness(1.08) contrast(0.9)');
  assert.deepEqual([...pixels], [74, 108, 142, 190]);
});

test('film negative swaps black and white without changing alpha', () => {
  const pixels = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 128]);
  filterPixels(pixels, 'invert(1)');
  assert.deepEqual([...pixels], [255, 255, 255, 255, 0, 0, 0, 128]);
});

test('photo refuses missing or unfinished tiles instead of exporting an empty map', async () => {
  const bounds = { left: 0, top: 0, width: 300, height: 300 };
  const element = { getBoundingClientRect: () => bounds, querySelectorAll: () => [] };
  await assert.rejects(captureMapPhoto(element, 'Trip'), /finish loading/);
  element.querySelectorAll = () => [{ src: 'tile.png', complete: false, naturalWidth: 0, getBoundingClientRect: () => bounds }];
  await assert.rejects(captureMapPhoto(element, 'Trip'), /finish loading/);
});

test('photo exports visible tiles at their viewport positions with branding and credits', async t => {
  const calls = [], labels = [], labelPositions = [], clips = [];
  const context = {
    scale() {}, translate() {}, fillRect() {}, save() {}, restore() {}, beginPath() {}, rect(...rect) { clips.push(rect); }, clip() {},
    drawImage(image, ...rect) { calls.push({ src: image.src, rect }); },
    measureText(text) { return { width: text.length * 5 }; },
    fillText(text, x, y) { labels.push(text); labelPositions.push({ text, x, y }); },
  };
  const canvas = { getContext: () => context, toBlob: callback => callback(new Blob(['png'], { type: 'image/png' })) };
  const prior = Object.fromEntries(['Image', 'document', 'getComputedStyle', 'XMLSerializer'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => { for (const [key, descriptor] of Object.entries(prior)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  let imageLoads = 0;
  globalThis.Image = class { naturalWidth = 256; naturalHeight = 256; set src(value) { imageLoads++; this.url = value; queueMicrotask(() => this.onload()); } get src() { return this.url; } };
  globalThis.document = { createElement: () => canvas };
  globalThis.XMLSerializer = class { serializeToString() { return '<svg xmlns="http://www.w3.org/2000/svg"><text>S</text></svg>'; } };
  const endpoint = { getBoundingClientRect: () => ({ left: 36, top: 46, width: 32, height: 32 }), cloneNode: () => ({ removeAttribute() {}, setAttribute() {} }) };
  globalThis.getComputedStyle = () => ({ filter: 'none', backgroundColor: '#fff' });
  const tile = left => ({ src: `https://example.test/${left}.png`, complete: true, naturalWidth: 256, getBoundingClientRect: () => ({ left, top: 30, width: 256, height: 256 }) });
  const element = {
    getBoundingClientRect: () => ({ left: 20, top: 30, width: 300, height: 300 }),
    querySelectorAll: selector => selector.includes('img') ? [tile(-10), tile(900)] : selector.includes('route-endpoint') ? [endpoint] : [],
    querySelector: selector => selector.includes('attribution') ? { textContent: '© OpenStreetMap contributors' } : {},
  };
  const blob = await captureMapPhoto(element, 'Morning walk');
  assert.equal(blob.type, 'image/png');
  assert.deepEqual(calls[0].rect, [-30, 0, 256, 256]);
  assert.equal(calls.length, 3); // Visible tile, endpoint, and app icon; no offscreen tile.
  assert.match(decodeURIComponent(calls[1].src), /<text>S<\/text>/);
  assert.deepEqual(calls[1].rect, [16, 16, 32, 32]);
  assert.match(calls[2].src, /android-chrome-512x512.png$/);
  assert.ok(labels.includes('Morning walk'));
  assert.ok(labels.includes('TrailTrace'));
  assert.ok(labels.includes('© OpenStreetMap contributors'));
  assert.equal(canvas.width, 4096);
  assert.ok(canvas.height > 4096);
  assert.deepEqual(clips.at(-1), [0, 0, 300, 300]);
  assert.ok(clips[0][3] > 300);
  assert.ok(calls[2].rect[1] >= 300, 'branding icon must sit below the map');
  assert.ok(labelPositions.every(label => label.y >= 300), 'banner text and credits must not cover the route');
  const before = imageLoads;
  await captureMapPhoto(element, 'Second export');
  assert.equal(imageLoads - before, 1, 'repeat export reuses raster tiles and icon; only the current SVG is loaded');
  const mapOnlyHeight = canvas.height;
  await captureMapPhoto(element, 'Altitude export', { altitudeSegments: [[{ time: 1000, altitude: 12 }, { time: 2000, altitude: 20 }]] });
  assert.ok(canvas.height > mapOnlyHeight);
  assert.match(decodeURIComponent(calls.at(-1).src), />Altitude</);
  assert.deepEqual(calls.at(-1).rect, [12, 12, 276, 276 * 234 / 650], 'graph is inset like the branding banner');
  assert.match(decodeURIComponent(calls.at(-1).src), /fill-opacity="0.88"/);
  assert.ok(clips.at(-2)[1] < 0, 'map tiles extend behind the graph');
  assert.deepEqual(clips.at(-1), [0, 0, 300, 300], 'route stays in its original viewport below the graph');
  const fullAltitudeHeight = canvas.height;
  await captureMapPhoto(element, 'Compact altitude export', { routeTop: 120, altitudeSegments: [[{ time: 1000, altitude: 12 }, { time: 2000, altitude: 20 }]] });
  assert.ok(Math.abs(fullAltitudeHeight - canvas.height - 60 * 4096 / 300) < 1, 'remove unused top margin from the exported photo');
  assert.equal(calls.at(-1).rect[1], 12, 'keep a small consistent margin above the altitude panel');
  const pixelReads = [];
  let canvasNumber = 0;
  globalThis.getComputedStyle = () => ({ filter: 'invert(1)', backgroundColor: '#fff' });
  globalThis.document.createElement = () => {
    if (canvasNumber++ === 0) return canvas;
    return { getContext: () => ({ drawImage() {}, getImageData(x, y, width, height) {
      pixelReads.push([width, height]);
      return { data: new Uint8ClampedArray(width * height * 4) };
    }, putImageData() {} }) };
  };
  await captureMapPhoto(element, 'Filtered export');
  assert.deepEqual(pixelReads, [[256, 256]], 'filter original tile pixels instead of reading the full export canvas');
  assert.equal(canvas.width, 4096);

});


test('extended export requests the bottom strip at the current native tile zoom', () => {
  const requests = [];
  const map = { getZoom: () => 3, getPixelBounds: () => ({ min: { x: 256, y: 256 } }) };
  const layer = { options: { maxNativeZoom: 3 }, getTileSize: () => ({ x: 256 }), getTileUrl: coords => { requests.push(coords); return `${coords.z}/${coords.x}/${coords.y}`; } };
  const tiles = extensionTiles(map, layer, { width: 300, height: 300 }, 95);
  assert.deepEqual(requests, [{ x: 1, y: 2, z: 3 }, { x: 2, y: 2, z: 3 }]);
  assert.equal(tiles[0].y, 256);
  layer.options.maxNativeZoom = 2;
  const scaled = extensionTiles(map, layer, { width: 300, height: 300 }, 95);
  assert.equal(scaled[0].height, 512);
  assert.ok(requests.slice(2).every(coords => coords.z === 2));
});


test('banner moves up into unused map space but stays below route endpoints', () => {
  assert.equal(bannerOffset(400, 260), 340);
  assert.equal(bannerOffset(400, 350), 378);
  assert.equal(bannerOffset(400, 395), 400);
  assert.equal(bannerOffset(400, undefined), 400);
  for (const bottom of [260, 350]) assert.ok(bannerOffset(400, bottom) + 10 > bottom + 16);
});

test('altitude panel moves closer only when space above the route permits', () => {
  assert.equal(altitudePanelOffset(120), 60);
  assert.equal(altitudePanelOffset(40), 24);
  assert.equal(altitudePanelOffset(0), 0);
  assert.equal(altitudePanelOffset(undefined), 0);
  for (const top of [20, 40, 120]) {
    assert.ok(top + 12 - altitudePanelOffset(top) >= 28, 'keep marker clearance below the panel');
  }
});


test('altitude export extends real map tiles above the route viewport', () => {
  const map = { getZoom: () => 3, getPixelBounds: () => ({ min: { x: 256, y: 512 } }) };
  const layer = { options: {}, getTileSize: () => ({ x: 256 }), getTileUrl: c => `${c.z}/${c.x}/${c.y}` };
  const tiles = extensionTiles(map, layer, { width: 300, height: 300 }, 95, 120);
  assert.deepEqual(tiles.map(t => t.y), [-256, -256, 256, 256]);
  assert.deepEqual(tiles.slice(0, 2).map(t => t.src), ['3/1/1', '3/2/1']);
  assert.equal(new Set(tiles.map(t => t.src)).size, tiles.length);
  assert.ok(extensionTiles(map, layer, { width: 300, height: 300 }, 95, 900).every(t => !t.src.includes('/-')));
});
