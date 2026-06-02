# Tyres Widget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the Tyres widget — a small frameless overlay showing live tread temperatures for all 4 tyres in a 4-corner car-shaped layout, with each tyre's inner/middle/outer zones color-coded by user-configurable optimal-range thresholds.

**Architecture:** A pure-helper module (`scripts/desktop/tyres-core.js`) classifies temperatures into 5 color bands and formats °C / °F. `scripts/live/bridge.js` adds a `pushTyres()` interval at 5 Hz that reads 12 `*TEMP_C*` channels, normalises track-relative L/M/R into per-tyre inner/middle/outer, and broadcasts `{kind:'tyres', lf, rf, lr, rr}`. A new `widgets/tyres.html` renders the 4-corner layout. Primus Live page registers it with two `'number'` sliders for the optimal min / max.

**Tech Stack:** Node 20 (already-installed `@emiliosp/node-iracing-sdk`), inline HTML+JS+CSS for the widget, `node:test` for unit tests. No new npm packages.

**Spec:** `docs/superpowers/specs/2026-06-01-tyres-widget-design.md`

---

## File structure (locked)

```
/                                         repo root
├── scripts/live/bridge.js                MODIFY — add pushTyres + 200 ms interval
├── scripts/desktop/tyres-core.js         NEW — colorForTemp + formatTemp helpers
├── scripts/desktop/tyres-core.test.js    NEW — node:test
├── scripts/desktop/overlay-state.js      MODIFY — add `tyres` default (260×260)
├── scripts/desktop/overlay-state.test.js MODIFY — assert tyres default exists
├── widgets/tyres.html                    NEW — overlay UI (~250 lines)
└── index.html                            MODIFY — append Tyres to OVERLAYS_AVAILABLE
```

The existing `'number'` control type (from Standings #4.8) and per-overlay opacity/bg/hl config pattern are reused as-is.

---

### Task 1: `tyres-core.js` — band classifier + temp formatter

**Files:**
- Create: `scripts/desktop/tyres-core.js`
- Create: `scripts/desktop/tyres-core.test.js`

- [ ] **Step 1: Create the test file**

Write `scripts/desktop/tyres-core.test.js` with this exact content:

```js
import { test } from 'node:test';
import assert from 'node:assert';
import { colorForTemp, formatTemp } from './tyres-core.js';

test('colorForTemp cold band (below optimalMin-20)', () => {
  assert.strictEqual(colorForTemp(50, 80, 100), 'cold');
});

test('colorForTemp warming band (between optimalMin-20 and optimalMin)', () => {
  assert.strictEqual(colorForTemp(70, 80, 100), 'warming');
});

test('colorForTemp optimal band (between optimalMin and optimalMax inclusive)', () => {
  assert.strictEqual(colorForTemp(80, 80, 100), 'optimal');  // lower bound inclusive
  assert.strictEqual(colorForTemp(90, 80, 100), 'optimal');
  assert.strictEqual(colorForTemp(100, 80, 100), 'optimal'); // upper bound inclusive
});

test('colorForTemp warm band (between optimalMax and optimalMax+10)', () => {
  assert.strictEqual(colorForTemp(105, 80, 100), 'warm');
});

test('colorForTemp hot band (above optimalMax+10)', () => {
  assert.strictEqual(colorForTemp(120, 80, 100), 'hot');
});

test('colorForTemp returns empty for non-number / NaN / null', () => {
  assert.strictEqual(colorForTemp(null, 80, 100), 'empty');
  assert.strictEqual(colorForTemp(NaN, 80, 100), 'empty');
  assert.strictEqual(colorForTemp(undefined, 80, 100), 'empty');
});

test('colorForTemp respects custom thresholds', () => {
  // optimalMin=90, optimalMax=110 ⇒ warming spans 70..90
  assert.strictEqual(colorForTemp(85, 90, 110), 'warming');
  assert.strictEqual(colorForTemp(100, 90, 110), 'optimal');
});

test('colorForTemp default arguments (80 / 100)', () => {
  assert.strictEqual(colorForTemp(50), 'cold');
  assert.strictEqual(colorForTemp(90), 'optimal');
});

test('formatTemp metric returns rounded °C', () => {
  assert.strictEqual(formatTemp(85.3, 'metric'), '85°C');
  assert.strictEqual(formatTemp(85.7, 'metric'), '86°C');
});

test('formatTemp imperial converts to °F', () => {
  // 85 °C × 9/5 + 32 = 185 °F
  assert.strictEqual(formatTemp(85, 'imperial'), '185°F');
});

test('formatTemp returns dash for non-numeric', () => {
  assert.strictEqual(formatTemp(null, 'metric'), '—');
  assert.strictEqual(formatTemp(NaN, 'metric'), '—');
});
```

- [ ] **Step 2: Verify tests fail**

Run: `npm test`
Expected: error mentioning `Cannot find module './tyres-core.js'`. Existing 137 tests still pass.

- [ ] **Step 3: Implement `tyres-core.js`**

Write `scripts/desktop/tyres-core.js` with this exact content:

```js
// scripts/desktop/tyres-core.js
// Pure helpers for the Tyres widget. No Electron, no I/O, no IPC — just
// the temperature-to-band classifier and the °C / °F formatter. Consumed
// by widgets/tyres.html (inline copy) and unit-tested with node:test.

export function colorForTemp(c, optimalMin = 80, optimalMax = 100) {
  if (typeof c !== 'number' || !Number.isFinite(c)) return 'empty';
  if (c < optimalMin - 20) return 'cold';
  if (c < optimalMin)      return 'warming';
  if (c <= optimalMax)     return 'optimal';
  if (c <= optimalMax + 10) return 'warm';
  return 'hot';
}

export function formatTemp(celsius, units) {
  if (typeof celsius !== 'number' || !Number.isFinite(celsius)) return '—';
  if (units === 'imperial') return Math.round(celsius * 9 / 5 + 32) + '°F';
  return Math.round(celsius) + '°C';
}
```

- [ ] **Step 4: Verify tests pass**

Run: `npm test`
Expected: previously failing tyres-core tests now pass. Total: 137 + 11 new = **148 passing, 0 failing**.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/tyres-core.js scripts/desktop/tyres-core.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): tyres-core color-band + temp formatter helpers

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

