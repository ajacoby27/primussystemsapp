# Native File Access (My Laps Library) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "My Laps" view inside Primus that lists every saved telemetry session in `primus-laps/` with track, car, lap count, fastest lap, and date — clickable to load, with a delete button. As a freebie, retire the `telemetry-latest.js` script-tag workaround.

**Architecture:** A pure-helper module (`scripts/desktop/laps-library.js`) does the metadata parsing and sort/format math. `main.cjs` adds three IPC handlers (`primus:listLaps`, `primus:readLap`, `primus:deleteLap`) that use the helpers. `preload.cjs` exposes them on `window.primus`. `index.html` gains a new `#mylapsView` with a table rendered from `listLaps()`. Welcome and Telemetry views switch their latest-session cards from the `<script src="telemetry-latest.js">` trick to the same IPC. The watcher stops writing the workaround file.

**Tech Stack:** Electron 32, Node 20 (`fs`, `path`), `node:test`. No new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-05-31-native-file-access-design.md`

---

## File structure (locked)

```
/                                       repo root
├── main.cjs                            MODIFY — add 3 ipcMain.handle calls + path resolver helper import
├── preload.cjs                         MODIFY — expose listLaps, readLap, deleteLap on window.primus
├── index.html                          MODIFY — new #mylapsView + ☰ entry + table JS;
│                                                 rewrite Welcome + Telemetry latest-session cards
├── telemetry-latest.js                 DELETE if present at repo root
├── .gitignore                          MODIFY — add telemetry-latest.js
├── scripts/
│   ├── telemetry/
│   │   └── watch.js                    MODIFY — stop writing telemetry-latest.js
│   └── desktop/
│       ├── laps-library.js             NEW — pure helpers (ESM)
│       └── laps-library.test.js        NEW — node:test
```

## v2 telemetry JSON shape (recon, accurate at time of writing)

Verified by inspecting one of the user's actual lap files:

```js
{
  format: 'primus-telemetry-v2',
  meta: {
    car:    'BMW M4 GT3 EVO',
    track:  'Circuit de Spa-Francorchamps',
    driver: 'Stefan Jacoby',
    date:   '2026-05-25T16:18:30.692Z',
    sectorsPct: [0, 0.196034, 0.405822, 0.606072],
  },
  laps: [
    {
      lap: 0,
      lapTime: '2:56.317',  // formatted MM:SS.mmm; null for incomplete laps
      complete: true,
      axis: { /* ... */ },
      channels: { /* ... */ },
    },
    ...
  ],
}
```

Implications for `parseLapMetadata`:
- `track` ← `meta.track`, default `'Unknown track'`.
- `car`   ← `meta.car`,   default `'Unknown car'`.
- `dateIso` ← `meta.date` if present (ISO string), else `null` (caller falls back to file mtime).
- `lapCount` ← `laps.length`, default `0`.
- `fastestSec` ← min over `laps` where `complete === true && lapTime != null`, parsing `lapTime` (e.g. `"2:56.317"`) back to seconds. `null` if no qualifying lap.

The watcher's state file `_processed.json` lives in the same directory but is NOT a lap file; the lister must skip any filename starting with `_`.

---

### Task 1: `laps-library.js` — pure helpers

**Files:**
- Create: `scripts/desktop/laps-library.js`
- Create: `scripts/desktop/laps-library.test.js`

The helpers in this file have no Electron, no IPC, no UI dependency. They parse JSON, format strings, sort. Unit-tested.

`resolveLapsDir()` is the one impure function (reads env + filesystem); it's tested via integration in Task 2's smoke test, not unit tests, to keep this task pure.

- [ ] **Step 1: Create the test file**

Write `scripts/desktop/laps-library.test.js` with this exact content:

```js
import { test } from 'node:test';
import assert from 'node:assert';
import {
  formatLapTime,
  parseLapTime,
  parseLapMetadata,
  compareLapsByDateDesc,
} from './laps-library.js';

test('formatLapTime renders M:SS.mmm for sub-hour times', () => {
  assert.strictEqual(formatLapTime(93.456), '1:33.456');
  assert.strictEqual(formatLapTime(176.317), '2:56.317');
  assert.strictEqual(formatLapTime(0.999), '0:00.999');
});

test('formatLapTime returns null for null / non-finite / non-positive input', () => {
  assert.strictEqual(formatLapTime(null), null);
  assert.strictEqual(formatLapTime(undefined), null);
  assert.strictEqual(formatLapTime(NaN), null);
  assert.strictEqual(formatLapTime(0), null);
  assert.strictEqual(formatLapTime(-5), null);
});

test('parseLapTime converts MM:SS.mmm strings back to seconds', () => {
  assert.ok(Math.abs(parseLapTime('1:33.456') - 93.456) < 0.001);
  assert.ok(Math.abs(parseLapTime('2:56.317') - 176.317) < 0.001);
  assert.ok(Math.abs(parseLapTime('0:30.500') - 30.5) < 0.001);
});

