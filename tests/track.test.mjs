import test from 'node:test';
import assert from 'node:assert/strict';
import { distance, distanceBetween, validPoint, toGPX, appendPoint, compactSegments, accuracyNamespace, readGPXAccuracy } from '../assets/track.mjs';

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
  const xml = toGPX({ name: 'Walk <A> & "B"', segments: [[{ lat: 0, lon: 1, time: 581, altitude: 12 }], [], [{ lat: 2, lon: 3 }]] });
  assert.match(xml, /Walk &lt;A&gt; &amp; &quot;B&quot;/);
  assert.equal((xml.match(/<trkseg>/g) || []).length, 2);
  assert.match(xml, /<ele>12<\/ele><time>1970-01-01T00:00:00Z<\/time>/);
  assert.doesNotMatch(xml, /undefined|NaN/);
});


test('stationary runs retain first and latest samples without merging separate visits or segments', () => {
  const p = (lat, time) => ({ lat, lon: 151, time, accuracy: time });
  const input = [[p(1, 1), p(1, 2), p(1, 3), p(1, 4), p(2, 5), p(1, 6), p(1, 7), p(1, 8)], [p(1, 9)]];
  const result = compactSegments(input);
  assert.deepEqual(result.map(s => s.map(p => p.time)), [[1, 4, 5, 6, 8], [9]]);
  assert.equal(input[0].length, 8);
  assert.equal(distance(result), distance(input));
  assert.equal(result[0][1].accuracy, 4);
  const live = [];
  appendPoint(live, p(1, 1)); appendPoint(live, p(1, 2)); appendPoint(live, p(1, 3));
  assert.deepEqual(live.map(p => p.time), [1, 3]);
  appendPoint(live, p(1.00000001, 4));
  assert.equal(live.length, 3);
});


test('GPX exports accuracy in metres only when known and valid', () => {
  const xml = toGPX({ name: 'Accuracy', segments: [[12.345, 0, null, undefined, -1, NaN, Infinity].map(accuracy => ({ lat: 1, lon: 2, accuracy }))] });
  assert.ok(xml.includes(`xmlns:tt="${accuracyNamespace}"`));
  assert.ok(xml.includes('<extensions><tt:accuracy>12.345</tt:accuracy></extensions>'));
  assert.ok(xml.includes('<extensions><tt:accuracy>0</tt:accuracy></extensions>'));
  assert.equal((xml.match(/<extensions>/g) || []).length, 2);
});

test('GPX accuracy import uses the namespace, preserves precision, and ignores missing or invalid values', () => {
  const point = (text, namespaceURI = accuracyNamespace) => ({ namespaceURI: 'http://www.topografix.com/GPX/1/1', children: [{ localName: 'extensions', namespaceURI: 'http://www.topografix.com/GPX/1/1', children: [{ localName: 'accuracy', namespaceURI, textContent: text }] }] });
  assert.equal(readGPXAccuracy(point('12.345')), 12.345);
  assert.equal(readGPXAccuracy(point('0')), 0);
  for (const text of ['', '  ', '-1', 'NaN', 'Infinity', 'bad']) assert.equal(readGPXAccuracy(point(text)), null);
  assert.equal(readGPXAccuracy(point('12', 'urn:other')), null);
  assert.equal(readGPXAccuracy({ children: [] }), null);
});
