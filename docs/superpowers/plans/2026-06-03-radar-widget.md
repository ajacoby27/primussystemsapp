# Radar Widget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a top-down proximity radar overlay so the player can see nearby cars at a glance during wheel-to-wheel racing.

**Architecture:** A pure-helper module (`scripts/desktop/radar-core.js`) normalises lap-distance deltas, classifies proximity into color bands, and decodes iRacing's `CarLeftRight` enum. `scripts/live/bridge.js` adds `pushRadar()` at 10 Hz that reads `CAR_IDX_LAP_DIST_PCT`, `CAR_LEFT_RIGHT`, and a cached `WeekendInfo.TrackLength`, broadcasting `{kind:'radar', cars, leftRight, trackLengthM}`. A new `widgets/radar.html` renders the view. Primus Live page registers it with a `numberInput` for range.

**Tech Stack:** Node 20 (`@emiliosp/node-iracing-sdk`), inline HTML+JS+CSS for the widget, `node:test` for unit tests. No new npm packages.

**Spec:** `docs/superpowers/specs/2026-06-03-radar-widget-design.md`

---

## File structure (locked)

```
/                                         repo root
├── scripts/desktop/radar-core.js         NEW — normalise / band / side helpers
├── scripts/desktop/radar-core.test.js    NEW — node:test
├── scripts/desktop/overlay-state.js      MODIFY — add `radar` default (220x220)
├── scripts/desktop/overlay-state.test.js MODIFY — assert radar default exists
├── scripts/live/bridge.js                MODIFY — pushRadar + 100 ms interval + track-length cache
├── widgets/radar.html                    NEW — overlay UI (~250 lines)
└── index.html                            MODIFY — append Radar to OVERLAYS_AVAILABLE
```

Reused as-is: the `numberInput` control type (added during the Fuel target work), per-overlay opacity/bg/hl config pattern, the established `?w=1` widget-tagged WS connection, and the rAF-coalesce + 5 Hz render throttle pattern.

---

### Task 1: `radar-core.js` — normalise / band / side helpers

**Files:**
- Create: `scripts/desktop/radar-core.js`
- Create: `scripts/desktop/radar-core.test.js`

- [ ] **Step 1: Create the test file**

Write `scripts/desktop/radar-core.test.js` with this exact content:

