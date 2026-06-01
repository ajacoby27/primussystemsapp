# Fuel Widget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the Fuel widget — current fuel, average per-lap consumption this stint, laps remaining at current pace, refuel-to-finish, plus a memory-only "target" value the user enters in the Primus Live page.

**Architecture:** A pure-helper module (`scripts/desktop/fuel-core.js`) does the lap-delta accounting, per-lap averaging, and the laps-left / refuel-to-finish math. `scripts/live/bridge.js` adds a `pushFuel` interval that maintains stint state in module-scope vars and broadcasts a new `{kind:'fuel'}` frame every 500 ms. A new `widgets/fuel.html` renders the four big numbers + the target. Primus Live page registers Fuel with a `'number'`-typed `target` control (the number-control type already exists from sub-project #4.8).

**Tech Stack:** Node 20 (`@emiliosp/node-iracing-sdk` already installed), inline HTML+JS+CSS for the widget, `node:test` for unit tests. No new npm packages.

**Spec:** `docs/superpowers/specs/2026-06-01-fuel-widget-design.md`

**Pre-requisite:** Sub-project #4.8 (Standings) must be merged first because the `'number'`-typed config control and the loosened `acceptValue` validator land in that plan.

---

## File structure (locked)

```
/                                          repo root
├── scripts/live/bridge.js                 MODIFY — add pushFuel + 500 ms interval + stint state
├── scripts/desktop/fuel-core.js           NEW — pure helpers
├── scripts/desktop/fuel-core.test.js      NEW — node:test
├── scripts/desktop/overlay-state.js       MODIFY — add `fuel` default (260×220)
├── scripts/desktop/overlay-state.test.js  MODIFY — assert fuel default exists
├── widgets/fuel.html                      NEW — overlay UI (~200 lines)
└── index.html                             MODIFY — register Fuel in OVERLAYS_AVAILABLE
```

---

### Task 1: `fuel-core.js` — stint accounting + math

**Files:**
- Create: `scripts/desktop/fuel-core.js`
- Create: `scripts/desktop/fuel-core.test.js`

- [ ] **Step 1: Create the test file**

Write `scripts/desktop/fuel-core.test.js` with this exact content:

```js
import { test } from 'node:test';
import assert from 'node:assert';
import {
  pushLapDelta,
  averagePerLap,
  lapsLeftAtPace,
  refuelToFinish,
  formatFuel,
} from './fuel-core.js';

test('pushLapDelta appends positive delta when fuel was burned', () => {
  const s = { lapDeltas: [2.4] };
  const next = pushLapDelta(s, 30, 27.6);
  assert.deepStrictEqual(next.lapDeltas, [2.4, 2.4]);
});

test('pushLapDelta resets lapDeltas when delta is negative (refuel)', () => {
  const s = { lapDeltas: [2.4, 2.5] };
  const next = pushLapDelta(s, 10, 50);
  assert.deepStrictEqual(next.lapDeltas, []);
});

test('pushLapDelta ignores garbage delta > 50 L', () => {
  const s = { lapDeltas: [] };
  const next = pushLapDelta(s, 80, 0);
  assert.deepStrictEqual(next.lapDeltas, []);
});

test('pushLapDelta ignores zero delta (lap with no burn somehow)', () => {
  const s = { lapDeltas: [2.4] };
  const next = pushLapDelta(s, 30, 30);
  assert.deepStrictEqual(next.lapDeltas, [2.4]);
});

test('averagePerLap returns mean of lap deltas', () => {
  const avg = averagePerLap([2.4, 2.5, 2.3]);
  assert.ok(Math.abs(avg - 2.4) < 0.001);
});

test('averagePerLap returns null on empty array', () => {
  assert.strictEqual(averagePerLap([]), null);
});

test('lapsLeftAtPace divides current by avg', () => {
  assert.ok(Math.abs(lapsLeftAtPace(48, 2.4) - 20) < 0.001);
});

test('lapsLeftAtPace returns null when avg is 0 or null', () => {
  assert.strictEqual(lapsLeftAtPace(48, 0), null);
  assert.strictEqual(lapsLeftAtPace(48, null), null);
});

test('refuelToFinish returns positive when not enough fuel', () => {
  assert.ok(Math.abs(refuelToFinish(20, 2.4, 16) - 18.4) < 0.001);
});

test('refuelToFinish returns 0 when already enough fuel', () => {
  assert.strictEqual(refuelToFinish(48, 2.4, 16), 0);
});

test('refuelToFinish returns null when avg or laps missing', () => {
  assert.strictEqual(refuelToFinish(48, null, 16), null);
  assert.strictEqual(refuelToFinish(48, 2.4, null), null);
});

test('formatFuel metric -> litres with one decimal', () => {
  assert.strictEqual(formatFuel(39.5, 'metric'), '39.5 L');
});

test('formatFuel imperial -> US gallons with one decimal', () => {
  // 39.5 L × 0.264172 = ~10.4 gal
  assert.match(formatFuel(39.5, 'imperial'), /10\.4 gal/);
});

test('formatFuel returns dash for non-numeric', () => {
  assert.strictEqual(formatFuel(null, 'metric'), '—');
  assert.strictEqual(formatFuel(NaN, 'metric'), '—');
});
```

- [ ] **Step 2: Verify tests fail**

Run: `npm test`
Expected: error mentioning `Cannot find module './fuel-core.js'`. Existing tests still pass.

- [ ] **Step 3: Implement `fuel-core.js`**

Write `scripts/desktop/fuel-core.js` with this exact content:

```js
// scripts/desktop/fuel-core.js
// Pure helpers for the Fuel widget. No Electron, no I/O, no IPC — just
// stint accounting and arithmetic. Consumed by the bridge (which feeds
// real iRacing readings into pushLapDelta) and by the widget's display
// formatter.

const MAX_REASONABLE_BURN_PER_LAP = 50; // litres; anything beyond is bad data

export function pushLapDelta(state, prevFuel, currFuel) {
  const lapDeltas = Array.isArray(state && state.lapDeltas) ? state.lapDeltas.slice() : [];
  if (typeof prevFuel !== 'number' || typeof currFuel !== 'number'
      || !Number.isFinite(prevFuel) || !Number.isFinite(currFuel)) {
    return { lapDeltas };
  }
  const delta = prevFuel - currFuel;
  if (delta < 0) {
    // Refuel detected — reset the stint accumulator.
    return { lapDeltas: [] };
  }
  if (delta === 0) return { lapDeltas };
  if (delta > MAX_REASONABLE_BURN_PER_LAP) return { lapDeltas }; // garbage frame
  lapDeltas.push(delta);
  return { lapDeltas };
}

export function averagePerLap(lapDeltas) {
  if (!Array.isArray(lapDeltas) || lapDeltas.length === 0) return null;
  let sum = 0;
  for (const d of lapDeltas) sum += d;
  return sum / lapDeltas.length;
}

export function lapsLeftAtPace(currentFuel, avgPerLap) {
  if (typeof avgPerLap !== 'number' || !avgPerLap || avgPerLap <= 0) return null;
  if (typeof currentFuel !== 'number' || !Number.isFinite(currentFuel)) return null;
  return currentFuel / avgPerLap;
}

export function refuelToFinish(currentFuel, avgPerLap, lapsRemainInSession) {
  if (typeof avgPerLap !== 'number' || !avgPerLap || avgPerLap <= 0) return null;
  if (typeof lapsRemainInSession !== 'number' || !Number.isFinite(lapsRemainInSession)) return null;
  if (typeof currentFuel !== 'number' || !Number.isFinite(currentFuel)) return null;
  const need = lapsRemainInSession * avgPerLap;
  return Math.max(0, need - currentFuel);
}

const L_TO_GAL = 0.264172;
export function formatFuel(litres, units) {
  if (typeof litres !== 'number' || !Number.isFinite(litres)) return '—';
  if (units === 'imperial') return (litres * L_TO_GAL).toFixed(1) + ' gal';
  return litres.toFixed(1) + ' L';
}
```

- [ ] **Step 4: Verify tests pass**

Run: `npm test`
Expected: previously failing fuel-core tests now pass. Total tests rise by 14 (e.g., 122 → **136 passing, 0 failing** when shipped after #4.8).

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/fuel-core.js scripts/desktop/fuel-core.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): fuel-core stint accounting + lap-burn math

Pure helpers for the Fuel widget — pushLapDelta accumulates per-lap
burn (or resets on refuel), averagePerLap / lapsLeftAtPace /
refuelToFinish do the arithmetic, formatFuel renders litres or US
gallons depending on the global units preference. Consumed by both
the bridge (real iRacing values) and the widget (display formatter).

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: `overlay-state.js` — add `fuel` default

**Files:**
- Modify: `scripts/desktop/overlay-state.js`
- Modify: `scripts/desktop/overlay-state.test.js`

- [ ] **Step 1: Add the failing test**

In `scripts/desktop/overlay-state.test.js`, find:

```js
test('DEFAULTS contains the Standings widget at 500x290', () => {
  assert.ok(DEFAULTS.standings);
  assert.strictEqual(DEFAULTS.standings.w, 500);
  assert.strictEqual(DEFAULTS.standings.h, 290);
});
```

Immediately after, insert:

```js
test('DEFAULTS contains the Fuel widget at 260x220', () => {
  assert.ok(DEFAULTS.fuel);
  assert.strictEqual(DEFAULTS.fuel.w, 260);
  assert.strictEqual(DEFAULTS.fuel.h, 220);
});
```

- [ ] **Step 2: Verify the test fails**

Run: `npm test`
Expected: new test fails with `DEFAULTS.fuel` undefined.

- [ ] **Step 3: Add the default**

In `scripts/desktop/overlay-state.js`, find:

```js
export const DEFAULTS = {
  inputs:    { x: null, y: null, w: 400, h: 220 },
  wind:      { x: null, y: null, w: 170, h: 170 },
  relative:  { x: null, y: null, w: 420, h: 280 },
  standings: { x: null, y: null, w: 500, h: 290 },
  // Future widgets (fuel) will be added here in their own sub-projects.
};
```

Replace with:

```js
export const DEFAULTS = {
  inputs:    { x: null, y: null, w: 400, h: 220 },
  wind:      { x: null, y: null, w: 170, h: 170 },
  relative:  { x: null, y: null, w: 420, h: 280 },
  standings: { x: null, y: null, w: 500, h: 290 },
  fuel:      { x: null, y: null, w: 260, h: 220 },
};
```

- [ ] **Step 4: Verify the test passes**

Run: `npm test`
Expected: **all passing**.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/overlay-state.js scripts/desktop/overlay-state.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): overlay-state default for the Fuel widget (260x220)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: `bridge.js` — `pushFuel` interval + stint state