test('parseLapTime returns null for invalid input', () => {
  assert.strictEqual(parseLapTime(null), null);
  assert.strictEqual(parseLapTime(''), null);
  assert.strictEqual(parseLapTime('not a time'), null);
  assert.strictEqual(parseLapTime(123), null);
});

test('parseLapMetadata extracts fields from a representative v2 JSON', () => {
  const json = JSON.stringify({
    format: 'primus-telemetry-v2',
    meta: {
      track: 'Circuit de Spa-Francorchamps',
      car:   'BMW M4 GT3 EVO',
      date:  '2026-05-25T16:18:30.692Z',
    },
    laps: [
      { lap: 0, lapTime: '2:56.317', complete: true },
      { lap: 1, lapTime: '2:18.092', complete: true },
      { lap: 2, lapTime: null,       complete: false },
    ],
  });
  const meta = parseLapMetadata('foo.json', 1700000000000, json);
  assert.strictEqual(meta.filename, 'foo.json');
  assert.strictEqual(meta.track, 'Circuit de Spa-Francorchamps');
  assert.strictEqual(meta.car, 'BMW M4 GT3 EVO');
  assert.strictEqual(meta.lapCount, 3);
  assert.ok(Math.abs(meta.fastestSec - 138.092) < 0.001);
  assert.strictEqual(meta.fastestStr, '2:18.092');
  assert.strictEqual(meta.dateIso, '2026-05-25T16:18:30.692Z');
  assert.strictEqual(meta.mtimeMs, 1700000000000);
});

test('parseLapMetadata defaults missing fields to "Unknown" / null', () => {
  const json = JSON.stringify({ format: 'primus-telemetry-v2' });
  const meta = parseLapMetadata('bare.json', 1700000000000, json);
  assert.strictEqual(meta.track, 'Unknown track');
  assert.strictEqual(meta.car, 'Unknown car');
  assert.strictEqual(meta.lapCount, 0);
  assert.strictEqual(meta.fastestSec, null);
  assert.strictEqual(meta.fastestStr, null);
  assert.strictEqual(meta.dateIso, null);
});

test('parseLapMetadata returns fastestSec=null when no complete laps', () => {
  const json = JSON.stringify({
    meta: { track: 'X', car: 'Y' },
    laps: [
      { lap: 0, lapTime: null,       complete: false },
      { lap: 1, lapTime: '2:00.000', complete: false },
    ],
  });
  const meta = parseLapMetadata('x.json', 0, json);
  assert.strictEqual(meta.fastestSec, null);
  assert.strictEqual(meta.fastestStr, null);
});

test('parseLapMetadata throws (or returns null) on invalid JSON — caller catches', () => {
  // Implementation may throw on JSON.parse failure; verify caller-friendly behaviour.
  let threwOrNull = false;
  try {
    const r = parseLapMetadata('bad.json', 0, 'not valid json {');
    if (r === null) threwOrNull = true;
  } catch (_) {
    threwOrNull = true;
  }
  assert.ok(threwOrNull, 'parseLapMetadata should throw or return null on invalid JSON');
});

test('compareLapsByDateDesc puts newer files first by mtimeMs', () => {
  const a = { mtimeMs: 1000 };
  const b = { mtimeMs: 2000 };
  const arr = [a, b];
  arr.sort(compareLapsByDateDesc);
  assert.strictEqual(arr[0], b);
  assert.strictEqual(arr[1], a);
});
```

- [ ] **Step 2: Verify tests fail (module not yet created)**

Run: `npm test`
Expected: an error mentioning `Cannot find module './laps-library.js'`. The 59 existing tests should still pass.

- [ ] **Step 3: Implement `laps-library.js`**

Write `scripts/desktop/laps-library.js` with this exact content:

```js
// scripts/desktop/laps-library.js
// Pure helpers for the "My Laps" feature. No Electron, no IPC, no UI —
// just JSON parsing, time formatting, and sort math. Consumed by main.cjs
// via dynamic import (main.cjs is CommonJS).
import fs from 'node:fs';
import path from 'node:path';

// Re-implements the directory-resolution logic from scripts/telemetry/watch.js
// so main.cjs can find the same primus-laps folder without depending on the
// watcher module.
export function resolveLapsDir(env = process.env) {
  const home = env.USERPROFILE || env.HOME || '.';
  const cands = [
    path.join(home, 'OneDrive', 'Documents', 'iRacing', 'telemetry', 'primus-laps'),
    path.join(home, 'Documents', 'iRacing', 'telemetry', 'primus-laps'),
  ];
  for (const c of cands) {
    try { if (fs.statSync(c).isDirectory()) return c; } catch (_) {}
  }
  return cands[0]; // first candidate as fallback; may not exist
}

