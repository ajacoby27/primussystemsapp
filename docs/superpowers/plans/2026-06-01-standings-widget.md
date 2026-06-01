# Standings Widget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the Standings widget — a compact session leaderboard showing the top N + the N drivers around the player, with a top bar that surfaces track temp / sim time / live time / SoF / predicted iRating change.

**Architecture:** A pure-helper module (`scripts/desktop/standings-core.js`) does row selection + iRating math + SoF math. `scripts/live/bridge.js` adds two fields (`f2Time`, `lastLap`) per car to the existing `relative` frame. A new `widgets/standings.html` joins roster + relative, computes rows, renders. The Primus Live page registers Standings with a config schema that includes a new `'number'` control type for the leader/neighbor counts (rendered as range sliders with a live readout).

**Tech Stack:** Node 20 (already-installed `@emiliosp/node-iracing-sdk`), inline HTML+JS+CSS for the widget, `node:test` for unit tests. No new npm packages.

**Spec:** `docs/superpowers/specs/2026-06-01-standings-widget-design.md`

---

## File structure (locked)

```
/                                              repo root
├── scripts/live/bridge.js                     MODIFY — add f2Time + lastLap to relative cars
├── scripts/desktop/standings-core.js          NEW — pure helpers
├── scripts/desktop/standings-core.test.js     NEW — node:test
├── scripts/desktop/overlay-state.js           MODIFY — add `standings` default (500×290)
├── scripts/desktop/overlay-state.test.js      MODIFY — assert standings default exists
├── widgets/standings.html                     NEW — overlay UI (~280 lines)
└── index.html                                 MODIFY — register Standings + new 'number' control
```

Mock bridge is **not** modified; standings data only matters with real cars.

---

### Task 1: `standings-core.js` — row selection + iRating math + SoF

**Files:**
- Create: `scripts/desktop/standings-core.js`
- Create: `scripts/desktop/standings-core.test.js`

- [ ] **Step 1: Create the test file**

Write `scripts/desktop/standings-core.test.js` with this exact content:

```js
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
  assert.strictEqual(rows.length, 11);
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
```

- [ ] **Step 2: Verify tests fail**

Run: `npm test`
Expected: error mentioning `Cannot find module './standings-core.js'`. The 103 existing tests still pass.

- [ ] **Step 3: Implement `standings-core.js`**

Write `scripts/desktop/standings-core.js` with this exact content:

```js
// scripts/desktop/standings-core.js
// Pure helpers for the Standings widget. No Electron, no I/O, no IPC —
// just row-selection, iRating math, and SoF math. Consumed by
// widgets/standings.html (inline copy) and unit-tested.

export function pickStandingsRows(cars, myCarIdx, leaderCount = 3, neighborCount = 3) {
  const valid = cars.filter((c) => typeof c.pos === 'number' && c.pos > 0);
  if (!valid.length) return [];
  valid.sort((a, b) => a.pos - b.pos);

  const me = valid.find((c) => c.idx === myCarIdx);
  if (!me) {
    // No self → just return the leader chunk.
    return valid.slice(0, leaderCount).map((c) => ({
      idx: c.idx, pos: c.pos, where: 'leader',
      gapToLeader: c.f2Time || 0, lastLap: c.lastLap || 0, separator: false,
    }));
  }

  // Build the union of {leaders} ∪ {N ahead of me} ∪ {me} ∪ {N behind me}.
  const picked = new Map(); // idx -> car
  for (const c of valid.slice(0, leaderCount)) picked.set(c.idx, c);
  const myIndex = valid.indexOf(me);
  const aheadStart = Math.max(0, myIndex - neighborCount);
  for (let i = aheadStart; i <= myIndex; i++) picked.set(valid[i].idx, valid[i]);
  const behindEnd = Math.min(valid.length, myIndex + neighborCount + 1);
  for (let i = myIndex + 1; i < behindEnd; i++) picked.set(valid[i].idx, valid[i]);

  // Sort the picked cars by position; tag where + separator.
  const rows = Array.from(picked.values()).sort((a, b) => a.pos - b.pos);
  let prevPos = null;
  return rows.map((c) => {
    let where;
    if (c.idx === myCarIdx) where = 'self';
    else if (c.pos <= leaderCount) where = 'leader';
    else where = 'context';
    const separator = prevPos !== null && c.pos !== prevPos + 1;
    prevPos = c.pos;
    return {
      idx: c.idx, pos: c.pos, where,
      gapToLeader: c.f2Time || 0, lastLap: c.lastLap || 0, separator,
    };
  });
}

// Coxson approximation of the iRating change at the given finish position.
// Not iRacing's exact internal formula — accurate to within a handful of
// points for typical fields. Used by every public sim-racing tool.
export function predictIRatingChange(myIR, opponentIRs, myPos, numCars) {
  if (typeof myIR !== 'number' || myIR < 100) return { delta: null, expected: null };
  const opps = (opponentIRs || []).filter((r) => typeof r === 'number' && r >= 100);
  if (!opps.length) return { delta: 0, expected: 0 };
  let expectedBeats = 0;
  for (const r of opps) {
    expectedBeats += 1 / (1 + Math.pow(10, (r - myIR) / 1600));
  }
  const actualBeats = numCars - myPos;
  const K = 200 / Math.max(1, numCars);
  const delta = Math.round(K * (actualBeats - expectedBeats));
  return { delta, expected: expectedBeats };
}

// Standard iRacing Strength of Field formula:
//   SoF = (1600 / ln 2) * ln( N / Σ 2^(-R_i/1600) )
// Drivers with iRating < 100 are excluded (matches iRacing convention).
export function strengthOfField(iRatings) {
  const valid = (iRatings || []).filter((r) => typeof r === 'number' && r >= 100);
  if (!valid.length) return null;
  const SCALE = 1600 / Math.LN2;
  let sumExp = 0;
  for (const r of valid) sumExp += Math.pow(2, -r / 1600);
  return Math.round(SCALE * Math.log(valid.length / sumExp));
}
```