**Files:**
- Modify: `scripts/live/bridge.js`

- [ ] **Step 1: Update the wire-format comment**

In `scripts/live/bridge.js`, find:

```js
//   relative frame:  { kind: 'relative', cars: [{idx,pos,lap,lapDistPct,inPit,estTime,f2Time,lastLap}] } — every 100 ms
```

Replace with:

```js
//   relative frame:  { kind: 'relative', cars: [{idx,pos,lap,lapDistPct,inPit,estTime,f2Time,lastLap}] } — every 100 ms
//   fuel frame:      { kind: 'fuel', current, avgPerLap, lapsThisStint, sessionType, lapsRemainInSession, lapsLeftAtPace, refuelToFinish } — every 500 ms</n
```

- [ ] **Step 2: Add module-scope fuel state + intervals**

In `scripts/live/bridge.js`, find:

```js
let lastWeather = null;   // { windSpeed, windDir } — cached so reconnecting clients get it
let lastRoster = null;    // { kind:'roster', myCarIdx, estLapTime, drivers }
let lastRelative = null;  // { kind:'relative', cars }
let relativeInterval = null;
```

Replace with:

```js
let lastWeather = null;   // { windSpeed, windDir } — cached so reconnecting clients get it
let lastRoster = null;    // { kind:'roster', myCarIdx, estLapTime, drivers }
let lastRelative = null;  // { kind:'relative', cars }
let lastFuel = null;      // { kind:'fuel', current, avgPerLap, ... }
let relativeInterval = null;
let fuelInterval = null;

// Stint accounting state — see fuel-core.pushLapDelta.
const fuelState = {
  lapDeltas: [],
  lastFuelAtLap: null,
  lastLapNum: null,
};

// fuel-core helpers are loaded asynchronously (ESM). Filled in at iRacing
// connect by an inline `await import` in tryConnect. Defaults to null so
// pushFuel can no-op until ready.
let fuelCore = null;
```

