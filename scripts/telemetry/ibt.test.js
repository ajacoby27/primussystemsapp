// scripts/telemetry/ibt.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIbt } from './ibt.js';
import { makeFakeIbt, IBT_TYPE } from './fake-ibt.js';

test('parseIbt reads header, vars, and record count', () => {
  const buf = makeFakeIbt([
    { name: 'Lap', type: IBT_TYPE.int, values: [1, 1, 2] },
    { name: 'Speed', type: IBT_TYPE.float, unit: 'm/s', values: [50.0, 55.5, 60.25] },
  ], { tickRate: 60 });

  const ibt = parseIbt(buf);
  assert.equal(ibt.tickRate, 60);
  assert.equal(ibt.recordCount, 3);
  assert.ok(ibt.vars.Speed, 'Speed var present');
  assert.equal(ibt.vars.Speed.unit, 'm/s');
  assert.equal(ibt.vars.Lap.type, IBT_TYPE.int);
});

test('getVar returns the correct typed series', () => {
  const buf = makeFakeIbt([
    { name: 'Lap', type: IBT_TYPE.int, values: [1, 1, 2, 2] },
    { name: 'Speed', type: IBT_TYPE.float, values: [10, 20, 30, 40] },
    { name: 'SessionTime', type: IBT_TYPE.double, values: [0, 0.5, 1.0, 1.5] },
  ]);
  const ibt = parseIbt(buf);
  assert.deepEqual(ibt.getVar('Lap'), [1, 1, 2, 2]);
  // float has rounding error; compare approximately
  const sp = ibt.getVar('Speed');
  assert.equal(sp.length, 4);
  sp.forEach((v, i) => assert.ok(Math.abs(v - [10, 20, 30, 40][i]) < 1e-3));
  assert.deepEqual(ibt.getVar('SessionTime'), [0, 0.5, 1.0, 1.5]);
});

test('getVar returns null for a missing var', () => {
  const buf = makeFakeIbt([{ name: 'Lap', type: IBT_TYPE.int, values: [1] }]);
  const ibt = parseIbt(buf);
  assert.equal(ibt.getVar('Throttle'), null);
});

test('sessionYaml is recovered', () => {
  const yaml = 'WeekendInfo:\n TrackDisplayName: Spa\n';
  const buf = makeFakeIbt([{ name: 'Lap', type: IBT_TYPE.int, values: [1] }], { sessionYaml: yaml });
  const ibt = parseIbt(buf);
  assert.ok(ibt.sessionYaml.includes('TrackDisplayName: Spa'));
});

test('parseIbt rejects a non-ibt buffer', () => {
  const junk = Buffer.from('this is not a telemetry file, just some text padding padding');
  assert.throws(() => parseIbt(junk), /not a valid .ibt/i);
});
