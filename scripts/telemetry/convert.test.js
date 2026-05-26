// scripts/telemetry/convert.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convert, convertSession, extractMeta } from './convert.js';
import { makeFakeIbt, IBT_TYPE } from './fake-ibt.js';

const F = IBT_TYPE.float, I = IBT_TYPE.int, D = IBT_TYPE.double;

const SAMPLE_YAML = [
  'WeekendInfo:',
  ' TrackName: spa',
  ' TrackDisplayName: Spa-Francorchamps',
  'DriverInfo:',
  ' DriverCarIdx: 1',
  ' Drivers:',
  '  - CarIdx: 0',
  '    UserName: Some Body',
  '    CarScreenName: McLaren 720S GT3',
  '  - CarIdx: 1',
  '    UserName: Alex Jacoby',
  '    CarScreenName: Ferrari 296 GT3',
  'SplitTimeInfo:',
  ' Sectors:',
  '  - SectorNum: 0',
  '    SectorStartPct: 0.000000',
  '  - SectorNum: 1',
  '    SectorStartPct: 0.400000',
  '  - SectorNum: 2',
  '    SectorStartPct: 0.750000',
  '',
].join('\n');

// Three laps: lap1 (2.0s, fastest), lap2 (3.0s), lap3 (incomplete).
function threeLapBuffer() {
  return makeFakeIbt([
    { name: 'Lap', type: I, values: [1, 1, 2, 2, 3, 3] },
    { name: 'SessionTime', type: D, values: [10, 11, 12, 13.5, 15, 16] },
    { name: 'LapDist', type: F, values: [0, 2000, 0, 2000, 0, 2000] },
    { name: 'Speed', type: F, values: [40, 42, 38, 39, 41, 43] },
    { name: 'Throttle', type: F, values: [1, 1, 0.5, 0.5, 1, 1] },
    { name: 'Brake', type: F, values: [0, 0, 0.5, 0.5, 0, 0] },
    { name: 'Gear', type: I, values: [4, 5, 3, 3, 4, 5] },
    { name: 'RPM', type: F, values: [6000, 7000, 4500, 4600, 6200, 7100] },
    { name: 'FuelLevel', type: F, values: [60, 58, 55, 52, 48, 45] },
    { name: 'SteeringWheelAngle', type: F, values: [0, Math.PI / 2, -Math.PI / 4, 0, 0, 0] },
    { name: 'LatAccel', type: F, values: [9.81, 0, 9.81, 0, 9.81, 0] },
    { name: 'LongAccel', type: F, values: [0, -9.81, 0, 0, 0, 0] },
    // carcass (CM) is frozen in real telemetry; converter must use tread (M)
    { name: 'LFtempCM', type: F, values: [60, 60, 60, 60, 60, 60] },
    { name: 'LFtempM', type: F, values: [80, 82, 84, 86, 88, 90] },
    { name: 'RFtempM', type: F, values: [81, 83, 85, 87, 89, 91] },
    { name: 'LRtempM', type: F, values: [78, 79, 80, 81, 82, 83] },
    { name: 'RRtempM', type: F, values: [77, 78, 79, 80, 81, 82] },
  ], { sessionYaml: SAMPLE_YAML });
}

test('extractMeta pulls track, driver, and the driver-car name by index', () => {
  const m = extractMeta(SAMPLE_YAML);
  assert.equal(m.track, 'Spa-Francorchamps');
  assert.equal(m.driver, 'Alex Jacoby');
  assert.equal(m.car, 'Ferrari 296 GT3');   // CarIdx 1, not 0
});

test('convert splits laps and reports durations', () => {
  const { laps } = convert(threeLapBuffer());
  assert.equal(laps.length, 3);
  assert.deepEqual(laps.map((l) => l.lap), [1, 2, 3]);
  assert.ok(Math.abs(laps[0].timeSec - 2.0) < 1e-6);
  assert.ok(Math.abs(laps[1].timeSec - 3.0) < 1e-6);
  assert.equal(laps[2].complete, false);     // last lap has no successor
  assert.equal(laps[0].timeStr, '0:02.000');
});