```js
import { test } from 'node:test';
import assert from 'node:assert';
import { normaliseDistPct, proximityBand, sideIndicatorsFor } from './radar-core.js';

test('normaliseDistPct passes small positive deltas through', () => {
  assert.strictEqual(normaliseDistPct(0.01),  0.01);
  assert.strictEqual(normaliseDistPct(0.45),  0.45);
});

test('normaliseDistPct passes small negative deltas through', () => {
  assert.strictEqual(normaliseDistPct(-0.01), -0.01);
  assert.strictEqual(normaliseDistPct(-0.45), -0.45);
});

test('normaliseDistPct wraps positive >0.5 across the start line', () => {
  // Other car is at 0.05, player at 0.75: raw delta -0.7 -> car is 0.3 ahead (next lap)
  assert.ok(Math.abs(normaliseDistPct(-0.7) - 0.3) < 1e-9);
  // Other car at 0.95, player at 0.05: raw delta 0.9 -> car is 0.1 behind
  assert.ok(Math.abs(normaliseDistPct(0.9) - (-0.1)) < 1e-9);
});

test('normaliseDistPct returns 0 for non-finite inputs', () => {
  assert.strictEqual(normaliseDistPct(NaN), 0);
  assert.strictEqual(normaliseDistPct(Infinity), 0);
  assert.strictEqual(normaliseDistPct(null), 0);
  assert.strictEqual(normaliseDistPct(undefined), 0);
});

test('proximityBand close band at <= 5 m (positive and negative)', () => {
  assert.strictEqual(proximityBand(0,  60), 'close');
  assert.strictEqual(proximityBand(5,  60), 'close');
  assert.strictEqual(proximityBand(-5, 60), 'close');
});

test('proximityBand mid band at > 5 and <= 15 m', () => {
  assert.strictEqual(proximityBand(6,   60), 'mid');
  assert.strictEqual(proximityBand(15,  60), 'mid');
  assert.strictEqual(proximityBand(-15, 60), 'mid');
});

test('proximityBand far band beyond 15 m', () => {
  assert.strictEqual(proximityBand(16,   60), 'far');
  assert.strictEqual(proximityBand(60,   60), 'far');
  assert.strictEqual(proximityBand(-300, 60), 'far');
});

test('proximityBand returns far for non-finite distance', () => {
  assert.strictEqual(proximityBand(NaN, 60), 'far');
  assert.strictEqual(proximityBand(Infinity, 60), 'far');
});

test('sideIndicatorsFor maps each CarLeftRight value', () => {
  assert.deepStrictEqual(sideIndicatorsFor(1), { left: 0, right: 0 });  // clear
  assert.deepStrictEqual(sideIndicatorsFor(2), { left: 1, right: 0 });  // car-left
  assert.deepStrictEqual(sideIndicatorsFor(3), { left: 0, right: 1 });  // car-right
  assert.deepStrictEqual(sideIndicatorsFor(4), { left: 1, right: 1 });  // both
  assert.deepStrictEqual(sideIndicatorsFor(5), { left: 2, right: 0 });  // 2-left
  assert.deepStrictEqual(sideIndicatorsFor(6), { left: 0, right: 2 });  // 2-right
});

test('sideIndicatorsFor returns zeros for unknown / missing values', () => {
  assert.deepStrictEqual(sideIndicatorsFor(0),         { left: 0, right: 0 });
  assert.deepStrictEqual(sideIndicatorsFor(99),        { left: 0, right: 0 });
  assert.deepStrictEqual(sideIndicatorsFor(null),      { left: 0, right: 0 });
  assert.deepStrictEqual(sideIndicatorsFor(undefined), { left: 0, right: 0 });
  assert.deepStrictEqual(sideIndicatorsFor('2'),       { left: 0, right: 0 });  // string, not enum int
});
```

- [ ] **Step 2: Verify tests fail**

Run: `npm test 2>&1 | tail -10`
Expected: an error like `Cannot find module './radar-core.js'`. The existing 163 tests still pass.

- [ ] **Step 3: Implement `radar-core.js`**

Write `scripts/desktop/radar-core.js` with this exact content:

```js
// scripts/desktop/radar-core.js
// Pure helpers for the Radar widget. No Electron, no I/O, no IPC —
// just lap-distance wrap math, a proximity classifier, and a
// CarLeftRight enum decoder. Consumed by widgets/radar.html (inline
// copy) and unit-tested with node:test.

export function normaliseDistPct(delta) {
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return 0;
  let d = delta;
  while (d >  0.5) d -= 1;
  while (d < -0.5) d += 1;
  return d;
}

export function proximityBand(distMeters /*, rangeMeters */) {
  const d = Math.abs(distMeters);
  if (!Number.isFinite(d)) return 'far';
  if (d <= 5)  return 'close';
  if (d <= 15) return 'mid';
  return 'far';
}

export function sideIndicatorsFor(leftRight) {
  // CarLeftRight enum: 1 clear, 2 car-left, 3 car-right, 4 both,
  // 5 two-cars-left, 6 two-cars-right.
  switch (leftRight) {
    case 2: return { left: 1, right: 0 };
    case 3: return { left: 0, right: 1 };
    case 4: return { left: 1, right: 1 };
    case 5: return { left: 2, right: 0 };
    case 6: return { left: 0, right: 2 };
    default: return { left: 0, right: 0 };
  }
}
```

(The `rangeMeters` arg on `proximityBand` is reserved — the bands are
absolute today but the parameter keeps the signature stable if we
later want fade-by-range.)

- [ ] **Step 4: Verify tests pass**

Run: `npm test 2>&1 | tail -5`
Expected: `tests 174 / pass 174 / fail 0` (163 existing + 11 new radar-core).

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/radar-core.js scripts/desktop/radar-core.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): radar-core helpers — distPct wrap, proximity band, side enum

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: `overlay-state.js` — add `radar` default