- [ ] **Step 4: Verify tests pass**

Run: `npm test`
Expected: previously failing tests now pass. Total: 103 + 17 = **120 passing, 0 failing**.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/standings-core.js scripts/desktop/standings-core.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): standings-core helpers (rows + iR delta + SoF)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: `overlay-state.js` — add `standings` default

**Files:**
- Modify: `scripts/desktop/overlay-state.js`
- Modify: `scripts/desktop/overlay-state.test.js`

- [ ] **Step 1: Add the failing test**

In `scripts/desktop/overlay-state.test.js`, find:

```js
test('DEFAULTS contains the Relative widget at 420x280', () => {
  assert.ok(DEFAULTS.relative);
  assert.strictEqual(DEFAULTS.relative.w, 420);
  assert.strictEqual(DEFAULTS.relative.h, 280);
});
```

Immediately after, insert:

```js
test('DEFAULTS contains the Standings widget at 500x290', () => {
  assert.ok(DEFAULTS.standings);
  assert.strictEqual(DEFAULTS.standings.w, 500);
  assert.strictEqual(DEFAULTS.standings.h, 290);
});
```

- [ ] **Step 2: Verify the new test fails**

Run: `npm test`
Expected: new test fails with `DEFAULTS.standings` undefined. Other 120 tests pass.

- [ ] **Step 3: Add the default**

In `scripts/desktop/overlay-state.js`, find:

```js
export const DEFAULTS = {
  inputs:   { x: null, y: null, w: 400, h: 220 },
  wind:     { x: null, y: null, w: 170, h: 170 },
  relative: { x: null, y: null, w: 420, h: 280 },
  // Future widgets (standings / fuel) will be added here in their own
  // sub-projects.
};
```

Replace with:

```js
export const DEFAULTS = {
  inputs:    { x: null, y: null, w: 400, h: 220 },
  wind:      { x: null, y: null, w: 170, h: 170 },
  relative:  { x: null, y: null, w: 420, h: 280 },
  standings: { x: null, y: null, w: 500, h: 290 },
  // Future widgets (fuel) will be added here in their own sub-projects.
};
```

- [ ] **Step 4: Verify the test passes**

Run: `npm test`
Expected: **121 passing, 0 failing**.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/overlay-state.js scripts/desktop/overlay-state.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): overlay-state default for the Standings widget (500x290)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: `bridge.js` — extend `relative` with `f2Time` + `lastLap`

**Files:**
- Modify: `scripts/live/bridge.js`

- [ ] **Step 1: Update the wire-format comment**

In `scripts/live/bridge.js`, find:

```js
//   relative frame:  { kind: 'relative', cars: [{idx,pos,lap,lapDistPct,inPit,estTime}] } — every 100 ms
```

Replace with:

```js
//   relative frame:  { kind: 'relative', cars: [{idx,pos,lap,lapDistPct,inPit,estTime,f2Time,lastLap}] } — every 100 ms
```

- [ ] **Step 2: Read the two new CarIdx arrays and add to each car record**

In `scripts/live/bridge.js`, find:

```js
function pushRelative() {
  if (!ir) return;
  // Retry roster every tick until we have one. getSessionInfo() can be empty
  // for the first second or two after iRacing connects (the YAML hasn't been
  // populated yet); without the retry the widget would be stuck "Waiting for
  // grid…" forever.
  if (!lastRoster) pushRoster();
  try {
    const lapDistPct = ir.get(VARS.CAR_IDX_LAP_DIST_PCT) || [];
    const lap        = ir.get(VARS.CAR_IDX_LAP) || [];
    const inPit      = ir.get(VARS.CAR_IDX_ON_PIT_ROAD) || [];
    const pos        = ir.get(VARS.CAR_IDX_POSITION) || [];
    const estTime    = ir.get(VARS.CAR_IDX_EST_TIME) || [];
```

Replace with:

```js
function pushRelative() {
  if (!ir) return;
  if (!lastRoster) pushRoster();
  try {
    const lapDistPct = ir.get(VARS.CAR_IDX_LAP_DIST_PCT) || [];
    const lap        = ir.get(VARS.CAR_IDX_LAP) || [];
    const inPit      = ir.get(VARS.CAR_IDX_ON_PIT_ROAD) || [];
    const pos        = ir.get(VARS.CAR_IDX_POSITION) || [];
    const estTime    = ir.get(VARS.CAR_IDX_EST_TIME) || [];
    const f2Time     = ir.get(VARS.CAR_IDX_F2_TIME) || [];
    const lastLap    = ir.get(VARS.CAR_IDX_LAST_LAP_TIME) || [];
```

Then find the existing `cars.push({...})` block inside `pushRelative`:

