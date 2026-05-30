# Primus Live — Throttle/Brake Rolling Trace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> Pure-logic tasks (Task 1) use TDD with `node:test`. Live-page tasks (3–5) modify `index.html` (no browser test harness in this project) and are verified by JS-parse + a manual run against `mock-bridge.js`. Task 7 (the real iRacing bridge) is the only one that needs iRacing running to verify end-to-end.

**Goal:** Build a "Live" view in Primus that, while the bridge is running, shows a rolling throttle (green) + brake (red) trace of the last ~10 seconds of live iRacing telemetry — the look matched to the Kapps reference screenshot.

**Architecture:** A Node bridge (`scripts/live/bridge.js`) opens iRacing's shared memory via `node-irsdk-2024`, broadcasts compact JSON frames over `ws://127.0.0.1:8088`. The Live view inside `index.html` connects via WebSocket, pushes incoming frames into a rolling buffer, and redraws a single canvas every animation frame. A `mock-bridge.js` fabricates frames so the page can be developed without iRacing running.

**Tech Stack:** Node ESM modules + `ws` for the WebSocket server; `node-irsdk-2024` for iRacing telemetry; plain HTML/CSS/JS + Canvas 2D for the page. `node:test` for the pure helpers.

**Spec:** `docs/superpowers/specs/2026-05-25-primus-live-throttle-brake-design.md`

---

## Integration facts (from the existing code)

- **Top-level views** in `index.html` follow a pattern: a `#fooView` div sibling to `#welcomeView`/`#telemetryView`/`#reportsView`, an entry in the ☰ nav drawer, an `isFoo` branch in `showView()`, and an `initFoo()` called from `showView`.
- **CRLF for .bat files** is enforced by `.gitattributes` already; writing `live-bridge.bat` from PowerShell with `[System.Text.Encoding]::ASCII` follows the same pattern used for `convert-ibt.bat` and `watch-telemetry.bat`.
- **Node version** is 24.x (`engines.node >= 20` in `package.json`); ESM `import` syntax is used throughout `scripts/`.
- **Existing tests** run via `npm test` (= `node --test "scripts/**/*.test.js"`).

---

## Wire format (locked from the spec)

```json
{ "t": 1716660123456, "thr": 0.82, "brk": 0.00, "onTrack": true }
```

Plus an out-of-band status message when telemetry is absent:

```json
{ "kind": "status", "iracing": true, "onTrack": false }
```

---

### Task 1: `live-core.js` pure helpers + tests (TDD)

**Files:**
- Create: `scripts/live/live-core.js`
- Create: `scripts/live/live-core.test.js`

- [ ] **Step 1: Write the failing tests**

Create `scripts/live/live-core.test.js`:

```js
// scripts/live/live-core.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushSample, validateFrame, xForTime } from './live-core.js';

test('pushSample appends new sample and drops ones older than the window', () => {
  const buf = [{ t: 1000, thr: 0.1, brk: 0 }, { t: 2000, thr: 0.2, brk: 0 }];
  const out = pushSample(buf, { t: 12000, thr: 0.3, brk: 0 }, 10000, 12000);
  // 1000 is older than 12000 - 10000 = 2000  ->  dropped
  // 2000 is exactly at the cutoff  ->  kept
  assert.deepEqual(out.map((s) => s.t), [2000, 12000]);
});

test('pushSample preserves an empty input', () => {
  const out = pushSample([], { t: 100, thr: 0.5, brk: 0 }, 10000, 100);
  assert.deepEqual(out, [{ t: 100, thr: 0.5, brk: 0 }]);
});

test('validateFrame accepts a well-formed frame', () => {
  assert.equal(validateFrame({ t: 1, thr: 0.5, brk: 0.5, onTrack: true }), true);
});

test('validateFrame rejects missing or out-of-range fields', () => {
  assert.equal(validateFrame(null), false);
  assert.equal(validateFrame({}), false);
  assert.equal(validateFrame({ t: 1, thr: 1.1, brk: 0, onTrack: true }), false);
  assert.equal(validateFrame({ t: 1, thr: 0, brk: -0.1, onTrack: true }), false);
  assert.equal(validateFrame({ t: 'x', thr: 0, brk: 0, onTrack: true }), false);
  assert.equal(validateFrame({ t: 1, thr: 0, brk: 0, onTrack: 'yes' }), false);
});

test('xForTime maps now to the right edge and now-windowMs to the left edge', () => {
  // width 800px, pad 20px on each side -> usable 760px
  const now = 10_000;
  const right = xForTime(now, now, 10_000, 800, 20);
  const left = xForTime(now - 10_000, now, 10_000, 800, 20);
  assert.equal(right, 780);                           // padPx + 760 * 1
  assert.equal(left, 20);                             // padPx + 760 * 0
  // halfway
  const mid = xForTime(now - 5_000, now, 10_000, 800, 20);
  assert.equal(mid, 400);                             // 20 + 760 * 0.5
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```
node --test "scripts/live/live-core.test.js"
```

Expected: failures with `ERR_MODULE_NOT_FOUND` (the module doesn't exist).

- [ ] **Step 3: Create the helpers**

Create `scripts/live/live-core.js`:

```js
// scripts/live/live-core.js
// Pure helpers for the live throttle/brake rolling trace (no DOM, no I/O).

