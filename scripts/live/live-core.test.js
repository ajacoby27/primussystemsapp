// scripts/live/live-core.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushSample, validateFrame, xForTime } from './live-core.js';

test('pushSample appends new sample and drops ones older than the window', () => {
  const buf = [{ t: 1000, thr: 0.1, brk: 0 }, { t: 2000, thr: 0.2, brk: 0 }];
  const out = pushSample(buf, { t: 12000, thr: 0.3, brk: 0 }, 10000, 12000);
  // 1000 is older than 12000 - 10000 = 2000  ->  dropped
  // 2000 is exactly at the cutoff  ->  kept
  assert.deepEqual(out.map((s) => s.t), [2000, 12000]);
});

test('pushSample preserves an empty input', () => {
  const out = pushSample([], { t: 100, thr: 0.5, brk: 0 }, 10000, 100);
  assert.deepEqual(out, [{ t: 100, thr: 0.5, brk: 0 }]);
});

test('validateFrame accepts a well-formed frame', () => {
  assert.equal(validateFrame({ t: 1, thr: 0.5, brk: 0.5, onTrack: true }), true);
});

test('validateFrame rejects missing or out-of-range fields', () => {
  assert.equal(validateFrame(null), false);
  assert.equal(validateFrame({}), false);
  assert.equal(validateFrame({ t: 1, thr: 1.1, brk: 0, onTrack: true }), false);
  assert.equal(validateFrame({ t: 1, thr: 0, brk: -0.1, onTrack: true }), false);
  assert.equal(validateFrame({ t: 'x', thr: 0, brk: 0, onTrack: true }), false);
  assert.equal(validateFrame({ t: 1, thr: 0, brk: 0, onTrack: 'yes' }), false);
});

test('xForTime maps now to the right edge and now-windowMs to the left edge', () => {
  // width 800px, pad 20px on each side -> usable 760px
  const now = 10_000;
  const right = xForTime(now, now, 10_000, 800, 20);
  const left = xForTime(now - 10_000, now, 10_000, 800, 20);
  assert.equal(right, 780);                           // padPx + 760 * 1
  assert.equal(left, 20);                             // padPx + 760 * 0
  // halfway
  const mid = xForTime(now - 5_000, now, 10_000, 800, 20);
  assert.equal(mid, 400);                             // 20 + 760 * 0.5
});