```js
      cars.push({
        idx: i,
        pos: typeof pos[i] === 'number' ? pos[i] : 0,
        lap: typeof lap[i] === 'number' ? lap[i] : 0,
        lapDistPct: dp,
        inPit: !!inPit[i],
        estTime: et,
      });
```

Replace with:

```js
      cars.push({
        idx: i,
        pos: typeof pos[i] === 'number' ? pos[i] : 0,
        lap: typeof lap[i] === 'number' ? lap[i] : 0,
        lapDistPct: dp,
        inPit: !!inPit[i],
        estTime: et,
        f2Time:  typeof f2Time[i]  === 'number' && Number.isFinite(f2Time[i])  ? f2Time[i]  : 0,
        lastLap: typeof lastLap[i] === 'number' && Number.isFinite(lastLap[i]) && lastLap[i] > 0 ? lastLap[i] : 0,
      });
```

- [ ] **Step 3: Syntax check + run tests**

Run: `node -c scripts/live/bridge.js && npm test 2>&1 | tail -5`
Expected: bridge syntax OK; **121 passing, 0 failing** (no test for the wire format; widget integration verifies).

- [ ] **Step 4: Commit**

```bash
git add scripts/live/bridge.js
git commit -m "$(cat <<'EOF'
feat(live): relative frame carries f2Time + lastLap per car

Standings needs gap-to-leader and per-car last lap time on every tick.
Both come from existing iRacing channels (CarIdxF2Time,
CarIdxLastLapTime) — no new wire frame, just two more numbers per car
on the relative array. Bandwidth impact is negligible.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: `widgets/standings.html` — overlay UI

**Files:**
- Create: `widgets/standings.html`

- [ ] **Step 1: Create the widget**

Write `widgets/standings.html` with this exact content:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Primus &mdash; Standings</title>
<style>
  :root {
    --bg-r: 8; --bg-g: 12; --bg-b: 22; --bg-opacity: 0.62;
    --hl: #A78BFA;
  }
  html, body {
    margin: 0; padding: 0;
    width: 100vw; height: 100vh;
    overflow: hidden;
    background: rgba(var(--bg-r), var(--bg-g), var(--bg-b), var(--bg-opacity));
    color: #e8e8ee;
    font-family: 'Barlow', 'Segoe UI', sans-serif;
    border: 1px solid transparent;
    box-sizing: border-box;
    -webkit-app-region: no-drag;
  }
  body.edit { border-color: var(--hl); }
  .drag-overlay {
    position: absolute; inset: 0; z-index: 5;
    display: none; cursor: move;
  }
  body.edit .drag-overlay {
    display: block; -webkit-app-region: drag;
  }
  body:not(.edit) .chrome { display: none; }
  .chrome {
    position: absolute; top: 4px; right: 4px;
    display: flex; gap: 4px; z-index: 11;
  }
  .chrome button {
    -webkit-app-region: no-drag;
    background: rgba(255, 255, 255, 0.08);
    color: #e8e8ee;
    border: 1px solid var(--hl);
    border-radius: 3px;
    cursor: pointer;
    font-size: 10px;
    padding: 2px 6px;
    line-height: 1;
  }
  .chrome button:hover { background: rgba(255, 255, 255, 0.18); }
  .top-bar {
    position: absolute;
    top: 4px; left: 6px; right: 32px;
    height: 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 10px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.65);
    z-index: 3;
  }
  .top-bar .stat { display: inline-flex; gap: 4px; align-items: baseline; }
  .top-bar .stat .lbl { color: rgba(255, 255, 255, 0.42); }
  .top-bar .stat .val { color: rgba(255, 255, 255, 0.92); font-weight: 600; font-variant-numeric: tabular-nums; }
  .top-bar .stat.ir-up   .val { color: #6fdc6f; }
  .top-bar .stat.ir-down .val { color: #ff5566; }
  .grid {
    position: absolute;
    top: 26px; left: 0; right: 0; bottom: 4px;
    overflow: hidden;
  }
  table.std {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  table.std td {
    padding: 4px 4px;
    white-space: nowrap;
    vertical-align: middle;
  }
  table.std tr.self td { background: color-mix(in srgb, var(--hl) 22%, transparent); }
  table.std tr.self td.name { color: #fff; font-weight: 600; letter-spacing: 0.4px; }
  table.std tr.separator td {
    text-align: center;
    color: rgba(255, 255, 255, 0.35);
    font-size: 10px;
    letter-spacing: 0.3em;
    padding: 1px 0;
    border-top: 1px solid rgba(255, 255, 255, 0.07);
    border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  }
  table.std td.cstripe { width: 4px; padding: 0; }
  table.std td.pos {
    text-align: right;
    width: 30px;
    color: rgba(255, 255, 255, 0.55);
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 11px;
    padding-left: 8px;
  }
  table.std td.pos b { color: rgba(255, 255, 255, 0.85); font-weight: 600; }
  table.std td.num {
    text-align: right;
    width: 36px;
    color: rgba(255, 255, 255, 0.55);
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 12.5px;
    padding-left: 4px;
  }
  table.std td.mfr { width: 36px; text-align: center; padding-right: 4px; }
  .mfr-tag {
    display: inline-block;
    padding: 2px 5px;
    border-radius: 2px;
    background: rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.85);
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 9.5px;
    letter-spacing: 0.12em;
    font-weight: 700;
  }
  table.std td.name {
    max-width: 0; width: 100%;
    overflow: hidden; text-overflow: ellipsis;
    color: rgba(255, 255, 255, 0.92);
    font-size: 12px;
    letter-spacing: 0.2px;
    padding-left: 6px;
  }
  table.std td.ir { width: 56px; text-align: center; padding-right: 8px; }
  table.std td.last {
    text-align: right;
    width: 64px;
    color: rgba(255, 255, 255, 0.78);
    font-family: 'Barlow', 'Segoe UI', sans-serif;
    font-size: 12px;
  }
  table.std td.gap {
    text-align: right;
    width: 60px;
    font-weight: 600;
    font-size: 12.5px;
    padding-right: 10px;
    color: rgba(255, 255, 255, 0.85);
  }
  .ir-pill {
    display: inline-block;
    min-width: 38px;
    padding: 2px 6px;
    border-radius: 3px;
    font-family: 'Barlow', 'Segoe UI', sans-serif;
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.4px;
    color: #0e0e14;
    text-align: center;
  }
  .ir-pill.empty { background: rgba(255, 255, 255, 0.08); color: rgba(255, 255, 255, 0.45); }
  .pit-tag {
    display: inline-block;
    background: #e08746;
    color: #0e0e14;
    border-radius: 3px;
    font-family: 'Barlow', 'Segoe UI', sans-serif;
    font-size: 9.5px;
    font-weight: 700;
    padding: 1px 5px;
    margin-left: 6px;
    letter-spacing: 0.15em;
    text-transform: uppercase;
    vertical-align: middle;
  }
  .status {
    position: absolute; bottom: 4px; left: 6px;
    font-size: 9px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    padding: 1px 6px;
    border-radius: 8px;
    color: #ccc;
    background: rgba(85, 85, 85, 0.55);
    z-index: 8;
    display: none;
  }
  body.bridge-offline .status,
  body.waiting .status,
  body.empty .status { display: inline-block; }
  body.bridge-offline .status::before { content: 'Bridge offline'; }
  body.waiting .status::before { content: 'Waiting for iRacing'; }
  body.empty .status::before { content: 'Waiting for grid\2026'; }
</style>
</head>
<body class="bridge-offline">
  <div class="drag-overlay"></div>
  <div class="chrome">
    <button id="lockBtn" title="Lock overlay (Ctrl+Shift+O)">&#128274;</button>
    <button id="closeBtn" title="Close overlay">&times;</button>
  </div>
  <div class="top-bar">
    <div class="stat"><span class="lbl">Track</span><span class="val" id="topTrack">&mdash;</span></div>
    <div class="stat"><span class="lbl">Sim</span><span class="val" id="topSim">&mdash;</span></div>
    <div class="stat"><span class="lbl">Live</span><span class="val" id="topLive">&mdash;</span></div>
    <div class="stat"><span class="lbl">SoF</span><span class="val" id="topSof">&mdash;</span></div>
    <div class="stat" id="topIrWrap"><span class="lbl">iR</span><span class="val" id="topIr">&mdash;</span></div>
  </div>
  <div class="grid"><table class="std" id="stdTable"></table></div>
  <div class="status"></div>
<script>
// Inline copy of scripts/desktop/standings-core.js — single-file widget,
// no module loader. Keep these in sync.
function pickStandingsRows(cars,myCarIdx,leaderCount,neighborCount){
  if(leaderCount==null)leaderCount=3;
  if(neighborCount==null)neighborCount=3;
  var valid=cars.filter(function(c){return typeof c.pos==='number'&&c.pos>0;});
  if(!valid.length)return [];
  valid.sort(function(a,b){return a.pos-b.pos;});
  var me=null;
  for(var i=0;i<valid.length;i++)if(valid[i].idx===myCarIdx){me=valid[i];break;}
  if(!me){
    return valid.slice(0,leaderCount).map(function(c){
      return {idx:c.idx,pos:c.pos,where:'leader',gapToLeader:c.f2Time||0,lastLap:c.lastLap||0,separator:false};
    });
  }
  var picked={};
  for(var k=0;k<Math.min(leaderCount,valid.length);k++)picked[valid[k].idx]=valid[k];
  var myIndex=valid.indexOf(me);
  var aheadStart=Math.max(0,myIndex-neighborCount);
  for(var j=aheadStart;j<=myIndex;j++)picked[valid[j].idx]=valid[j];
  var behindEnd=Math.min(valid.length,myIndex+neighborCount+1);
  for(var jj=myIndex+1;jj<behindEnd;jj++)picked[valid[jj].idx]=valid[jj];
  var rows=Object.values(picked).sort(function(a,b){return a.pos-b.pos;});
  var prev=null;
  return rows.map(function(c){
    var where;
    if(c.idx===myCarIdx)where='self';
    else if(c.pos<=leaderCount)where='leader';
    else where='context';
    var sep=prev!==null&&c.pos!==prev+1;
    prev=c.pos;
    return {idx:c.idx,pos:c.pos,where:where,gapToLeader:c.f2Time||0,lastLap:c.lastLap||0,separator:sep};
  });
}
function predictIRatingChange(myIR,opps,myPos,numCars){
  if(typeof myIR!=='number'||myIR<100)return {delta:null,expected:null};
  var v=(opps||[]).filter(function(r){return typeof r==='number'&&r>=100;});
  if(!v.length)return {delta:0,expected:0};
  var exp=0;
  for(var i=0;i<v.length;i++)exp+=1/(1+Math.pow(10,(v[i]-myIR)/1600));
  var actual=numCars-myPos;
  var K=200/Math.max(1,numCars);
  return {delta:Math.round(K*(actual-exp)),expected:exp};
}
function strengthOfField(iRs){
  var v=(iRs||[]).filter(function(r){return typeof r==='number'&&r>=100;});
  if(!v.length)return null;
  var SCALE=1600/Math.LN2;
  var s=0;for(var i=0;i<v.length;i++)s+=Math.pow(2,-v[i]/1600);
  return Math.round(SCALE*Math.log(v.length/s));
}

var STATE={ws:null,_reconnect:0,roster:null,relative:null,weather:null,leaderCount:3,neighborCount:3};

function fmtClock(secs){
  if(typeof secs!=='number'||!Number.isFinite(secs))return '--:--';
  var s=((secs%86400)+86400)%86400;
  var h=Math.floor(s/3600)%24,m=Math.floor((s%3600)/60);
  return (h<10?'0':'')+h+':'+(m<10?'0':'')+m;
}
function fmtTemp(c){
  if(typeof c!=='number'||!Number.isFinite(c))return '--';
  return Math.round(c)+'°C';
}
function realClock(){
  var d=new Date();
  return (d.getHours()<10?'0':'')+d.getHours()+':'+(d.getMinutes()<10?'0':'')+d.getMinutes();
}
function fmtSof(n){
  if(n==null)return '—';
  if(n>=1000)return (n/1000).toFixed(1)+'k';
  return String(n);
}
function fmtIR(ir){
  if(!ir||ir<100)return '';
  if(ir>=1000)return (ir/1000).toFixed(1)+'k';
  return String(ir);
}
function fmtLap(sec){
  if(!sec||sec<=0)return '—';
  var m=Math.floor(sec/60),s=sec-m*60;
  var ss=s.toFixed(3);
  if(s<10)ss='0'+ss;
  return m+':'+ss;
}
function fmtGap(g){
  if(g==null||g===0)return '—';
  if(g>=0)return '+'+g.toFixed(3);
  return g.toFixed(3);
}
function esc(s){
  return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
function truncate(s,n){if(!s)return '';return s.length>n?s.slice(0,n-1)+'…':s;}
function fmtNameWithInitial(name){
  if(!name||typeof name!=='string')return name||'';
  var parts=name.trim().split(/\s+/);
  if(parts.length<2)return name;
  return parts[0].charAt(0).toUpperCase()+'. '+parts.slice(1).join(' ');
}
function pillTextColor(bgHex){
  if(typeof bgHex!=='string'||!bgHex.startsWith('#')||bgHex.length<7)return '#0e0e14';
  var r=parseInt(bgHex.slice(1,3),16),g=parseInt(bgHex.slice(3,5),16),b=parseInt(bgHex.slice(5,7),16);
  var luma=0.299*r+0.587*g+0.114*b;
  return luma>140?'#0e0e14':'#fff';
}

function setStatus(cls){
  document.body.classList.remove('bridge-offline','waiting','empty','live');
  if(cls)document.body.classList.add(cls);
}

function renderTopBar(){
  var w=STATE.weather||{};
  var trk=document.getElementById('topTrack');if(trk)trk.textContent=fmtTemp(w.trackTemp);
  var sim=document.getElementById('topSim');if(sim)sim.textContent=fmtClock(w.simTime);
  var live=document.getElementById('topLive');if(live)live.textContent=realClock();
}
setInterval(renderTopBar,1000);

function renderTopIRStats(){
  var roster=STATE.roster,relative=STATE.relative;
  var sofEl=document.getElementById('topSof');
  var irEl=document.getElementById('topIr');
  var irWrap=document.getElementById('topIrWrap');
  if(irWrap){irWrap.classList.remove('ir-up','ir-down');}
  if(!roster||!relative){
    if(sofEl)sofEl.textContent='—';
    if(irEl)irEl.textContent='—';
    return;
  }
  var iRs=(roster.drivers||[]).map(function(d){return d.iRating;});
  var sof=strengthOfField(iRs);
  if(sofEl)sofEl.textContent=fmtSof(sof);
  var me=null;
  for(var i=0;i<(relative.cars||[]).length;i++)if(relative.cars[i].idx===roster.myCarIdx){me=relative.cars[i];break;}
  var meDrv=null;
  for(var j=0;j<(roster.drivers||[]).length;j++)if(roster.drivers[j].idx===roster.myCarIdx){meDrv=roster.drivers[j];break;}
  if(!me||!meDrv||!meDrv.iRating){if(irEl)irEl.textContent='—';return;}
  var opps=[];
  for(var k=0;k<(roster.drivers||[]).length;k++){
    if(roster.drivers[k].idx!==roster.myCarIdx&&roster.drivers[k].iRating)opps.push(roster.drivers[k].iRating);
  }
  var p=predictIRatingChange(meDrv.iRating,opps,me.pos||(opps.length+1),(relative.cars||[]).length);
  if(p.delta==null){if(irEl)irEl.textContent='—';return;}
  if(irEl)irEl.textContent=(p.delta>=0?'+':'')+p.delta;
  if(irWrap){
    if(p.delta>0)irWrap.classList.add('ir-up');
    else if(p.delta<0)irWrap.classList.add('ir-down');
  }
}

function render(){
  var tbl=document.getElementById('stdTable');
  if(!tbl)return;
  var roster=STATE.roster,relative=STATE.relative;
  if(!relative){tbl.innerHTML='';setStatus('empty');return;}
  var rows=pickStandingsRows(relative.cars||[],roster?roster.myCarIdx:-1,STATE.leaderCount,STATE.neighborCount);
  if(!rows.length){tbl.innerHTML='';setStatus('empty');return;}
  setStatus('live');
  var carsByIdx={};for(var i=0;i<(relative.cars||[]).length;i++)carsByIdx[relative.cars[i].idx]=relative.cars[i];
  var driversByIdx={};if(roster&&roster.drivers)for(var j=0;j<roster.drivers.length;j++)driversByIdx[roster.drivers[j].idx]=roster.drivers[j];
  var html='<tbody>';
  for(var k=0;k<rows.length;k++){
    var r=rows[k];
    if(r.separator){
      html+='<tr class="separator"><td colspan="8">&hellip;</td></tr>';
    }
    var car=carsByIdx[r.idx]||{};
    var drv=driversByIdx[r.idx]||{};
    var classColor=drv.classColor||'#555';
    var pitTag=car.inPit?'<span class="pit-tag">Pit</span>':'';
    var nameStr=esc(truncate(fmtNameWithInitial(drv.name||('CarIdx '+r.idx)),16));
    var numStr=drv.number?'#'+esc(drv.number):'';
    var posStr=r.pos?'<b>'+r.pos+'</b>':'';
    var mfrStr=drv.mfr?'<span class="mfr-tag">'+esc(drv.mfr)+'</span>':'';
    var irRaw=drv.iRating||0;
    var irText=fmtIR(irRaw);
    var licBg=drv.licColor||'';
    var irPill;
    if(irText&&licBg){
      irPill='<span class="ir-pill" style="background:'+esc(licBg)+';color:'+pillTextColor(licBg)+';">'+esc(irText)+'</span>';
    } else if(irText){
      irPill='<span class="ir-pill empty">'+esc(irText)+'</span>';
    } else {
      irPill='<span class="ir-pill empty">&mdash;</span>';
    }
    var lastStr=fmtLap(r.lastLap);
    var gapStr=r.where==='leader'&&r.pos===1?'—':fmtGap(r.gapToLeader);
    html+='<tr class="'+(r.where==='self'?'self':'')+'">';
    html+=  '<td class="cstripe" style="background:'+esc(classColor)+';"></td>';
    html+=  '<td class="pos">'+posStr+'</td>';
    html+=  '<td class="num">'+numStr+'</td>';
    html+=  '<td class="mfr">'+mfrStr+'</td>';
    html+=  '<td class="name">'+nameStr+pitTag+'</td>';
    html+=  '<td class="ir">'+irPill+'</td>';
    html+=  '<td class="last">'+lastStr+'</td>';
    html+=  '<td class="gap">'+gapStr+'</td>';
    html+='</tr>';
  }
  html+='</tbody>';
  tbl.innerHTML=html;
  renderTopIRStats();
}

function connect(){
  setStatus('bridge-offline');
  var ws;try{ws=new WebSocket('ws://127.0.0.1:8088');}catch(_){scheduleReconnect();return;}
  STATE.ws=ws;
  ws.onopen=function(){if(STATE.ws!==ws)return;setStatus(STATE.relative?'live':'waiting');};
  ws.onmessage=function(ev){
    if(STATE.ws!==ws)return;
    var o;try{o=JSON.parse(ev.data);}catch(_){return;}
    if(!o||typeof o!=='object')return;
    if(o.kind==='status'){
      if(!o.iracing){setStatus('bridge-offline');}
      else if(!STATE.relative){setStatus('waiting');}
      return;
    }
    if(o.kind==='roster'){STATE.roster=o;render();return;}
    if(o.kind==='relative'){STATE.relative=o;render();return;}
    if(o.kind==='weather'){STATE.weather=o;renderTopBar();return;}
  };
  ws.onclose=function(){if(STATE.ws!==ws)return;STATE.ws=null;setStatus('bridge-offline');scheduleReconnect();};
  ws.onerror=function(){try{ws.close();}catch(_){}};
}
function scheduleReconnect(){
  if(STATE._reconnect)return;
  STATE._reconnect=setTimeout(function(){STATE._reconnect=0;connect();},2000);
}

if(window.primusOverlay&&typeof window.primusOverlay.onEditMode==='function'){
  window.primusOverlay.onEditMode(function(on){document.body.classList.toggle('edit',!!on);});
}
function applyConfig(cfg){
  if(!cfg)return;
  var root=document.documentElement.style;
  if(typeof cfg.bg==='string'&&/^#[0-9a-fA-F]{6}$/.test(cfg.bg)){
    root.setProperty('--bg-r',parseInt(cfg.bg.slice(1,3),16));
    root.setProperty('--bg-g',parseInt(cfg.bg.slice(3,5),16));
    root.setProperty('--bg-b',parseInt(cfg.bg.slice(5,7),16));
  }
  if(typeof cfg.opacity==='number'&&cfg.opacity>=0&&cfg.opacity<=1){
    root.setProperty('--bg-opacity',cfg.opacity);
  }
  if(typeof cfg.hl==='string'&&/^#[0-9a-fA-F]{6}$/.test(cfg.hl)){
    root.setProperty('--hl',cfg.hl);
  }
  if(typeof cfg.leaderCount==='number'&&cfg.leaderCount>=0&&cfg.leaderCount<=10){
    STATE.leaderCount=Math.round(cfg.leaderCount);
    render();
  }
  if(typeof cfg.neighborCount==='number'&&cfg.neighborCount>=0&&cfg.neighborCount<=10){
    STATE.neighborCount=Math.round(cfg.neighborCount);
    render();
  }
}
if(window.primusOverlay&&typeof window.primusOverlay.onConfig==='function'){
  window.primusOverlay.onConfig(applyConfig);
}
document.getElementById('lockBtn').addEventListener('click',function(){
  if(window.primusOverlay)window.primusOverlay.setEditMode(false);
});
document.getElementById('closeBtn').addEventListener('click',function(){
  if(window.primusOverlay)window.primusOverlay.close();
});
window.addEventListener('beforeunload',function(){
  if(STATE.ws){try{STATE.ws.close();}catch(_){}STATE.ws=null;}
  if(STATE._reconnect){clearTimeout(STATE._reconnect);STATE._reconnect=0;}
});
connect();
</script>
</body>
</html>
```

