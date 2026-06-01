import { test } from 'node:test';
import assert from 'node:assert';
import {
  DEFAULTS,
  defaultFor,
  loadAll,
  serialise,
  clampToScreen,
} from './overlay-state.js';

test('DEFAULTS contains the Inputs widget with a 400x220 box', () => {
  assert.ok(DEFAULTS.inputs);
  assert.strictEqual(DEFAULTS.inputs.w, 400);
  assert.strictEqual(DEFAULTS.inputs.h, 220);
});

test('DEFAULTS contains the Wind widget', () => {
  assert.ok(DEFAULTS.wind);
  assert.ok(DEFAULTS.wind.w > 0 && DEFAULTS.wind.h > 0);
});

test('DEFAULTS contains the Relative widget at 420x280', () => {
  assert.ok(DEFAULTS.relative);
  assert.strictEqual(DEFAULTS.relative.w, 420);
  assert.strictEqual(DEFAULTS.relative.h, 280);
});

test('defaultFor("inputs") returns the inputs default', () => {
  const d = defaultFor('inputs');
  assert.strictEqual(d.w, 400);
  assert.strictEqual(d.h, 220);
});

test('defaultFor(unknown) returns a generic small box', () => {
  const d = defaultFor('not-a-real-widget');
  assert.ok(d.w > 0 && d.h > 0);
  assert.strictEqual(typeof d.w, 'number');
  assert.strictEqual(typeof d.h, 'number');
});

test('loadAll returns {} for empty / missing input', () => {
  assert.deepStrictEqual(loadAll(''), {});
  assert.deepStrictEqual(loadAll(null), {});
  assert.deepStrictEqual(loadAll(undefined), {});
});

test('loadAll returns {} for invalid JSON without throwing', () => {
  assert.deepStrictEqual(loadAll('not json {'), {});
});

test('loadAll parses a well-formed state file', () => {
  const json = '{"inputs":{"x":10,"y":20,"w":400,"h":220}}';
  assert.deepStrictEqual(loadAll(json), { inputs: { x: 10, y: 20, w: 400, h: 220 } });
});

test('serialise produces JSON that round-trips through loadAll', () => {
  const state = { inputs: { x: 10, y: 20, w: 400, h: 220 } };
  const text = serialise(state);
  assert.deepStrictEqual(loadAll(text), state);
});

test('clampToScreen keeps an in-range entry untouched', () => {
  const display = { x: 0, y: 0, width: 1920, height: 1080 };
  const entry = { x: 100, y: 200, w: 400, h: 220 };
  assert.deepStrictEqual(clampToScreen(entry, display), entry);
});

test('clampToScreen snaps x and y back when off-screen', () => {
  const display = { x: 0, y: 0, width: 1920, height: 1080 };
  const off = { x: 10000, y: -500, w: 400, h: 220 };
  const fixed = clampToScreen(off, display);
  assert.ok(fixed.x >= 0 && fixed.x + fixed.w <= 1920);
  assert.ok(fixed.y >= 0 && fixed.y + fixed.h <= 1080);
});

test('clampToScreen shrinks dimensions larger than the display', () => {
  const display = { x: 0, y: 0, width: 1920, height: 1080 };
  const huge = { x: 0, y: 0, w: 5000, h: 5000 };
  const fixed = clampToScreen(huge, display);
  assert.ok(fixed.w <= 1920);
  assert.ok(fixed.h <= 1080);
});

test('clampToScreen respects a non-zero display origin (secondary monitor)', () => {
  const display = { x: -1920, y: 0, width: 1920, height: 1080 };
  const entry = { x: 0, y: 0, w: 400, h: 220 };
  const fixed = clampToScreen(entry, display);
  assert.ok(fixed.x >= -1920);
  assert.ok(fixed.x + fixed.w <= 0);
});

test('clampToScreen with null x/y returns null x/y untouched (caller picks default)', () => {
  const display = { x: 0, y: 0, width: 1920, height: 1080 };
  const entry = { x: null, y: null, w: 400, h: 220 };
  const fixed = clampToScreen(entry, display);
  assert.strictEqual(fixed.x, null);
  assert.strictEqual(fixed.y, null);
  assert.strictEqual(fixed.w, 400);
  assert.strictEqual(fixed.h, 220);
});
