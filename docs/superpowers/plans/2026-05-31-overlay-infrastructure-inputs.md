# Overlay Infrastructure + Inputs Widget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the reusable overlay window pattern (frameless, transparent, always-on-top, click-through unless in edit mode, position persisted) and ship the first widget — Inputs (throttle/brake rolling trace, same content as the existing Live view).

**Architecture:** A pure-helper module (`scripts/desktop/overlay-state.js`) handles position/size load + save + clamp math. `main.cjs` gains an `overlays` map and three IPC handlers (`primus:openOverlay`, `primus:closeOverlay`, `primus:setOverlayEditMode`) plus a `globalShortcut` for `Ctrl+Shift+O`. A new `overlay-preload.cjs` exposes a tiny `window.primusOverlay` surface to overlay BrowserWindows. The first widget (`widgets/inputs.html`) is a frameless HTML file that opens its own WebSocket to `ws://127.0.0.1:8088` (same bridge as the Live view) and draws the throttle/brake trace.

**Tech Stack:** Electron 32 (`BrowserWindow`, `ipcMain`, `globalShortcut`, `screen`), Node 20 (`fs`, `path`), `node:test`. No new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-05-31-overlay-infrastructure-inputs-design.md`

---

## File structure (locked)

```
/                                         repo root
├── main.cjs                              MODIFY — overlay manager, IPC, hotkey, persistence
├── preload.cjs                           MODIFY — expose openOverlay/closeOverlay/setEditMode + queries
├── overlay-preload.cjs                   NEW — IPC bridge used ONLY by overlay BrowserWindows
├── index.html                            MODIFY — Live view buttons + IPC wiring + label sync
├── widgets/
│   └── inputs.html                       NEW — frameless overlay UI (canvas + WS client)
└── scripts/desktop/
    ├── overlay-state.js                  NEW — pure helpers (ESM)
    └── overlay-state.test.js             NEW — node:test
```

The bridge (`scripts/live/bridge.js`), watcher (`scripts/telemetry/watch.js`), supervisor-core, log-writer, and laps-library are **unchanged**. The web version (`index.html` in a browser) keeps working because the Live-view overlay buttons stay hidden when `window.primus` is undefined.

---

### Task 1: `overlay-state.js` — pure helpers

**Files:**
- Create: `scripts/desktop/overlay-state.js`
- Create: `scripts/desktop/overlay-state.test.js`

The helpers in this file have no Electron, no IPC, no BrowserWindow dependency. They handle JSON parsing, default lookup, and clamp-to-screen math. Consumed by `main.cjs` via dynamic import.

- [ ] **Step 1: Create the test file**

Write `scripts/desktop/overlay-state.test.js` with this exact content:

```js
import { test } from 'node:test';
import assert from 'node:assert';
import {
  DEFAULTS,
  defaultFor,
  loadAll,
  serialise,
  clampToScreen,
} from './overlay-state.js';

test('DEFAULTS contains the Inputs widget with a 400x220 box', () => {
  assert.ok(DEFAULTS.inputs);
  assert.strictEqual(DEFAULTS.inputs.w, 400);
  assert.strictEqual(DEFAULTS.inputs.h, 220);
});

test('defaultFor("inputs") returns the inputs default', () => {
  const d = defaultFor('inputs');
  assert.strictEqual(d.w, 400);
  assert.strictEqual(d.h, 220);
});

test('defaultFor(unknown) returns a generic small box', () => {
  const d = defaultFor('not-a-real-widget');
  assert.ok(d.w > 0 && d.h > 0);
  assert.strictEqual(typeof d.w, 'number');
  assert.strictEqual(typeof d.h, 'number');
});

test('loadAll returns {} for empty / missing input', () => {
  assert.deepStrictEqual(loadAll(''), {});
  assert.deepStrictEqual(loadAll(null), {});
  assert.deepStrictEqual(loadAll(undefined), {});
});

test('loadAll returns {} for invalid JSON without throwing', () => {
  assert.deepStrictEqual(loadAll('not json {'), {});
});

test('loadAll parses a well-formed state file', () => {
  const json = '{"inputs":{"x":10,"y":20,"w":400,"h":220}}';
  assert.deepStrictEqual(loadAll(json), { inputs: { x: 10, y: 20, w: 400, h: 220 } });
});

test('serialise produces JSON that round-trips through loadAll', () => {
  const state = { inputs: { x: 10, y: 20, w: 400, h: 220 } };
  const text = serialise(state);
  assert.deepStrictEqual(loadAll(text), state);
});

test('clampToScreen keeps an in-range entry untouched', () => {
  const display = { x: 0, y: 0, width: 1920, height: 1080 };
  const entry = { x: 100, y: 200, w: 400, h: 220 };
  assert.deepStrictEqual(clampToScreen(entry, display), entry);
});