- [ ] **Step 3: Add `pushFuel` function and helpers**

In `scripts/live/bridge.js`, find the existing `pushRelative()` definition. Immediately AFTER its closing brace, insert:

```js
function detectSessionType() {
  if (!ir || !ir.getSessionInfo) return null;
  try {
    const sessionInfo = ir.getSessionInfo(SESSION_DATA_KEYS.SESSION_INFO);
    if (!sessionInfo || !Array.isArray(sessionInfo.Sessions)) return null;
    const numArr = ir.get(VARS.SESSION_NUM);
    const num = numArr && typeof numArr[0] === 'number' ? numArr[0] : 0;
    const sess = sessionInfo.Sessions.find((s) => s && s.SessionNum === num);
    const type = sess && typeof sess.SessionType === 'string' ? sess.SessionType.toLowerCase() : null;
    if (!type) return null;
    if (type.includes('race')) return 'race';
    if (type.includes('qual')) return 'qualify';
    if (type.includes('practice') || type.includes('warmup')) return 'practice';
    return type;
  } catch (_) { return null; }
}

function lapsRemainForSession(sessionType) {
  if (sessionType !== 'race') return null;
  try {
    const lapsRemEx = ir.get(VARS.SESSION_LAPS_REMAIN_EX);
    if (lapsRemEx && typeof lapsRemEx[0] === 'number' && lapsRemEx[0] > 0 && Number.isFinite(lapsRemEx[0])) {
      return Math.floor(lapsRemEx[0]);
    }
    const timeRem = ir.get(VARS.SESSION_TIME_REMAIN);
    const lastLap = ir.get(VARS.LAP_LAST_LAP_TIME);
    if (timeRem && lastLap
        && typeof timeRem[0] === 'number' && timeRem[0] > 0
        && typeof lastLap[0] === 'number' && lastLap[0] > 0) {
      return timeRem[0] / lastLap[0];
    }
  } catch (_) { /* noop */ }
  return null;
}

function pushFuel() {
  if (!ir || !fuelCore) return;
  try {
    const fuelArr = ir.get(VARS.FUEL_LEVEL);
    const lapArr  = ir.get(VARS.LAP_COMPLETED);
    if (!fuelArr || !lapArr) return;
    const current = typeof fuelArr[0] === 'number' && Number.isFinite(fuelArr[0]) ? fuelArr[0] : null;
    const currLap = typeof lapArr[0] === 'number' ? lapArr[0] : null;
    if (current === null || currLap === null) return;

    if (fuelState.lastLapNum === null) {
      fuelState.lastLapNum = currLap;
      fuelState.lastFuelAtLap = current;
    } else if (currLap !== fuelState.lastLapNum) {
      // Lap just ticked — compute delta against previous lap-tick fuel.
      const next = fuelCore.pushLapDelta(
        { lapDeltas: fuelState.lapDeltas },
        fuelState.lastFuelAtLap,
        current,
      );
      fuelState.lapDeltas = next.lapDeltas;
      fuelState.lastFuelAtLap = current;
      fuelState.lastLapNum = currLap;
    }

    const avg = fuelCore.averagePerLap(fuelState.lapDeltas);
    const sessionType = detectSessionType();
    const lapsRemainInSession = lapsRemainForSession(sessionType);
    const lapsLeft = fuelCore.lapsLeftAtPace(current, avg);
    const refuel = fuelCore.refuelToFinish(current, avg, lapsRemainInSession);

    const frame = {
      kind: 'fuel',
      current,
      avgPerLap: avg,
      lapsThisStint: fuelState.lapDeltas.length,
      sessionType,
      lapsRemainInSession,
      lapsLeftAtPace: lapsLeft,
      refuelToFinish: refuel,
    };
    lastFuel = frame;
    broadcast(frame);
  } catch (_) { /* ignore; telemetry loop will surface disconnects */ }
}
```