export function formatLapTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  const sFixed = s.toFixed(3); // "33.456" or "06.123"
  const [intPart, fracPart] = sFixed.split('.');
  const ss = intPart.padStart(2, '0');
  return `${m}:${ss}.${fracPart}`;
}

export function parseLapTime(str) {
  if (typeof str !== 'string') return null;
  const m = str.match(/^(\d+):(\d+)(?:\.(\d+))?$/);
  if (!m) return null;
  const mins = parseInt(m[1], 10);
  const secs = parseInt(m[2], 10);
  const frac = m[3] ? parseFloat('0.' + m[3]) : 0;
  return mins * 60 + secs + frac;
}

export function parseLapMetadata(filename, mtimeMs, jsonText) {
  const obj = JSON.parse(jsonText); // caller catches on invalid JSON
  const meta = (obj && obj.meta) || {};
  const laps = Array.isArray(obj && obj.laps) ? obj.laps : [];
  let fastestSec = null;
  for (const lap of laps) {
    if (lap && lap.complete && typeof lap.lapTime === 'string') {
      const t = parseLapTime(lap.lapTime);
      if (t !== null && (fastestSec === null || t < fastestSec)) fastestSec = t;
    }
  }
  return {
    filename,
    track:      typeof meta.track === 'string' && meta.track ? meta.track : 'Unknown track',
    car:        typeof meta.car   === 'string' && meta.car   ? meta.car   : 'Unknown car',
    lapCount:   laps.length,
    fastestSec,
    fastestStr: formatLapTime(fastestSec),
    dateIso:    typeof meta.date === 'string' && meta.date ? meta.date : null,
    mtimeMs,
  };
}

export function compareLapsByDateDesc(a, b) {
  return (b.mtimeMs || 0) - (a.mtimeMs || 0);
}
```

- [ ] **Step 4: Verify tests pass**

Run: `npm test`
Expected: previously failing laps-library tests now pass. Total: 59 + 9 new = **68 passing, 0 failing**.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/laps-library.js scripts/desktop/laps-library.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): laps-library pure helpers for My Laps view

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

(Use a HEREDOC via Bash to preserve the blank line before the trailer.)

---

### Task 2: `main.cjs` IPC handlers + `preload.cjs` methods

**Files:**
- Modify: `main.cjs` (add helpers-ready handling for laps-library + three `ipcMain.handle` calls)
- Modify: `preload.cjs` (expose three methods on `window.primus`)

No new unit tests — the IPC layer is verified by smoke + the Task 3 UI exercising it.

- [ ] **Step 1: Modify `main.cjs` — extend the dynamic ESM import and add IPC handlers**

In `main.cjs`, find this block at the top:

```js
// ESM helpers imported dynamically (main.cjs is CommonJS).
let supervisorCore = null;
let logWriter = null;
const helpersReady = (async () => {
  supervisorCore = await import('./scripts/desktop/supervisor-core.js');
  logWriter      = await import('./scripts/desktop/log-writer.js');
})();
```

Replace it with:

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

Then find this existing IPC handler near the bottom of `main.cjs` (just before the `app.whenReady().then(...)` block):

```js
ipcMain.handle('primus:openLog', async (_event, name) => {
  if (!CHILDREN[name]) return 'unknown child';
  return shell.openPath(logPathFor(name));
});
```

Immediately AFTER it, append:

```js
ipcMain.handle('primus:listLaps', async () => {
  if (!lapsLibrary) return [];
  const dir = lapsLibrary.resolveLapsDir();
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch (_) { return []; }
  const out = [];
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    if (name.startsWith('_')) continue; // skip the watcher's _processed.json
    const full = path.join(dir, name);
    let stat;
    try { stat = fs.statSync(full); } catch (_) { continue; }
    if (!stat.isFile()) continue;
    let text;
    try { text = fs.readFileSync(full, 'utf8'); } catch (_) { continue; }
    try {
      out.push(lapsLibrary.parseLapMetadata(name, stat.mtimeMs, text));
    } catch (err) {
      console.warn('[laps] skipping', name + ':', err.message);
    }
  }
  out.sort(lapsLibrary.compareLapsByDateDesc);
  return out;
});

function safeJoinInLapsDir(filename) {
  if (typeof filename !== 'string' || !filename) return null;
  const base = path.basename(filename); // neutralise traversal
  if (!base.endsWith('.json') || base.startsWith('_')) return null;
  const dir = lapsLibrary ? lapsLibrary.resolveLapsDir() : null;
  if (!dir) return null;
  const full = path.join(dir, base);
  if (path.dirname(full) !== dir) return null; // belt-and-braces
  return full;
}

