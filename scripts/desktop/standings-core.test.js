import { test } from 'node:test';
import assert from 'node:assert';
import {
  pickStandingsRows,
  predictIRatingChange,
  strengthOfField,
} from './standings-core.js';

function mkCar(i, pos, opts = {}) {
  return { idx: i, pos, f2Time: opts.f2Time || 0, lastLap: opts.lastLap || 0 };
}

test('pickStandingsRows returns top 3 only when myCarIdx not in cars', () => {
  const cars = [];
  for (let i = 0; i < 10; i++) cars.push(mkCar(i, i + 1));
  const rows = pickStandingsRows(cars, 999, 3, 3);
  assert.strictEqual(rows.length, 3);
  assert.deepStrictEqual(rows.map((r) => r.pos), [1, 2, 3]);
  for (const r of rows) assert.strictEqual(r.where, 'leader');
});

test('pickStandingsRows mid-pack (P10 of 20) returns 10 rows with separator', () => {
  const cars = [];
  for (let i = 0; i < 20; i++) cars.push(mkCar(i, i + 1));
  const rows = pickStandingsRows(cars, 9, 3, 3); // P10 has idx 9
  assert.strictEqual(rows.length, 10);
  assert.deepStrictEqual(rows.map((r) => r.pos), [1, 2, 3, 7, 8, 9, 10, 11, 12, 13]);
  assert.strictEqual(rows.find((r) => r.pos === 7).separator, true, 'P7 should mark the gap from P3');
  assert.strictEqual(rows.find((r) => r.pos === 10).where, 'self');
  assert.strictEqual(rows.find((r) => r.pos === 1).where, 'leader');
});

test('pickStandingsRows P1: self wins over leader tag, no separator', () => {
  const cars = [];
  for (let i = 0; i < 10; i++) cars.push(mkCar(i, i + 1));
  const rows = pickStandingsRows(cars, 0, 3, 3); // P1
  assert.strictEqual(rows.find((r) => r.pos === 1).where, 'self');
  assert.ok(rows.every((r) => !r.separator));
});

test('pickStandingsRows P2: fully contiguous, leader covers P1', () => {
  const cars = [];
  for (let i = 0; i < 10; i++) cars.push(mkCar(i, i + 1));
  const rows = pickStandingsRows(cars, 1, 3, 3); // P2
  assert.deepStrictEqual(rows.map((r) => r.pos), [1, 2, 3, 4, 5]);
  assert.strictEqual(rows.find((r) => r.pos === 2).where, 'self');
  assert.ok(rows.every((r) => !r.separator));
});

test('pickStandingsRows last place in 12-car race has separator', () => {
  const cars = [];
  for (let i = 0; i < 12; i++) cars.push(mkCar(i, i + 1));
  const rows = pickStandingsRows(cars, 11, 3, 3); // P12 (last)
  assert.deepStrictEqual(rows.map((r) => r.pos), [1, 2, 3, 9, 10, 11, 12]);
  assert.strictEqual(rows.find((r) => r.pos === 9).separator, true);
  assert.strictEqual(rows.find((r) => r.pos === 12).where, 'self');
});

test('pickStandingsRows leaderCount=0 omits the leader chunk', () => {
  const cars = [];
  for (let i = 0; i < 20; i++) cars.push(mkCar(i, i + 1));
  const rows = pickStandingsRows(cars, 9, 0, 3); // P10
  assert.deepStrictEqual(rows.map((r) => r.pos), [7, 8, 9, 10, 11, 12, 13]);
  assert.ok(rows.every((r) => !r.separator));
});

test('pickStandingsRows leaderCount=5, neighborCount=5 gives 11 rows around mid-pack', () => {
  const cars = [];
  for (let i = 0; i < 30; i++) cars.push(mkCar(i, i + 1));
  const rows = pickStandingsRows(cars, 14, 5, 5); // P15
  assert.strictEqual(rows.length, 16); // leaders(5) + ahead(5) + self(1) + behind(5)
  assert.strictEqual(rows.find((r) => r.pos === 1).where, 'leader');
  assert.strictEqual(rows.find((r) => r.pos === 15).where, 'self');
});

test('pickStandingsRows excludes cars with pos: 0', () => {
  const cars = [mkCar(0, 1), mkCar(1, 2), mkCar(2, 0), mkCar(3, 3)];
  const rows = pickStandingsRows(cars, 0, 3, 3);
  assert.deepStrictEqual(rows.map((r) => r.idx), [0, 1, 3]);
});

test('predictIRatingChange: equal-iR field finishing mid-pack -> ~0 delta', () => {
  const opps = [2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000];
  const r = predictIRatingChange(2000, opps, 5, 10);
  assert.ok(Math.abs(r.delta) <= 2, 'expected delta near 0, got ' + r.delta);
});

test('predictIRatingChange: higher-iR driver winning gives positive but small delta', () => {
  const opps = [1500, 1500, 1500, 1500];
  const r = predictIRatingChange(2000, opps, 1, 5);
  assert.ok(r.delta >= 0, 'higher-iR winner should not lose iRating');
});

test('predictIRatingChange: higher-iR driver finishing last gives large negative delta', () => {
  const opps = [1500, 1500, 1500, 1500];
  const r = predictIRatingChange(2000, opps, 5, 5);
  assert.ok(r.delta < 0, 'higher-iR last should be negative');
});

test('predictIRatingChange: no opponents -> zero delta', () => {
  const r = predictIRatingChange(2000, [], 1, 1);
  assert.strictEqual(r.delta, 0);
});

test('predictIRatingChange: myIR < 100 -> null delta', () => {
  const r = predictIRatingChange(50, [1500, 1500], 1, 3);
  assert.strictEqual(r.delta, null);
});

test('strengthOfField: equal-iR field returns roughly that value', () => {
  const sof = strengthOfField([2000, 2000, 2000, 2000, 2000]);
  assert.ok(Math.abs(sof - 2000) < 5);
});

test('strengthOfField: mixed field biases toward stronger drivers', () => {
  const sof = strengthOfField([1000, 2000, 3000]);
  assert.ok(sof > 1500 && sof < 3000);
});

test('strengthOfField: empty array returns null', () => {
  assert.strictEqual(strengthOfField([]), null);
});

test('strengthOfField: all-invalid iRatings (<100) returns null', () => {
  assert.strictEqual(strengthOfField([0, 50, 80]), null);
});