- [ ] **Step 4: Load `fuel-core.js` on iRacing connect + start/stop the interval**

In `scripts/live/bridge.js`, find:

```js
    iracingConnected = true;
    console.log('[bridge] iRacing connected');
    pushStatus();
    pushWeather();
    weatherInterval = setInterval(pushWeather, 500);
    pushRoster();
    pushRelative();
    relativeInterval = setInterval(pushRelative, 100);
    startTelemetry();
```

Replace with:

```js
    iracingConnected = true;
    console.log('[bridge] iRacing connected');
    if (!fuelCore) {
      try { fuelCore = await import('../desktop/fuel-core.js'); }
      catch (err) { console.warn('[bridge] fuel-core failed to load:', err.message); }
    }
    pushStatus();
    pushWeather();
    weatherInterval = setInterval(pushWeather, 500);
    pushRoster();
    pushRelative();
    relativeInterval = setInterval(pushRelative, 100);
    pushFuel();
    fuelInterval = setInterval(pushFuel, 500);
    startTelemetry();
```

Then find the disconnect-cleanup block:

```js
      if (weatherInterval)  { clearInterval(weatherInterval);  weatherInterval  = null; }
      if (relativeInterval) { clearInterval(relativeInterval); relativeInterval = null; }
      lastWeather = null;
      lastRoster = null;
      lastRelative = null;
      ir = null;
```