test('clampToScreen snaps x and y back when off-screen', () => {
  const display = { x: 0, y: 0, width: 1920, height: 1080 };
  const off = { x: 10000, y: -500, w: 400, h: 220 };
  const fixed = clampToScreen(off, display);
  assert.ok(fixed.x >= 0 && fixed.x + fixed.w <= 1920);
  assert.ok(fixed.y >= 0 && fixed.y + fixed.h <= 1080);
});

test('clampToScreen shrinks dimensions larger than the display', () => {
  const display = { x: 0, y: 0, width: 1920, height: 1080 };
  const huge = { x: 0, y: 0, w: 5000, h: 5000 };
  const fixed = clampToScreen(huge, display);
  assert.ok(fixed.w <= 1920);
  assert.ok(fixed.h <= 1080);
});

test('clampToScreen respects a non-zero display origin (secondary monitor)', () => {
  const display = { x: -1920, y: 0, width: 1920, height: 1080 };
  const entry = { x: 0, y: 0, w: 400, h: 220 };
  const fixed = clampToScreen(entry, display);
  assert.ok(fixed.x >= -1920);
  assert.ok(fixed.x + fixed.w <= 0);
});

test('clampToScreen with null x/y returns null x/y untouched (caller picks default)', () => {
  const display = { x: 0, y: 0, width: 1920, height: 1080 };
  const entry = { x: null, y: null, w: 400, h: 220 };
  const fixed = clampToScreen(entry, display);
  assert.strictEqual(fixed.x, null);
  assert.strictEqual(fixed.y, null);
  assert.strictEqual(fixed.w, 400);
  assert.strictEqual(fixed.h, 220);
});
```

- [ ] **Step 2: Verify tests fail**

Run: `npm test`
Expected: error mentioning `Cannot find module './overlay-state.js'`. Existing 73 tests still pass.

- [ ] **Step 3: Implement `overlay-state.js`**

Write `scripts/desktop/overlay-state.js` with this exact content:

```js
// scripts/desktop/overlay-state.js
// Pure helpers for overlay window position/size persistence and clamp math.
// No Electron, no fs, no IPC — just defaults, JSON parsing, and bounds math.
// Consumed by main.cjs via dynamic import.

export const DEFAULTS = {
  inputs: { x: null, y: null, w: 400, h: 220 },
  // Future widgets (standings / relative / fuel / wind) will be added here in
  // their own sub-projects.
};

const GENERIC_DEFAULT = { x: null, y: null, w: 300, h: 200 };

export function defaultFor(name) {
  if (DEFAULTS[name]) return { ...DEFAULTS[name] };
  return { ...GENERIC_DEFAULT };
}

export function loadAll(jsonText) {
  if (typeof jsonText !== 'string' || jsonText.length === 0) return {};
  try {
    const obj = JSON.parse(jsonText);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    return obj;
  } catch (_) {
    return {};
  }
}

export function serialise(stateMap) {
  // Stable key order for diff-friendly storage.
  const keys = Object.keys(stateMap || {}).sort();
  const ordered = {};
  for (const k of keys) ordered[k] = stateMap[k];
  return JSON.stringify(ordered, null, 2) + '\n';
}

