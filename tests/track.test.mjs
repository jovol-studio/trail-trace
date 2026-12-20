import test from 'node:test';
import assert from 'node:assert/strict';
import { distance, distanceBetween, validPoint, toGPX } from '../assets/track.mjs';

test('great circle distance matches one degree along the equator', () => {
  assert.ok(Math.abs(distanceBetween({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 111194.93) < 1);
  assert.equal(distanceBetween({ lat: -33, lon: 151 }, { lat: -33, lon: 151 }), 0);
});
test('paused segments do not add a connecting distance', () => {
  assert.equal(distance([[{ lat: 0, lon: 0 }], [{ lat: 50, lon: 50 }]]), 0);
  assert.equal(distance([]), 0);
});
test('coordinate validation rejects nonfinite and out of range input', () => {
  for (const p of [{ lat: 91, lon: 0 }, { lat: 0, lon: 181 }, { lat: NaN, lon: 0 }, { lat: '1', lon: 2 }]) assert.equal(validPoint(p), false);
  assert.equal(validPoint({ lat: -90, lon: 180 }), true);
});
test('GPX preserves segments, escapes names and includes optional metadata', () => {
  const xml = toGPX({ name: 'Walk <A> & "B"', segments: [[{ lat: 0, lon: 1, time: 0, altitude: 12 }], [], [{ lat: 2, lon: 3 }]] });
  assert.match(xml, /Walk &lt;A&gt; &amp; &quot;B&quot;/);
  assert.equal((xml.match(/<trkseg>/g) || []).length, 2);
  assert.match(xml, /<ele>12<\/ele><time>1970-01-01T00:00:00.000Z<\/time>/);
  assert.doesNotMatch(xml, /undefined|NaN/);
});