Replace with:

```js
      if (weatherInterval)  { clearInterval(weatherInterval);  weatherInterval  = null; }
      if (relativeInterval) { clearInterval(relativeInterval); relativeInterval = null; }
      if (fuelInterval)     { clearInterval(fuelInterval);     fuelInterval     = null; }
      lastWeather = null;
      lastRoster = null;
      lastRelative = null;
      lastFuel = null;
      fuelState.lapDeltas = [];
      fuelState.lastFuelAtLap = null;
      fuelState.lastLapNum = null;
      ir = null;
```

- [ ] **Step 5: Send cached fuel to new clients**

In `scripts/live/bridge.js`, find:

```js
  if (lastWeather)  ws.send(JSON.stringify(lastWeather));
  if (lastRoster)   ws.send(JSON.stringify(lastRoster));
  if (lastRelative) ws.send(JSON.stringify(lastRelative));
```

Replace with:

```js
  if (lastWeather)  ws.send(JSON.stringify(lastWeather));
  if (lastRoster)   ws.send(JSON.stringify(lastRoster));
  if (lastRelative) ws.send(JSON.stringify(lastRelative));
  if (lastFuel)     ws.send(JSON.stringify(lastFuel));
```

- [ ] **Step 6: Syntax check + run tests**

Run: `node -c scripts/live/bridge.js && npm test 2>&1 | tail -5`
Expected: bridge syntax OK; tests pass (no new tests; bridge integration verified in Task 6).

