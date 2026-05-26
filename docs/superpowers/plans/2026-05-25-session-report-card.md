# Session Report Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> The pure-logic tasks (Tasks 1 & 2) use TDD with node:test. The viewer rendering tasks (Tasks 3–8) modify `index.html` (no browser test harness in this project, consistent with the rest of the viewer) and use JS-parse + manual-browser checks for verification.

**Goal:** Add a Session Report page (opened from a "Session Report ▸" button on the loaded telemetry view) that summarises the loaded session: header stats, a pace-plus-fuel chart with tyre-deg and fuel-use trends, a driver-inputs %, and a lap-by-lap table.

**Architecture:** Same page-mode pattern as the Track Map. A new `TEL.reportPage` flag branches the top of `renderTelemetry` into `renderReportPage(b)`. All analysis math lives in a pure `scripts/telemetry/report-core.js` module (unit-tested with node:test); the viewer wires those helpers to the rendered canvas/HTML. One converter change adds `FuelLevel` so the fuel parts work on newly-recorded sessions; existing files keep working with the fuel parts hidden.

**Tech Stack:** Plain HTML/CSS/JS inside `index.html`; HTML5 Canvas 2D; Node ESM for the `scripts/telemetry/*` modules + node:test. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-05-25-session-report-card-design.md`

---

## Integration facts (from the existing code)

- **Page-mode pattern** (proven by Track Map): `TEL.mapPage` boolean → `if(TEL.mapPage){renderMapPage(b);return;}` at the top of `renderTelemetry`. We mirror it with `TEL.reportPage` and `renderReportPage(b)`.
- **Trace-page header ctrls** end with `+'<span class="tel-reload" onclick="telReset()">Load another file</span>' +((... lat/lon ...)?'<button class="tel-mapbtn" onclick="telOpenMap()">…Track Map</button>':'');` — we insert the "Session Report" button next to the Track Map button.
- **Lap completion** is already corrected by `telFixComplete(laps)` in `telNormalize` (partial-lap fix) — `lap.complete` is trustworthy here.
- **Optimal lap** is precomputed at load: `TEL.session.optimal = telBuildOptimalLap()`.
- **Converter `SCALAR` map** in `scripts/telemetry/convert.js` lists per-sample channels with `{ v: '<iRacingVarName>', fn }`. Adding `fuel` there is one line; existing tests use synthetic `.ibt` buffers built by `fake-ibt.js`.
- **Existing tests run via:** `npm test` (= `node --test "scripts/**/*.test.js"`).

---

### Task 1: Converter emits the `fuel` channel

**Files:**
- Modify: `scripts/telemetry/convert.js` (SCALAR map)
- Modify: `scripts/telemetry/convert.test.js` (fixture + assertions)

- [ ] **Step 1: Add a failing test in convert.test.js**

In the existing `threeLapBuffer()` helper, add a `FuelLevel` channel to the `makeFakeIbt` vars list. Find:

```js
    { name: 'Gear', type: I, values: [4, 5, 3, 3, 4, 5] },
    { name: 'RPM', type: F, values: [6000, 7000, 4500, 4600, 6200, 7100] },
```

Insert right after the RPM line:

```js
    { name: 'FuelLevel', type: F, values: [60, 58, 55, 52, 48, 45] },
```

In `test('convert applies unit conversions and channel mapping', ...)` find the line:

```js
  assert.deepEqual(json.channels.rpm, [6000, 7000]);
```

Insert right after it:

```js
  assert.deepEqual(json.channels.fuel, [60, 58]);          // FuelLevel passthrough (2dp)
```

In the convertSession test, find:

```js
  assert.deepEqual(json.laps[0].channels.tyreTemp.LF, [80, 82]);
```

Insert right after it:

```js
  assert.deepEqual(json.laps[0].channels.fuel, [60, 58]);
```

- [ ] **Step 2: Run the tests to verify they fail**

```
npm test
```

Expected: the two new assertions fail because `channels.fuel` is `undefined` (the converter doesn't extract it yet).

- [ ] **Step 3: Add `fuel` to the converter SCALAR map**

Open `scripts/telemetry/convert.js`, find:

```js
  steering: { v: 'SteeringWheelAngle', fn: (x) => round(x * 180 / Math.PI, 1) }, // rad -> deg
```

Insert right after it:

```js
  fuel:     { v: 'FuelLevel',          fn: (x) => round(x, 2) },                  // litres
```

- [ ] **Step 4: Run tests to verify they pass**

```
npm test
```

Expected: 36/36 pass (was 34 + the two new assertions). All previous tests still green.

- [ ] **Step 5: Commit**

```
git add scripts/telemetry/convert.js scripts/telemetry/convert.test.js
git commit -m "feat(telemetry): converter emits fuel channel from FuelLevel"
```

---

### Task 2: `report-core.js` pure helpers + tests

**Files:**
- Create: `scripts/telemetry/report-core.js`
- Create: `scripts/telemetry/report-core.test.js`

- [ ] **Step 1: Write the failing tests**

Create `scripts/telemetry/report-core.test.js` with:

```js
// scripts/telemetry/report-core.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lapMs, stdev, mean, linearTrend, inputPercents, fuelUsePerLap, bestLap,
} from './report-core.js';