**Files:**
- Modify: `scripts/desktop/overlay-state.js`
- Modify: `scripts/desktop/overlay-state.test.js`

- [ ] **Step 1: Add the failing test**

In `scripts/desktop/overlay-state.test.js`, find this existing block:

```js
test('DEFAULTS contains the Tyres widget at 260x260', () => {
  assert.ok(DEFAULTS.tyres);
  assert.strictEqual(DEFAULTS.tyres.w, 260);
  assert.strictEqual(DEFAULTS.tyres.h, 260);
});
```

Immediately after, insert:

```js
test('DEFAULTS contains the Radar widget at 220x220', () => {
  assert.ok(DEFAULTS.radar);
  assert.strictEqual(DEFAULTS.radar.w, 220);
  assert.strictEqual(DEFAULTS.radar.h, 220);
});
```

- [ ] **Step 2: Verify the new test fails**

Run: `npm test 2>&1 | tail -5`
Expected: `tests 175 / pass 174 / fail 1`. Failure message references `DEFAULTS.radar`.

- [ ] **Step 3: Add the default**

In `scripts/desktop/overlay-state.js`, find this exact block:

```js
export const DEFAULTS = {
  inputs:    { x: null, y: null, w: 400, h: 220 },
  wind:      { x: null, y: null, w: 170, h: 170 },
  relative:  { x: null, y: null, w: 420, h: 280 },
  standings: { x: null, y: null, w: 500, h: 290 },
  fuel:      { x: null, y: null, w: 260, h: 220 },
  tyres:     { x: null, y: null, w: 260, h: 260 },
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
  tyres:     { x: null, y: null, w: 260, h: 260 },
  radar:     { x: null, y: null, w: 220, h: 220 },
};
```

- [ ] **Step 4: Verify the test passes**

Run: `npm test 2>&1 | tail -5`
Expected: `tests 175 / pass 175 / fail 0`.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/overlay-state.js scripts/desktop/overlay-state.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): overlay-state default for the Radar widget (220x220)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: `bridge.js` — `pushRadar` interval + track-length cache + cleanup

**Files:**
- Modify: `scripts/live/bridge.js`

- [ ] **Step 1: Update the wire-format comment**

In `scripts/live/bridge.js`, find this exact line:

```js
//   tyres frame:     { kind: 'tyres', lf:[i,m,o], rf:[i,m,o], lr:[i,m,o], rr:[i,m,o] } — every 200 ms; °C
```

Replace with:

```js
//   tyres frame:     { kind: 'tyres', lf:[i,m,o], rf:[i,m,o], lr:[i,m,o], rr:[i,m,o] } — every 200 ms; °C
//   radar frame:     { kind: 'radar', cars:[{idx,distPct,distM}], leftRight, trackLengthM } — every 100 ms
```

- [ ] **Step 2: Add module-scope radar state**

In `scripts/live/bridge.js`, find this exact block:

```js
let lastFuel = null;      // { kind:'fuel', current, avgPerLap, ... }
let lastTyres = null;     // { kind:'tyres', lf, rf, lr, rr } — every 200 ms
let relativeInterval = null;
let fuelInterval = null;
let tyresInterval = null;
```

Replace with:

```js
let lastFuel = null;      // { kind:'fuel', current, avgPerLap, ... }
let lastTyres = null;     // { kind:'tyres', lf, rf, lr, rr } — every 200 ms
let lastRadar = null;     // { kind:'radar', cars, leftRight, trackLengthM } — every 100 ms
let relativeInterval = null;
let fuelInterval = null;
let tyresInterval = null;
let radarInterval = null;
```

- [ ] **Step 3: Import radar-core and add track-length cache**

In `scripts/live/bridge.js`, find this exact line:

```js
import { normalizeClassName, resolveClassColor } from '../desktop/class-names.js';
```

Replace with:

```js
import { normalizeClassName, resolveClassColor } from '../desktop/class-names.js';
import { normaliseDistPct, proximityBand, sideIndicatorsFor } from '../desktop/radar-core.js';
```