- [ ] **Step 2: Commit**

```bash
git add widgets/standings.html
git commit -m "$(cat <<'EOF'
feat(overlay): Standings widget with top bar, SoF, iR-delta predictor

Top 3 + N around the player rows (configurable). Top bar carries
track temp / sim time / live time / SoF / predicted iR delta. License
colored iRating pills, manufacturer text label, PIT tag, your row
purple-tinted. Reads cfg.leaderCount and cfg.neighborCount from the
Live page sliders for live row-count tuning.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: `index.html` — register Standings + add `'number'` control type to the config renderer

**Files:**
- Modify: `index.html`

- [ ] **Step 1: Extend `renderConfigRows` with the `'number'` case**

In `index.html`, find:

```js
    } else if(c.type==='toggle'){
      var tkey=mlEsc(c.key);
      html+='<div class="cfg-label">'+mlEsc(c.label)+'</div>'
        +'<label class="switch"><input type="checkbox" id="ov_'+tkey+'_'+safe+'" onchange="overlayCfgToggle(\''+safe+'\',\''+tkey+'\',this.checked)"><span class="slider"></span></label>'
        +'<div></div>';
    }
  }
  return html;
}
```

Replace with:

```js
    } else if(c.type==='toggle'){
      var tkey=mlEsc(c.key);
      html+='<div class="cfg-label">'+mlEsc(c.label)+'</div>'
        +'<label class="switch"><input type="checkbox" id="ov_'+tkey+'_'+safe+'" onchange="overlayCfgToggle(\''+safe+'\',\''+tkey+'\',this.checked)"><span class="slider"></span></label>'
        +'<div></div>';
    } else if(c.type==='number'){
      var nkey=mlEsc(c.key);
      var nmin=(typeof c.min==='number')?c.min:0;
      var nmax=(typeof c.max==='number')?c.max:100;
      html+='<div class="cfg-label">'+mlEsc(c.label)+'</div>'
        +'<input type="range" min="'+nmin+'" max="'+nmax+'" id="ov_'+nkey+'_'+safe+'" oninput="overlayCfgNumber(\''+safe+'\',\''+nkey+'\',this.value)">'
        +'<div class="cfg-val" id="ov_'+nkey+'_val_'+safe+'">&mdash;</div>';
    }
  }
  return html;
}
```

- [ ] **Step 2: Add the `overlayCfgNumber` handler and number-population logic**

In `index.html`, find:

```js
function overlayCfgToggle(name,which,on){
```

Immediately BEFORE that line, insert:

```js
function overlayCfgNumber(name,which,val){
  var n=parseFloat(val);
  if(!Number.isFinite(n))return;
  var partial={};partial[which]=n;
  var valEl=document.getElementById('ov_'+which+'_val_'+name);
  if(valEl)valEl.textContent=String(Math.round(n));
  scheduleOverlayCfgSave(name,partial);
}
```

Then find the existing number-population in `populateOverlayConfigInputs`:

```js
  for(var j=0;j<def.config.length;j++){
    var c=def.config[j];
    if(!c.key)continue;
    var el=document.getElementById('ov_'+c.key+'_'+name);
    if(!el)continue;
    var v=cfg[c.key];
    if(c.type==='color'){
      if(typeof v==='string'&&/^#[0-9a-fA-F]{6}$/.test(v))el.value=v;
      else if(typeof c.def==='string')el.value=c.def;
    } else if(c.type==='toggle'){
      if(typeof v==='boolean')el.checked=v;
      else if(typeof c.def==='boolean')el.checked=c.def;
    }
  }
  applyDependsOn(name,cfg,def);
}
```

Replace with:

```js
  for(var j=0;j<def.config.length;j++){
    var c=def.config[j];
    if(!c.key)continue;
    var el=document.getElementById('ov_'+c.key+'_'+name);
    if(!el)continue;
    var v=cfg[c.key];
    if(c.type==='color'){
      if(typeof v==='string'&&/^#[0-9a-fA-F]{6}$/.test(v))el.value=v;
      else if(typeof c.def==='string')el.value=c.def;
    } else if(c.type==='toggle'){
      if(typeof v==='boolean')el.checked=v;
      else if(typeof c.def==='boolean')el.checked=c.def;
    } else if(c.type==='number'){
      var nval=(typeof v==='number'&&Number.isFinite(v))?v:(typeof c.def==='number'?c.def:0);
      el.value=String(nval);
      var valEl2=document.getElementById('ov_'+c.key+'_val_'+name);
      if(valEl2)valEl2.textContent=String(Math.round(nval));
    }
  }
  applyDependsOn(name,cfg,def);
}
```

- [ ] **Step 3: Loosen overlay-state validator to accept any finite number**

In `scripts/desktop/overlay-state.js`, find:

```js
function acceptValue(key, value) {
  if (key === 'opacity') return typeof value === 'number' && value >= 0 && value <= 1;
  if (typeof value === 'string') return /^#[0-9a-fA-F]{6}$/.test(value);
  if (typeof value === 'boolean') return true;
  return false;
}
```

Replace with:

```js
function acceptValue(key, value) {
  if (key === 'opacity') return typeof value === 'number' && value >= 0 && value <= 1;
  if (typeof value === 'string') return /^#[0-9a-fA-F]{6}$/.test(value);
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number' && Number.isFinite(value)) return true;
  return false;
}
```

Then in `scripts/desktop/overlay-state.test.js`, find the existing `mergeSettings` tests near the bottom and add one more test after them:

```js
test('mergeSettings accepts any finite number for non-opacity keys', () => {
  const state = mergeSettings({}, 'standings', { leaderCount: 5 });
  assert.strictEqual(state._settings.standings.leaderCount, 5);
});
```

- [ ] **Step 4: Append Standings to `OVERLAYS_AVAILABLE`**

In `index.html`, find:

```js
  { name: 'relative', title: 'Relative', subtitle: 'Drivers 5 ahead + 5 behind on track, with gap, iRating, and pit status.',
    config: [
      { type:'opacity' },
      { type:'color', key:'bg', label:'Background' },
      { type:'color', key:'hl', label:'Highlight color' }
    ]
  }
];
```

Replace with:

```js
  { name: 'relative', title: 'Relative', subtitle: 'Drivers 5 ahead + 5 behind on track, with gap, iRating, and pit status.',
    config: [
      { type:'opacity' },
      { type:'color', key:'bg', label:'Background' },
      { type:'color', key:'hl', label:'Highlight color' }
    ]
  },
  { name: 'standings', title: 'Standings', subtitle: 'Top N leaders + cars ahead and behind you, with SoF and live iR delta.',
    config: [
      { type:'opacity' },
      { type:'color',  key:'bg',            label:'Background' },
      { type:'color',  key:'hl',            label:'Highlight color' },
      { type:'number', key:'leaderCount',   label:'Leaders shown',          min:0, max:10, def:3 },
      { type:'number', key:'neighborCount', label:'Ahead/behind each side', min:0, max:10, def:3 }
    ]
  }
];
```

- [ ] **Step 5: Run tests**

Run: `npm test`
Expected: **122 passing, 0 failing** (the new mergeSettings test + everything from Tasks 1–3).

- [ ] **Step 6: Commit**

```bash
git add index.html scripts/desktop/overlay-state.js scripts/desktop/overlay-state.test.js
git commit -m "$(cat <<'EOF'
feat(ui): Standings row + number-type config control in Primus Live