test('lapMs parses "m:ss.mmm" to milliseconds', () => {
  assert.equal(lapMs('1:31.500'), 91500);
  assert.equal(lapMs('0:55.033'), 55033);
  assert.equal(lapMs(null), Infinity);
  assert.equal(lapMs('garbage'), Infinity);
});

test('mean returns the average, or null for empty', () => {
  assert.equal(mean([1, 2, 3, 4]), 2.5);
  assert.equal(mean([]), null);
});

test('stdev returns std-dev, or null for <2 values', () => {
  assert.ok(Math.abs(stdev([2, 4, 4, 4, 5, 5, 7, 9]) - 2) < 1e-9);
  assert.equal(stdev([5]), null);
  assert.equal(stdev([]), null);
});

test('linearTrend returns slope of a known line', () => {
  assert.ok(Math.abs(linearTrend([1, 2, 3, 4], [10, 12, 14, 16]) - 2) < 1e-9);
  assert.equal(linearTrend([1], [10]), null);              // needs >=2 points
  assert.equal(linearTrend([], []), null);
});

test('inputPercents counts thr/brk/coast fractions summing to 1', () => {
  // 10 samples: 4 throttle (>0.5), 2 brake (>0.05), 4 coasting
  const thr = [0.9, 0.9, 0.8, 0.7, 0, 0, 0,   0,   0,   0];
  const brk = [0,   0,   0,   0,   0, 0, 0.2, 0.5, 0,   0];
  const r = inputPercents(thr, brk);
  assert.ok(Math.abs(r.thr - 0.4) < 1e-9);
  assert.ok(Math.abs(r.brk - 0.2) < 1e-9);
  assert.ok(Math.abs(r.coast - 0.4) < 1e-9);
  assert.ok(Math.abs((r.thr + r.brk + r.coast) - 1) < 1e-9);
});

test('inputPercents on empty inputs returns zeros', () => {
  const r = inputPercents([], []);
  assert.deepEqual(r, { thr: 0, brk: 0, coast: 0 });
});

test('fuelUsePerLap averages start-of-lap fuel drops over complete laps', () => {
  const laps = [
    { complete: true,  channels: { fuel: [60, 58, 56] } },  // start 60
    { complete: true,  channels: { fuel: [56, 54, 52] } },  // start 56 -> dropped 4
    { complete: true,  channels: { fuel: [53, 51, 49] } },  // start 53 -> dropped 3
    { complete: false, channels: { fuel: [50, 49] } },      // incomplete, skipped
  ];
  // drops: 60->56 = 4, 56->53 = 3 ; avg = 3.5
  assert.ok(Math.abs(fuelUsePerLap(laps) - 3.5) < 1e-9);
});

test('fuelUsePerLap returns null when fuel data is missing', () => {
  const laps = [
    { complete: true, channels: {} },
    { complete: true, channels: {} },
  ];
  assert.equal(fuelUsePerLap(laps), null);
});

test('bestLap returns the fastest complete lap', () => {
  const laps = [
    { complete: true,  lapTime: '1:33.000' },
    { complete: true,  lapTime: '1:31.500' },
    { complete: false, lapTime: '0:50.000' },                // partial — ignored
    { complete: true,  lapTime: '1:32.100' },
  ];
  assert.equal(bestLap(laps).lapTime, '1:31.500');
});

