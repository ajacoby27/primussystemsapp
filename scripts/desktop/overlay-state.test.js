import { test } from 'node:test';
import assert from 'node:assert';
import {
  DEFAULTS,
  DEFAULT_SETTINGS,
  defaultFor,
  loadAll,
  serialise,
  clampToScreen,
  settingsFor,
  mergeSettings,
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

test('DEFAULTS contains the Standings widget at 500x290', () => {
  assert.ok(DEFAULTS.standings);
  assert.strictEqual(DEFAULTS.standings.w, 500);
  assert.strictEqual(DEFAULTS.standings.h, 290);
});

test('DEFAULTS contains the Fuel widget at 260x220', () => {
  assert.ok(DEFAULTS.fuel);
  assert.strictEqual(DEFAULTS.fuel.w, 260);
  assert.strictEqual(DEFAULTS.fuel.h, 220);
});

test('DEFAULTS contains the Tyres widget at 260x260', () => {
  assert.ok(DEFAULTS.tyres);
  assert.strictEqual(DEFAULTS.tyres.w, 260);
  assert.strictEqual(DEFAULTS.tyres.h, 260);
});

test('DEFAULTS contains the Radar widget at 220x220', () => {
  assert.ok(DEFAULTS.radar);
  assert.strictEqual(DEFAULTS.radar.w, 220);
  assert.strictEqual(DEFAULTS.radar.h, 220);
});

test('settingsFor returns defaults when state has none', () => {
  const s = settingsFor({}, 'inputs');
  assert.strictEqual(s.bg, DEFAULT_SETTINGS.bg);
  assert.strictEqual(s.opacity, DEFAULT_SETTINGS.opacity);
  assert.strictEqual(s.hl, DEFAULT_SETTINGS.hl);
});

test('settingsFor reads stored values when present', () => {
  const state = { _settings: { wind: { bg: '#112233', opacity: 0.3, hl: '#ff00ff' } } };
  const s = settingsFor(state, 'wind');
  assert.strictEqual(s.bg, '#112233');
  assert.strictEqual(s.opacity, 0.3);
  assert.strictEqual(s.hl, '#ff00ff');
});

test('settingsFor rejects invalid stored values, falls back to defaults', () => {
  const state = { _settings: { x: { bg: 'banana', opacity: 5, hl: 'not-hex' } } };
  const s = settingsFor(state, 'x');
  assert.strictEqual(s.bg, DEFAULT_SETTINGS.bg);
  assert.strictEqual(s.opacity, DEFAULT_SETTINGS.opacity);
  assert.strictEqual(s.hl, DEFAULT_SETTINGS.hl);
});

test('mergeSettings updates only the given partial and preserves the rest', () => {
  let state = { _settings: { inputs: { bg: '#000000', opacity: 0.5, hl: '#A78BFA' } } };
  state = mergeSettings(state, 'inputs', { opacity: 0.8 });
  assert.strictEqual(state._settings.inputs.bg, '#000000');
  assert.strictEqual(state._settings.inputs.opacity, 0.8);
  assert.strictEqual(state._settings.inputs.hl, '#A78BFA');
});

test('mergeSettings ignores invalid partials', () => {
  const state = mergeSettings({}, 'inputs', { opacity: 99 });
  assert.strictEqual(state._settings.inputs.opacity, DEFAULT_SETTINGS.opacity);
});

test('mergeSettings accepts any finite number for non-opacity keys', () => {
  const state = mergeSettings({}, 'standings', { leaderCount: 5 });
  assert.strictEqual(state._settings.standings.leaderCount, 5);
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