ipcMain.handle('primus:readLap', async (_event, filename) => {
  const full = safeJoinInLapsDir(filename);
  if (!full) return { error: 'invalid filename' };
  try {
    const text = fs.readFileSync(full, 'utf8');
    return JSON.parse(text);
  } catch (err) {
    return { error: err.message };
  }
});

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

Read `main.cjs` first (so the Edit tool has fresh state), then use the Edit tool with `old_string` matching the exact existing block and `new_string` containing the replacement. Take the two edits separately (the import block, then the IPC handler block).

- [ ] **Step 2: Modify `preload.cjs` to expose the three new methods**

Read `preload.cjs`. Find the `contextBridge.exposeInMainWorld('primus', { ... })` block. Replace its body (or merge into it) so the final file contents are exactly:

```js
// preload.cjs
// Runs in an isolated, sandboxed context. Bridges a minimal API surface
// from the main process to the renderer (index.html). With sandbox: true
// and "type": "module" in package.json, preload must be CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('primus', {
  // Subscribe to child-process status updates from the main process.
  // Callback receives: { name, state, restartsLeft, exitCode? }.
  // Returns a function that removes the listener.
  onStatus: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('primus:status', handler);
    return () => ipcRenderer.removeListener('primus:status', handler);
  },
  // Ask main process to open the log file for the named child
  // ("bridge" or "watcher") in the OS default editor.
  openLog: (name) => ipcRenderer.invoke('primus:openLog', name),
  // List all saved laps in primus-laps/ (sorted newest first).
  listLaps:  ()         => ipcRenderer.invoke('primus:listLaps'),
  // Read the full JSON payload of one lap file by basename.
  readLap:   (filename) => ipcRenderer.invoke('primus:readLap', filename),
  // Delete a lap file from primus-laps/ by basename.
  deleteLap: (filename) => ipcRenderer.invoke('primus:deleteLap', filename),
});
```

- [ ] **Step 3: Run the existing test suite to confirm nothing regressed**

Run: `npm test`
Expected: **68 passing, 0 failing**.

- [ ] **Step 4: Background smoke launch + IPC sanity poke**

Run via Bash with `run_in_background: true`:

```
cmd /c "set ELECTRON_RUN_AS_NODE= && npm start"
```

(The `set` prefix tries to neutralise the Claude Code harness env that puts Electron in pure-Node mode. If the launch still doesn't open a window inside the harness, that's fine — the IPC handlers being syntactically correct and `npm test` passing is sufficient validation for this task. The user verifies visually after Task 3.)

Wait ~5 seconds. Read the background task output. Expected: no fatal stderr (GPU/Vulkan warnings OK). Stop the process with TaskStop + the PowerShell taskkill from sub-project #2 if needed.

- [ ] **Step 5: Commit**

```bash
git add main.cjs preload.cjs
git commit -m "$(cat <<'EOF'
feat(desktop): IPC handlers for listLaps, readLap, deleteLap

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: "My Laps" view UI in `index.html`

**Files:**
- Modify: `index.html` (insert CSS, nav entry, view container, view-switch wiring, init/render JS)

No new unit tests.

- [ ] **Step 1: Add CSS for the My Laps table**

In `index.html`, find the existing closing CSS block (the status-bar styles end with `body { padding-bottom: 24px; }` immediately before `</style>`). Read that area to confirm.

Use Edit to replace:

```css
body { padding-bottom: 24px; }
</style>
```

with:

```css
body { padding-bottom: 24px; }

/* ── My Laps view (sub-project #3) ──────────────────────────────────── */
#mylapsView .ml-empty {
  padding: 3rem 1rem;
  text-align: center;
  color: var(--muted, #888);
  font-family: 'Barlow', sans-serif;
}
#mylapsView table.ml-table {
  width: 100%;
  border-collapse: collapse;
  font-family: 'Barlow', sans-serif;
  font-size: 14px;
}
#mylapsView .ml-table th {
  text-align: left;
  padding: 0.6rem 0.8rem;
  border-bottom: 1px solid var(--b1, #2a2a35);
  color: var(--muted, #888);
  font-weight: 500;
  font-size: 11px;
  letter-spacing: 0.5px;
  text-transform: uppercase;
}
#mylapsView .ml-table td {
  padding: 0.7rem 0.8rem;
  border-bottom: 1px solid var(--b1, #2a2a35);
}
#mylapsView .ml-row {
  cursor: pointer;
  transition: background 0.15s;
}
#mylapsView .ml-row:hover { background: rgba(167, 139, 250, 0.05); }
#mylapsView .ml-trash {
  border: 0;
  background: transparent;
  color: var(--muted, #888);
  cursor: pointer;
  font-size: 14px;
  padding: 4px 8px;
  border-radius: 4px;
}
#mylapsView .ml-trash:hover { color: #ff5566; background: rgba(255, 85, 102, 0.08); }
#mylapsView .ml-h1 {
  font-family: 'Barlow Condensed', sans-serif;
  font-size: 28px;
  font-weight: 600;
  letter-spacing: 0.5px;
  margin: 0 0 1.25rem 0;
}
</style>
```

(The `old_string` may need a couple of context lines above `body { padding-bottom: 24px; }` to be unique — read the area first to confirm uniqueness, expand the anchor as needed.)

- [ ] **Step 2: Add the ☰ nav entry**

In `index.html`, find this existing line (around line 373):

```html
  <div class="nav-item" id="navLive" onclick="showView('live')">Live</div>
