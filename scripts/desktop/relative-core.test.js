import { test } from 'node:test';
import assert from 'node:assert';
import { normalizeGap, computeRelativeRows } from './relative-core.js';

test('normalizeGap leaves an in-range value alone', () => {
  assert.strictEqual(normalizeGap(10, 90), 10);
  assert.strictEqual(normalizeGap(-10, 90), -10);
  assert.strictEqual(normalizeGap(0, 90), 0);
});

test('normalizeGap wraps a value above half-lap down by one lap', () => {
  assert.strictEqual(normalizeGap(80, 90), -10);
});

test('normalizeGap wraps a value below -half-lap up by one lap', () => {
  assert.strictEqual(normalizeGap(-80, 90), 10);
});

test('normalizeGap returns input unchanged when lapTime <= 0', () => {
  assert.strictEqual(normalizeGap(50, 0), 50);
  assert.strictEqual(normalizeGap(50, -10), 50);
});

test('computeRelativeRows returns [] when myCarIdx is not in cars', () => {
  const cars = [{ idx: 0, estTime: 10 }, { idx: 1, estTime: 20 }];
  assert.deepStrictEqual(computeRelativeRows(cars, 99, 90), []);
});

test('computeRelativeRows tags the user row as self with gap 0', () => {
  const cars = [
    { idx: 0, estTime: 10 },
    { idx: 1, estTime: 30 },
    { idx: 2, estTime: 50 },
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  const me = rows.find((r) => r.where === 'self');
  assert.ok(me);
  assert.strictEqual(me.idx, 1);
  assert.strictEqual(me.gap, 0);
});

test('computeRelativeRows sorts by gap descending (ahead at top)', () => {
  const cars = [
    { idx: 0, estTime: 10 },
    { idx: 1, estTime: 30 },
    { idx: 2, estTime: 25 },
    { idx: 3, estTime: 35 },
    { idx: 4, estTime: 40 },
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].gap <= rows[i - 1].gap, 'rows must be sorted by gap descending');
  }
});

test('computeRelativeRows returns 11 rows when 5 ahead and 5 behind exist', () => {
  const cars = [];
  for (let i = -5; i <= 5; i++) cars.push({ idx: i + 100, estTime: 100 + i });
  const rows = computeRelativeRows(cars, 100, 90, 5, 5);
  assert.strictEqual(rows.length, 11);
});

test('computeRelativeRows returns fewer rows when fewer cars exist (no padding)', () => {
  const cars = [
    { idx: 1, estTime: 90 },
    { idx: 2, estTime: 95 },
    { idx: 3, estTime: 85 },
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  assert.strictEqual(rows.length, 3);
  assert.strictEqual(rows.find((r) => r.where === 'self').idx, 1);
});

test('computeRelativeRows: larger estTime than me = ahead (positive gap)', () => {
  // iRacing semantics: CarIdxEstTime is the predicted time to reach the
  // car's current track location, so a car further around the lap has a
  // LARGER estTime. With gap = other.estTime - me.estTime, that produces
  // a POSITIVE gap for cars ahead.
  const cars = [
    { idx: 1, estTime: 50 },           // me
    { idx: 2, estTime: 60 },           // ahead — larger estTime
    { idx: 3, estTime: 40 },           // behind — smaller estTime
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  const car2 = rows.find((r) => r.idx === 2);
  const car3 = rows.find((r) => r.idx === 3);
  assert.strictEqual(car2.where, 'ahead', 'car with larger estTime should be ahead');
  assert.ok(car2.gap > 0, 'ahead gap should be positive');
  assert.strictEqual(car3.where, 'behind', 'car with smaller estTime should be behind');
  assert.ok(car3.gap < 0, 'behind gap should be negative');
});