export function clampToScreen(entry, display) {
  const w = Math.max(80, Math.min(entry.w || 0, display.width));
  const h = Math.max(60, Math.min(entry.h || 0, display.height));
  const out = { x: entry.x, y: entry.y, w, h };
  if (entry.x === null || typeof entry.x !== 'number') return out;
  if (entry.y === null || typeof entry.y !== 'number') return out;
  const minX = display.x;
  const minY = display.y;
  const maxX = display.x + display.width - w;
  const maxY = display.y + display.height - h;
  out.x = Math.max(minX, Math.min(entry.x, maxX));
  out.y = Math.max(minY, Math.min(entry.y, maxY));
  return out;
}
```

- [ ] **Step 4: Verify tests pass**

Run: `npm test`
Expected: previously failing overlay-state tests now pass. Total: 73 + 12 = **85 passing, 0 failing**.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/overlay-state.js scripts/desktop/overlay-state.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): overlay-state pure helpers for window position persistence

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

(Use a HEREDOC via the Bash tool to preserve the blank line before the trailer.)

---

### Task 2: `overlay-preload.cjs` + `widgets/inputs.html` — the widget shell

**Files:**
- Create: `overlay-preload.cjs`
- Create: `widgets/inputs.html`

The widget is a self-contained HTML file. The preload is a tiny CJS file (sandbox is on so preload must be CommonJS) that exposes a minimal `window.primusOverlay` API.

No unit tests for these — they're glue + rendering, verified by manual smoke in Task 5.

- [ ] **Step 1: Create `overlay-preload.cjs`**

Write `overlay-preload.cjs` at the repo root with this exact content:

```js
// overlay-preload.cjs
// Preload used ONLY by overlay BrowserWindows (widgets/*.html).
// Exposes a minimal window.primusOverlay surface — kept separate from the
// main window's window.primus preload (preload.cjs) so the overlays can't
// reach the broader IPC surface. Sandbox is on; preload must be CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('primusOverlay', {
  // Subscribe to "edit mode" toggles from the main process. cb receives a
  // boolean. Returns a function that removes the listener.
  onEditMode: (cb) => {
    const handler = (_event, on) => cb(!!on);
    ipcRenderer.on('overlay:editMode', handler);
    return () => ipcRenderer.removeListener('overlay:editMode', handler);
  },
  // Toggle edit mode from inside the overlay (used by the corner lock icon).
  setEditMode: (on) => ipcRenderer.invoke('primus:setOverlayEditMode', !!on),
  // Ask main to destroy this overlay window. Used by the corner close icon.
  close: () => ipcRenderer.send('primus:overlayCloseSelf'),
});
```

- [ ] **Step 2: Create the widgets directory and `widgets/inputs.html`**

Create the directory if it doesn't exist:

```
mkdir widgets
```

Then write `widgets/inputs.html` with this exact content:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Primus — Inputs</title>
<style>
  html, body {
    margin: 0; padding: 0;
    width: 100vw; height: 100vh;
    overflow: hidden;
    background: rgba(8, 12, 22, 0.55);
    color: #e8e8ee;
    font-family: 'Segoe UI', sans-serif;
    border: 1px solid transparent;
    box-sizing: border-box;
    -webkit-app-region: no-drag;
  }
  body.edit { border-color: #A78BFA; }
  body.edit .drag-bar {
    -webkit-app-region: drag;
    position: absolute;
    top: 0; left: 0; right: 28px; height: 16px;
    background: linear-gradient(180deg, rgba(167, 139, 250, 0.18), transparent);
    cursor: move;
    z-index: 10;
  }
  body:not(.edit) .drag-bar,
  body:not(.edit) .chrome { display: none; }
  .chrome {
    position: absolute; top: 4px; right: 4px;
    display: flex; gap: 4px;
    z-index: 11;
  }
  .chrome button {
    -webkit-app-region: no-drag;
    background: rgba(167, 139, 250, 0.15);
    color: #e8e8ee;
    border: 1px solid #A78BFA;
    border-radius: 3px;
    cursor: pointer;
    font-size: 10px;
    padding: 2px 6px;
    line-height: 1;
  }
  .chrome button:hover { background: rgba(167, 139, 250, 0.35); }
  .hotkey-hint {
    position: absolute; bottom: 4px; right: 6px;
    font-size: 9px;
    color: rgba(255, 255, 255, 0.55);
    letter-spacing: 0.08em;
    text-transform: uppercase;
    z-index: 9;
  }
  body:not(.edit) .hotkey-hint { display: none; }
  .status {
    position: absolute; bottom: 4px; left: 6px;
    font-size: 9px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    padding: 1px 6px;
    border-radius: 8px;
    z-index: 8;
    display: none;
  }
  body.bridge-offline .status {
    display: inline-block;
    background: rgba(85, 85, 85, 0.55);
    color: #ccc;
  }
  body.bridge-offline .status::before { content: 'Bridge offline'; }
  body.waiting .status {
    display: inline-block;
    background: rgba(255, 170, 0, 0.5);
    color: #1a1a1a;
  }
  body.waiting .status::before { content: 'Waiting for iRacing'; }
  #c { display: block; width: 100vw; height: 100vh; }
</style>
</head>
<body>
  <div class="drag-bar"></div>
  <div class="chrome">
    <button id="lockBtn" title="Lock overlay (Ctrl+Shift+O)">🔒</button>
    <button id="closeBtn" title="Close overlay">×</button>
  </div>
  <div class="hotkey-hint">Ctrl+Shift+O</div>
  <div class="status"></div>
  <canvas id="c"></canvas>
<script>
// Inline copies of the live-core helpers (matches the pattern the main Live
// view uses inside index.html — single-file widget, no module loader).
function liveValidateFrame(o){
  if(!o||typeof o!=='object')return false;
  if(typeof o.t!=='number'||!Number.isFinite(o.t))return false;
  if(typeof o.thr!=='number'||o.thr<0||o.thr>1)return false;
  if(typeof o.brk!=='number'||o.brk<0||o.brk>1)return false;
  if(typeof o.onTrack!=='boolean')return false;
  return true;
}
function livePushSample(buffer,sample,maxAgeMs,now){
  var cutoff=now-maxAgeMs,out=[];
  for(var i=0;i<buffer.length;i++)if(buffer[i].t>=cutoff)out.push(buffer[i]);
  out.push(sample);
  return out;
}
function liveXForTime(t,now,windowMs,widthPx,padPx){
  var usable=widthPx-2*padPx;
  var ageMs=now-t;
  return padPx+usable*(1-ageMs/windowMs);
}

var STATE={ws:null,buffer:[],_raf:0,_reconnect:0};
function setStatus(cls){
  document.body.classList.remove('bridge-offline','waiting','live');
  if(cls)document.body.classList.add(cls);
}
function connect(){
  setStatus('bridge-offline');
  var ws;try{ws=new WebSocket('ws://127.0.0.1:8088');}catch(_){scheduleReconnect();return;}
  STATE.ws=ws;
  ws.onopen=function(){if(STATE.ws!==ws)return;setStatus('waiting');};
  ws.onmessage=function(ev){
    if(STATE.ws!==ws)return;
    var o;try{o=JSON.parse(ev.data);}catch(_){return;}
    if(o&&o.kind==='status'){
      if(!o.iracing)setStatus('bridge-offline');
      else if(!o.onTrack)setStatus('waiting');
      return;
    }
    if(!liveValidateFrame(o))return;
    STATE.buffer=livePushSample(STATE.buffer,o,10000,Date.now());
    setStatus('live');
  };
  ws.onclose=function(){if(STATE.ws!==ws)return;STATE.ws=null;setStatus('bridge-offline');scheduleReconnect();};
  ws.onerror=function(){try{ws.close();}catch(_){}};
}
function scheduleReconnect(){
  if(STATE._reconnect)return;
  STATE._reconnect=setTimeout(function(){STATE._reconnect=0;connect();},2000);
}
function draw(){
  STATE._raf=requestAnimationFrame(draw);
  var cv=document.getElementById('c');if(!cv)return;
  var dpr=window.devicePixelRatio||1;
  var W=cv.clientWidth,H=cv.clientHeight;
  if(cv.width!==W*dpr||cv.height!==H*dpr){cv.width=W*dpr;cv.height=H*dpr;}
  var ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,W,H);
  var pad=10,plotH=H-2*pad;
  ctx.strokeStyle='rgba(255,255,255,0.18)';ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(pad,H-pad);ctx.lineTo(W-pad,H-pad);ctx.stroke();
  ctx.beginPath();ctx.moveTo(pad,pad);ctx.lineTo(W-pad,pad);ctx.stroke();
  ctx.beginPath();ctx.moveTo(pad,H-pad-plotH/2);ctx.lineTo(W-pad,H-pad-plotH/2);ctx.stroke();
  var now=Date.now(),buf=STATE.buffer;
  if(!buf.length)return;
  ctx.strokeStyle='#00cc66';ctx.lineWidth=1.6;ctx.beginPath();
  for(var i=0;i<buf.length;i++){var s=buf[i];var x=liveXForTime(s.t,now,10000,W,pad);var y=H-pad-s.thr*plotH;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}
  ctx.stroke();
  ctx.strokeStyle='#ff5566';ctx.lineWidth=1.6;ctx.beginPath();
  for(var j=0;j<buf.length;j++){var s2=buf[j];var x2=liveXForTime(s2.t,now,10000,W,pad);var y2=H-pad-s2.brk*plotH;if(j===0)ctx.moveTo(x2,y2);else ctx.lineTo(x2,y2);}
  ctx.stroke();
}
if(window.primusOverlay&&typeof window.primusOverlay.onEditMode==='function'){
  window.primusOverlay.onEditMode(function(on){document.body.classList.toggle('edit',!!on);});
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
  if(STATE._raf){cancelAnimationFrame(STATE._raf);STATE._raf=0;}
});
connect();
draw();
</script>
</body>
</html>
```