```

Replace with:

```html
  <div class="nav-item" id="navLive" onclick="showView('live')">Live</div>
  <div class="nav-item" id="navMyLaps" onclick="showView('mylaps')">My Laps</div>
```

- [ ] **Step 3: Add the view container**

In `index.html`, find this existing line (around line 594):

```html
<div id="liveView" style="display:none;padding:1.75rem 2rem;max-width:1100px;margin:0 auto;"></div>
```

Replace with:

```html
<div id="liveView" style="display:none;padding:1.75rem 2rem;max-width:1100px;margin:0 auto;"></div>
<div id="mylapsView" style="display:none;padding:1.75rem 2rem;max-width:1400px;margin:0 auto;"></div>
```

- [ ] **Step 4: Wire view-switching in `showView()`**

In `index.html`, find this block inside `showView(v)` (around lines 684–698):

```js
  var isSetup=(v==='setup'),isReports=(v==='reports'),isWelcome=(v==='welcome'),isTel=(v==='telemetry'),isLive=(v==='live');
```

Replace with:

```js
  var isSetup=(v==='setup'),isReports=(v==='reports'),isWelcome=(v==='welcome'),isTel=(v==='telemetry'),isLive=(v==='live'),isMyLaps=(v==='mylaps');
```

Then find this block in the same `showView`:

```js
  var lv=document.getElementById('liveView');if(lv)lv.style.display=isLive?'block':'none';
```

Replace with:

```js
  var lv=document.getElementById('liveView');if(lv)lv.style.display=isLive?'block':'none';
  var ml=document.getElementById('mylapsView');if(ml)ml.style.display=isMyLaps?'block':'none';
```

Then find this line (the nav active-state map):

```js
  var navMap={welcome:'navHome',setup:'navSetup',reports:'navReports',telemetry:'navTelemetry',live:'navLive'};
```

Replace with:

```js
  var navMap={welcome:'navHome',setup:'navSetup',reports:'navReports',telemetry:'navTelemetry',live:'navLive',mylaps:'navMyLaps'};
```

Then find this line (the array of all nav IDs):

```js
  ['navHome','navSetup','navReports','navTelemetry','navLive'].forEach(function(id){var el=document.getElementById(id);if(el)el.classList.toggle('active',navMap[v]===id);});
```

Replace with:

```js
  ['navHome','navSetup','navReports','navTelemetry','navLive','navMyLaps'].forEach(function(id){var el=document.getElementById(id);if(el)el.classList.toggle('active',navMap[v]===id);});
```

Then find this line (the per-view init dispatcher):

```js
  if(isLive)initLive();else liveTeardown();
```

Replace with:

```js
  if(isLive)initLive();else liveTeardown();
  if(isMyLaps)initMyLaps();
```

- [ ] **Step 5: Add the `initMyLaps` / render / delete / load functions**

In `index.html`, find this existing line (the bottom of the inline script, just before the status-bar wiring you added earlier):

```js
// Show the welcome landing page on first load.
showView('welcome');
```

Replace with:

```js
// Show the welcome landing page on first load.
showView('welcome');

