import { test } from 'node:test';
import assert from 'node:assert';
import {
  pushLapDelta,
  averagePerLap,
  lapsLeftAtPace,
  refuelToFinish,
  formatFuel,
} from './fuel-core.js';

test('pushLapDelta appends positive delta when fuel was burned', () => {
  const s = { lapDeltas: [2.4] };
  const next = pushLapDelta(s, 30, 27.6);
  assert.deepStrictEqual(next.lapDeltas, [2.4, 2.4]);
});

test('pushLapDelta resets lapDeltas when delta is negative (refuel)', () => {
  const s = { lapDeltas: [2.4, 2.5] };
  const next = pushLapDelta(s, 10, 50);
  assert.deepStrictEqual(next.lapDeltas, []);
});

test('pushLapDelta ignores garbage delta > 50 L', () => {
  const s = { lapDeltas: [] };
  const next = pushLapDelta(s, 80, 0);
  assert.deepStrictEqual(next.lapDeltas, []);
});

test('pushLapDelta ignores zero delta (lap with no burn somehow)', () => {
  const s = { lapDeltas: [2.4] };
  const next = pushLapDelta(s, 30, 30);
  assert.deepStrictEqual(next.lapDeltas, [2.4]);
});

test('averagePerLap returns mean of lap deltas', () => {
  const avg = averagePerLap([2.4, 2.5, 2.3]);
  assert.ok(Math.abs(avg - 2.4) < 0.001);
});

test('averagePerLap returns null on empty array', () => {
  assert.strictEqual(averagePerLap([]), null);
});

test('lapsLeftAtPace divides current by avg', () => {
  assert.ok(Math.abs(lapsLeftAtPace(48, 2.4) - 20) < 0.001);
});

test('lapsLeftAtPace returns null when avg is 0 or null', () => {
  assert.strictEqual(lapsLeftAtPace(48, 0), null);
  assert.strictEqual(lapsLeftAtPace(48, null), null);
});

test('refuelToFinish returns positive when not enough fuel', () => {
  assert.ok(Math.abs(refuelToFinish(20, 2.4, 16) - 18.4) < 0.001);
});

test('refuelToFinish returns 0 when already enough fuel', () => {
  assert.strictEqual(refuelToFinish(48, 2.4, 16), 0);
});

test('refuelToFinish returns null when avg or laps missing', () => {
  assert.strictEqual(refuelToFinish(48, null, 16), null);
  assert.strictEqual(refuelToFinish(48, 2.4, null), null);
});

test('formatFuel metric -> litres with one decimal', () => {
  assert.strictEqual(formatFuel(39.5, 'metric'), '39.5 L');
});

test('formatFuel imperial -> US gallons with one decimal', () => {
  // 39.5 L × 0.264172 = ~10.4 gal
  assert.match(formatFuel(39.5, 'imperial'), /10\.4 gal/);
});

test('formatFuel returns dash for non-numeric', () => {
  assert.strictEqual(formatFuel(null, 'metric'), '—');
  assert.strictEqual(formatFuel(NaN, 'metric'), '—');
});
