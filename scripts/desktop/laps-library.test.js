import { test } from 'node:test';
import assert from 'node:assert';
import {
  formatLapTime,
  parseLapTime,
  parseLapMetadata,
  compareLapsByDateDesc,
} from './laps-library.js';

test('formatLapTime renders M:SS.mmm for sub-hour times', () => {
  assert.strictEqual(formatLapTime(93.456), '1:33.456');
  assert.strictEqual(formatLapTime(176.317), '2:56.317');
  assert.strictEqual(formatLapTime(0.999), '0:00.999');
});

test('formatLapTime returns null for null / non-finite / non-positive input', () => {
  assert.strictEqual(formatLapTime(null), null);
  assert.strictEqual(formatLapTime(undefined), null);
  assert.strictEqual(formatLapTime(NaN), null);
  assert.strictEqual(formatLapTime(0), null);
  assert.strictEqual(formatLapTime(-5), null);
});

test('parseLapTime converts MM:SS.mmm strings back to seconds', () => {
  assert.ok(Math.abs(parseLapTime('1:33.456') - 93.456) < 0.001);
  assert.ok(Math.abs(parseLapTime('2:56.317') - 176.317) < 0.001);
  assert.ok(Math.abs(parseLapTime('0:30.500') - 30.5) < 0.001);
});

test('parseLapTime returns null for invalid input', () => {
  assert.strictEqual(parseLapTime(null), null);
  assert.strictEqual(parseLapTime(''), null);
  assert.strictEqual(parseLapTime('not a time'), null);
  assert.strictEqual(parseLapTime(123), null);
});

test('parseLapMetadata extracts fields from a representative v2 JSON', () => {
  const json = JSON.stringify({
    format: 'primus-telemetry-v2',
    meta: {
      track:   'Circuit de Spa-Francorchamps',
      car:     'BMW M4 GT3 EVO',
      date:    '2026-05-25T16:18:30.692Z',
      session: 'Lone Qualify',
    },
    laps: [
      // Use lap numbers >= 2 so the lap-0/lap-1 filter doesn't drop them.
      { lap: 2, lapTime: '2:56.317', complete: true },
      { lap: 3, lapTime: '2:18.092', complete: true },
      { lap: 4, lapTime: null,       complete: false },
    ],
  });
  const meta = parseLapMetadata('foo.json', 1700000000000, json);
  assert.strictEqual(meta.filename, 'foo.json');
  assert.strictEqual(meta.track, 'Circuit de Spa-Francorchamps');
  assert.strictEqual(meta.car, 'BMW M4 GT3 EVO');
  assert.strictEqual(meta.session, 'Lone Qualify');
  // lapCount is the number of *complete* laps (out/in-laps don't count).
  assert.strictEqual(meta.lapCount, 2);
  assert.ok(Math.abs(meta.fastestSec - 138.092) < 0.001);
  assert.strictEqual(meta.fastestStr, '2:18.092');
  assert.strictEqual(meta.dateIso, '2026-05-25T16:18:30.692Z');
  assert.strictEqual(meta.mtimeMs, 1700000000000);
});

test('parseLapMetadata: lap 0 and lap 1 are excluded from the fastest pick (warmup / rolling-start)', () => {
  // Lap 0 is the out-lap, lap 1 is warmup/rolling-start. Even if their times
  // are numerically faster than later laps, they should not be picked.
  const json = JSON.stringify({
    meta: { track: 'X', car: 'Y' },
    laps: [
      { lap: 0, lapTime: '1:25.000', complete: true },  // fastest by clock but lap 0
      { lap: 1, lapTime: '1:28.000', complete: true },  // also excluded (lap 1)
      { lap: 2, lapTime: '1:31.500', complete: true },
      { lap: 3, lapTime: '1:31.600', complete: true },
    ],
  });
  const meta = parseLapMetadata('x.json', 0, json);
  assert.ok(Math.abs(meta.fastestSec - 91.5) < 0.001, 'expected fastest=1:31.5 (91.5s), got ' + meta.fastestSec);
  assert.strictEqual(meta.lapCount, 2, 'lapCount only counts laps that survived the lap-0/1 filter');
});

test('parseLapMetadata: out-laps do not get picked as fastest (they are the max, not the min)', () => {
  const json = JSON.stringify({
    meta: { track: 'X', car: 'Y' },
    laps: [
      { lap: 0, lapTime: '4:00.000', complete: true },  // out-lap (slowest)
      { lap: 1, lapTime: '3:30.000', complete: true },
      { lap: 2, lapTime: '3:20.000', complete: true },
    ],
  });
  const meta = parseLapMetadata('x.json', 0, json);
  assert.ok(Math.abs(meta.fastestSec - 200.0) < 0.001, 'expected fastest=3:20 (200s), got ' + meta.fastestSec);
});