(Use a HEREDOC via Bash to preserve the blank line before the trailer.)

---

### Task 2: `overlay-state.js` — add `tyres` default

**Files:**
- Modify: `scripts/desktop/overlay-state.js`
- Modify: `scripts/desktop/overlay-state.test.js`

- [ ] **Step 1: Add the failing test**

In `scripts/desktop/overlay-state.test.js`, find this existing block:

```js
test('DEFAULTS contains the Fuel widget at 260x220', () => {
  assert.ok(DEFAULTS.fuel);
  assert.strictEqual(DEFAULTS.fuel.w, 260);
  assert.strictEqual(DEFAULTS.fuel.h, 220);
});
```

Immediately after, insert:

```js
test('DEFAULTS contains the Tyres widget at 260x260', () => {
  assert.ok(DEFAULTS.tyres);
  assert.strictEqual(DEFAULTS.tyres.w, 260);
  assert.strictEqual(DEFAULTS.tyres.h, 260);
});
```

- [ ] **Step 2: Verify the new test fails**

Run: `npm test`
Expected: new test fails with `DEFAULTS.tyres` undefined.

- [ ] **Step 3: Add the default**

In `scripts/desktop/overlay-state.js`, find this exact block:

```js
export const DEFAULTS = {
  inputs:    { x: null, y: null, w: 400, h: 220 },
  wind:      { x: null, y: null, w: 170, h: 170 },
  relative:  { x: null, y: null, w: 420, h: 280 },
  standings: { x: null, y: null, w: 500, h: 290 },
  fuel:      { x: null, y: null, w: 260, h: 220 },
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
};
```

- [ ] **Step 4: Verify the test passes**

Run: `npm test`
Expected: all passing.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/overlay-state.js scripts/desktop/overlay-state.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): overlay-state default for the Tyres widget (260x260)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: `bridge.js` — `pushTyres` interval + cleanup

**Files:**
- Modify: `scripts/live/bridge.js`

- [ ] **Step 1: Update the wire-format comment**

In `scripts/live/bridge.js`, find this exact line:

```js
//   fuel frame:      { kind: 'fuel', current, avgPerLap, lapsThisStint, sessionType, lapsRemainInSession, lapsLeftAtPace, refuelToFinish } — every 500 ms
```

Replace with:

```js
//   fuel frame:      { kind: 'fuel', current, avgPerLap, lapsThisStint, sessionType, lapsRemainInSession, lapsLeftAtPace, refuelToFinish } — every 500 ms
//   tyres frame:     { kind: 'tyres', lf:[i,m,o], rf:[i,m,o], lr:[i,m,o], rr:[i,m,o] } — every 200 ms; °C
```