// ── My Laps view (sub-project #3) ────────────────────────────────────
function initMyLaps(){
  var view=document.getElementById('mylapsView');
  if(!view)return;
  if(!window.primus||typeof window.primus.listLaps!=='function'){
    view.innerHTML='<h1 class="ml-h1">My Laps</h1><div class="ml-empty">My Laps requires the desktop app.</div>';
    return;
  }
  view.innerHTML='<h1 class="ml-h1">My Laps</h1><div class="ml-empty">Loading…</div>';
  window.primus.listLaps().then(function(rows){
    renderMyLaps(view,rows||[]);
  }).catch(function(err){
    view.innerHTML='<h1 class="ml-h1">My Laps</h1><div class="ml-empty">Could not list laps: '+(err&&err.message?err.message:err)+'</div>';
  });
}
function renderMyLaps(view,rows){
  if(!rows.length){
    view.innerHTML='<h1 class="ml-h1">My Laps</h1><div class="ml-empty">No laps yet. Drive a session in iRacing and it’ll appear here.</div>';
    return;
  }
  var html='<h1 class="ml-h1">My Laps</h1>';
  html+='<table class="ml-table"><thead><tr>';
  html+='<th>Date</th><th>Track / Car</th><th>Laps</th><th>Fastest</th><th></th>';
  html+='</tr></thead><tbody>';
  for(var i=0;i<rows.length;i++){
    var r=rows[i];
    var dateStr=mlFormatDate(r.dateIso,r.mtimeMs);
    var trackCar=mlEsc(r.track)+' · '+mlEsc(r.car);
    var laps=r.lapCount||0;
    var fastest=r.fastestStr||'—';
    var safeName=mlEsc(r.filename);
    html+='<tr class="ml-row" data-file="'+safeName+'">';
    html+='<td>'+dateStr+'</td>';
    html+='<td>'+trackCar+'</td>';
    html+='<td>'+laps+'</td>';
    html+='<td>'+fastest+'</td>';
    html+='<td><button class="ml-trash" data-file="'+safeName+'" title="Delete">🗑</button></td>';
    html+='</tr>';
  }
  html+='</tbody></table>';
  view.innerHTML=html;
  var rowEls=view.querySelectorAll('.ml-row');
  for(var j=0;j<rowEls.length;j++){
    rowEls[j].addEventListener('click',function(ev){
      if(ev.target.classList&&ev.target.classList.contains('ml-trash'))return;
      var fn=this.getAttribute('data-file');
      mlLoadLap(fn);
    });
  }
  var trashEls=view.querySelectorAll('.ml-trash');
  for(var k=0;k<trashEls.length;k++){
    trashEls[k].addEventListener('click',function(ev){
      ev.stopPropagation();
      var fn=this.getAttribute('data-file');
      mlDeleteLap(fn);
    });
  }
}
function mlEsc(s){
  return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});
}
function mlFormatDate(iso,mtimeMs){
  var d=null;
  if(iso){try{d=new Date(iso);}catch(_){d=null;}}
  if(!d||isNaN(d.getTime())){if(mtimeMs)d=new Date(mtimeMs);}
  if(!d||isNaN(d.getTime()))return '—';
  function pad2(n){return (n<10?'0':'')+n;}
  return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate())+' '+pad2(d.getHours())+':'+pad2(d.getMinutes());
}
function mlLoadLap(filename){
  if(!window.primus)return;
  window.primus.readLap(filename).then(function(data){
    if(!data||data.error){
      alert('Could not load lap: '+(data&&data.error?data.error:'unknown error'));
      return;
    }
    if(typeof telLoad==='function'){telLoad(data);showView('telemetry');}
    else{alert('Telemetry view not ready');}
  });
}
function mlDeleteLap(filename){
  if(!window.primus)return;
  if(!confirm('Delete this lap?'))return;
  window.primus.deleteLap(filename).then(function(res){
    if(res&&res.error){alert('Delete failed: '+res.error);}
    initMyLaps();
  });
}
```

- [ ] **Step 6: Run the test suite to confirm nothing else broke**

Run: `npm test`
Expected: **68 passing, 0 failing**.

- [ ] **Step 7: Background smoke launch (sanity)**

Run via Bash with `run_in_background: true`:

```
cmd /c "set ELECTRON_RUN_AS_NODE= && npm start"
```

Wait ~5 seconds, read output. Expected: no fatal stderr (GPU/Vulkan OK). If a `SyntaxError` mentions `index.html`, you broke a brace/quote in the inline JS — read the relevant area to fix. Stop the background process via TaskStop + PowerShell taskkill if needed.

- [ ] **Step 8: Commit**

```bash
git add index.html
git commit -m "$(cat <<'EOF'
feat(desktop): My Laps view lists primus-laps with load + delete

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Retire `telemetry-latest.js` (rewrite Welcome + Telemetry latest-session cards, stop the watcher writing it, delete the file)

**Files:**
- Modify: `index.html` (replace two `<script src="telemetry-latest.js">` injection blocks with IPC calls)
- Modify: `scripts/telemetry/watch.js` (remove the `fs.writeFileSync(telemetry-latest.js, ...)` block)
- Delete: `telemetry-latest.js` (if present at repo root)
- Modify: `.gitignore` (add `telemetry-latest.js`)

- [ ] **Step 1: Replace the Welcome-page latest-session loader**

In `index.html`, find this block (around lines 700–710):

```js
  if(window.PRIMUS_LATEST){welcomeShowLatest();return;}
```

