// scripts/telemetry/report-core.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lapMs, stdev, mean, linearTrend, inputPercents, fuelUsePerLap, bestLap,
} from './report-core.js';

test('lapMs parses "m:ss.mmm" to milliseconds', () => {
  assert.equal(lapMs('1:31.500'), 91500);
  assert.equal(lapMs('0:55.033'), 55033);
  assert.equal(lapMs(null), Infinity);
  assert.equal(lapMs('garbage'), Infinity);
});

test('mean returns the average, or null for empty', () => {
  assert.equal(mean([1, 2, 3, 4]), 2.5);
  assert.equal(mean([]), null);
});

test('stdev returns std-dev, or null for <2 values', () => {
  assert.ok(Math.abs(stdev([2, 4, 4, 4, 5, 5, 7, 9]) - 2) < 1e-9);
  assert.equal(stdev([5]), null);
  assert.equal(stdev([]), null);
});

test('linearTrend returns slope of a known line', () => {
  assert.ok(Math.abs(linearTrend([1, 2, 3, 4], [10, 12, 14, 16]) - 2) < 1e-9);
  assert.equal(linearTrend([1], [10]), null);              // needs >=2 points
  assert.equal(linearTrend([], []), null);
});

test('inputPercents counts thr/brk/coast fractions summing to 1', () => {
  // 10 samples: 4 throttle (>0.5), 2 brake (>0.05), 4 coasting
  const thr = [0.9, 0.9, 0.8, 0.7, 0, 0, 0,   0,   0,   0];
  const brk = [0,   0,   0,   0,   0, 0, 0.2, 0.5, 0,   0];
  const r = inputPercents(thr, brk);
  assert.ok(Math.abs(r.thr - 0.4) < 1e-9);
  assert.ok(Math.abs(r.brk - 0.2) < 1e-9);
  assert.ok(Math.abs(r.coast - 0.4) < 1e-9);
  assert.ok(Math.abs((r.thr + r.brk + r.coast) - 1) < 1e-9);
});

test('inputPercents on empty inputs returns zeros', () => {
  const r = inputPercents([], []);
  assert.deepEqual(r, { thr: 0, brk: 0, coast: 0 });
});

test('fuelUsePerLap averages start-of-lap fuel drops over complete laps', () => {
  const laps = [
    { complete: true,  channels: { fuel: [60, 58, 56] } },  // start 60
    { complete: true,  channels: { fuel: [56, 54, 52] } },  // start 56 -> dropped 4
    { complete: true,  channels: { fuel: [53, 51, 49] } },  // start 53 -> dropped 3
    { complete: false, channels: { fuel: [50, 49] } },      // incomplete, skipped
  ];
  // drops: 60->56 = 4, 56->53 = 3 ; avg = 3.5
  assert.ok(Math.abs(fuelUsePerLap(laps) - 3.5) < 1e-9);
});

test('fuelUsePerLap returns null when fuel data is missing', () => {
  const laps = [
    { complete: true, channels: {} },
    { complete: true, channels: {} },
  ];
  assert.equal(fuelUsePerLap(laps), null);
});

test('bestLap returns the fastest complete lap', () => {
  const laps = [
    { complete: true,  lapTime: '1:33.000' },
    { complete: true,  lapTime: '1:31.500' },
    { complete: false, lapTime: '0:50.000' },                // partial — ignored
    { complete: true,  lapTime: '1:32.100' },
  ];
  assert.equal(bestLap(laps).lapTime, '1:31.500');
});

test('bestLap returns null when no complete laps', () => {
  assert.equal(bestLap([{ complete: false, lapTime: '0:50' }]), null);
});