- [ ] **Step 7: Commit**

```bash
git add scripts/live/bridge.js
git commit -m "$(cat <<'EOF'
feat(live): bridge emits a fuel frame every 500 ms

On iRacing connect the bridge dynamically imports fuel-core, then runs
a 500 ms interval that tracks the player's LAP_COMPLETED transitions
and FUEL_LEVEL deltas. Each tick broadcasts {kind:'fuel'} carrying
current fuel, the running stint average, lapsLeftAtPace, refuelToFinish,
sessionType, and lapsRemainInSession (computed from SESSION_LAPS_REMAIN_EX
for lap-based races or from SESSION_TIME_REMAIN / LAP_LAST_LAP_TIME for
timed). Cached so reconnecting clients see the latest immediately.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: `widgets/fuel.html` — overlay UI

**Files:**
- Create: `widgets/fuel.html`

- [ ] **Step 1: Create the widget**

Write `widgets/fuel.html` with this exact content:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Primus &mdash; Fuel</title>
<style>
  :root {
    --bg-r: 8; --bg-g: 12; --bg-b: 22; --bg-opacity: 0.6;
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
  .heading {
    position: absolute; top: 6px; left: 10px;
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 11px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.55);
    z-index: 3;
  }
  .grid {
    position: absolute;
    top: 28px; left: 10px; right: 10px; bottom: 10px;
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-rows: 1fr 1fr auto;
    gap: 10px 14px;
  }
  .cell {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: flex-start;
  }
  .cell .num {
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 26px;
    font-weight: 700;
    letter-spacing: 0.5px;
    color: rgba(255, 255, 255, 0.95);
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  .cell .num .unit {
    font-size: 13px;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.6);
    margin-left: 4px;
    letter-spacing: 0.1em;
  }
  .cell .lbl {
    margin-top: 4px;
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 10px;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.45);
  }
  .target {
    grid-column: span 2;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    padding-top: 8px;
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .target .lbl {
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 10px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.45);
  }
  .target .val {
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 18px;
    font-weight: 700;
    color: var(--hl);
    font-variant-numeric: tabular-nums;
  }
  .target .val.empty { color: rgba(255, 255, 255, 0.3); }
  .status {
    position: absolute; bottom: 4px; left: 8px;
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
  body.empty .status::before { content: 'No fuel data yet'; }
</style>
</head>
<body class="bridge-offline">
  <div class="drag-overlay"></div>
  <div class="chrome">
    <button id="lockBtn" title="Lock overlay (Ctrl+Shift+O)">&#128274;</button>
    <button id="closeBtn" title="Close overlay">&times;</button>
  </div>
  <div class="heading">Fuel</div>
  <div class="grid">
    <div class="cell">
      <div class="num" id="cellCurrent">&mdash;</div>
      <div class="lbl">Current</div>
    </div>
    <div class="cell">
      <div class="num" id="cellAvg">&mdash;</div>
      <div class="lbl">Per Lap</div>
    </div>
    <div class="cell">
      <div class="num" id="cellLapsLeft">&mdash;</div>
      <div class="lbl">Laps Left</div>
    </div>
    <div class="cell">
      <div class="num" id="cellRefuel">&mdash;</div>
      <div class="lbl">Refuel to End</div>
    </div>
    <div class="target">
      <div class="lbl">Target</div>
      <div class="val empty" id="targetVal">&mdash;</div>
    </div>
  </div>
  <div class="status"></div>
<script>
// Inline copy of scripts/desktop/fuel-core.formatFuel — keeps the widget
// self-contained (no module loader).
var L_TO_GAL=0.264172;
function formatFuel(litres,units){
  if(typeof litres!=='number'||!Number.isFinite(litres))return '—';
  if(units==='imperial')return (litres*L_TO_GAL).toFixed(1)+' gal';
  return litres.toFixed(1)+' L';
}

var STATE={ws:null,_reconnect:0,fuel:null,units:'metric',target:null};

function setStatus(cls){
  document.body.classList.remove('bridge-offline','waiting','empty','live');
  if(cls)document.body.classList.add(cls);
}

function fmtNum(n,unitText){
  if(typeof n!=='number'||!Number.isFinite(n))return '—';
  return n.toFixed(1)+'<span class="unit">'+unitText+'</span>';
}
function fmtFuelHtml(litres){
  if(typeof litres!=='number'||!Number.isFinite(litres))return '—';
  if(STATE.units==='imperial')return (litres*L_TO_GAL).toFixed(1)+'<span class="unit">gal</span>';
  return litres.toFixed(1)+'<span class="unit">L</span>';
}

function render(){
  var f=STATE.fuel;
  if(!f){setStatus('empty');return;}
  setStatus('live');
  document.getElementById('cellCurrent').innerHTML=fmtFuelHtml(f.current);
  document.getElementById('cellAvg').innerHTML=fmtFuelHtml(f.avgPerLap)+'<span class="unit">/lap</span>';
  if(typeof f.lapsLeftAtPace==='number'&&Number.isFinite(f.lapsLeftAtPace)){
    document.getElementById('cellLapsLeft').innerHTML=f.lapsLeftAtPace.toFixed(1)+'<span class="unit">laps</span>';
  } else {
    document.getElementById('cellLapsLeft').innerHTML='—';
  }
  if(typeof f.refuelToFinish==='number'&&Number.isFinite(f.refuelToFinish)){
    document.getElementById('cellRefuel').innerHTML=fmtFuelHtml(f.refuelToFinish);
  } else {
    document.getElementById('cellRefuel').innerHTML='—';
  }
  var tv=document.getElementById('targetVal');
  if(typeof STATE.target==='number'&&Number.isFinite(STATE.target)&&STATE.target>0){
    tv.classList.remove('empty');
    tv.innerHTML=fmtFuelHtml(STATE.target);
  } else {
    tv.classList.add('empty');
    tv.innerHTML='&mdash;';
  }
}

function connect(){
  setStatus('bridge-offline');
  var ws;try{ws=new WebSocket('ws://127.0.0.1:8088');}catch(_){scheduleReconnect();return;}
  STATE.ws=ws;
  ws.onopen=function(){if(STATE.ws!==ws)return;setStatus(STATE.fuel?'live':'waiting');};
  ws.onmessage=function(ev){
    if(STATE.ws!==ws)return;
    var o;try{o=JSON.parse(ev.data);}catch(_){return;}
    if(!o||typeof o!=='object')return;
    if(o.kind==='status'){
      if(!o.iracing){setStatus('bridge-offline');}
      else if(!STATE.fuel){setStatus('waiting');}
      return;
    }
    if(o.kind==='fuel'){STATE.fuel=o;render();return;}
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
  if(typeof cfg.target==='number'&&Number.isFinite(cfg.target)){
    STATE.target=cfg.target;
    render();
  }
}
if(window.primusOverlay&&typeof window.primusOverlay.onConfig==='function'){
  window.primusOverlay.onConfig(applyConfig);
}
if(window.primusOverlay&&typeof window.primusOverlay.getUnits==='function'){
  window.primusOverlay.getUnits().then(function(u){STATE.units=u||'metric';render();});
  if(typeof window.primusOverlay.onUnitsChange==='function'){
    window.primusOverlay.onUnitsChange(function(u){STATE.units=u||'metric';render();});
  }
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
git add widgets/fuel.html
git commit -m "$(cat <<'EOF'
feat(overlay): Fuel widget — 4 number cells + memory target

widgets/fuel.html: small frameless overlay showing current fuel,
avg per lap, laps left at pace, and refuel-to-finish. Bottom row
shows the manual target the user sets in the Primus Live page (pure
memory aid — no math). Picks up the global metric / imperial units
preference (formats as L or gal).

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: `index.html` — register Fuel in `OVERLAYS_AVAILABLE`

**Files:**
- Modify: `index.html`

- [ ] **Step 1: Append the Fuel entry**

In `index.html`, find:

```js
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