- [ ] **Step 2: Add module-scope tyres state**

In `scripts/live/bridge.js`, find this exact block:

```js
let lastFuel = null;      // { kind:'fuel', current, avgPerLap, ... }
let relativeInterval = null;
let fuelInterval = null;
```

Replace with:

```js
let lastFuel = null;      // { kind:'fuel', current, avgPerLap, ... }
let lastTyres = null;     // { kind:'tyres', lf, rf, lr, rr } — every 200 ms
let relativeInterval = null;
let fuelInterval = null;
let tyresInterval = null;</n
```

- [ ] **Step 3: Add the `pushTyres` function**

In `scripts/live/bridge.js`, find the existing `pushFuel()` definition. Locate its closing `}` brace (the last line of the function). Immediately AFTER that closing brace, insert this new function:

```js
function tempOrNull(arr) {
  if (!arr || typeof arr[0] !== 'number' || !Number.isFinite(arr[0])) return null;
  return arr[0];
}

function pushTyres() {
  if (!ir) return;
  if (!onTrack) return;  // skip when player is in menus/garage (same reasoning as pushRelative)
  try {
    // iRacing's L_FTEMP_CL/CM/CR are labelled by their position on the car's
    // reference frame: CL = closer to the LEFT side of the car, CR = closer
    // to the RIGHT side. The widget consumes [inner, middle, outer] per tyre,
    // so for left-side tyres CR is the inner (toward car centre) and for
    // right-side tyres CL is the inner. This per-side flip happens here so
    // the widget can render all four tyres with a consistent shape.
    const lfCL = tempOrNull(ir.get(VARS.L_FTEMP_CL));
    const lfCM = tempOrNull(ir.get(VARS.L_FTEMP_CM));
    const lfCR = tempOrNull(ir.get(VARS.L_FTEMP_CR));
    const rfCL = tempOrNull(ir.get(VARS.R_FTEMP_CL));
    const rfCM = tempOrNull(ir.get(VARS.R_FTEMP_CM));
    const rfCR = tempOrNull(ir.get(VARS.R_FTEMP_CR));
    const lrCL = tempOrNull(ir.get(VARS.L_RTEMP_CL));
    const lrCM = tempOrNull(ir.get(VARS.L_RTEMP_CM));
    const lrCR = tempOrNull(ir.get(VARS.L_RTEMP_CR));
    const rrCL = tempOrNull(ir.get(VARS.R_RTEMP_CL));
    const rrCM = tempOrNull(ir.get(VARS.R_RTEMP_CM));
    const rrCR = tempOrNull(ir.get(VARS.R_RTEMP_CR));
    const frame = {
      kind: 'tyres',
      // [inner, middle, outer]
      lf: [lfCR, lfCM, lfCL],   // left-front: CR=inner, CL=outer
      rf: [rfCL, rfCM, rfCR],   // right-front: CL=inner, CR=outer
      lr: [lrCR, lrCM, lrCL],   // left-rear: CR=inner, CL=outer
      rr: [rrCL, rrCM, rrCR],   // right-rear: CL=inner, CR=outer
    };
    lastTyres = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop surfaces disconnects */ }
}
```

- [ ] **Step 4: Start / stop the interval on connect / disconnect**

In `scripts/live/bridge.js`, find this exact block (the iRacing-connect block inside `tryConnect`):

```js
    pushFuel();
    fuelInterval = setInterval(pushFuel, 500);
    startTelemetry();
```

Replace with:

```js
    pushFuel();
    fuelInterval = setInterval(pushFuel, 500);
    pushTyres();
    tyresInterval = setInterval(pushTyres, 200);
    startTelemetry();
```