Read the surrounding 20 lines so you understand the context (it's inside `welcomeInit` or similar). The original logic is "if PRIMUS_LATEST is already loaded, show the card; else inject `<script src="telemetry-latest.js">` and show the card on its onload."

Find the full block (use Grep with `welLatestScript` to locate the surrounding ~10 lines). It will look approximately like:

```js
function welcomeInit(){
  if(window.PRIMUS_LATEST){welcomeShowLatest();return;}
  if(document.getElementById('welLatestScript'))return;
  var s=document.createElement('script');s.id='welLatestScript';s.src='telemetry-latest.js?t='+Date.now();
  s.onload=function(){welcomeShowLatest();};
  document.head.appendChild(s);
}
```

Replace that entire `welcomeInit` function with:

```js
function welcomeInit(){
  if(window.PRIMUS_LATEST&&window.PRIMUS_LATEST.data){welcomeShowLatest();return;}
  if(!window.primus||typeof window.primus.listLaps!=='function')return;
  window.primus.listLaps().then(function(rows){
    if(!rows||!rows.length)return;
    return window.primus.readLap(rows[0].filename).then(function(data){
      if(!data||data.error)return;
      window.PRIMUS_LATEST={data:data,filename:rows[0].filename};
      welcomeShowLatest();
    });
  }).catch(function(){});
}
```

(Read the actual current file to get the exact existing function signature and bracketing before doing the Edit. Match it exactly.)

- [ ] **Step 2: Replace the Telemetry-view latest-session loader**

In `index.html`, find this block (around lines 9918–9924):

```js
// Pull in the watcher-written latest session (telemetry-latest.js next to index.html).
```

Read the surrounding 15 lines. The original logic injects a `<script src="telemetry-latest.js?t=...">` and calls `telShowLatest(window.PRIMUS_LATEST)` on load. Approximate block:

```js
// Pull in the watcher-written latest session (telemetry-latest.js next to index.html).
function telLoadLatestScript(){
  if(window.PRIMUS_LATEST){telShowLatest(window.PRIMUS_LATEST);return;}
  if(document.getElementById('telLatestScript'))return;
  var s=document.createElement('script');s.id='telLatestScript';s.src='telemetry-latest.js?t='+Date.now();
  s.onload=function(){telShowLatest(window.PRIMUS_LATEST);};
  document.head.appendChild(s);
}
```

Replace the entire function with:

```js
function telLoadLatestScript(){
  if(window.PRIMUS_LATEST&&window.PRIMUS_LATEST.data){telShowLatest(window.PRIMUS_LATEST);return;}
  if(!window.primus||typeof window.primus.listLaps!=='function')return;
  window.primus.listLaps().then(function(rows){
    if(!rows||!rows.length)return;
    return window.primus.readLap(rows[0].filename).then(function(data){
      if(!data||data.error)return;
      window.PRIMUS_LATEST={data:data,filename:rows[0].filename};
      telShowLatest(window.PRIMUS_LATEST);
    });
  }).catch(function(){});
}
```

(Same instruction: read the actual current function before editing, match brackets/name exactly.)

- [ ] **Step 3: Stop the watcher from writing `telemetry-latest.js`**

In `scripts/telemetry/watch.js`, find these lines (around lines 77–78):

```js
  try { fs.writeFileSync(path.join(REPO, 'telemetry-latest.js'), 'window.PRIMUS_LATEST=' + JSON.stringify(payload) + ';\n'); }
  catch (e) { log('could not write telemetry-latest.js:', e.message); }
```

Read a few lines above to find the enclosing function name (likely `writeLatest` or similar) — the function may exist only to write this file and now have no purpose.

If the function exists ONLY to write `telemetry-latest.js`, delete the whole function definition AND every call to it. Use Grep with the function name first to confirm there's exactly one call site.

If the function is mixed-purpose, just remove the two `try`/`catch` lines above and keep the rest.

After the edit, run a sanity check by reading the file to make sure no stray references to `telemetry-latest.js` remain in `scripts/telemetry/watch.js`.

- [ ] **Step 4: Delete the `telemetry-latest.js` file (if present)**

```
git rm telemetry-latest.js
```

If the file isn't tracked in git but exists in the working tree, use `rm telemetry-latest.js` (or the Bash equivalent) instead.

If the file simply doesn't exist (e.g. it was never committed and not currently being generated), skip this step.

- [ ] **Step 5: Add `telemetry-latest.js` to `.gitignore`**

Read `.gitignore`. If it doesn't contain `telemetry-latest.js`, append a section:

```
# Legacy watcher output (retired in sub-project #3 — should never come back)
telemetry-latest.js
```

If `.gitignore` doesn't exist, create it with just the two lines above.

- [ ] **Step 6: Run the test suite**

Run: `npm test`
Expected: **68 passing, 0 failing**.

- [ ] **Step 7: Background smoke launch**

Run via Bash with `run_in_background: true`:

```
cmd /c "set ELECTRON_RUN_AS_NODE= && npm start"
```

Wait ~5 seconds. Read output. Expected: no fatal stderr; in particular no 404-style errors mentioning `telemetry-latest.js` (since the renderer no longer requests it). Stop the process.

- [ ] **Step 8: Commit**

```bash
git add index.html scripts/telemetry/watch.js .gitignore
git commit -m "$(cat <<'EOF'
feat(desktop): retire telemetry-latest.js, latest-session via IPC

Welcome and Telemetry views now fetch the most recent lap through
window.primus.listLaps + readLap instead of the legacy script-tag trick.
The watcher no longer writes telemetry-latest.js; the file is added to
.gitignore to prevent reintroduction.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

(If the deletion was done via `git rm` in Step 4, include `telemetry-latest.js` in `git add` — actually `git rm` already stages the deletion; `git add` will just no-op on it.)

- [ ] **Step 9: Report user-facing verification steps**

In your final report, include:

1. Close Primus, reopen via `Primus.bat`.
2. Click ☰ → **My Laps**. A table appears listing every saved lap, newest first.
3. Click any row. Primus jumps to the Telemetry view with that lap loaded.
4. Go back to ☰ → My Laps. Click the 🗑 icon on a test row. Confirm. The row disappears.
5. ☰ → Home. The "Analyze Last Session" card on Welcome shows the latest lap (same as before, but no `telemetry-latest.js` file involved).
6. Drive a quick session in iRacing. After the watcher converts the new .ibt, reopen My Laps — the new lap should appear at the top.

---

## Self-review notes (coverage against the spec)

- **§2 Architecture (laps-library helpers, IPC handlers, preload methods, table UI, lazy reads)** — Task 1 (helpers), Task 2 (IPC + preload), Task 3 (UI). Lazy reads are inherent in `primus:listLaps` (no caching). ✓
- **§3 The "My Laps" view (top-level, ☰ entry, table columns, sort by mtime desc, click-to-load, trash, empty state, web-version copy)** — Task 3 covers all of these. ✓
- **§4 Latest-session card cleanup** — Task 4 covers all three pieces (Welcome rewrite, Telemetry rewrite, watcher stop-writing). ✓
- **§5 IPC surface signatures (`listLaps` returns array, `readLap`/`deleteLap` return `{ok}` or `{error}`)** — Task 2 IPC handlers match. ✓
- **§6 `parseLapMetadata` semantics (track/car defaults, lapCount, fastestSec via parsing `lapTime`)** — Task 1 implementation matches; tests cover the listed cases. ✓
- **§7 File layout** — matches `File structure (locked)` above. ✓
- **§8 Lifecycle / flow (View entry → listLaps; row click → readLap + telLoad + showView('telemetry'); trash → confirm + deleteLap + refresh; Welcome on load → listLaps()[0] + readLap)** — Task 3 Step 5 and Task 4 Steps 1-2 cover all four flows. ✓
- **§9 What stays the same (web version, drag-drop, npm test)** — verified by Task 3 web-version branch and Task 2/3/4 smoke runs; `npm test` runs after every task. ✓
- **§11 Edge cases**:
  - Directory doesn't exist → Task 2 IPC handler returns `[]`. ✓
  - Corrupt JSON → `console.warn('[laps] skipping ...')` + continue. ✓
  - `readLap` with bad/nonexistent file → `{ error }`. ✓
  - Path traversal → `safeJoinInLapsDir` neutralises via `path.basename` + dir-prefix check. ✓
  - `deleteLap` fails → `{ error }`. ✓
  - Skip `_processed.json` (and any file starting with `_`) → both in `listLaps` and `safeJoinInLapsDir`. ✓
- **§12 Testing (laps-library unit tests covering happy path, defaults, no complete laps, formatting, sorting)** — Task 1 test file covers all listed cases. ✓
- **§13 Build order** — matches Task 1→2→3→4 ordering. ✓

**Placeholder scan:** no TBD / TODO / "add appropriate" / etc. Every code block is concrete; every command has an expected outcome.

**Type/name consistency:**
- `resolveLapsDir`, `parseLapMetadata`, `formatLapTime`, `parseLapTime`, `compareLapsByDateDesc` — same names in Task 1 implementation and consumed unchanged in Task 2.
- Return-object keys (`filename`, `track`, `car`, `lapCount`, `fastestSec`, `fastestStr`, `dateIso`, `mtimeMs`) — defined in Task 1, used identically in Task 3's table render (`r.track`, `r.car`, `r.lapCount`, `r.fastestStr`, `r.dateIso`, `r.mtimeMs`, `r.filename`).
- IPC channel names (`primus:listLaps`, `primus:readLap`, `primus:deleteLap`) — defined in Task 2 main side, invoked in Task 2 preload side via `ipcRenderer.invoke`, never typed elsewhere.
- `window.primus.listLaps`, `readLap`, `deleteLap` — exposed in Task 2 preload, consumed in Task 3 (`initMyLaps`, `mlLoadLap`, `mlDeleteLap`) and Task 4 (`welcomeInit`, `telLoadLatestScript`).
- `safeJoinInLapsDir` — defined in Task 2 main, used by both `readLap` and `deleteLap` handlers in the same step.
