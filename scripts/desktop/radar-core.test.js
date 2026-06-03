import { test } from 'node:test';
import assert from 'node:assert';
import { normaliseDistPct, proximityBand, sideIndicatorsFor } from './radar-core.js';

test('normaliseDistPct passes small positive deltas through', () => {
  assert.strictEqual(normaliseDistPct(0.01),  0.01);
  assert.strictEqual(normaliseDistPct(0.45),  0.45);
});

test('normaliseDistPct passes small negative deltas through', () => {
  assert.strictEqual(normaliseDistPct(-0.01), -0.01);
  assert.strictEqual(normaliseDistPct(-0.45), -0.45);
});

test('normaliseDistPct wraps positive >0.5 across the start line', () => {
  // Other car is at 0.05, player at 0.75: raw delta -0.7 -> car is 0.3 ahead (next lap)
  assert.ok(Math.abs(normaliseDistPct(-0.7) - 0.3) < 1e-9);
  // Other car at 0.95, player at 0.05: raw delta 0.9 -> car is 0.1 behind
  assert.ok(Math.abs(normaliseDistPct(0.9) - (-0.1)) < 1e-9);
});

test('normaliseDistPct returns 0 for non-finite inputs', () => {
  assert.strictEqual(normaliseDistPct(NaN), 0);
  assert.strictEqual(normaliseDistPct(Infinity), 0);
  assert.strictEqual(normaliseDistPct(null), 0);
  assert.strictEqual(normaliseDistPct(undefined), 0);
});

test('proximityBand close band at <= 5 m (positive and negative)', () => {
  assert.strictEqual(proximityBand(0,  60), 'close');
  assert.strictEqual(proximityBand(5,  60), 'close');
  assert.strictEqual(proximityBand(-5, 60), 'close');
});

test('proximityBand mid band at > 5 and <= 15 m', () => {
  assert.strictEqual(proximityBand(6,   60), 'mid');
  assert.strictEqual(proximityBand(15,  60), 'mid');
  assert.strictEqual(proximityBand(-15, 60), 'mid');
});

test('proximityBand far band beyond 15 m', () => {
  assert.strictEqual(proximityBand(16,   60), 'far');
  assert.strictEqual(proximityBand(60,   60), 'far');
  assert.strictEqual(proximityBand(-300, 60), 'far');
});

test('proximityBand returns far for non-finite distance', () => {
  assert.strictEqual(proximityBand(NaN, 60), 'far');
  assert.strictEqual(proximityBand(Infinity, 60), 'far');
});

test('sideIndicatorsFor maps each CarLeftRight value', () => {
  assert.deepStrictEqual(sideIndicatorsFor(1), { left: 0, right: 0 });  // clear
  assert.deepStrictEqual(sideIndicatorsFor(2), { left: 1, right: 0 });  // car-left
  assert.deepStrictEqual(sideIndicatorsFor(3), { left: 0, right: 1 });  // car-right
  assert.deepStrictEqual(sideIndicatorsFor(4), { left: 1, right: 1 });  // both
  assert.deepStrictEqual(sideIndicatorsFor(5), { left: 2, right: 0 });  // 2-left
  assert.deepStrictEqual(sideIndicatorsFor(6), { left: 0, right: 2 });  // 2-right
});

test('sideIndicatorsFor returns zeros for unknown / missing values', () => {
  assert.deepStrictEqual(sideIndicatorsFor(0),         { left: 0, right: 0 });
  assert.deepStrictEqual(sideIndicatorsFor(99),        { left: 0, right: 0 });
  assert.deepStrictEqual(sideIndicatorsFor(null),      { left: 0, right: 0 });
  assert.deepStrictEqual(sideIndicatorsFor(undefined), { left: 0, right: 0 });
  assert.deepStrictEqual(sideIndicatorsFor('2'),       { left: 0, right: 0 });  // string, not enum int
});