Then find this exact block (the disconnect-cleanup block inside the telemetry interval's catch handler):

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

Replace with:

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
      fuelState.lapDeltas = [];
      fuelState.lastFuelAtLap = null;
      fuelState.lastLapNum = null;
      ir = null;
```

- [ ] **Step 5: Send cached tyres to new clients**

In `scripts/live/bridge.js`, find this exact block (inside `wss.on('connection')`):

```js
  if (lastWeather)  ws.send(JSON.stringify(lastWeather));
  if (lastRoster)   ws.send(JSON.stringify(lastRoster));
  if (lastRelative) ws.send(JSON.stringify(lastRelative));
  if (lastFuel)     ws.send(JSON.stringify(lastFuel));
```

Replace with:

```js
  if (lastWeather)  ws.send(JSON.stringify(lastWeather));
  if (lastRoster)   ws.send(JSON.stringify(lastRoster));
  if (lastRelative) ws.send(JSON.stringify(lastRelative));
  if (lastFuel)     ws.send(JSON.stringify(lastFuel));
  if (lastTyres)    ws.send(JSON.stringify(lastTyres));
```

- [ ] **Step 6: Syntax check + run tests**

Run: `node -c scripts/live/bridge.js && npm test 2>&1 | tail -5`
Expected: bridge syntax OK; tests pass (no new tests; widget verifies integration).

- [ ] **Step 7: Commit**

```bash
git add scripts/live/bridge.js
git commit -m "$(cat <<'EOF'
feat(live): bridge emits tyres frame every 200 ms

New {kind:'tyres', lf, rf, lr, rr} frame with each tyre's
[inner, middle, outer] tread temperatures in Celsius (12 channels:
L/R × F/R × CL/CM/CR). The bridge does the per-side flip of CL/CR
(track-relative left/right) into the per-tyre inner/outer order so
the widget can render all four tyres with a uniform shape. Skips the
read when the player is off track. Cached so reconnecting clients see
the latest immediately; cleared on disconnect.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: `widgets/tyres.html` — overlay UI

**Files:**
- Create: `widgets/tyres.html`

- [ ] **Step 1: Create the widget**

Write `widgets/tyres.html` with this exact content:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Primus &mdash; Tyres</title>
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
    top: 28px; left: 12px; right: 12px; bottom: 12px;
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-template-rows: 1fr 1fr;
    gap: 14px 18px;
  }
  .tyre {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    border-radius: 4px;
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.1);
  }
  .tyre .zone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 16px;
    font-weight: 700;
    color: #0e0e14;
    font-variant-numeric: tabular-nums;
    padding: 6px 0;
  }
  .zone.t-cold    { background: #1f5fbf; color: #fff; }
  .zone.t-warming { background: #3bb1c4; color: #0e0e14; }
  .zone.t-optimal { background: #57c25b; color: #0e0e14; }
  .zone.t-warm    { background: #e0c041; color: #0e0e14; }
  .zone.t-hot     { background: #d6534b; color: #fff; }
  .zone.t-empty   { background: rgba(255, 255, 255, 0.08); color: rgba(255, 255, 255, 0.45); }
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
  <div class="heading">Tyres</div>
  <div class="grid">
    <div class="tyre" id="lf"></div>
    <div class="tyre" id="rf"></div>
    <div class="tyre" id="lr"></div>
    <div class="tyre" id="rr"></div>
  </div>
  <div class="status"></div>
<script>
// Inline copy of scripts/desktop/tyres-core.js — keeps the widget
// dependency-free (single-file pattern shared with other widgets).
function colorForTemp(c,optimalMin,optimalMax){
  if(optimalMin==null)optimalMin=80;
  if(optimalMax==null)optimalMax=100;
  if(typeof c!=='number'||!Number.isFinite(c))return 'empty';
  if(c<optimalMin-20)return 'cold';
  if(c<optimalMin)return 'warming';
  if(c<=optimalMax)return 'optimal';
  if(c<=optimalMax+10)return 'warm';
  return 'hot';
}
function formatTemp(c,units){
  if(typeof c!=='number'||!Number.isFinite(c))return '—';
  if(units==='imperial')return Math.round(c*9/5+32)+'°F';
  return Math.round(c)+'°C';
}

var STATE={ws:null,_reconnect:0,tyres:null,units:'metric',optimalMin:80,optimalMax:100,_lastHtml:''};

function setStatus(cls){
  document.body.classList.remove('bridge-offline','waiting','live');
  if(cls)document.body.classList.add(cls);
}

// LF / LR render outer on the LEFT side of the cell; RF / RR render outer
// on the RIGHT. The data always arrives [inner, middle, outer]; we just
// reverse the rendered order for left-side tyres so the visual matches the
// car's geometry.
var TYRE_LAYOUTS = {
  lf: 'outer-first',  // outer | middle | inner
  rf: 'inner-first',  // inner | middle | outer
  lr: 'outer-first',
  rr: 'inner-first',
};

function renderTyre(idEl,zones){
  var orderInnerToOuter=Array.isArray(zones)?zones:[null,null,null];
  var renderOrder=TYRE_LAYOUTS[idEl]==='outer-first'
    ? [orderInnerToOuter[2],orderInnerToOuter[1],orderInnerToOuter[0]]
    : [orderInnerToOuter[0],orderInnerToOuter[1],orderInnerToOuter[2]];
  var html='';
  for(var i=0;i<3;i++){
    var t=renderOrder[i];
    var cls=colorForTemp(t,STATE.optimalMin,STATE.optimalMax);
    html+='<div class="zone t-'+cls+'">'+formatTemp(t,STATE.units)+'</div>';
  }
  return html;
}

function render(){
  if(!STATE.tyres){
    setStatus('waiting');
    var html=renderTyre('lf',null)+renderTyre('rf',null)+renderTyre('lr',null)+renderTyre('rr',null);
    if(html===STATE._lastHtml)return;
    STATE._lastHtml=html;
    document.getElementById('lf').innerHTML=renderTyre('lf',null);
    document.getElementById('rf').innerHTML=renderTyre('rf',null);
    document.getElementById('lr').innerHTML=renderTyre('lr',null);
    document.getElementById('rr').innerHTML=renderTyre('rr',null);
    return;
  }
  setStatus('live');
  var lf=renderTyre('lf',STATE.tyres.lf);
  var rf=renderTyre('rf',STATE.tyres.rf);
  var lr=renderTyre('lr',STATE.tyres.lr);
  var rr=renderTyre('rr',STATE.tyres.rr);
  var combined=lf+rf+lr+rr;
  if(combined===STATE._lastHtml)return;
  STATE._lastHtml=combined;
  document.getElementById('lf').innerHTML=lf;
  document.getElementById('rf').innerHTML=rf;
  document.getElementById('lr').innerHTML=lr;
  document.getElementById('rr').innerHTML=rr;
}

function connect(){
  setStatus('bridge-offline');
  var ws;try{ws=new WebSocket('ws://127.0.0.1:8088');}catch(_){scheduleReconnect();return;}
  STATE.ws=ws;
  ws.onopen=function(){if(STATE.ws!==ws)return;setStatus(STATE.tyres?'live':'waiting');};
  ws.onmessage=function(ev){
    if(STATE.ws!==ws)return;
    var o;try{o=JSON.parse(ev.data);}catch(_){return;}
    if(!o||typeof o!=='object')return;
    if(o.kind==='status'){
      if(!o.iracing){setStatus('bridge-offline');}
      else if(!STATE.tyres){setStatus('waiting');}
      return;
    }
    if(o.kind==='tyres'){STATE.tyres=o;render();return;}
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
  var dirty=false;
  if(typeof cfg.optimalMin==='number'&&cfg.optimalMin>=40&&cfg.optimalMin<=140){
    STATE.optimalMin=cfg.optimalMin;dirty=true;
  }
  if(typeof cfg.optimalMax==='number'&&cfg.optimalMax>=40&&cfg.optimalMax<=140){
    STATE.optimalMax=cfg.optimalMax;dirty=true;
  }
  if(dirty){STATE._lastHtml='';render();}
}
if(window.primusOverlay&&typeof window.primusOverlay.onConfig==='function'){
  window.primusOverlay.onConfig(applyConfig);
}
if(window.primusOverlay&&typeof window.primusOverlay.getUnits==='function'){
  window.primusOverlay.getUnits().then(function(u){STATE.units=u||'metric';STATE._lastHtml='';render();});
  if(typeof window.primusOverlay.onUnitsChange==='function'){
    window.primusOverlay.onUnitsChange(function(u){STATE.units=u||'metric';STATE._lastHtml='';render();});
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
render();
connect();
</script>
</body>
</html>
```

- [ ] **Step 2: Verify tests still pass**

Run: `npm test`
Expected: still passing (no new tests; this is a UI file).

- [ ] **Step 3: Commit**

```bash
git add widgets/tyres.html
git commit -m "$(cat <<'EOF'
feat(overlay): Tyres widget — 4-corner car layout with color-coded zones

widgets/tyres.html: small frameless overlay with 4 tyre cells in a 2x2
grid mirroring the car (LF top-left, RF top-right, LR bottom-left, RR
bottom-right). Each cell is 3 strips (inner / middle / outer) colored
by the configurable optimal-range thresholds — cold blue → warming
cyan → optimal green → warm yellow → hot red. Picks up the global
metric / imperial units preference (formats °C or °F).

LF / LR render outer-on-left, RF / RR render outer-on-right so the
visual matches what the driver sees through the window. The data
always arrives [inner, middle, outer] from the bridge; the widget
just reverses the order for left-side tyres at render time.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: `index.html` — register Tyres in `OVERLAYS_AVAILABLE`

**Files:**
- Modify: `index.html`

- [ ] **Step 1: Append the Tyres entry**

In `index.html`, find this exact block (the existing Fuel entry — the LAST entry in `OVERLAYS_AVAILABLE`):

```js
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

Replace with:

```js
  { name: 'fuel', title: 'Fuel', subtitle: 'Current fuel, per-lap avg, laps left, refuel-to-finish + a manual target.',
    config: [
      { type:'opacity' },
      { type:'color',  key:'bg',     label:'Background' },
      { type:'color',  key:'hl',     label:'Highlight color' },
      { type:'number', key:'target', label:'Fuel target (L)', min:0, max:200, def:0 }
    ]
  },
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

- [ ] **Step 2: Run tests**

Run: `npm test`
Expected: all passing.

- [ ] **Step 3: Commit**

```bash
git add index.html
git commit -m "$(cat <<'EOF'
feat(ui): Tyres row added to Primus Live page

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 4: Report user-facing verification steps**

In your final report, include verbatim:

1. Close Primus, double-click `Primus.lnk`.
2. ☰ → Primus Live → enable **Tyres**.
3. Get into iRacing. Tyres overlay should appear with 4 tyre cells, each showing 3 colored zones with temperature numbers.
4. Drive an out-lap: cells start blue (cold), shift through cyan as the tyres warm.
5. Push hard for a few corners: cells turn green, then yellow if heated heavily.
6. Expand the Tyres row in the Live page → drag the **Optimal min** / **Optimal max** sliders; the color band thresholds update live.
7. Flip Metric ↔ Imperial in the Primus header → cell numbers re-render as °C vs °F.
8. Quit iRacing → overlay auto-closes.

---

## Self-review notes (coverage against the spec)

- **§2 Architecture (pure helpers + bridge interval + widget WS client)** — Task 1 (helpers), Task 3 (bridge), Task 4 (widget). ✓
- **§3 Wire format (`{kind:'tyres', lf, rf, lr, rr}` per-tyre `[inner, middle, outer]`)** — Task 3 Step 3 builds the frame in exactly this shape, including the per-side CL/CR flip from the L/M/R table in the spec. ✓
- **§4 `colorForTemp` / `formatTemp`** — Task 1 implementation + 11 unit tests cover every listed behaviour. ✓
- **§5 Visual layout (4-corner grid, 3-zone strips, color palette, outer-on-the-edge rendering)** — Task 4 CSS + `TYRE_LAYOUTS` map. ✓
- **§6 `OVERLAYS_AVAILABLE` entry with `optimalMin` / `optimalMax` number sliders** — Task 5 exactly matches. The existing `'number'`-typed control from Standings handles them. ✓
- **§8 Default size 260×260 in overlay-state** — Task 2. ✓
- **§9 Edge handling (no temps yet → empty grey cells, off-track → bridge skips, units conversion)** — Task 3 (off-track skip), Task 4 (empty-band rendering, units subscription). ✓
- **§12 Testing (11 tyres-core tests + 1 overlay-state test, plus manual smoke)** — Task 1 + Task 2 cover automated; Task 5 Step 4 covers manual. ✓
- **§13 Build order** — Tasks 1→2→3→4→5 mirror the spec ordering. ✓

**Placeholder scan:** no TBD / TODO / "add appropriate". Every code block is concrete; every command has an expected outcome.

**Name consistency:**
- `colorForTemp(c, optimalMin, optimalMax)` and `formatTemp(c, units)` — same signatures in Task 1 implementation and Task 4 inline copy.
- Frame key `'tyres'`, per-tyre array shape `[inner, middle, outer]`, tyre keys `lf` / `rf` / `lr` / `rr` — used identically in Tasks 3 and 4.
- CSS classes `.t-cold` / `.t-warming` / `.t-optimal` / `.t-warm` / `.t-hot` / `.t-empty` — defined once in Task 4 CSS, referenced by `colorForTemp`'s return values.
- Config keys `bg` / `opacity` / `hl` / `optimalMin` / `optimalMax` — defined once in Task 5 schema, consumed in Task 4 `applyConfig`.