(`proximityBand` and `sideIndicatorsFor` are unused by the bridge —
imported here so subagents have one obvious entry point if they need
to extend the bridge later. Tree-shaking N/A in Node.)

Then find this exact block (the `cachedSessionType` declarations):

```js
let cachedSessionNum = -1;
let cachedSessionType = null;
```

Replace with:

```js
let cachedSessionNum = -1;
let cachedSessionType = null;
let cachedTrackLengthM = null;
```

- [ ] **Step 4: Add the `pushRadar` function**

In `scripts/live/bridge.js`, find the existing `pushTyres()` function. Locate its closing `}` brace (the last line of the function). Immediately AFTER that closing brace, insert these new helpers and `pushRadar`:

```js
function getCachedTrackLengthM() {
  // WeekendInfo.TrackLength is a string like "4.16 km". Parse once and
  // cache by SessionNum (same trick as getCachedSessionType). Returns
  // null if the YAML isn't ready yet.
  if (cachedTrackLengthM != null) return cachedTrackLengthM;
  if (!ir || !ir.getSessionInfo) return null;
  try {
    const wi = ir.getSessionInfo(SESSION_DATA_KEYS.WEEKEND_INFO);
    if (!wi || typeof wi.TrackLength !== 'string') return null;
    const m = wi.TrackLength.match(/^\s*([\d.]+)\s*km/i);
    if (!m) return null;
    const km = parseFloat(m[1]);
    if (!Number.isFinite(km) || km <= 0) return null;
    cachedTrackLengthM = km * 1000;
    return cachedTrackLengthM;
  } catch (_) { return null; }
}

function pushRadar() {
  if (!ir) return;
  if (!onTrack) return;
  if (!hasWidgetClients()) return;
  if (!lastRoster) return;  // need myCarIdx
  const trackLengthM = getCachedTrackLengthM();
  if (trackLengthM == null) return;  // session YAML not ready
  try {
    const myIdx = lastRoster.myCarIdx;
    const lapDistPct = ir.get(VARS.CAR_IDX_LAP_DIST_PCT) || [];
    if (typeof lapDistPct[myIdx] !== 'number') return;
    const myPct = lapDistPct[myIdx];
    const lrArr = ir.get(VARS.CAR_LEFT_RIGHT);
    const leftRight = lrArr && typeof lrArr[0] === 'number' ? lrArr[0] : 1;
    // Settings: range default 60 m. The widget filters further if the user
    // configured a tighter range — but sending a generous slice keeps the
    // wire format simple and bridge config-free.
    const RANGE_M = 300;
    const cars = [];
    for (let i = 0; i < lapDistPct.length; i++) {
      if (i === myIdx) continue;
      const raw = lapDistPct[i];
      if (typeof raw !== 'number' || raw < 0) continue;
      const distPct = normaliseDistPct(raw - myPct);
      const distM = distPct * trackLengthM;
      if (Math.abs(distM) > RANGE_M) continue;
      cars.push({ idx: i, distPct, distM });
    }
    cars.sort((a, b) => Math.abs(a.distM) - Math.abs(b.distM));
    const frame = { kind: 'radar', cars, leftRight, trackLengthM };
    lastRadar = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop surfaces disconnects */ }
}
```

- [ ] **Step 5: Start / stop the interval on connect / disconnect**

In `scripts/live/bridge.js`, find this exact block (the iRacing-connect block inside `tryConnect`):

```js
    pushTyres();
    tyresInterval = setInterval(pushTyres, 200);
    startTelemetry();
```

Replace with:

```js
    pushTyres();
    tyresInterval = setInterval(pushTyres, 200);
    pushRadar();
    radarInterval = setInterval(pushRadar, 100);
    startTelemetry();
```

