import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, normalizeSettings, formatDistance, coordinateRows, exportFilename } from '../assets/ui.mjs';

test('settings recover safely from invalid stored values', () => {
  assert.deepEqual(normalizeSettings(null), defaultSettings);
  assert.deepEqual(normalizeSettings({ units: 'other', maxAccuracy: -1, keepAwake: 'false' }), defaultSettings);
  assert.deepEqual(normalizeSettings({ units: 'mi', maxAccuracy: 25, keepAwake: false }), { units: 'mi', maxAccuracy: 25, recordingInterval: 2, keepAwake: false });
});
test('distance display converts kilometres and miles', () => {
  assert.equal(formatDistance(1609.344, 'mi'), '1.00 mi');
  assert.equal(formatDistance(1609.344), '1.61 km');
});
test('coordinates retain sequence and segment boundaries, including missing GPX metadata', () => {
  const rows = coordinateRows({ segments: [[{ lat: -33.12345678, lon: 151.1, time: 0, accuracy: 12.6 }], [{ lat: 0, lon: 0, time: null }]] });
  assert.equal(rows[0].lat, '-33.123457');
  assert.equal(rows[0].lon, '151.100000');
  assert.equal(rows[0].accuracy, '±13 m');
  assert.notEqual(rows[0].time, 'Not recorded');
  assert.equal(rows[1].index, 2);
  assert.equal(rows[1].segment, 2);
  assert.equal(rows[1].time, 'Not recorded');
  assert.equal(rows[1].accuracy, 'Not recorded');
  assert.deepEqual(coordinateRows(null), []);
});

test('exports use a zero-padded local timestamp and app name for both formats', () => {
  const date = new Date(2026, 11, 21, 10, 23, 45);
  assert.equal(exportFilename('png', date), '20261221102345-TrailTrace.png');
  assert.equal(exportFilename('gpx', date), '20261221102345-TrailTrace.gpx');
  assert.equal(exportFilename('png', new Date(2026, 0, 2, 3, 4, 5)), '20260102030405-TrailTrace.png');
});


test('all five recording intervals are supported with a two second fallback', () => {
  for (const recordingInterval of [2, 5, 10, 30, 60]) assert.equal(normalizeSettings({ recordingInterval }).recordingInterval, recordingInterval);
  assert.equal(normalizeSettings({ recordingInterval: 15 }).recordingInterval, 2);
});


test('coordinate altitude displays metres including sea level and negative heights without inventing missing values', () => {
  const rows = coordinateRows({ segments: [[123.6, 0, -15.3, null, undefined, NaN].map(altitude => ({ lat: 1, lon: 2, altitude }))] });
  assert.deepEqual(rows.map(row => row.altitude), ['124 m', '0 m', '-15 m', 'Not recorded', 'Not recorded', 'Not recorded']);
});