test('convert defaults to the fastest complete lap', () => {
  const { chosenLap, json } = convert(threeLapBuffer());
  assert.equal(chosenLap, 1);
  assert.equal(json.format, 'primus-telemetry-v1');
  assert.equal(json.meta.lap, 1);
  assert.equal(json.meta.car, 'Ferrari 296 GT3');
  assert.equal(json.meta.track, 'Spa-Francorchamps');
  assert.equal(json.meta.lapTime, '0:02.000');
});

test('convert applies unit conversions and channel mapping', () => {
  const { json } = convert(threeLapBuffer());          // lap 1 = records 0,1
  assert.deepEqual(json.channels.speed, [144, 151]);   // 40,42 m/s → kph, rounded
  assert.deepEqual(json.channels.gear, [4, 5]);
  assert.deepEqual(json.channels.rpm, [6000, 7000]);
  assert.deepEqual(json.channels.fuel, [60, 58]);          // FuelLevel passthrough (2dp)
  assert.deepEqual(json.channels.throttle, [1, 1]);
  assert.equal(json.channels.latG[0], 1);              // 9.81 m/s² → 1.00 g
  assert.equal(json.channels.longG[1], -1);            // -9.81 → -1.00 g
  assert.deepEqual(json.channels.steering, [0, 90]);   // 0, π/2 rad → degrees
  assert.deepEqual(json.channels.tyreTemp.LF, [80, 82]); // from tread *tempM, not frozen *tempCM
  assert.equal(json.channels.tyreLoad, undefined);     // not in .ibt → omitted
  assert.equal(json.axis.dist.length, 2);
});

test('convert honours an explicit lap argument', () => {
  const { chosenLap, json } = convert(threeLapBuffer(), { lap: 2 });
  assert.equal(chosenLap, 2);
  assert.deepEqual(json.channels.speed, [137, 140]);   // 38,39 m/s → kph
  assert.equal(json.meta.lap, 2);
});

test('convert builds a filesystem-safe suggested name', () => {
  const { suggestedName } = convert(threeLapBuffer());
  assert.equal(suggestedName, 'ferrari-296-gt3-spa-francorchamps-lap1.json');
});

test('convert throws on a file with no usable laps', () => {
  const buf = makeFakeIbt([{ name: 'Speed', type: F, values: [10, 20] }]);
  assert.throws(() => convert(buf), /no lap/i);
});

test('convert rejects a partial lap (counter ticked without full distance)', () => {
  // lap 2 has a successor and positive time but only covers 500 of ~2000m -> not "complete"
  const buf = makeFakeIbt([
    { name: 'Lap', type: I, values: [1, 1, 2, 2, 3, 3] },
    { name: 'SessionTime', type: D, values: [0, 1, 2, 3, 4, 5] },
    { name: 'LapDist', type: F, values: [0, 2000, 0, 500, 0, 2000] },
    { name: 'Speed', type: F, values: [40, 42, 38, 39, 41, 43] },
  ]);
  const { laps } = convertSession(buf);
  assert.equal(laps[0].complete, true);    // full-distance lap
  assert.equal(laps[1].complete, false);   // partial lap rejected despite having a time
});

test('convertSession emits a v2 file with every lap', () => {
  const { json, chosenLap, laps, suggestedName } = convertSession(threeLapBuffer());
  assert.equal(json.format, 'primus-telemetry-v2');
  assert.equal(json.meta.car, 'Ferrari 296 GT3');
  assert.equal(json.meta.lap, undefined);              // session-level meta, no single lap
  assert.equal(json.laps.length, 3);                   // all three laps present
  assert.deepEqual(json.laps.map((l) => l.lap), [1, 2, 3]);
  assert.equal(chosenLap, 1);                          // fastest complete lap noted
  assert.equal(json.laps[0].lapTime, '0:02.000');
  assert.equal(json.laps[2].complete, false);
  // per-lap channels carry through with the v1 mappings
  assert.deepEqual(json.laps[0].channels.speed, [144, 151]);
  assert.deepEqual(json.laps[0].channels.tyreTemp.LF, [80, 82]);
  assert.deepEqual(json.laps[0].channels.fuel, [60, 58]);
  assert.equal(laps.length, 3);
  assert.equal(suggestedName, 'ferrari-296-gt3-spa-francorchamps-3laps.json');
  assert.deepEqual(json.meta.sectorsPct, [0, 0.4, 0.75]);   // from SplitTimeInfo
});
