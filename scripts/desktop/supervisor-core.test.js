import { test } from 'node:test';
import assert from 'node:assert';
import {
  pruneCrashes,
  shouldRestart,
  restartsLeft,
  MAX_RESTARTS,
} from './supervisor-core.js';

test('pruneCrashes drops timestamps older than the window', () => {
  const now = 100_000;
  const crashes = [now - 70_000, now - 50_000, now - 10_000];
  assert.deepStrictEqual(pruneCrashes(crashes, now), [now - 50_000, now - 10_000]);
});

test('shouldRestart returns false when shutdown requested', () => {
  assert.strictEqual(
    shouldRestart({ shutdownRequested: true, crashTimes: [] }, 1000),
    false,
  );
});

test('shouldRestart returns false when crashes hit the max in the window', () => {
  const now = 100_000;
  const crashes = [now - 30_000, now - 20_000, now - 10_000];
  assert.strictEqual(
    shouldRestart({ shutdownRequested: false, crashTimes: crashes }, now),
    false,
  );
});

test('shouldRestart returns true when crashes are below the max', () => {
  const now = 100_000;
  const crashes = [now - 20_000, now - 10_000];
  assert.strictEqual(
    shouldRestart({ shutdownRequested: false, crashTimes: crashes }, now),
    true,
  );
});

test('shouldRestart returns true when old crashes have aged out', () => {
  const now = 100_000;
  const crashes = [now - 80_000, now - 70_000, now - 30_000, now - 10_000];
  assert.strictEqual(
    shouldRestart({ shutdownRequested: false, crashTimes: crashes }, now),
    true,
  );
});

test('restartsLeft counts remaining restarts in the window', () => {
  const now = 100_000;
  assert.strictEqual(restartsLeft([], now), MAX_RESTARTS);
  assert.strictEqual(restartsLeft([now - 10_000], now), MAX_RESTARTS - 1);
  assert.strictEqual(restartsLeft([now - 20_000, now - 10_000], now), 1);
  assert.strictEqual(restartsLeft([now - 30_000, now - 20_000, now - 10_000], now), 0);
});
