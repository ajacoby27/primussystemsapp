// scripts/telemetry/watch-core.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupeName, stableReady } from './watch-core.js';

test('dedupeName returns the name when free', () => {
  assert.equal(dedupeName('a-b-3laps.json', new Set()), 'a-b-3laps.json');
});

test('dedupeName appends -2, then -3 when taken', () => {
  assert.equal(dedupeName('x.json', new Set(['x.json'])), 'x-2.json');
  assert.equal(dedupeName('x.json', new Set(['x.json', 'x-2.json'])), 'x-3.json');
});

test('dedupeName handles names without an extension', () => {
  assert.equal(dedupeName('lap', new Set(['lap'])), 'lap-2');
});

test('stableReady: size change resets the timer and is not ready', () => {
  const r = stableReady({ size: 100, since: 1000 }, 200, 5000, 6000);
  assert.equal(r.ready, false);
  assert.deepEqual(r.record, { size: 200, since: 5000 });
});

test('stableReady: stable but within the quiet window is not ready', () => {
  const r = stableReady({ size: 200, since: 5000 }, 200, 9000, 6000); // 4s < 6s
  assert.equal(r.ready, false);
  assert.deepEqual(r.record, { size: 200, since: 5000 });
});

test('stableReady: stable past the quiet window is ready', () => {
  const r = stableReady({ size: 200, since: 5000 }, 200, 11500, 6000); // 6.5s >= 6s
  assert.equal(r.ready, true);
});

test('stableReady: first sighting is never ready', () => {
  const r = stableReady(undefined, 50, 1000, 6000);
  assert.equal(r.ready, false);
  assert.deepEqual(r.record, { size: 50, since: 1000 });
});