- [ ] **Step 3: Run the test suite**

Run: `npm test`
Expected: **85 passing, 0 failing** (this task doesn't touch tests but verify nothing else regressed).

- [ ] **Step 4: Commit**

```bash
git add overlay-preload.cjs widgets/inputs.html
git commit -m "$(cat <<'EOF'
feat(desktop): widgets/inputs.html + overlay-preload.cjs

The Inputs widget is a self-contained HTML file that opens its own
WebSocket to ws://127.0.0.1:8088 and draws the throttle (green) and
brake (red) rolling trace, same as the existing Live view. The
overlay-preload.cjs exposes a minimal window.primusOverlay surface
(onEditMode / setEditMode / close) used by every overlay window.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: `main.cjs` — overlay manager, IPC handlers, hotkey, persistence

**Files:**
- Modify: `main.cjs`

No new unit tests; verified by smoke launch in Task 5.

- [ ] **Step 1: Extend the dynamic ESM import block**

In `main.cjs`, find:

```js
// ESM helpers imported dynamically (main.cjs is CommonJS).
let supervisorCore = null;
let logWriter = null;
let lapsLibrary = null;
const helpersReady = (async () => {
  supervisorCore = await import('./scripts/desktop/supervisor-core.js');
  logWriter      = await import('./scripts/desktop/log-writer.js');
  lapsLibrary    = await import('./scripts/desktop/laps-library.js');
})();
```

Replace with:

```js
// ESM helpers imported dynamically (main.cjs is CommonJS).
let supervisorCore = null;
let logWriter = null;
let lapsLibrary = null;
let overlayState = null;
const helpersReady = (async () => {
  supervisorCore = await import('./scripts/desktop/supervisor-core.js');
  logWriter      = await import('./scripts/desktop/log-writer.js');
  lapsLibrary    = await import('./scripts/desktop/laps-library.js');
  overlayState   = await import('./scripts/desktop/overlay-state.js');
})();
```

- [ ] **Step 2: Add the `globalShortcut` import**

In `main.cjs`, find this exact line near the top:

```js
const { app, BrowserWindow, ipcMain, shell } = require('electron');
```

Replace with:

```js
const { app, BrowserWindow, ipcMain, shell, globalShortcut, screen } = require('electron');
```

- [ ] **Step 3: Append the overlay manager + IPC handlers**

In `main.cjs`, find the existing IPC handler:

```js
ipcMain.handle('primus:deleteLap', async (_event, filename) => {
  const full = safeJoinInLapsDir(filename);
  if (!full) return { error: 'invalid filename' };
  try {
    fs.unlinkSync(full);
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});
```

Immediately AFTER it (and before `app.whenReady().then(...)`), append:

```js
// ── Overlay manager (sub-project #4) ───────────────────────────────────
const overlays = {};        // name -> BrowserWindow
let overlayEditMode = false;

function overlayStateFile() {
  return path.join(app.getPath('userData'), 'overlay-state.json');
}

function loadOverlayState() {
  if (!overlayState) return {};
  try {
    const text = fs.readFileSync(overlayStateFile(), 'utf8');
    return overlayState.loadAll(text);
  } catch (_) {
    return {};
  }
}

function saveOverlayState(stateMap) {
  if (!overlayState) return;
  try {
    fs.writeFileSync(overlayStateFile(), overlayState.serialise(stateMap));
  } catch (err) {
    console.warn('[overlay] could not save state:', err.message);
  }
}

function applyEditModeToWindow(win) {
  if (!win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(!overlayEditMode, { forward: true });
  win.webContents.send('overlay:editMode', overlayEditMode);
}

function setOverlayEditMode(on) {
  overlayEditMode = !!on;
  for (const w of Object.values(overlays)) applyEditModeToWindow(w);
  return overlayEditMode;
}

function openOverlay(name) {
  if (!overlayState) return false;
  if (overlays[name] && !overlays[name].isDestroyed()) {
    overlays[name].focus();
    return true;
  }
  const all = loadOverlayState();
  const def = overlayState.defaultFor(name);
  const saved = all[name] ? { ...def, ...all[name] } : def;
  const display = screen.getPrimaryDisplay().workArea;
  const clamped = overlayState.clampToScreen(saved, display);

  // Pick an initial position when none was saved (top-right corner).
  let x = clamped.x;
  let y = clamped.y;
  if (x === null) x = display.x + display.width - clamped.w - 60;
  if (y === null) y = display.y + 60;

  const win = new BrowserWindow({
    x, y,
    width: clamped.w,
    height: clamped.h,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    hasShadow: false,
    resizable: true,
    skipTaskbar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'overlay-preload.cjs'),
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');

  let saveTimer = null;
  const queueSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (win.isDestroyed()) return;
      const bounds = win.getBounds();
      const state = loadOverlayState();
      state[name] = { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height };
      saveOverlayState(state);
    }, 500);
  };
  win.on('move', queueSave);
  win.on('resize', queueSave);

  win.on('closed', () => {
    if (saveTimer) clearTimeout(saveTimer);
    delete overlays[name];
  });

  win.loadFile(path.join(__dirname, 'widgets', name + '.html'));
  win.webContents.on('did-finish-load', () => applyEditModeToWindow(win));

  overlays[name] = win;
  return true;
}

function closeOverlay(name) {
  const w = overlays[name];
  if (w && !w.isDestroyed()) w.destroy();
}

ipcMain.handle('primus:openOverlay', async (_event, name) => {
  return openOverlay(name);
});

ipcMain.handle('primus:closeOverlay', async (_event, name) => {
  closeOverlay(name);
  return true;
});

ipcMain.handle('primus:setOverlayEditMode', async (_event, on) => {
  return setOverlayEditMode(on);
});

ipcMain.handle('primus:overlayIsOpen', async (_event, name) => {
  return !!(overlays[name] && !overlays[name].isDestroyed());
});

ipcMain.handle('primus:overlayEditMode', async () => overlayEditMode);

ipcMain.on('primus:overlayCloseSelf', (event) => {
  const senderWin = BrowserWindow.fromWebContents(event.sender);
  for (const [name, w] of Object.entries(overlays)) {
    if (w === senderWin) closeOverlay(name);
  }
});

function registerOverlayHotkey() {
  const ok = globalShortcut.register('CommandOrControl+Shift+O', () => {
    setOverlayEditMode(!overlayEditMode);
  });
  if (!ok) console.warn('[overlay] could not register Ctrl+Shift+O — may be in use by another app');
}

function closeAllOverlays() {
  for (const name of Object.keys(overlays)) closeOverlay(name);
}
```

- [ ] **Step 4: Wire up hotkey + quit cleanup**

In `main.cjs`, find:

```js
app.whenReady().then(async () => {
  await helpersReady;
  ensureLogsDir();
  createMainWindow();
  startSupervisors();
});
```

Replace with:

```js
app.whenReady().then(async () => {
  await helpersReady;
  ensureLogsDir();
  createMainWindow();
  startSupervisors();
  registerOverlayHotkey();
});
```

Then find:

```js
async function gracefulQuit() {
  if (isQuitting) return;
  isQuitting = true;
  await stopAllSupervisors();
  app.exit(0);
}
```

Replace with:

```js
async function gracefulQuit() {
  if (isQuitting) return;
  isQuitting = true;
  globalShortcut.unregisterAll();
  closeAllOverlays();
  await stopAllSupervisors();
  app.exit(0);
}
```

- [ ] **Step 5: Run the test suite to confirm nothing regressed**

Run: `npm test`
Expected: **85 passing, 0 failing**.

- [ ] **Step 6: Background smoke launch**

Run via Bash with `run_in_background: true`:

```
cmd /c "set ELECTRON_RUN_AS_NODE= && npm start"
```

Wait ~5 seconds, check the output. Expected: no fatal stderr (GPU/Vulkan warnings OK). Known harness quirk: Electron may exit immediately as plain Node due to `ELECTRON_RUN_AS_NODE=1` — that's acceptable; real visual verification is the user's job after Task 5.

If you see `Cannot find module 'electron'` for `globalShortcut` or `screen`, the destructuring import in Step 2 didn't apply correctly — re-read main.cjs and verify the line.

Stop the background process via TaskStop, plus belt-and-braces:

```
powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\" | Stop-Process -Force"
```

- [ ] **Step 7: Commit**

```bash
git add main.cjs
git commit -m "$(cat <<'EOF'
feat(desktop): main.cjs overlay manager + Ctrl+Shift+O hotkey

openOverlay(name) creates a frameless, transparent, always-on-top
BrowserWindow loading widgets/<name>.html, restores saved bounds from
%APPDATA%/Primus/overlay-state.json (clamped to the primary display),
and debounced-writes future move/resize events back to the same file.
setOverlayEditMode flips setIgnoreMouseEvents on every open overlay
and broadcasts overlay:editMode IPC so the renderers update chrome.
Ctrl+Shift+O toggles edit mode globally. Overlays close cleanly on
app quit; the hotkey unregisters.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: `preload.cjs` — expose overlay IPC on `window.primus`

**Files:**
- Modify: `preload.cjs`

- [ ] **Step 1: Replace `preload.cjs` with the expanded surface**

Read `preload.cjs`. Then overwrite it with this exact content:

```js
// preload.cjs
// Runs in an isolated, sandboxed context. Bridges a minimal API surface
// from the main process to the renderer (index.html). With sandbox: true
// and "type": "module" in package.json, preload must be CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('primus', {
  // Subscribe to child-process status updates from the main process.
  onStatus: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('primus:status', handler);
    return () => ipcRenderer.removeListener('primus:status', handler);
  },
  // Ask main to open a child's log file in the OS default editor.
  openLog: (name) => ipcRenderer.invoke('primus:openLog', name),
  // My Laps library.
  listLaps:  ()         => ipcRenderer.invoke('primus:listLaps'),
  readLap:   (filename) => ipcRenderer.invoke('primus:readLap', filename),
  deleteLap: (filename) => ipcRenderer.invoke('primus:deleteLap', filename),
  // Overlay control (sub-project #4).
  openOverlay:        (name)  => ipcRenderer.invoke('primus:openOverlay', name),
  closeOverlay:       (name)  => ipcRenderer.invoke('primus:closeOverlay', name),
  setOverlayEditMode: (on)    => ipcRenderer.invoke('primus:setOverlayEditMode', !!on),
  overlayIsOpen:      (name)  => ipcRenderer.invoke('primus:overlayIsOpen', name),
  overlayEditMode:    ()      => ipcRenderer.invoke('primus:overlayEditMode'),
});
```

- [ ] **Step 2: Run the test suite**

Run: `npm test`
Expected: **85 passing, 0 failing**.

- [ ] **Step 3: Commit**

```bash
git add preload.cjs
git commit -m "$(cat <<'EOF'
feat(desktop): preload exposes overlay open/close/edit on window.primus

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: `index.html` — Live view buttons + wiring + end-to-end smoke

**Files:**
- Modify: `index.html`

- [ ] **Step 1: Add CSS for the overlay-controls bar**

In `index.html`, find this existing block (the My Laps CSS, near the end of the `<style>` block — the closing brace of `.ml-h1`):

```css
#mylapsView .ml-h1 {
  font-family: 'Barlow Condensed', sans-serif;
  font-size: 28px;
  font-weight: 600;
  letter-spacing: 0.5px;
  margin: 0 0 1.25rem 0;
}
</style>
```

Replace with:

```css
#mylapsView .ml-h1 {
  font-family: 'Barlow Condensed', sans-serif;
  font-size: 28px;
  font-weight: 600;
  letter-spacing: 0.5px;
  margin: 0 0 1.25rem 0;
}