Then find this exact block (the disconnect-cleanup block inside the telemetry interval's catch handler):

```js
      if (weatherInterval)  { clearInterval(weatherInterval);  weatherInterval  = null; }
      if (relativeInterval) { clearInterval(relativeInterval); relativeInterval = null; }
      if (fuelInterval)     { clearInterval(fuelInterval);     fuelInterval     = null; }
      if (tyresInterval)    { clearInterval(tyresInterval);    tyresInterval    = null; }
      lastWeather = null;
      lastRoster = null;
      lastRelative = null;
      lastFuel = null;
      lastTyres = null;
      cachedSessionNum = -1;
      cachedSessionType = null;
```

Replace with:

```js
      if (weatherInterval)  { clearInterval(weatherInterval);  weatherInterval  = null; }
      if (relativeInterval) { clearInterval(relativeInterval); relativeInterval = null; }
      if (fuelInterval)     { clearInterval(fuelInterval);     fuelInterval     = null; }
      if (tyresInterval)    { clearInterval(tyresInterval);    tyresInterval    = null; }
      if (radarInterval)    { clearInterval(radarInterval);    radarInterval    = null; }
      lastWeather = null;
      lastRoster = null;
      lastRelative = null;
      lastFuel = null;
      lastTyres = null;
      lastRadar = null;
      cachedSessionNum = -1;
      cachedSessionType = null;
      cachedTrackLengthM = null;
```

- [ ] **Step 6: Send cached radar to new clients**

In `scripts/live/bridge.js`, find this exact block (inside `wss.on('connection')`):

```js
  if (lastWeather)  ws.send(JSON.stringify(lastWeather));
  if (lastRoster)   ws.send(JSON.stringify(lastRoster));
  if (lastRelative) ws.send(JSON.stringify(lastRelative));
  if (lastFuel)     ws.send(JSON.stringify(lastFuel));
  if (lastTyres)    ws.send(JSON.stringify(lastTyres));
```

Replace with:

```js
  if (lastWeather)  ws.send(JSON.stringify(lastWeather));
  if (lastRoster)   ws.send(JSON.stringify(lastRoster));
  if (lastRelative) ws.send(JSON.stringify(lastRelative));
  if (lastFuel)     ws.send(JSON.stringify(lastFuel));
  if (lastTyres)    ws.send(JSON.stringify(lastTyres));
  if (lastRadar)    ws.send(JSON.stringify(lastRadar));
```

- [ ] **Step 7: Syntax check + run tests**

Run: `node -c scripts/live/bridge.js && npm test 2>&1 | tail -5`
Expected: bridge syntax OK; `tests 175 / pass 175 / fail 0`.

- [ ] **Step 8: Commit**

```bash
git add scripts/live/bridge.js
git commit -m "$(cat <<'EOF'
feat(live): bridge emits radar frame every 100 ms

New {kind:'radar', cars, leftRight, trackLengthM} frame for the radar
overlay. Reads CAR_IDX_LAP_DIST_PCT for each car, normalises against
the player's position via radar-core.normaliseDistPct (handles the
start-finish wrap), and ships every car within +/- 300 m. Sorted by
absolute distance so the widget can stop iterating after N nearest.
CarLeftRight enum (player's spotter) carried as a raw int — the
widget decodes into side bars.

Track length is parsed from WeekendInfo.TrackLength ("4.16 km" form),
cached by session number, and cleared on disconnect alongside the
existing session-type cache.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: `widgets/radar.html` — overlay UI

**Files:**
- Create: `widgets/radar.html`

- [ ] **Step 1: Create the widget**

Write `widgets/radar.html` with this exact content:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Primus &mdash; Radar</title>
<style>
  :root {
    --bg-r: 13; --bg-g: 18; --bg-b: 32; --bg-opacity: 0.78;
    --hl: #A78BFA;
    --grid: rgba(255, 255, 255, 0.10);
    --player: #ffffff;
    --close: #d6534b;
    --mid:   #e07a3b;
    --far:   #e0c041;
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
  .radar {
    position: absolute;
    top: 26px; left: 8px; right: 8px; bottom: 8px;
    background:
      radial-gradient(circle, var(--grid) 1px, transparent 1.5px) 0 0 / 12px 12px;
    border-radius: 4px;
    border: 1px solid rgba(255, 255, 255, 0.06);
    overflow: hidden;
  }
  .player {
    position: absolute;
    left: 50%; top: 50%;
    width: 14%; height: 22%;
    transform: translate(-50%, -50%);
    background: var(--player);
    border-radius: 3px;
    z-index: 2;
  }
  .car {
    position: absolute;
    left: 50%;
    width: 14%; height: 16%;
    transform: translate(-50%, -50%);
    border-radius: 3px;
    z-index: 1;
  }
  .car.t-close { background: var(--close); }
  .car.t-mid   { background: var(--mid); }
  .car.t-far   { background: var(--far); opacity: 0.85; }
  .side {
    position: absolute;
    top: 50%;
    width: 4px; height: 28%;
    transform: translateY(-50%);
    background: var(--close);
    border-radius: 2px;
    display: none;
    z-index: 3;
  }
  .side.l { left: 50%; margin-left: -10%; }
  .side.r { left: 50%; margin-left: calc(10% - 4px); }
  .side.two { box-shadow: 0 0 6px var(--close); }
  body.has-left  .side.l { display: block; }
  body.has-right .side.r { display: block; }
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
  body.waiting .status { display: inline-block; }
  body.bridge-offline .status::before { content: 'Bridge offline'; }
  body.waiting .status::before { content: 'Waiting for iRacing'; }
</style>
</head>
<body class="bridge-offline">
  <div class="drag-overlay"></div>
  <div class="chrome">
    <button id="lockBtn" title="Lock overlay (Ctrl+Shift+O)">&#128274;</button>
    <button id="closeBtn" title="Close overlay">&times;</button>
  </div>
  <div class="heading">Radar</div>
  <div class="radar">
    <div class="side l"></div>
    <div class="side r"></div>
    <div class="player"></div>
    <div id="cars"></div>
  </div>
  <div class="status"></div>
<script>
// Inline copy of scripts/desktop/radar-core.js — keeps the widget
// dependency-free (single-file pattern shared with other widgets).
function proximityBand(d){
  var a=Math.abs(d);
  if(!isFinite(a))return 'far';
  if(a<=5)return 'close';
  if(a<=15)return 'mid';
  return 'far';
}
function sideIndicatorsFor(lr){
  switch(lr){
    case 2: return {left:1,right:0};
    case 3: return {left:0,right:1};
    case 4: return {left:1,right:1};
    case 5: return {left:2,right:0};
    case 6: return {left:0,right:2};
    default: return {left:0,right:0};
  }
}

var STATE={ws:null,_reconnect:0,radar:null,rangeM:60,_dirty:false,_raf:0,_lastRenderT:0,_lastHtml:''};
var MIN_RENDER_INTERVAL_MS=80;
function scheduleRender(){
  STATE._dirty=true;
  if(STATE._raf)return;
  var elapsed=Date.now()-STATE._lastRenderT;
  var delay=Math.max(0,MIN_RENDER_INTERVAL_MS-elapsed);
  STATE._raf=setTimeout(function(){
    STATE._raf=0;
    if(!STATE._dirty)return;
    STATE._dirty=false;
    STATE._lastRenderT=Date.now();
    render();
  },delay);
}

function setStatus(cls){
  document.body.classList.remove('bridge-offline','waiting','live');
  if(cls)document.body.classList.add(cls);
}

function render(){
  var host=document.getElementById('cars');
  if(!host)return;
  if(!STATE.radar){
    if(STATE._lastHtml!==''){host.innerHTML='';STATE._lastHtml='';}
    document.body.classList.remove('has-left','has-right');
    setStatus('waiting');
    return;
  }
  setStatus('live');
  var rangeM=STATE.rangeM>0?STATE.rangeM:60;
  // Vertical positioning: player at 50 %; cars ahead push toward 0 %,
  // cars behind toward 100 %. Clamp so blocks stay inside the radar.
  var html='';
  var cars=STATE.radar.cars||[];
  for(var i=0;i<cars.length;i++){
    var c=cars[i];
    if(Math.abs(c.distM)>rangeM)continue;
    var t=c.distM/rangeM;        // -1..+1; negative = ahead
    var topPct=50-(t*42);         // 8 %..92 %, clamped below
    if(topPct<8)topPct=8;
    if(topPct>92)topPct=92;
    var band=proximityBand(c.distM);
    html+='<div class="car t-'+band+'" style="top:'+topPct.toFixed(2)+'%;"></div>';
  }
  if(html!==STATE._lastHtml){
    host.innerHTML=html;
    STATE._lastHtml=html;
  }
  var sides=sideIndicatorsFor(STATE.radar.leftRight);
  document.body.classList.toggle('has-left', sides.left>0);
  document.body.classList.toggle('has-right',sides.right>0);
  // "Two cars on this side" intensifies the bar.
  var lEl=document.querySelector('.side.l');
  var rEl=document.querySelector('.side.r');
  if(lEl)lEl.classList.toggle('two',sides.left>=2);
  if(rEl)rEl.classList.toggle('two',sides.right>=2);
}

function connect(){
  setStatus('bridge-offline');
  var ws;try{ws=new WebSocket('ws://127.0.0.1:8088/?w=1');}catch(_){scheduleReconnect();return;}
  STATE.ws=ws;
  ws.onopen=function(){if(STATE.ws!==ws)return;setStatus(STATE.radar?'live':'waiting');};
  ws.onmessage=function(ev){
    if(STATE.ws!==ws)return;
    var o;try{o=JSON.parse(ev.data);}catch(_){return;}
    if(!o||typeof o!=='object')return;
    if(o.kind==='status'){
      if(!o.iracing){setStatus('bridge-offline');}
      else if(!STATE.radar){setStatus('waiting');}
      return;
    }
    if(o.kind==='radar'){STATE.radar=o;scheduleRender();return;}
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
  if(typeof cfg.rangeM==='number'&&cfg.rangeM>=10&&cfg.rangeM<=300){
    STATE.rangeM=cfg.rangeM;
    STATE._lastHtml='';
    scheduleRender();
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
render();
connect();
</script>
</body>
</html>
```

- [ ] **Step 2: Run tests**

Run: `npm test 2>&1 | tail -5`
Expected: `tests 175 / pass 175 / fail 0` (no new tests — widget visual is the test).

- [ ] **Step 3: Commit**

```bash
git add widgets/radar.html
git commit -m "$(cat <<'EOF'
feat(overlay): Radar widget — top-down proximity view

widgets/radar.html: small frameless overlay rendering nearby cars as
colored blocks on a vertical axis (longitudinal distance from
CarIdxLapDistPct). Player sits at the center as a white rectangle.
Red side bars appear from CarLeftRight when a car is alongside, with
two-car glow when 2 cars share the same side.

Color bands match radar-core proximityBand: red <= 5 m, orange <= 15,
yellow beyond. Range configurable via the rangeM number input.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: `index.html` — register Radar in `OVERLAYS_AVAILABLE`

**Files:**
- Modify: `index.html`

- [ ] **Step 1: Append the Radar entry**

In `index.html`, find this exact block (the existing Tyres entry — the LAST entry in `OVERLAYS_AVAILABLE`):

```js
  { name: 'tyres', title: 'Tyres', subtitle: 'Live tread temperatures for all 4 tyres (inner / middle / outer).',
    config: [
      { type:'opacity' },
      { type:'color',  key:'bg',         label:'Background' },
      { type:'color',  key:'hl',         label:'Highlight color' },
      { type:'number', key:'optimalMin', label:'Optimal min (°C)', min:40, max:140, def:80 },
      { type:'number', key:'optimalMax', label:'Optimal max (°C)', min:40, max:140, def:100 }
    ]
  }
];
```

Replace with:

```js
  { name: 'tyres', title: 'Tyres', subtitle: 'Live tread temperatures for all 4 tyres (inner / middle / outer).',
    config: [
      { type:'opacity' },
      { type:'color',  key:'bg',         label:'Background' },
      { type:'color',  key:'hl',         label:'Highlight color' },
      { type:'number', key:'optimalMin', label:'Optimal min (°C)', min:40, max:140, def:80 },
      { type:'number', key:'optimalMax', label:'Optimal max (°C)', min:40, max:140, def:100 }
    ]
  },
  { name: 'radar', title: 'Radar', subtitle: 'Top-down view of nearby cars for clean side-by-side battles.',
    config: [
      { type:'opacity' },
      { type:'color',       key:'bg',     label:'Background' },
      { type:'color',       key:'hl',     label:'Highlight color' },
      { type:'numberInput', key:'rangeM', label:'Range (m)', min:10, max:300, step:5, def:60 }
    ]
  }
];
```

- [ ] **Step 2: Run tests**

Run: `npm test 2>&1 | tail -5`
Expected: `tests 175 / pass 175 / fail 0`.

- [ ] **Step 3: Commit**

```bash
git add index.html
git commit -m "$(cat <<'EOF'
feat(ui): Radar row added to Primus Live page

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 4: Report user-facing verification steps**

