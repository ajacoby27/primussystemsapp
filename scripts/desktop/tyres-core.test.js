import { test } from 'node:test';
import assert from 'node:assert';
import { colorForTemp, formatTemp } from './tyres-core.js';

test('colorForTemp cold band (below optimalMin-20)', () => {
  assert.strictEqual(colorForTemp(50, 80, 100), 'cold');
});

test('colorForTemp warming band (between optimalMin-20 and optimalMin)', () => {
  assert.strictEqual(colorForTemp(70, 80, 100), 'warming');
});

test('colorForTemp optimal band (between optimalMin and optimalMax inclusive)', () => {
  assert.strictEqual(colorForTemp(80, 80, 100), 'optimal');  // lower bound inclusive
  assert.strictEqual(colorForTemp(90, 80, 100), 'optimal');
  assert.strictEqual(colorForTemp(100, 80, 100), 'optimal'); // upper bound inclusive
});

test('colorForTemp warm band (between optimalMax and optimalMax+10)', () => {
  assert.strictEqual(colorForTemp(105, 80, 100), 'warm');
});

test('colorForTemp hot band (above optimalMax+10)', () => {
  assert.strictEqual(colorForTemp(120, 80, 100), 'hot');
});

test('colorForTemp returns empty for non-number / NaN / null', () => {
  assert.strictEqual(colorForTemp(null, 80, 100), 'empty');
  assert.strictEqual(colorForTemp(NaN, 80, 100), 'empty');
  assert.strictEqual(colorForTemp(undefined, 80, 100), 'empty');
});

test('colorForTemp respects custom thresholds', () => {
  assert.strictEqual(colorForTemp(85, 90, 110), 'warming');
  assert.strictEqual(colorForTemp(100, 90, 110), 'optimal');
});

test('colorForTemp default arguments (80 / 100)', () => {
  assert.strictEqual(colorForTemp(50), 'cold');
  assert.strictEqual(colorForTemp(90), 'optimal');
});

test('formatTemp metric returns rounded °C', () => {
  assert.strictEqual(formatTemp(85.3, 'metric'), '85°C');
  assert.strictEqual(formatTemp(85.7, 'metric'), '86°C');
});

test('formatTemp imperial converts to °F', () => {
  // 85 °C × 9/5 + 32 = 185 °F
  assert.strictEqual(formatTemp(85, 'imperial'), '185°F');
});

test('formatTemp returns dash for non-numeric', () => {
  assert.strictEqual(formatTemp(null, 'metric'), '—');
  assert.strictEqual(formatTemp(NaN, 'metric'), '—');
});