/* ── Overlay controls in Live view (sub-project #4) ─────────────────── */
.overlay-controls {
  display: flex;
  gap: 8px;
  margin: 12px 0 18px 0;
  flex-wrap: wrap;
}
.overlay-controls button {
  font-family: 'Barlow Condensed', sans-serif;
  font-size: 0.72rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--txt);
  background: var(--s1);
  border: 1px solid var(--b1);
  border-radius: 3px;
  cursor: pointer;
  padding: 8px 14px;
  transition: 0.15s;
}
.overlay-controls button:hover { border-color: var(--acc); color: var(--acc); }
.overlay-controls button.active { background: rgba(167, 139, 250, 0.15); border-color: var(--acc); color: var(--acc); }
</style>
```

- [ ] **Step 2: Add the overlay-controls JS (initLive injection)**

In `index.html`, find this existing function (around line 10710 — the initLive function):

```js
function initLive(){
  var view=document.getElementById('liveView');
  if(!view)return;
```

Read the surrounding ~30 lines to understand how it builds the Live view HTML. Then locate the part where it sets `view.innerHTML` to a string containing the status pill and canvas wrapper. Right BEFORE the canvas-wrapper `<div>` in that innerHTML string, splice in the overlay-controls bar. The minimal way to do this is to use Edit to find a unique anchor inside the existing innerHTML string and insert the new HTML at that point.

Typically the existing initLive ends its setup by writing something like:

```js
  view.innerHTML='<h1 class="...">Live</h1>'
    +'<div class="live-pill" ...></div>'
    +'<div class="live-canvas-wrap"><canvas id="liveCanvas"></canvas></div>';
```

Read the actual code first. Find the unique line that ends with `'live-canvas-wrap"><canvas id="liveCanvas"></canvas></div>';` (or similar). Replace it to splice in the overlay-controls bar:

```js
    +'<div class="overlay-controls">'
    +  '<button id="overlayInputsBtn" onclick="overlayInputsToggle()">Open Inputs overlay</button>'
    +  '<button id="overlayEditBtn"   onclick="overlayEditToggle()"   style="display:none;">Edit overlay layout</button>'
    +'</div>'
    +'<div class="live-canvas-wrap"><canvas id="liveCanvas"></canvas></div>';
```

After the `view.innerHTML = ...` assignment, also call the new sync function (Step 3 defines it):

```js
  refreshOverlayButtons();
```

Append `refreshOverlayButtons();` as a new statement immediately after the `view.innerHTML = ...` line, before `liveConnect();` (or whatever the next call is). Read the actual code to identify the right insertion point.

- [ ] **Step 3: Add the overlay-controls JS functions (button handlers + label sync)**

In `index.html`, find this existing block at the very bottom of the inline `<script>` (just BEFORE the back-button + view history block):

```js
// ── Back button + view history (sub-project #3.5) ────────────────────
```

Immediately BEFORE that comment line, insert:

```js
// ── Overlay controls (sub-project #4) ────────────────────────────────
function overlayInputsToggle(){
  if(!window.primus)return;
  window.primus.overlayIsOpen('inputs').then(function(isOpen){
    var p=isOpen?window.primus.closeOverlay('inputs'):window.primus.openOverlay('inputs');
    return Promise.resolve(p).then(refreshOverlayButtons);
  });
}
function overlayEditToggle(){
  if(!window.primus)return;
  window.primus.overlayEditMode().then(function(on){
    return window.primus.setOverlayEditMode(!on);
  }).then(refreshOverlayButtons);
}
function refreshOverlayButtons(){
  var inputsBtn=document.getElementById('overlayInputsBtn');
  var editBtn=document.getElementById('overlayEditBtn');
  if(!inputsBtn||!editBtn)return;
  if(!window.primus){
    inputsBtn.style.display='none';
    editBtn.style.display='none';
    return;
  }
  Promise.all([
    window.primus.overlayIsOpen('inputs'),
    window.primus.overlayEditMode(),
  ]).then(function(arr){
    var open=arr[0],editMode=arr[1];
    inputsBtn.textContent=open?'Close Inputs overlay':'Open Inputs overlay';
    inputsBtn.classList.toggle('active',!!open);
    editBtn.style.display=open?'inline-block':'none';
    editBtn.textContent=editMode?'Lock overlay layout':'Edit overlay layout';
    editBtn.classList.toggle('active',!!editMode);
  }).catch(function(){});
}
```

- [ ] **Step 4: Run the test suite**

Run: `npm test`
Expected: **85 passing, 0 failing**.

- [ ] **Step 5: Background smoke launch (end-to-end)**

Run via Bash with `run_in_background: true`:

```
cmd /c "set ELECTRON_RUN_AS_NODE= && npm start"
```

Wait ~6 seconds. Read output. Expected: no fatal stderr. Known harness quirk may keep Electron from rendering a window — that's fine.

If you see a `SyntaxError` mentioning `index.html`, you broke a brace/quote in the inline JS or in the initLive innerHTML splice — read the relevant area to fix.

Stop the background process via TaskStop + the PowerShell taskkill from prior tasks.

- [ ] **Step 6: Commit**

```bash
git add index.html
git commit -m "$(cat <<'EOF'
feat(desktop): Live view buttons to open / close / edit overlay

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 7: Report user-facing verification steps**

In your final report, include verbatim:

1. Close Primus completely, reopen via `Primus.bat`.
2. Click ☰ → **Live**. Two buttons appear above the status pill: "Open Inputs overlay" and a hidden second button.
3. Click "Open Inputs overlay." A small frameless window appears top-right with the throttle/brake trace (or the "Bridge offline" / "Waiting for iRacing" status if you're not driving).
4. The second button now says "Edit overlay layout" and is visible. Click it (or press Ctrl+Shift+O). A purple border appears around the overlay; a small 🔒 and × appear in its corner. Drag the overlay to wherever you want it.
5. Click "Lock overlay layout" (or press Ctrl+Shift+O again). Border disappears. Mouse clicks now pass through to whatever's behind.
6. Drive in iRacing — the throttle (green) and brake (red) trace should animate in the overlay.
7. Close Primus, reopen. Click "Open Inputs overlay" again — overlay should appear at the position you left it.
8. Close the overlay via its × icon in edit mode (after unlocking) — the Live view's button toggles back to "Open Inputs overlay."

---

## Self-review notes (coverage against the spec)

- **§2 Architecture (overlays map, IPC handlers, hotkey, persistence, widget WS)** — Task 1 (state helpers), Task 3 (main wiring), Task 2 (widget + preload). ✓
- **§3 Window flags (frame:false, transparent:true, alwaysOnTop:true, hasShadow:false, resizable:true, skipTaskbar:true, sandbox:true)** — Task 3 Step 3 `new BrowserWindow({...})` matches exactly. ✓
- **§4 Edit mode (global state, two toggles, lock icon, hotkey)** — Task 3 (setOverlayEditMode + globalShortcut), Task 2 (lock button + body.edit class), Task 5 (Edit button). ✓
- **§5 Persistence (overlay-state.json, debounced 500 ms, clampToScreen)** — Task 1 (helpers + tests), Task 3 (queueSave + 500 ms timer + clampToScreen call). ✓
- **§6 overlay-state.js (DEFAULTS, defaultFor, loadAll, serialise, clampToScreen)** — Task 1 implementation + tests cover every listed function. ✓
- **§7 IPC surface (window.primus.openOverlay/closeOverlay/setOverlayEditMode/overlayIsOpen/overlayEditMode + window.primusOverlay.onEditMode/setEditMode/close)** — Task 4 (main side), Task 2 Step 1 (overlay side). ✓
- **§8 Inputs widget (canvas, transparent body, edit-mode chrome, status pill, inline live helpers, WS client, 2s reconnect)** — Task 2 Step 2 covers all of these. ✓
- **§9 Live-view buttons** — Task 5 (CSS + HTML + JS). ✓
- **§10 Failure handling (off-screen clamp, missing/corrupt state, hotkey conflict, bridge crash, iRacing not running)** — Task 1 tests cover clamp + loadAll edge cases; Task 3 logs the hotkey conflict; Task 2 handles WS reconnect; the widget shows the offline/waiting states. ✓
- **§11 What stays the same (bridge, watcher, web version)** — bridge.js / watch.js untouched; window.primus checks make web view a no-op. ✓
- **§13 Testing** — Task 1 adds 12 unit tests; Tasks 2-5 verified by manual smoke (Task 5 Step 7). ✓
- **§14 Build order (state → widget → main → preload → buttons → smoke)** — Tasks 1→2→3→4→5 mirror the spec order. ✓

**Placeholder scan:** no TBD / TODO / "add appropriate". Every code block is concrete; commands have expected outcomes.

**Type/name consistency:**
- IPC channels: `primus:openOverlay`, `primus:closeOverlay`, `primus:setOverlayEditMode`, `primus:overlayIsOpen`, `primus:overlayEditMode`, `primus:overlayCloseSelf`, `overlay:editMode` — defined once in Task 3 (main side), consumed identically in Task 4 (preload) and Task 2 (overlay preload). ✓
- Public functions: `openOverlay`, `closeOverlay`, `setOverlayEditMode` — same names across Tasks 3-5.
- Widget surface: `window.primusOverlay.onEditMode`, `setEditMode`, `close` — defined in Task 2 Step 1, consumed in Task 2 Step 2.
- Live-view JS: `overlayInputsToggle`, `overlayEditToggle`, `refreshOverlayButtons` — defined and called in Task 5 Steps 2-3.
- State file path: `path.join(app.getPath('userData'), 'overlay-state.json')` — single location in main.cjs.
- State shape: `{ x, y, w, h }` for every entry; widget name as outer key. Used identically in Task 1, Task 3, and Task 4 (well — Task 4 doesn't touch the file).