In your final report, include verbatim:

1. Close Primus, double-click `Primus.lnk` (full restart so the bridge picks up `pushRadar`).
2. ☰ → Primus Live → enable **Radar**.
3. Get into an iRacing session. The Radar overlay shows a dotted grid + a white block in the middle = your car.
4. Drive close to another car: a colored block appears above (ahead) or below (behind) the white block. Red within 5 m, orange to 15 m, yellow further out.
5. Pull alongside another car: a red side bar appears on the matching side. With two cars on the same side the bar glows.
6. Expand the Radar row → type a new value in **Range (m)** (e.g. 30); the visual scale tightens immediately.
7. Quit iRacing → overlay auto-closes.

---

## Self-review notes (coverage against the spec)

- **§2 Architecture** — Tasks 1 (helpers), 2 (default), 3 (bridge), 4 (widget), 5 (UI). ✓
- **§3 Wire format** — Task 3 Step 4 builds the frame in exactly this shape; cars filtered to ±300 m at the bridge and the widget further enforces the user's `rangeM`. ✓
- **§4 SDK reads + caching** — Task 3 Step 4 reads the three channels; `getCachedTrackLengthM` parses `"x.x km"` and caches; cleared on disconnect in Step 5. ✓
- **§5 Helper module behaviour** — Task 1 implementation matches the spec signatures and tests cover wrap, bands, enum decoding. ✓
- **§6 Widget layout** — Task 4 CSS + JS renders player center, vertical blocks, side bars; the `t-close/mid/far` classes carry the proximity colors. ✓
- **§7 Config schema** — Task 5 schema matches exactly. ✓
- **§8 Default size** — Task 2. ✓
- **§9 Edge cases** — Empty cars → `STATE._lastHtml` cleared and only the player shown (Task 4). No track length → `pushRadar` returns early (Task 3). Roster missing → return early. Off-track → gated by `onTrack`. ✓
- **§10 Testing** — 11 radar-core tests + 1 overlay-state test = 12 new (spec said ~15; the side enum bundles into one test using `deepStrictEqual` across all values, which I chose for compactness — still covers each branch). ✓
- **§11 Build order** — Tasks 1→2→3→4→5 match the spec ordering. ✓
- **§12 Out of scope** — No lateral positioning beyond CarLeftRight; no class colors on blobs; no distance labels; no audio. Nothing in the plan violates these. ✓

**Placeholder scan:** no TBD / TODO / "add appropriate". Every code block is concrete; every command has an expected outcome.

**Name consistency:**
- `normaliseDistPct(delta)`, `proximityBand(distMeters)`, `sideIndicatorsFor(leftRight)` — same signatures in Task 1 implementation, Task 3 bridge usage, and Task 4 inline widget copy.
- Frame keys `kind: 'radar'`, `cars: [{idx, distPct, distM}]`, `leftRight`, `trackLengthM` — used identically in Tasks 3 and 4.
- CSS classes `.t-close` / `.t-mid` / `.t-far` — defined once in Task 4 CSS, referenced by the JS `proximityBand` return values.
- Config keys `bg` / `opacity` / `hl` / `rangeM` — defined once in Task 5 schema, consumed in Task 4 `applyConfig`.