test('parseLapMetadata: pathologically-fast partial laps (track reset) are excluded', () => {
  // Real-world case: track-reset mid-session produces a 0:55 lap among
  // 14 real 1:31-ish laps. Without filtering, fastest would be 0:55.
  const json = JSON.stringify({
    meta: { track: 'Fuji', car: 'Ligier' },
    laps: [
      { lap: 0,  lapTime: '0:55.033', complete: true },  // bogus partial lap
      { lap: 1,  lapTime: '1:32.700', complete: true },
      { lap: 2,  lapTime: '1:31.933', complete: true },
      { lap: 3,  lapTime: '1:31.500', complete: true },
      { lap: 4,  lapTime: '1:31.600', complete: true },
    ],
  });
  const meta = parseLapMetadata('x.json', 0, json);
  assert.ok(Math.abs(meta.fastestSec - 91.5) < 0.001, 'expected fastest=1:31.5 (91.5s), got ' + meta.fastestSec);
});

test('parseLapMetadata: similar-magnitude laps are kept (no false-positive partial-lap filtering)', () => {
  const json = JSON.stringify({
    meta: { track: 'X', car: 'Y' },
    laps: [
      // Lap numbers >= 2 so they survive the lap-0/1 filter.
      { lap: 2, lapTime: '3:30.000', complete: true },
      { lap: 3, lapTime: '4:30.000', complete: true },
    ],
  });
  const meta = parseLapMetadata('x.json', 0, json);
  // 3:30 (210s) is > 0.7 * 270s (189), so it is NOT filtered. Min = 3:30.
  assert.ok(Math.abs(meta.fastestSec - 210.0) < 0.001, 'expected fastest=3:30 (210s), got ' + meta.fastestSec);
});

test('parseLapMetadata: with only one complete lap (lap >= 2), that lap IS the fastest', () => {
  const json = JSON.stringify({
    meta: { track: 'X', car: 'Y' },
    laps: [
      { lap: 5, lapTime: '4:16.133', complete: true },
      { lap: 6, lapTime: null,       complete: false },
    ],
  });
  const meta = parseLapMetadata('x.json', 0, json);
  assert.ok(Math.abs(meta.fastestSec - 256.133) < 0.001);
});

test('parseLapMetadata: session defaults to null when meta.session is missing', () => {
  const json = JSON.stringify({ meta: { track: 'X', car: 'Y' }, laps: [] });
  const meta = parseLapMetadata('x.json', 0, json);
  assert.strictEqual(meta.session, null);
});

test('parseLapMetadata defaults missing fields to "Unknown" / null', () => {
  const json = JSON.stringify({ format: 'primus-telemetry-v2' });
  const meta = parseLapMetadata('bare.json', 1700000000000, json);
  assert.strictEqual(meta.track, 'Unknown track');
  assert.strictEqual(meta.car, 'Unknown car');
  assert.strictEqual(meta.lapCount, 0);
  assert.strictEqual(meta.fastestSec, null);
  assert.strictEqual(meta.fastestStr, null);
  assert.strictEqual(meta.dateIso, null);
});

test('parseLapMetadata returns fastestSec=null when no complete laps', () => {
  const json = JSON.stringify({
    meta: { track: 'X', car: 'Y' },
    laps: [
      { lap: 0, lapTime: null,       complete: false },
      { lap: 1, lapTime: '2:00.000', complete: false },
    ],
  });
  const meta = parseLapMetadata('x.json', 0, json);
  assert.strictEqual(meta.fastestSec, null);
  assert.strictEqual(meta.fastestStr, null);
});

test('parseLapMetadata throws (or returns null) on invalid JSON — caller catches', () => {
  let threwOrNull = false;
  try {
    const r = parseLapMetadata('bad.json', 0, 'not valid json {');
    if (r === null) threwOrNull = true;
  } catch (_) {
    threwOrNull = true;
  }
  assert.ok(threwOrNull, 'parseLapMetadata should throw or return null on invalid JSON');
});

test('compareLapsByDateDesc puts newer files first by mtimeMs', () => {
  const a = { mtimeMs: 1000 };
  const b = { mtimeMs: 2000 };
  const arr = [a, b];
  arr.sort(compareLapsByDateDesc);
  assert.strictEqual(arr[0], b);
  assert.strictEqual(arr[1], a);
});
