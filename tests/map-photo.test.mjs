import test from 'node:test';
import assert from 'node:assert/strict';
import { filterPixels, captureMapPhoto } from '../assets/map-photo.mjs';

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
  const calls = [], labels = [];
  const context = {
    scale() {}, fillRect() {},
    drawImage(image, ...rect) { calls.push({ src: image.src, rect }); },
    measureText(text) { return { width: text.length * 5 }; },
    fillText(text) { labels.push(text); },
  };
  const canvas = { getContext: () => context, toBlob: callback => callback(new Blob(['png'], { type: 'image/png' })) };
  const prior = Object.fromEntries(['Image', 'document', 'getComputedStyle', 'XMLSerializer'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  t.after(() => { for (const [key, descriptor] of Object.entries(prior)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  globalThis.Image = class { set src(value) { this.url = value; queueMicrotask(() => this.onload()); } get src() { return this.url; } };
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
  assert.equal(canvas.height, 4096);
});