// Append `sample` to `buffer`, drop entries older than (now - maxAgeMs).
// Returns a new buffer; never mutates the input.
export function pushSample(buffer, sample, maxAgeMs, now) {
  const cutoff = now - maxAgeMs;
  const out = [];
  for (const s of buffer) if (s.t >= cutoff) out.push(s);
  out.push(sample);
  return out;
}

// True iff `o` matches the locked wire schema:
//   { t:number, thr:0..1, brk:0..1, onTrack:boolean }
export function validateFrame(o) {
  if (!o || typeof o !== 'object') return false;
  if (typeof o.t !== 'number' || !Number.isFinite(o.t)) return false;
  if (typeof o.thr !== 'number' || o.thr < 0 || o.thr > 1) return false;
  if (typeof o.brk !== 'number' || o.brk < 0 || o.brk > 1) return false;
  if (typeof o.onTrack !== 'boolean') return false;
  return true;
}

// Map a sample timestamp `t` to a screen-x pixel given the canvas width,
// horizontal padding, the visible time window (ms), and current wall time `now`.
// `now` lands on the right edge, `now - windowMs` lands on the left edge.
export function xForTime(t, now, windowMs, widthPx, padPx) {
  const usable = widthPx - 2 * padPx;
  const ageMs = now - t;
  return padPx + usable * (1 - ageMs / windowMs);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```
npm test
```

Expected: `pass 49` (= 44 existing + the 5 new ones), `fail 0`.

- [ ] **Step 5: Commit**

```
git add scripts/live/live-core.js scripts/live/live-core.test.js
git commit -m "feat(live): pure helpers (pushSample, validateFrame, xForTime) + tests"
```

---

### Task 2: Add `ws` dependency + `mock-bridge.js`

**Files:**
- Modify: `package.json`
- Create: `scripts/live/mock-bridge.js`

- [ ] **Step 1: Add `ws` to `package.json` dependencies**

Open `package.json`. Find:

```json
{
  "name": "primus-reports-pipeline",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=20" },
  "scripts": {
    "test": "node --test \"scripts/**/*.test.js\"",
    "build": "node scripts/reports/build-reports.js",
    "watch": "node scripts/telemetry/watch.js"
  }
}
```

Replace with (adds `dependencies` plus a `live-mock` and `live` script):

```json
{
  "name": "primus-reports-pipeline",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=20" },
  "scripts": {
    "test": "node --test \"scripts/**/*.test.js\"",
    "build": "node scripts/reports/build-reports.js",
    "watch": "node scripts/telemetry/watch.js",
    "live-mock": "node scripts/live/mock-bridge.js",
    "live": "node scripts/live/bridge.js"
  },
  "dependencies": {
    "ws": "^8.18.0"
  }
}
```

- [ ] **Step 2: Install**

```
npm install
```

Expected: installs `ws` (and its transitive deps) without errors. `package-lock.json` is created/updated.

- [ ] **Step 3: Create the mock bridge**

Create `scripts/live/mock-bridge.js`:

```js
// scripts/live/mock-bridge.js
// Stand-in for the real bridge: fabricates throttle/brake frames so the Live
// page can be developed and demoed without iRacing running.
// Run with:  node scripts/live/mock-bridge.js   (or  npm run live-mock)
import { WebSocketServer } from 'ws';

const PORT = 8088;
const HOST = '127.0.0.1';

const wss = new WebSocketServer({ port: PORT, host: HOST });
const clients = new Set();

wss.on('connection', (ws) => {
  clients.add(ws);
  console.log('[mock] client connected (' + clients.size + ' total)');
  ws.on('close', () => { clients.delete(ws); console.log('[mock] client gone (' + clients.size + ' total)'); });
});

console.log('mock-bridge listening on ws://' + HOST + ':' + PORT);

const t0 = Date.now();
setInterval(() => {
  const now = Date.now();
  const phase = (now - t0) / 1000;
  // throttle: slow sine biased high
  const thr = Math.max(0, Math.min(1, 0.65 + 0.35 * Math.sin(phase * 0.6)));
  // brake: occasional stabs
  const brk = Math.sin(phase * 0.4) > 0.85 ? 0.8 : 0;
  const frame = {
    t: now,
    thr: Math.round(thr * 100) / 100,
    brk: Math.round(brk * 100) / 100,
    onTrack: true,
  };
  const msg = JSON.stringify(frame);
  for (const c of clients) if (c.readyState === 1) c.send(msg);
}, 1000 / 60);
```

- [ ] **Step 4: Smoke-test it**

In one terminal, run:

```
npm run live-mock
```

Expected: `mock-bridge listening on ws://127.0.0.1:8088`. Leave it running.

In a second terminal, run:

```
node --input-type=module -e "import WS from 'ws'; const c=new WS('ws://127.0.0.1:8088'); c.on('open',()=>console.log('open')); c.on('message',(d)=>{console.log(d.toString());c.close();process.exit();});"
```

Expected: prints `open` then one JSON frame, e.g. `{"t":..., "thr":0.65, "brk":0, "onTrack":true}`, then exits. Stop the mock with Ctrl+C in the first terminal.

- [ ] **Step 5: Commit**

```
git add package.json package-lock.json scripts/live/mock-bridge.js
git commit -m "feat(live): ws dep + mock-bridge.js for offline development"
```

---

### Task 3: Live view shell in `index.html` (menu, container, state, CSS)

**Files:**
- Modify: `index.html` (nav drawer, view container, `showView`, new `LIVE` state, CSS)

- [ ] **Step 1: Add the "Live" entry to the ☰ nav drawer**

Find the nav drawer block:

```html
<nav id="navDrawer" class="nav-drawer">
  <div class="nav-title">Menu</div>
  <div class="nav-item active" id="navHome" onclick="showView('welcome')">Home</div>
  <div class="nav-item" id="navSetup" onclick="showView('setup')">Setup</div>
  <div class="nav-item" id="navReports" onclick="showView('reports')">Weekly Reports</div>
  <div class="nav-item" id="navTelemetry" onclick="showView('telemetry')">Telemetry</div>
</nav>
```

Replace with (adds the Live item):

```html
<nav id="navDrawer" class="nav-drawer">
  <div class="nav-title">Menu</div>
  <div class="nav-item active" id="navHome" onclick="showView('welcome')">Home</div>
  <div class="nav-item" id="navSetup" onclick="showView('setup')">Setup</div>
  <div class="nav-item" id="navReports" onclick="showView('reports')">Weekly Reports</div>
  <div class="nav-item" id="navTelemetry" onclick="showView('telemetry')">Telemetry</div>
  <div class="nav-item" id="navLive" onclick="showView('live')">Live</div>
</nav>
```

- [ ] **Step 2: Add the `#liveView` container**

Find the existing telemetry view container:

```html
<div id="telemetryView" style="display:none;padding:1.75rem 2rem;max-width:1400px;margin:0 auto;"></div>
```

Insert immediately after it:

```html
<div id="liveView" style="display:none;padding:1.75rem 2rem;max-width:1100px;margin:0 auto;"></div>
```

- [ ] **Step 3: Teach `showView` about Live**

Find the existing `showView` function:

```js
function showView(v){
  var isSetup=(v==='setup'),isReports=(v==='reports'),isWelcome=(v==='welcome'),isTel=(v==='telemetry');
  var steps=document.querySelector('.steps');if(steps)steps.style.display=isSetup?'':'none';
  var panels=document.querySelectorAll('.panel');
  for(var i=0;i<panels.length;i++)panels[i].style.display=isSetup?'':'none';
  var wv=document.getElementById('welcomeView');if(wv)wv.style.display=isWelcome?'block':'none';
  var rv=document.getElementById('reportsView');if(rv)rv.style.display=isReports?'block':'none';
  var tv=document.getElementById('telemetryView');if(tv)tv.style.display=isTel?'block':'none';
  var navMap={welcome:'navHome',setup:'navSetup',reports:'navReports',telemetry:'navTelemetry'};
  ['navHome','navSetup','navReports','navTelemetry'].forEach(function(id){var el=document.getElementById(id);if(el)el.classList.toggle('active',navMap[v]===id);});
  closeMenu();
  if(isReports)initReports();
  if(isTel)initTelemetry();
  if(isWelcome)welcomeInit();
  window.scrollTo(0,0);
}
```

Replace its body with (adds `isLive`, the `#liveView` toggle, the `navLive` mapping, and the `initLive()` / `liveTeardown()` calls):

```js
function showView(v){
  var isSetup=(v==='setup'),isReports=(v==='reports'),isWelcome=(v==='welcome'),isTel=(v==='telemetry'),isLive=(v==='live');
  var steps=document.querySelector('.steps');if(steps)steps.style.display=isSetup?'':'none';
  var panels=document.querySelectorAll('.panel');
  for(var i=0;i<panels.length;i++)panels[i].style.display=isSetup?'':'none';
  var wv=document.getElementById('welcomeView');if(wv)wv.style.display=isWelcome?'block':'none';
  var rv=document.getElementById('reportsView');if(rv)rv.style.display=isReports?'block':'none';
  var tv=document.getElementById('telemetryView');if(tv)tv.style.display=isTel?'block':'none';
  var lv=document.getElementById('liveView');if(lv)lv.style.display=isLive?'block':'none';
  var navMap={welcome:'navHome',setup:'navSetup',reports:'navReports',telemetry:'navTelemetry',live:'navLive'};
  ['navHome','navSetup','navReports','navTelemetry','navLive'].forEach(function(id){var el=document.getElementById(id);if(el)el.classList.toggle('active',navMap[v]===id);});
  closeMenu();
  if(isReports)initReports();
  if(isTel)initTelemetry();
  if(isWelcome)welcomeInit();
  if(isLive)initLive();else liveTeardown();
  window.scrollTo(0,0);
}
```

- [ ] **Step 4: Add `LIVE` state + `initLive` + `liveTeardown` stubs**

Just before `// Show the welcome landing page on first load.` (the very last line of the script), insert:

```js
/* ===== Primus Live ===== */
var LIVE={ws:null,status:'offline',buffer:[],lastFrame:0,_raf:0,_reconnect:0};
function initLive(){
  var host=document.getElementById('liveView');if(host.dataset.init)return;
  host.dataset.init='1';
  host.innerHTML='<div class="ptitle">Live</div>'
    +'<div class="psub">Live throttle / brake from iRacing. Start <b>live-bridge.bat</b> while you drive; this page connects automatically.</div>'
    +'<div class="live-pill" id="livePill"><span class="dot"></span><span id="livePillT">Bridge offline</span></div>'
    +'<div class="live-canvas-wrap"><canvas id="liveCanvas"></canvas></div>'
    +'<div class="psub" style="font-size:0.78rem;color:var(--mut2);">Showing the last ~10 seconds. Throttle in <b style="color:#00cc66">green</b>, brake in <b style="color:#ff5566">red</b>.</div>';
}
function liveTeardown(){
  if(LIVE._raf){cancelAnimationFrame(LIVE._raf);LIVE._raf=0;}
  if(LIVE._reconnect){clearTimeout(LIVE._reconnect);LIVE._reconnect=0;}
  if(LIVE.ws){try{LIVE.ws.close();}catch(_){}LIVE.ws=null;}
  LIVE.status='offline';LIVE.buffer=[];LIVE.lastFrame=0;
}
```

- [ ] **Step 5: Add the Live CSS**

Find the existing line in the `<style>` block (anywhere near other `.tel-*` rules):

```css
.tel-rep-fuelmiss{color:var(--mut2);font-size:0.82rem;margin-top:6px;font-style:italic;}
```

Insert immediately after it:

```css
.live-pill{display:inline-flex;align-items:center;gap:8px;background:var(--s1);border:1px solid var(--b1);border-radius:999px;padding:6px 12px;font-size:0.82rem;color:var(--txt);margin:8px 0 14px;}
.live-pill .dot{width:9px;height:9px;border-radius:50%;background:var(--mut2);}
.live-pill.waiting .dot{background:#ffb86b;animation:livepulse 1.5s ease-in-out infinite;}
.live-pill.live .dot{background:#00cc66;animation:livepulse 1s ease-in-out infinite;}
@keyframes livepulse{0%,100%{opacity:1;}50%{opacity:0.4;}}
.live-canvas-wrap{background:var(--s1);border:1px solid var(--b1);border-radius:6px;padding:6px;}
.live-canvas-wrap canvas{display:block;width:100%;height:220px;}</style>
```

(Take care: that last `</style>` belongs to the EXISTING closing tag; only insert the rules BEFORE it. If you accidentally added a duplicate `</style>`, remove yours and just leave the rules ending before the original `</style>`.)

- [ ] **Step 6: JS parse check**

```
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const m=h.match(/<script>([\s\S]*?)<\/script>/g);const body=m.map(s=>s.replace(/<\/?script>/g,'')).join('\n');new Function(body);console.log('JS OK')"
```

Expected: `JS OK`.

- [ ] **Step 7: Verify manually**

Open `index.html` → ☰ → **Live**. You should see the title "Live", the subtitle, a grey "Bridge offline" pill, and an empty grey canvas (220 px tall). Going back to another view (Home/Setup) and back to Live should still work cleanly.

- [ ] **Step 8: Commit**

```
git add index.html
git commit -m "feat(live): Live view shell (menu entry, container, status pill, canvas)"
```

---

### Task 4: WebSocket client + buffer push + status transitions

**Files:**
- Modify: `index.html` (replace `initLive` body to add the WS client and status transitions)

- [ ] **Step 1: Inline the live-core helpers in the script**

The Live page runs in the browser and can't `import` the Node module. Re-implement the three helpers inline. Just BEFORE `function initLive(){` (the stub added in Task 3), insert:

```js
function livePushSample(buffer,sample,maxAgeMs,now){var cutoff=now-maxAgeMs,out=[];for(var i=0;i<buffer.length;i++){if(buffer[i].t>=cutoff)out.push(buffer[i]);}out.push(sample);return out;}
function liveValidateFrame(o){if(!o||typeof o!=='object')return false;if(typeof o.t!=='number'||!isFinite(o.t))return false;if(typeof o.thr!=='number'||o.thr<0||o.thr>1)return false;if(typeof o.brk!=='number'||o.brk<0||o.brk>1)return false;if(typeof o.onTrack!=='boolean')return false;return true;}
function liveXForTime(t,now,windowMs,widthPx,padPx){var usable=widthPx-2*padPx;return padPx+usable*(1-(now-t)/windowMs);}
```

- [ ] **Step 2: Replace the `initLive` body with a connecting version**

Find the existing `initLive` (added in Task 3):

```js
function initLive(){
  var host=document.getElementById('liveView');if(host.dataset.init)return;
  host.dataset.init='1';
  host.innerHTML='<div class="ptitle">Live</div>'
    +'<div class="psub">Live throttle / brake from iRacing. Start <b>live-bridge.bat</b> while you drive; this page connects automatically.</div>'
    +'<div class="live-pill" id="livePill"><span class="dot"></span><span id="livePillT">Bridge offline</span></div>'
    +'<div class="live-canvas-wrap"><canvas id="liveCanvas"></canvas></div>'
    +'<div class="psub" style="font-size:0.78rem;color:var(--mut2);">Showing the last ~10 seconds. Throttle in <b style="color:#00cc66">green</b>, brake in <b style="color:#ff5566">red</b>.</div>';
}
```

Replace it with (adds WS open, message handling, reconnect, and status pill updates):

```js
function initLive(){
  var host=document.getElementById('liveView');
  if(!host.dataset.init){
    host.dataset.init='1';
    host.innerHTML='<div class="ptitle">Live</div>'
      +'<div class="psub">Live throttle / brake from iRacing. Start <b>live-bridge.bat</b> while you drive; this page connects automatically.</div>'
      +'<div class="live-pill" id="livePill"><span class="dot"></span><span id="livePillT">Bridge offline</span></div>'
      +'<div class="live-canvas-wrap"><canvas id="liveCanvas"></canvas></div>'
      +'<div class="psub" style="font-size:0.78rem;color:var(--mut2);">Showing the last ~10 seconds. Throttle in <b style="color:#00cc66">green</b>, brake in <b style="color:#ff5566">red</b>.</div>';
  }
  liveSetStatus('offline','Bridge offline');
  liveConnect();
}
function liveSetStatus(s,text){
  LIVE.status=s;
  var p=document.getElementById('livePill');if(p){p.className='live-pill '+(s==='live'?'live':(s==='waiting'?'waiting':''));}
  var t=document.getElementById('livePillT');if(t)t.textContent=text;
}
function liveConnect(){
  if(LIVE._reconnect){clearTimeout(LIVE._reconnect);LIVE._reconnect=0;}
  var ws;try{ws=new WebSocket('ws://127.0.0.1:8088');}catch(_){liveScheduleReconnect();return;}
  LIVE.ws=ws;
  ws.onmessage=function(ev){
    var o;try{o=JSON.parse(ev.data);}catch(_){return;}
    if(o&&o.kind==='status'){
      if(!o.iracing){liveSetStatus('offline','Bridge connected; iRacing not running');}
      else if(!o.onTrack){liveSetStatus('waiting','Bridge connected; iRacing open, not in car');}
      return;
    }
    if(!liveValidateFrame(o))return;
    LIVE.buffer=livePushSample(LIVE.buffer,o,10000,Date.now());
    LIVE.lastFrame=Date.now();
    if(LIVE.status!=='live')liveSetStatus('live','Live');
  };
  ws.onopen=function(){liveSetStatus('waiting','Bridge connected; waiting for frames');};
  ws.onclose=function(){LIVE.ws=null;liveSetStatus('offline','Bridge offline');liveScheduleReconnect();};
  ws.onerror=function(){try{ws.close();}catch(_){}};
}
function liveScheduleReconnect(){
  if(LIVE._reconnect)return;
  LIVE._reconnect=setTimeout(function(){LIVE._reconnect=0;if(document.getElementById('liveView').style.display!=='none')liveConnect();},2000);
}
```

- [ ] **Step 3: JS parse check**

```
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const m=h.match(/<script>([\s\S]*?)<\/script>/g);const body=m.map(s=>s.replace(/<\/?script>/g,'')).join('\n');new Function(body);console.log('JS OK')"
```

Expected: `JS OK`.

- [ ] **Step 4: Verify against the mock**

In one terminal: `npm run live-mock`. In Primus, ☰ → Live. The pill should turn **green** with "Live" within a second (samples are arriving — `LIVE.buffer` is filling, even though the canvas is still empty). Stop the mock (Ctrl+C); within ~2 seconds the pill should drop back to grey "Bridge offline". Restart the mock; the pill returns to green. (DevTools → Application → if you peek `LIVE.buffer.length`, it should be growing.)

- [ ] **Step 5: Commit**

```
git add index.html
git commit -m "feat(live): WebSocket client + status pill transitions + reconnect"
```

---

### Task 5: Canvas drawing of the rolling trace

**Files:**
- Modify: `index.html` (add `liveDraw` and start the rAF loop from `initLive`)

- [ ] **Step 1: Add `liveDraw`**

After the closing `}` of `liveScheduleReconnect`, insert:

```js
function liveDraw(){
  LIVE._raf=requestAnimationFrame(liveDraw);
  var cv=document.getElementById('liveCanvas');if(!cv)return;
  var wrap=cv.parentNode,dpr=window.devicePixelRatio||1;
  var W=(wrap.clientWidth||640)-12,H=220;
  if(cv.width!==W*dpr||cv.height!==H*dpr){cv.width=W*dpr;cv.height=H*dpr;cv.style.height=H+'px';}
  var ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,W,H);
  var pad=14,plotH=H-2*pad;
  // baseline + 50% guide + 100% guide
  ctx.strokeStyle='#2a2a35';ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(pad,H-pad);ctx.lineTo(W-pad,H-pad);ctx.stroke();
  ctx.beginPath();ctx.moveTo(pad,pad);ctx.lineTo(W-pad,pad);ctx.stroke();
  ctx.beginPath();ctx.moveTo(pad,H-pad-plotH/2);ctx.lineTo(W-pad,H-pad-plotH/2);ctx.stroke();
  ctx.fillStyle='#7a7a8c';ctx.font='10px Barlow';ctx.textAlign='left';
  ctx.fillText('100%',2,pad+4);ctx.fillText('0%',2,H-pad);
  var now=Date.now(),buf=LIVE.buffer;
  if(!buf.length)return;
  // throttle (green)
  ctx.strokeStyle='#00cc66';ctx.lineWidth=1.6;ctx.beginPath();
  for(var i=0;i<buf.length;i++){var s=buf[i];var x=liveXForTime(s.t,now,10000,W,pad);var y=H-pad-s.thr*plotH;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}
  ctx.stroke();
  // brake (red)
  ctx.strokeStyle='#ff5566';ctx.lineWidth=1.6;ctx.beginPath();
  for(var j=0;j<buf.length;j++){var s2=buf[j];var x2=liveXForTime(s2.t,now,10000,W,pad);var y2=H-pad-s2.brk*plotH;if(j===0)ctx.moveTo(x2,y2);else ctx.lineTo(x2,y2);}
  ctx.stroke();
}
```

- [ ] **Step 2: Start the rAF loop from `initLive`**

In `initLive`, find the final line of the function:

```js
  liveConnect();
}
```

Replace with (kicks off the draw loop on entry):

```js
  liveConnect();
  if(!LIVE._raf)LIVE._raf=requestAnimationFrame(liveDraw);
}
```

- [ ] **Step 3: JS parse check**

```
node -e "const fs=require('fs');const h=fs.readFileSync('index.html','utf8');const m=h.match(/<script>([\s\S]*?)<\/script>/g);const body=m.map(s=>s.replace(/<\/?script>/g,'')).join('\n');new Function(body);console.log('JS OK')"
```

Expected: `JS OK`.

- [ ] **Step 4: Verify against the mock**

`npm run live-mock` in one terminal. Reload Primus → ☰ → Live. You should see:
- Pill goes **green** "Live" within a second.
- A **green throttle line** drawing a slow wavy curve high in the box.
- An occasional **red brake stab** spiking up briefly, then back down.
- Old samples scroll off the left as time passes.
- Resize the browser window — the trace re-fits cleanly.

- [ ] **Step 5: Commit**

```
git add index.html
git commit -m "feat(live): canvas drawing of the rolling throttle/brake trace"
```

---

### Task 6: `live-bridge.bat` launcher (CRLF)

**Files:**
- Create: `live-bridge.bat`

- [ ] **Step 1: Write the bat with CRLF line endings**

Run this in PowerShell:

```powershell
$lines = @(
 '@echo off',
 'setlocal',
 'REM Start the Primus Live bridge: streams live throttle/brake from iRacing to',
 'REM ws://127.0.0.1:8088. Leave this window open while you sim; close to stop.',
 'where node >nul 2>nul',
 'if errorlevel 1 (',
 '  echo.',
 '  echo Node.js was not found. Install it from https://nodejs.org then run this again.',
 '  echo.',
 '  pause',
 '  exit /b 1',
 ')',
 'node "%~dp0scripts\live\bridge.js"',
 'echo.',
 'echo Bridge stopped.',
 'pause'
)
[System.IO.File]::WriteAllText('c:\Users\alexa\OneDrive\Desktop\Primus Systems\live-bridge.bat', ($lines -join "`r`n") + "`r`n", [System.Text.Encoding]::ASCII)
```

- [ ] **Step 2: Verify CRLF**

```
node -e "const b=require('fs').readFileSync('live-bridge.bat');console.log('has CRLF:', b.includes(Buffer.from('\r\n')), '| lone LF:', /[^\r]\n/.test(b.toString('latin1')))"
```

Expected: `has CRLF: true | lone LF: false`.

- [ ] **Step 3: Commit**

```
git add live-bridge.bat
git commit -m "feat(live): live-bridge.bat launcher"
```

---

### Task 7: Real bridge — add `node-irsdk-2024` + `bridge.js` + iRacing smoke

**Files:**
- Modify: `package.json` (add `node-irsdk-2024` dep)
- Create: `scripts/live/bridge.js`

Note: this task installs a **native** npm package. On Windows it normally pulls a pre-built binary; if it falls back to compiling, it needs Visual Studio Build Tools. If `npm install` fails with a build error, the fallback documented at the end of the task can be applied.

- [ ] **Step 1: Add `node-irsdk-2024` to dependencies**

In `package.json`, find:

```json
  "dependencies": {
    "ws": "^8.18.0"
  }
```

Replace with:

```json
  "dependencies": {
    "ws": "^8.18.0",
    "node-irsdk-2024": "^2.0.0"
  }
```

- [ ] **Step 2: Install**

```
npm install
```

Expected: completes without errors. If it errors with a node-gyp / native-build message, see the fallback at the end of this task.

- [ ] **Step 3: Create `bridge.js`**

Create `scripts/live/bridge.js`:

```js
// scripts/live/bridge.js
// Reads live iRacing telemetry via node-irsdk-2024 and broadcasts
// { t, thr, brk, onTrack } frames on ws://127.0.0.1:8088 at ~60 Hz.
// Run with:  node scripts/live/bridge.js   (or  npm run live, or  live-bridge.bat)
import { WebSocketServer } from 'ws';
import irsdk from 'node-irsdk-2024';

const PORT = 8088;
const HOST = '127.0.0.1';

const wss = new WebSocketServer({ port: PORT, host: HOST });
const clients = new Set();

function broadcast(obj) {
  const msg = JSON.stringify(obj);
  for (const c of clients) if (c.readyState === 1) c.send(msg);
}

let iracingConnected = false;
let onTrack = false;
function pushStatus() {
  broadcast({ kind: 'status', iracing: iracingConnected, onTrack });
}

wss.on('connection', (ws) => {
  clients.add(ws);
  console.log('[bridge] client connected (' + clients.size + ' total)');
  // Send current status to the new client immediately
  ws.send(JSON.stringify({ kind: 'status', iracing: iracingConnected, onTrack }));
  ws.on('close', () => { clients.delete(ws); console.log('[bridge] client gone (' + clients.size + ' total)'); });
});

console.log('bridge listening on ws://' + HOST + ':' + PORT);

const iracing = irsdk.init({ telemetryUpdateInterval: 1000 / 60, sessionInfoUpdateInterval: 1000 });

iracing.on('Connected', () => { iracingConnected = true; console.log('[bridge] iRacing connected'); pushStatus(); });
iracing.on('Disconnected', () => { iracingConnected = false; onTrack = false; console.log('[bridge] iRacing disconnected'); pushStatus(); });

iracing.on('Telemetry', (telem) => {
  const v = telem && telem.values ? telem.values : {};
  const nowOnTrack = !!v.IsOnTrack;
  if (nowOnTrack !== onTrack) { onTrack = nowOnTrack; pushStatus(); }
  if (!nowOnTrack) return;
  const thr = typeof v.Throttle === 'number' ? Math.max(0, Math.min(1, v.Throttle)) : 0;
  const brk = typeof v.Brake === 'number' ? Math.max(0, Math.min(1, v.Brake)) : 0;
  broadcast({
    t: Date.now(),
    thr: Math.round(thr * 100) / 100,
    brk: Math.round(brk * 100) / 100,
    onTrack: true,
  });
});
```

- [ ] **Step 4: Smoke-test without iRacing**

```
node scripts/live/bridge.js
```

Expected: prints `bridge listening on ws://127.0.0.1:8088`. (Without iRacing running it just sits there; that's fine — connections receive `{kind:"status", iracing:false, onTrack:false}`.) Stop with Ctrl+C.

- [ ] **Step 5: End-to-end test (iRacing required)**

Start iRacing and get into a car on track. Double-click `live-bridge.bat`. Open Primus → ☰ → Live. The pill should go green "Live" and the throttle/brake trace should react in real time to your inputs.

- [ ] **Step 6: Commit**

```
git add package.json package-lock.json scripts/live/bridge.js
git commit -m "feat(live): node-irsdk-2024 bridge.js streaming throttle/brake to ws://127.0.0.1:8088"
```

**Fallback** (only if Step 2 failed): swap to a different `node-irsdk`-family package — try `iracing-sdk-js` (`npm install iracing-sdk-js@latest`), then re-create `bridge.js` with the same structure but using that package's API for `Connected` / `Disconnected` / per-frame telemetry (consult its README). The wire format (Step 3 frame shape) does not change.

---

## Self-review notes (coverage against the spec)

- **§3 Wire format** — Locked in the plan header; Tasks 2 (mock), 4 (client), 7 (real bridge) all emit/consume the same `{t, thr, brk, onTrack}` shape, and Tasks 4 & 7 handle the `{kind:"status",...}` out-of-band shape.
- **§4 Bridge behaviour** — Task 7 implements the three states (iRacing not running → status, on track → frames, transitions logged). Reconnect-iRacing-every-2s is handled by `node-irsdk-2024`'s `Connected/Disconnected` event lifecycle. Loopback-only is enforced via `host: '127.0.0.1'` in both bridges.
- **§5 Live page** — Task 3 (shell + status pill + canvas placeholder), Task 4 (WebSocket client + status transitions + reconnect), Task 5 (canvas trace) cover the three states and the rolling draw. On leaving the view, `liveTeardown` (added in Task 3) cancels the rAF and closes the WS — already wired into `showView`.
- **§6 `live-core.js`** — Task 1 with TDD for `pushSample`, `validateFrame`, `xForTime`.
- **§7 mock-bridge.js** — Task 2 (fabricated frames, no irsdk dependency).
- **§8 Launcher** — Task 6 (`live-bridge.bat` with CRLF, Node check, runs `bridge.js`).
- **§9 Failure handling** — `liveConnect.onerror` + `onclose` + 2 s reconnect (Task 4); validateFrame rejection (Task 4 / Task 1); port-in-use surfaces as a Node crash in the bridge window (visible to the user); iRacing close mid-drive handled by `node-irsdk-2024`'s `Disconnected` event in Task 7.
- **§10 Out of scope** — Plan intentionally does not introduce any Gear / fuel / tyre widgets, LAN streaming, or in-game overlay; the wire format is one extension away from supporting more.

**Naming consistency**: `LIVE` state object, `initLive` / `liveTeardown` / `liveConnect` / `liveScheduleReconnect` / `liveSetStatus` / `liveDraw`, and inline helpers `livePushSample` / `liveValidateFrame` / `liveXForTime` are referenced consistently from Tasks 3–5. Bridge functions `broadcast`, `pushStatus` are local-only and used identically in Task 7.