test('bestLap returns null when no complete laps', () => {
  assert.equal(bestLap([{ complete: false, lapTime: '0:50' }]), null);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```
npm test
```

Expected: all tests in `report-core.test.js` fail with `ERR_MODULE_NOT_FOUND` (the file doesn't exist yet).

- [ ] **Step 3: Create the module with the implementations**

Create `scripts/telemetry/report-core.js` with:

```js
// scripts/telemetry/report-core.js
// Pure analysis helpers for the Session Report Card (no DOM, no I/O).

// Parse "m:ss.mmm" lap time into milliseconds. Returns Infinity for invalid input.
export function lapMs(str) {
  if (!str) return Infinity;
  const m = /(\d+):(\d+(?:\.\d+)?)/.exec(String(str));
  return m ? (+m[1]) * 60000 + (+m[2]) * 1000 : Infinity;
}

export function mean(xs) {
  if (!xs || !xs.length) return null;
  let s = 0;
  for (const v of xs) s += v;
  return s / xs.length;
}

// Population std-dev. Returns null if fewer than 2 values (not enough to spread).
export function stdev(xs) {
  if (!xs || xs.length < 2) return null;
  const m = mean(xs);
  let s = 0;
  for (const v of xs) { const d = v - m; s += d * d; }
  return Math.sqrt(s / xs.length);
}

// Least-squares slope of ys against xs. Returns null if fewer than 2 points.
export function linearTrend(xs, ys) {
  if (!xs || !ys || xs.length < 2 || ys.length < 2) return null;
  const n = Math.min(xs.length, ys.length);
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
  const denom = (n * sxx - sx * sx);
  if (denom === 0) return null;
  return (n * sxy - sx * sy) / denom;
}

// Fractions of samples on throttle (>0.5), on brake (>0.05), and coasting (rest).
export function inputPercents(throttle, brake) {
  const t = throttle || [], b = brake || [];
  const n = Math.max(t.length, b.length);
  if (!n) return { thr: 0, brk: 0, coast: 0 };
  let thr = 0, brk = 0;
  for (let i = 0; i < n; i++) {
    const ti = t[i], bi = b[i];
    if (bi != null && bi > 0.05) brk++;
    else if (ti != null && ti > 0.5) thr++;
  }
  return { thr: thr / n, brk: brk / n, coast: (n - thr - brk) / n };
}

// Mean fuel drop between consecutive complete laps' start-of-lap fuel.
// Returns null if fewer than 2 complete laps carry a fuel channel.
export function fuelUsePerLap(laps) {
  const drops = [];
  for (let i = 0; i < laps.length - 1; i++) {
    const a = laps[i], b = laps[i + 1];
    if (!a.complete || !b.complete) continue;
    const fa = a.channels && a.channels.fuel, fb = b.channels && b.channels.fuel;
    if (!fa || !fb || fa.length === 0 || fb.length === 0) continue;
    const drop = fa[0] - fb[0];
    if (Number.isFinite(drop)) drops.push(drop);
  }
  return drops.length ? mean(drops) : null;
}

// Fastest complete lap by lap-time string. Returns null if none.
export function bestLap(laps) {
  let best = null, bt = Infinity;
  for (const L of laps) {
    if (!L.complete) continue;
    const t = lapMs(L.lapTime);
    if (t < bt) { bt = t; best = L; }
  }
  return best;
}
```

- [ ] **Step 4: Run tests to verify they pass**

```
npm test
```

Expected: 46/46 pass (the 36 from Task 1 + the 10 new ones).

- [ ] **Step 5: Commit**

```
git add scripts/telemetry/report-core.js scripts/telemetry/report-core.test.js
git commit -m "feat(telemetry): report-core pure helpers (stdev, linearTrend, inputs, fuelUse)"
```

---

### Task 3: Page-mode plumbing + "Session Report" button + shell

**Files:**
- Modify: `index.html` (TEL state, `renderTelemetry` branch, trace-page ctrls, new `renderReportPage`/`telOpenReport`/`telCloseReport` functions, fuel in `makeSampleLap`, CSS)

- [ ] **Step 1: Add `reportPage` to TEL state**

Find this line (state declaration near the top of the telemetry block):

```js
var TEL={session:null,lapIdx:0,toggles:{gear:true,steering:true,delta:true,rpm:false,gforce:false,load:false,temps:false,tyreSplit:true},view:null,compare:null,_drag:null,_fastIdx:0,colA:'#A78BFA',colB:'#ffd24a',mapPage:false,mapZoom:{z:1,px:0,py:0},_mapDrag:null};
```

Replace it with (adds `reportPage:false`):

```js
var TEL={session:null,lapIdx:0,toggles:{gear:true,steering:true,delta:true,rpm:false,gforce:false,load:false,temps:false,tyreSplit:true},view:null,compare:null,_drag:null,_fastIdx:0,colA:'#A78BFA',colB:'#ffd24a',mapPage:false,mapZoom:{z:1,px:0,py:0},_mapDrag:null,reportPage:false};
```

- [ ] **Step 2: Branch `renderTelemetry` into the report page when active**

Find the top of `renderTelemetry`:

```js
function renderTelemetry(){
  var b=document.getElementById('telBody');if(!b)return;
  if(TEL.mapPage){renderMapPage(b);return;}
  var meta=TEL.session.meta||{}, laps=TEL.session.laps;
```

Replace those four lines with:

```js
function renderTelemetry(){
  var b=document.getElementById('telBody');if(!b)return;
  if(TEL.mapPage){renderMapPage(b);return;}
  if(TEL.reportPage){renderReportPage(b);return;}
  var meta=TEL.session.meta||{}, laps=TEL.session.laps;
```

- [ ] **Step 3: Add the "Session Report" button to the trace-page ctrls**

Find this exact line (just before "Load another file"):

```js
    +((telHas(curLap().channels.lat)&&telHas(curLap().channels.lon))?'<button class="tel-mapbtn" onclick="telOpenMap()">&#9678; Track Map</button>':'');
```

Replace with (adds the report button immediately before the map button):

```js
    +'<button class="tel-mapbtn" onclick="telOpenReport()">&#9636; Session Report</button>'
    +((telHas(curLap().channels.lat)&&telHas(curLap().channels.lon))?'<button class="tel-mapbtn" onclick="telOpenMap()">&#9678; Track Map</button>':'');
```

- [ ] **Step 4: Inline the report-core helpers in the script**

The viewer is single-file (no module imports). Re-implement the helpers inline so the page works as `file://`. Find the line:

```js
function telOpenMap(){TEL.mapPage=true;TEL.mapZoom={z:1,px:0,py:0};renderTelemetry();}
```

Insert these helper functions immediately BEFORE it:

```js
function telReportMean(xs){if(!xs||!xs.length)return null;var s=0;for(var i=0;i<xs.length;i++)s+=xs[i];return s/xs.length;}
function telReportStdev(xs){if(!xs||xs.length<2)return null;var m=telReportMean(xs),s=0;for(var i=0;i<xs.length;i++){var d=xs[i]-m;s+=d*d;}return Math.sqrt(s/xs.length);}
function telReportTrend(xs,ys){if(!xs||!ys||xs.length<2||ys.length<2)return null;var n=Math.min(xs.length,ys.length),sx=0,sy=0,sxx=0,sxy=0;for(var i=0;i<n;i++){sx+=xs[i];sy+=ys[i];sxx+=xs[i]*xs[i];sxy+=xs[i]*ys[i];}var d=n*sxx-sx*sx;return d===0?null:(n*sxy-sx*sy)/d;}
function telReportInputs(t,b){t=t||[];b=b||[];var n=Math.max(t.length,b.length);if(!n)return {thr:0,brk:0,coast:0};var th=0,br=0;for(var i=0;i<n;i++){var ti=t[i],bi=b[i];if(bi!=null&&bi>0.05)br++;else if(ti!=null&&ti>0.5)th++;}return {thr:th/n,brk:br/n,coast:(n-th-br)/n};}
function telReportFuelUse(laps){var drops=[];for(var i=0;i<laps.length-1;i++){var a=laps[i],c=laps[i+1];if(!a.complete||!c.complete)continue;var fa=a.channels&&a.channels.fuel,fb=c.channels&&c.channels.fuel;if(!fa||!fb||!fa.length||!fb.length)continue;var dr=fa[0]-fb[0];if(isFinite(dr))drops.push(dr);}return drops.length?telReportMean(drops):null;}
function telReportBest(laps){var best=null,bt=Infinity;for(var i=0;i<laps.length;i++){var L=laps[i];if(!L.complete)continue;var t=lapMs(L.lapTime);if(t<bt){bt=t;best=L;}}return best;}
```

- [ ] **Step 5: Add open/close handlers + the shell render function**

Find the line:

```js
function telCloseMap(){TEL.mapPage=false;renderTelemetry();}
```

Insert immediately after it:

```js
function telOpenReport(){TEL.reportPage=true;renderTelemetry();}
function telCloseReport(){TEL.reportPage=false;renderTelemetry();}
function renderReportPage(b){
  var meta=TEL.session.meta||{};
  var ctrls='<span class="tel-reload" onclick="telCloseReport()">&#9666; Back to traces</span>';
  b.innerHTML='<div class="tel-head"><div class="tel-meta"><b>'+repEsc(meta.car||'?')+'</b> &middot; '+repEsc(meta.track||'?')+' &mdash; Session Report</div>'
    +'<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">'+ctrls+'</div></div>'
    +'<div id="telReportBody"></div>';
  telReportRender();
}
function telReportRender(){
  var host=document.getElementById('telReportBody');if(!host)return;
  host.innerHTML='<div class="tel-rep-head"></div>'
    +'<div class="tel-rep-pace"></div>'
    +'<div class="tel-rep-inputs"></div>'
    +'<div class="tel-rep-table"></div>';
}
```

(The four inner sections are populated by Tasks 4–7. This step just stands up the empty shell so the page is reachable.)

- [ ] **Step 6: Add the synthetic fuel channel to `makeSampleLap`**

Find this line in `makeSampleLap`:

```js
  var dist=[],time=[],speed=[],gear=[],latG=[],longG=[],throttle=[],brake=[],steer=[],rpm=[],mlat=[],mlon=[];
```

Replace with (adds `fuel=[]`):

```js
  var dist=[],time=[],speed=[],gear=[],latG=[],longG=[],throttle=[],brake=[],steer=[],rpm=[],mlat=[],mlon=[],fuel=[];
```

Find inside the loop:

```js
    mlon.push(Math.round((5.97+gX/(111320*glk))*1e6)/1e6);
```

Insert immediately after it (fuel drops from 65 L to ~52 L over the lap as a synthetic curve):

```js
    fuel.push(Math.round((65-f*13)*100)/100);
```

Find:

```js
    channels:{throttle:throttle,brake:brake,speed:speed,gear:gear,rpm:rpm,steering:steer,latG:latG,longG:longG,lat:mlat,lon:mlon,tyreTemp:tt,tyreLoad:tl}};
```

Replace with (adds `fuel:fuel`):

```js
    channels:{throttle:throttle,brake:brake,speed:speed,gear:gear,rpm:rpm,steering:steer,latG:latG,longG:longG,lat:mlat,lon:mlon,fuel:fuel,tyreTemp:tt,tyreLoad:tl}};
```

- [ ] **Step 7: Add CSS for the report page**

Find the existing `.tel-map-wrap.tel-map-big{...}` CSS rule. Insert immediately after it:

```css
.tel-rep-head{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:8px 0 14px;}
.tel-rep-card{background:var(--s1);border:1px solid var(--b1);border-radius:8px;padding:12px 14px;}
.tel-rep-card .l{font-size:0.66rem;text-transform:uppercase;letter-spacing:0.08em;color:var(--mut2);}
.tel-rep-card .v{font-family:'Barlow Condensed',sans-serif;font-weight:700;font-size:1.45rem;color:var(--txt);margin-top:2px;}
.tel-rep-card .s{font-size:0.78rem;color:var(--mut2);margin-top:2px;}
.tel-rep-pace{background:var(--s1);border:1px solid var(--b1);border-radius:8px;padding:10px 12px;margin-bottom:14px;}
.tel-rep-pace canvas{display:block;width:100%;}
.tel-rep-pace-trends{display:flex;gap:18px;flex-wrap:wrap;font-size:0.85rem;color:var(--txt);margin-top:8px;}
.tel-rep-pace-trends b{color:var(--acc2);}
.tel-rep-inputs{margin-bottom:14px;}
.tel-rep-inputs .bar{display:flex;height:18px;border-radius:4px;overflow:hidden;border:1px solid var(--b1);}
.tel-rep-inputs .bar span{display:block;color:#0b0e16;font-size:0.72rem;text-align:center;line-height:18px;font-weight:700;}
.tel-rep-inputs .lg{display:flex;gap:14px;font-size:0.82rem;color:var(--mut2);margin-top:6px;}
.tel-rep-table{background:var(--s1);border:1px solid var(--b1);border-radius:8px;overflow:hidden;}
.tel-rep-table table{width:100%;border-collapse:collapse;font-size:0.86rem;}
.tel-rep-table th,.tel-rep-table td{padding:6px 10px;text-align:left;border-bottom:1px solid var(--b1);}
.tel-rep-table th{font-size:0.7rem;text-transform:uppercase;letter-spacing:0.06em;color:var(--mut2);background:var(--s2);}
.tel-rep-table tr.fastest{background:rgba(167,139,250,0.07);}
.tel-rep-table tr.partial td{color:var(--mut2);font-style:italic;}
.tel-rep-fuelmiss{color:var(--mut2);font-size:0.82rem;margin-top:6px;font-style:italic;}
```

- [ ] **Step 8: Verify the page is reachable**

Run a JS-parse check:

```
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const m=h.match(/<script>([\s\S]*?)<\/script>/g);const body=m.map(s=>s.replace(/<\/?script>/g,'')).join('\n');new Function(body);console.log('JS OK')"
```

Expected: `JS OK`.

Manually: open `index.html` → Telemetry → **Load a sample lap** → click the new **"▢ Session Report"** button. You should see the header bar with "Session Report" and "◂ Back to traces". The body is empty (sections populated next tasks). Click back returns to traces.

- [ ] **Step 9: Commit**

```
git add index.html
git commit -m "feat(telemetry): Session Report page-mode plumbing + button + shell"
```

---

### Task 4: Header stats block

**Files:**
- Modify: `index.html` (populate `.tel-rep-head` in `telReportRender`)

- [ ] **Step 1: Replace `telReportRender` to fill in the head stats**

Find the existing `telReportRender` (added in Task 3) and replace its body with:

```js
function telReportRender(){
  var host=document.getElementById('telReportBody');if(!host)return;
  var laps=TEL.session.laps,complete=laps.filter(function(L){return L.complete;});
  var best=telReportBest(laps);
  var times=complete.map(function(L){return lapMs(L.lapTime);});
  var avg=telReportMean(times),sd=telReportStdev(times);
  var opt=TEL.session.optimal;
  function card(l,v,s){return '<div class="tel-rep-card"><div class="l">'+l+'</div><div class="v">'+v+'</div>'+(s?'<div class="s">'+s+'</div>':'')+'</div>';}
  function ms2s(ms){return ms==null||!isFinite(ms)?'—':fmtLapMs(ms);}
  var head=card('Fastest lap', best?repEsc(best.lapTime):'—', best?'Lap '+best.lap:'')
    +card('Theoretical optimal', opt?repEsc(opt.lapTime):'—', opt?'best sectors':'')
    +card('Average (complete)', avg!=null?ms2s(avg):'—', '')
    +card('Consistency (σ)', sd!=null?('±'+(sd/1000).toFixed(2)+' s'):'—', 'lower is better')
    +card('Laps', complete.length+' / '+laps.length, 'complete / total');
  host.innerHTML='<div class="tel-rep-head">'+head+'</div>'
    +'<div class="tel-rep-pace"></div>'
    +'<div class="tel-rep-inputs"></div>'
    +'<div class="tel-rep-table"></div>';
}
```

- [ ] **Step 2: JS parse**

```
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const m=h.match(/<script>([\s\S]*?)<\/script>/g);const body=m.map(s=>s.replace(/<\/?script>/g,'')).join('\n');new Function(body);console.log('JS OK')"
```

Expected: `JS OK`.

- [ ] **Step 3: Verify manually**

Reload → Telemetry → Load a sample lap → Session Report. You should see five cards: Fastest lap (with lap #), Theoretical optimal (or `—` for single-lap), Average, Consistency, Laps. Drop your real Fuji JSON in too — Fastest should read `1:31.500`, Laps should read `14 / 15` (one partial), Consistency a small `±` value in seconds.

- [ ] **Step 4: Commit**

```
git add index.html
git commit -m "feat(telemetry): Session Report header stats"
```

---

### Task 5: Pace + Fuel chart

**Files:**
- Modify: `index.html` (replace `.tel-rep-pace` placeholder; add `telReportDrawPace`)

- [ ] **Step 1: Replace `.tel-rep-pace` block in the host innerHTML**

Inside `telReportRender`, find the line:

```js
    +'<div class="tel-rep-pace"></div>'
```

Replace with:

```js
    +'<div class="tel-rep-pace"><canvas id="telRepPace"></canvas><div class="tel-rep-pace-trends" id="telRepTrends"></div></div>'
```

- [ ] **Step 2: Add `telReportDrawPace`**

After the closing `}` of `telReportRender`, insert:

```js
function telReportDrawPace(){
  var cv=document.getElementById('telRepPace');if(!cv)return;
  var laps=TEL.session.laps;
  var W=(cv.parentNode.clientWidth||640)-24, H=190, dpr=window.devicePixelRatio||1;
  cv.width=W*dpr;cv.height=H*dpr;cv.style.height=H+'px';
  var ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,W,H);
  var pad={l:46,r:46,t:14,b:24},plotW=W-pad.l-pad.r,plotH=H-pad.t-pad.b;
  // y-range for lap times (use complete laps; pad 5%)
  var times=laps.map(function(L){return L.complete?lapMs(L.lapTime):null;});
  var ts=times.filter(function(x){return x!=null;});
  if(!ts.length){ctx.fillStyle='#7a7a8c';ctx.font='12px Barlow';ctx.fillText('No complete laps to chart yet.',pad.l,pad.t+18);return;}
  var tmin=Math.min.apply(null,ts),tmax=Math.max.apply(null,ts),tpad=(tmax-tmin)*0.08||500;
  tmin-=tpad;tmax+=tpad;
  // x positions: one slot per lap
  var n=laps.length,slot=plotW/n,bw=Math.max(4,slot*0.7);
  // axes (left for time, right for fuel if present)
  ctx.strokeStyle='#2a2a35';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(pad.l,pad.t);ctx.lineTo(pad.l,pad.t+plotH);ctx.lineTo(pad.l+plotW,pad.t+plotH);ctx.stroke();
  // left labels (min / max time)
  ctx.fillStyle='#7a7a8c';ctx.font='10px Barlow';ctx.textAlign='right';
  ctx.fillText(fmtLapMs(tmax),pad.l-5,pad.t+4);
  ctx.fillText(fmtLapMs(tmin),pad.l-5,pad.t+plotH);
  // bars
  var bestIdx=-1,bestT=Infinity;for(var i=0;i<times.length;i++){if(times[i]!=null&&times[i]<bestT){bestT=times[i];bestIdx=i;}}
  for(var i2=0;i2<n;i2++){
    var L=laps[i2],t=times[i2];
    var x=pad.l+i2*slot+(slot-bw)/2,y,h;
    if(t!=null){y=pad.t+plotH-((t-tmin)/(tmax-tmin))*plotH;h=pad.t+plotH-y;ctx.fillStyle=(i2===bestIdx)?'#A78BFA':'#5b4a8a';}
    else{y=pad.t+plotH-6;h=6;ctx.fillStyle='#3a3a48';}
    ctx.fillRect(x,y,bw,h);
    if(i2%Math.max(1,Math.ceil(n/14))===0){ctx.fillStyle='#7a7a8c';ctx.font='10px Barlow';ctx.textAlign='center';ctx.fillText('L'+L.lap,x+bw/2,pad.t+plotH+12);}
  }
  // fuel overlay (start-of-lap fuel) if available
  var fuels=laps.map(function(L){var f=L.channels&&L.channels.fuel;return (f&&f.length)?f[0]:null;});
  var fs=fuels.filter(function(x){return x!=null;});
  var trendsHost=document.getElementById('telRepTrends');var trendsHtml='';
  if(fs.length){
    var fmin=Math.min.apply(null,fs),fmax=Math.max.apply(null,fs);if(fmax===fmin){fmax=fmin+1;}
    ctx.strokeStyle='#ffb86b';ctx.lineWidth=2;ctx.beginPath();var moved=false;
    for(var j=0;j<n;j++){var f=fuels[j];if(f==null)continue;
      var x2=pad.l+j*slot+slot/2,y2=pad.t+plotH-((f-fmin)/(fmax-fmin))*plotH;
      if(!moved){ctx.moveTo(x2,y2);moved=true;}else ctx.lineTo(x2,y2);}
    ctx.stroke();
    // right axis labels
    ctx.fillStyle='#ffb86b';ctx.font='10px Barlow';ctx.textAlign='left';
    ctx.fillText(fmax.toFixed(1)+' L',pad.l+plotW+5,pad.t+4);
    ctx.fillText(fmin.toFixed(1)+' L',pad.l+plotW+5,pad.t+plotH);
    var use=telReportFuelUse(laps);
    if(use!=null) trendsHtml+='<span>Fuel use: <b>~'+use.toFixed(2)+' L / lap</b></span>';
  }else{
    trendsHtml+='<span class="tel-rep-fuelmiss">Fuel data missing — re-record a session (with the watcher running) to populate the fuel line.</span>';
  }
  // tyre deg trend (slope of lap-time vs lap-in-stint over complete laps)
  var xs=[],ys=[];for(var k=0;k<laps.length;k++){if(times[k]!=null){xs.push(k);ys.push(times[k]/1000);}}
  var slope=telReportTrend(xs,ys);
  if(slope!=null) trendsHtml=(trendsHtml?(trendsHtml+' &nbsp;&middot;&nbsp; '):'')+'<span>Tyre deg trend: <b>'+(slope>=0?'+':'')+slope.toFixed(3)+' s / lap</b></span>';
  if(trendsHost)trendsHost.innerHTML=trendsHtml||'';
}
```

- [ ] **Step 3: Call `telReportDrawPace` at the end of `telReportRender`**

Inside `telReportRender`, find the closing `}` of the function. Insert just before it:

```js
  telReportDrawPace();
```

- [ ] **Step 4: JS parse**

```
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const m=h.match(/<script>([\s\S]*?)<\/script>/g);const body=m.map(s=>s.replace(/<\/?script>/g,'')).join('\n');new Function(body);console.log('JS OK')"
```

Expected: `JS OK`.

- [ ] **Step 5: Verify manually**

Reload → Telemetry → **Load a sample lap** → **Session Report**. You should see purple bars (a single bar for the sample since 1 lap) with an amber fuel line dropping across (sample has 1 lap so the line is trivially short — that's OK; the chart is real for multi-lap real files). Drop your **Fuji JSON** in and re-open Session Report: you should see 15 bars (purple fastest, dim grey for the partial lap), no fuel line (the file pre-dates fuel), and trend callouts: a "Tyre deg trend" value, plus the "Fuel data missing" italic note.

- [ ] **Step 6: Commit**

```
git add index.html
git commit -m "feat(telemetry): Session Report pace+fuel chart with deg/fuel trends"
```

---

### Task 6: Driver-inputs bar

**Files:**
- Modify: `index.html` (populate `.tel-rep-inputs` in `telReportRender`)

- [ ] **Step 1: Add `telReportDrawInputs`**

After `telReportDrawPace`'s closing `}`, insert:

```js
function telReportDrawInputs(){
  var host=document.querySelector('.tel-rep-inputs');if(!host)return;
  var best=telReportBest(TEL.session.laps);
  if(!best){host.innerHTML='';return;}
  var ch=best.channels||{},p=telReportInputs(ch.throttle,ch.brake);
  var pct=function(x){return Math.round(x*100);};
  host.innerHTML='<div class="bar">'
    +'<span style="background:#00cc66;width:'+(p.thr*100)+'%">'+(pct(p.thr)>5?pct(p.thr)+'%':'')+'</span>'
    +'<span style="background:#ff5566;width:'+(p.brk*100)+'%">'+(pct(p.brk)>5?pct(p.brk)+'%':'')+'</span>'
    +'<span style="background:#6b6b7c;width:'+(p.coast*100)+'%">'+(pct(p.coast)>5?pct(p.coast)+'%':'')+'</span>'
    +'</div>'
    +'<div class="lg">On <b style="color:#00cc66">Throttle</b> '+pct(p.thr)+'% &nbsp;&middot;&nbsp; On <b style="color:#ff5566">Brake</b> '+pct(p.brk)+'% &nbsp;&middot;&nbsp; <b>Coasting</b> '+pct(p.coast)+'% <span style="color:var(--mut2)">(fastest lap)</span></div>';
}
```

- [ ] **Step 2: Call it from `telReportRender`**

Just before `telReportDrawPace();` (last line of `telReportRender`), insert:

```js
  telReportDrawInputs();
```

- [ ] **Step 3: JS parse**

```
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const m=h.match(/<script>([\s\S]*?)<\/script>/g);const body=m.map(s=>s.replace(/<\/?script>/g,'')).join('\n');new Function(body);console.log('JS OK')"
```

Expected: `JS OK`.

- [ ] **Step 4: Verify manually**

Reload → Telemetry → Load a sample lap → Session Report. Below the chart you should see a green/red/grey stacked bar with percentages, and below it a legend reading e.g. `On Throttle 64% · On Brake 18% · Coasting 18% (fastest lap)`. Drop your Fuji JSON: percentages should reflect real driving (typical race lap ~55–70% throttle, 10–25% brake).

- [ ] **Step 5: Commit**

```
git add index.html
git commit -m "feat(telemetry): Session Report driver-inputs bar (% throttle/brake/coast)"
```

---

### Task 7: Lap-by-lap table

**Files:**
- Modify: `index.html` (populate `.tel-rep-table` in `telReportRender`)

- [ ] **Step 1: Add `telReportDrawTable`**

After `telReportDrawInputs`'s closing `}`, insert:

```js
function telReportDrawTable(){
  var host=document.querySelector('.tel-rep-table');if(!host)return;
  var laps=TEL.session.laps,best=telReportBest(laps),bestMs=best?lapMs(best.lapTime):null;
  var rows='';
  for(var i=0;i<laps.length;i++){
    var L=laps[i];
    var time=(L.complete&&L.lapTime)?L.lapTime:'—';
    var delta='';if(L.complete&&bestMs!=null){var d=lapMs(L.lapTime)-bestMs;delta=(d===0?'':(d>0?'+':'')+(d/1000).toFixed(3)+' s');}
    var fuel=(L.channels&&L.channels.fuel&&L.channels.fuel.length)?L.channels.fuel[0].toFixed(2)+' L':'—';
    var note=(best&&L===best)?'fastest':(L.complete?'':'partial');
    var cls=(best&&L===best)?'fastest':(L.complete?'':'partial');
    rows+='<tr class="'+cls+'"><td>'+L.lap+'</td><td>'+repEsc(time)+'</td><td>'+repEsc(delta)+'</td><td>'+repEsc(fuel)+'</td><td>'+repEsc(note)+'</td></tr>';
  }
  host.innerHTML='<table><thead><tr><th>Lap</th><th>Time</th><th>&Delta; best</th><th>Fuel start</th><th>Notes</th></tr></thead><tbody>'+rows+'</tbody></table>';
}
```

- [ ] **Step 2: Call it from `telReportRender`**

Just before `telReportDrawInputs();`, insert:

```js
  telReportDrawTable();
```

- [ ] **Step 3: JS parse**

```
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const m=h.match(/<script>([\s\S]*?)<\/script>/g);const body=m.map(s=>s.replace(/<\/?script>/g,'')).join('\n');new Function(body);console.log('JS OK')"
```

Expected: `JS OK`.

- [ ] **Step 4: Verify manually**

Reload → Session Report on the Fuji file. You should see a 15-row table: each lap with its time, a `Δ best` column (e.g. `+0.250 s`), a `Fuel start` column (showing `—` since fuel isn't in that file), and a `Notes` column. The fastest lap row is highlighted (purple-tinted). The partial Lap 13 row is grey-italic with `partial`.

- [ ] **Step 5: Commit**

```
git add index.html
git commit -m "feat(telemetry): Session Report lap-by-lap table"
```

---

### Task 8: Polish (spacing, responsive resize, sample-data sanity)

**Files:**
- Modify: `index.html` (resize hook + small visual nits)

- [ ] **Step 1: Redraw on window resize when the report page is open**

Find the existing resize listener:

```js
window.addEventListener('resize',function(){
  if(!TEL.session||document.getElementById('telemetryView').style.display==='none')return;
  if(TEL.mapPage){telDrawMap();telDrawTB();}
  else if(document.getElementById('telPlot')){telDraw();}
});
```

Replace it with (adds the report page branch):

```js
window.addEventListener('resize',function(){
  if(!TEL.session||document.getElementById('telemetryView').style.display==='none')return;
  if(TEL.mapPage){telDrawMap();telDrawTB();}
  else if(TEL.reportPage){telReportDrawPace();}
  else if(document.getElementById('telPlot')){telDraw();}
});
```

- [ ] **Step 2: JS parse + final manual check**

```
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const m=h.match(/<script>([\s\S]*?)<\/script>/g);const body=m.map(s=>s.replace(/<\/?script>/g,'')).join('\n');new Function(body);console.log('JS OK')"
```

Reload → Telemetry → Session Report. Resize the browser window — the bar chart redraws to the new width. Switch between Session Report and Traces (Back link) and back; state is preserved (same lap, same compare, same colours). Switch laps in the lap picker while on Report — values update (re-open the report; lap-picker is only in the trace header — that's fine and matches the spec).

- [ ] **Step 3: Commit**

```
git add index.html
git commit -m "feat(telemetry): Session Report responsive resize"
```

---

## Self-review notes (coverage against the spec)

- **§3.1 Header stats** — Task 4 (fastest / optimal / avg / σ / laps; `—` fallback when missing).
- **§3.2 Pace + Fuel chart** — Task 5 (bars + fuel overlay + tyre-deg slope via `telReportTrend` + fuel-use via `telReportFuelUse` + "fuel data missing" note).
- **§3.3 Driver inputs bar** — Task 6 (throttle / brake / coasting on the fastest lap via `telReportInputs`).
- **§3.4 Lap-by-lap table** — Task 7 (lap, time, Δ-best, fuel start, notes with `fastest` / `partial` / blank).
- **§4 Data + converter changes** — Task 1 (`FuelLevel` in `SCALAR`; existing files keep working — Task 5 hides the line + shows the note).
- **§5 Stint scope v1** — implicit (no pit detection used anywhere); all helpers operate on the loaded session as one stint.
- **§6 Failure/edge handling** — `—` fallbacks in Tasks 4, 5, 7; `null` returns in `report-core.js` for empty / fewer than 2 values; "fuel missing" note in Task 5.
- **§8 Testing** — `report-core.test.js` covers `stdev`, `linearTrend`, `inputPercents`, `fuelUsePerLap`, plus `lapMs`, `mean`, `bestLap` (Task 2).
- **§9 Build order** — Tasks 1→8 map 1:1 onto the spec's build order.

**Naming consistency**: the in-viewer helper names `telReportMean / telReportStdev / telReportTrend / telReportInputs / telReportFuelUse / telReportBest` are used consistently from Tasks 3–7. `telOpenReport / telCloseReport / renderReportPage / telReportRender / telReportDrawPace / telReportDrawInputs / telReportDrawTable` are referenced in the same form everywhere they appear.