Replace with:

```js
  { name: 'standings', title: 'Standings', subtitle: 'Top N leaders + cars ahead and behind you, with SoF and live iR delta.',
    config: [
      { type:'opacity' },
      { type:'color',  key:'bg',            label:'Background' },
      { type:'color',  key:'hl',            label:'Highlight color' },
      { type:'number', key:'leaderCount',   label:'Leaders shown',          min:0, max:10, def:3 },
      { type:'number', key:'neighborCount', label:'Ahead/behind each side', min:0, max:10, def:3 }
    ]
  },
  { name: 'fuel', title: 'Fuel', subtitle: 'Current fuel, per-lap avg, laps left, refuel-to-finish + a manual target.',
    config: [
      { type:'opacity' },
      { type:'color',  key:'bg',     label:'Background' },
      { type:'color',  key:'hl',     label:'Highlight color' },
      { type:'number', key:'target', label:'Fuel target (L)', min:0, max:200, def:0 }
    ]
  }
];
```

- [ ] **Step 2: Run tests**

Run: `npm test`
Expected: **all passing**.

- [ ] **Step 3: Background smoke launch (sanity)**

Run via Bash with `run_in_background: true`:

```
cmd /c "set ELECTRON_RUN_AS_NODE= && npm start"
```

Wait ~5 seconds, check output. Expected: no fatal stderr. Stop via TaskStop + the existing PowerShell taskkill.