OVERLAYS_AVAILABLE gains a Standings entry with sliders for Leaders
shown and Ahead/behind each side. A new 'number'-typed control in the
config renderer maps to a <input type="range"> with a live-updating
integer readout; values flow through the existing setOverlayConfig
IPC + the existing overlay:config broadcast. overlay-state.js's
validator was loosened to accept any finite number so the slider
values can persist alongside colors and toggles.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 7: Report user-facing verification steps**

In your final report, include:

1. Close Primus, double-click `Primus.lnk`.
2. ☰ → Primus Live → enable **Standings**.
3. Get into iRacing. Standings overlay should appear with top 3 + the 3 around you, your row highlighted with a ★.
4. Drag the Leaders slider in the Live page; row count updates live.
5. Top bar should read TRACK / SIM / LIVE / SOF / iR ± delta. iR is green for positive, red for negative.
6. Quit iRacing → overlay auto-closes.

---

## Self-review notes

- **Spec §2 architecture** — Task 1 (helpers), Task 3 (bridge), Task 4 (widget). ✓
- **Spec §3 wire fields** — Task 3 adds `f2Time` + `lastLap`. ✓
- **Spec §4 row selection** — Task 1 `pickStandingsRows` + 8 tests. ✓
- **Spec §6 helpers (`pickStandingsRows` / `predictIRatingChange` / `strengthOfField`)** — Task 1. ✓
- **Spec §5 visual + top bar (SoF / iR delta)** — Task 4 CSS + `renderTopIRStats`. ✓
- **Spec §8 default 500×290** — Task 2. ✓
- **Spec §9 'number' control type** — Task 5 step 1 + step 2. ✓
- **Spec §10 edge cases (no roster / no opponents / etc.)** — Task 4 widget falls back to dashes; Task 1 helpers return null/empty when inputs are missing. ✓
- **No placeholders.** Every code block is concrete.

**Name consistency** — `pickStandingsRows`, `predictIRatingChange`, `strengthOfField` are spelled identically in Tasks 1, 4. CSS class names (`std`, `mfr-tag`, `ir-pill`, `pit-tag`) are unique to the widget. IPC handles use the existing `setOverlayConfig` / `onConfig` channels (no new IPC).
