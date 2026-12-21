import test from 'node:test';
import assert from 'node:assert/strict';
import { altitudeProfile } from '../assets/altitude.mjs';

test('altitude chart hides without valid timed altitude and handles a single sea-level point', () => {
  assert.equal(altitudeProfile(), null);
  assert.equal(altitudeProfile([[{ time: 1, altitude: null }, { altitude: 5 }]]), null);
  const profile = altitudeProfile([[{ time: 1000, altitude: 0 }]]);
  assert.equal(profile.runs[0][0].x, 339);
  assert.equal(profile.runs[0][0].y, 87);
  assert.equal(profile.timeTicks.length, 1);
});

test('altitude plot respects actual time spacing, negative heights, missing readings and segments', () => {
  const profile = altitudeProfile([[{ time: 0, altitude: -10 }, { time: 1000, altitude: 0 }, { time: 2000, altitude: null }, { time: 3000, altitude: 10 }], [{ time: 10000, altitude: 20 }]]);
  assert.deepEqual(profile.runs.map(run => run.length), [2, 1, 1]);
  assert.equal(profile.minAltitude, -10);
  assert.equal(profile.maxAltitude, 20);
  assert.ok(Math.abs(profile.runs[0][1].x - profile.runs[0][0].x - 55.4) < .001);
  assert.ok(profile.runs[0][0].y > profile.runs[2][0].y);
});