- [ ] **Step 4: Commit**

```bash
git add index.html
git commit -m "$(cat <<'EOF'
feat(ui): Fuel row added to Primus Live page

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 5: Report user-facing verification steps**

In your final report, include:

1. Close Primus, double-click `Primus.lnk`.
2. ☰ → Primus Live → enable **Fuel**.
3. Expand the Fuel row → set a Target value with the slider (e.g. 45).
4. Start iRacing. Drive a few laps. Fuel overlay should show:
   - Current fuel updating live
   - Per-lap converging after 1–2 laps
   - Laps left and Refuel-to-end populating once Per-lap exists
   - Target showing the value you set
5. Pit and add fuel → stint resets; Per-lap and dependents go to `—` for a lap, then re-converge.
6. Flip Metric ↔ Imperial in the header → numbers re-render as L vs gal.
7. Quit iRacing → overlay auto-closes.

---

## Self-review notes

- **Spec §2 architecture (bridge state + widget render + pure helpers)** — Tasks 1, 3, 4. ✓
- **Spec §3 wire format (`kind:'fuel'` with all listed fields)** — Task 3 `pushFuel` builds the frame. ✓
- **Spec §4 stint algorithm** — Task 3 calls `fuelCore.pushLapDelta` on every lap tick; resets via the helper's own logic. ✓
- **Spec §6 helpers + tested behaviours** — Task 1 implements + tests them (14 cases). ✓
- **Spec §5 visual (4 cells + target row + units)** — Task 4 CSS + `applyConfig` (`target`) + `onUnitsChange`. ✓
- **Spec §8 default 260×220 + finite-number validator** — Task 2 covers the default; the validator was loosened during sub-project #4.8. ✓
- **Spec §9 registration + `target` number config** — Task 5. ✓
- **Spec §10 edge cases** — Task 3 falls back to `null` when session info / laps remain are unknown; Task 4 displays `—`. ✓

**No placeholders.** Every step has concrete code + an expected outcome.

**Name consistency** — `pushLapDelta`, `averagePerLap`, `lapsLeftAtPace`, `refuelToFinish`, `formatFuel` are spelled identically in Tasks 1, 3, 4. Frame key is `'fuel'` everywhere.
