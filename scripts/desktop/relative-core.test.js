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

test('computeRelativeRows sorts strictly by gap ascending', () => {
  const cars = [
    { idx: 0, estTime: 10 },
    { idx: 1, estTime: 30 },
    { idx: 2, estTime: 25 },
    { idx: 3, estTime: 35 },
    { idx: 4, estTime: 40 },
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].gap >= rows[i - 1].gap, 'rows must be sorted by gap ascending');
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

test('computeRelativeRows marks ahead/behind by wrapped gap sign', () => {
  const cars = [
    { idx: 1, estTime: 50 },
    { idx: 2, estTime: 60 },
    { idx: 3, estTime: 40 },
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  assert.strictEqual(rows.find((r) => r.idx === 2).where, 'ahead');
  assert.strictEqual(rows.find((r) => r.idx === 3).where, 'behind');
});
