# Relative Widget Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the Relative widget — a small frameless overlay showing the 5 drivers ahead and 5 drivers behind on track (plus your own row) with position, car number, name, gap to you in seconds, iRating, class color stripe, and a PIT tag for pit cars.

**Architecture:** A pure-helper module (`scripts/desktop/relative-core.js`) does the gap-wrap math and the sort/slice. `scripts/live/bridge.js` reads iRacing session info on connect (driver names + iRatings + class colors → roster frame) and the per-car telemetry arrays every 500 ms (positions + lapDistPct + pit status → relative frame). The new `widgets/relative.html` joins them by `carIdx`, computes 11 rows via the helpers, and renders the table. The Primus Live page gets a new row in `OVERLAYS_AVAILABLE`; the existing enabled-pref + auto-open/close + edit-mode chrome from #4 / #4.5 handle the rest.

**Tech Stack:** Node 20 (`@emiliosp/node-iracing-sdk` is already a dependency), inline HTML+JS+CSS for the widget, `node:test` for unit tests. No new npm packages.

**Spec:** `docs/superpowers/specs/2026-05-31-relative-widget-design.md`

---

## File structure (locked)

```
/                                         repo root
├── scripts/live/bridge.js                MODIFY — YAML parse → roster; 500 ms tick → relative
├── scripts/desktop/relative-core.js      NEW — pure helpers (normalize gap, sort, slice)
├── scripts/desktop/relative-core.test.js NEW — node:test
├── scripts/desktop/overlay-state.js      MODIFY — add relative default (420×280)
├── scripts/desktop/overlay-state.test.js MODIFY — assert relative default exists
├── widgets/relative.html                 NEW — frameless overlay UI (~250 lines)
└── index.html                            MODIFY — append Relative to OVERLAYS_AVAILABLE
```

The mock bridge (`scripts/live/mock-bridge.js`) is **not** modified in this plan — relative data is fundamentally about real cars in real sessions and the user has iRacing locally for verification. Mock support is deferred to a follow-up cycle only if it becomes painful.

---

### Task 1: `relative-core.js` — gap math + row sort/slice

**Files:**
- Create: `scripts/desktop/relative-core.js`
- Create: `scripts/desktop/relative-core.test.js`

The helpers in this file have no Electron, no I/O, no IPC — just math and array operations. Consumed by `widgets/relative.html` (inline copy) and unit-tested with `node:test`.

- [ ] **Step 1: Create the test file**

Write `scripts/desktop/relative-core.test.js` with this exact content:

```js
import { test } from 'node:test';
import assert from 'node:assert';
import { normalizeGap, computeRelativeRows } from './relative-core.js';

test('normalizeGap leaves an in-range value alone', () => {
  assert.strictEqual(normalizeGap(10, 90), 10);
  assert.strictEqual(normalizeGap(-10, 90), -10);
  assert.strictEqual(normalizeGap(0, 90), 0);
});

test('normalizeGap wraps a value above half-lap down by one lap', () => {
  // 80 s gap on a 90 s lap means the "ahead" car is actually 10 s BEHIND on track
  assert.strictEqual(normalizeGap(80, 90), -10);
});

test('normalizeGap wraps a value below -half-lap up by one lap', () => {
  assert.strictEqual(normalizeGap(-80, 90), 10);
});

test('normalizeGap returns input unchanged when lapTime <= 0', () => {
  assert.strictEqual(normalizeGap(50, 0), 50);
  assert.strictEqual(normalizeGap(50, -10), 50);
});

test('computeRelativeRows returns [] when myCarIdx is not in cars', () => {
  const cars = [{ idx: 0, estTime: 10 }, { idx: 1, estTime: 20 }];
  assert.deepStrictEqual(computeRelativeRows(cars, 99, 90), []);
});

test('computeRelativeRows tags the user row as self with gap 0', () => {
  const cars = [
    { idx: 0, estTime: 10 },
    { idx: 1, estTime: 30 },
    { idx: 2, estTime: 50 },
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  const me = rows.find((r) => r.where === 'self');
  assert.ok(me);
  assert.strictEqual(me.idx, 1);
  assert.strictEqual(me.gap, 0);
});

test('computeRelativeRows sorts strictly by gap ascending', () => {
  const cars = [
    { idx: 0, estTime: 10 }, // gap = -20
    { idx: 1, estTime: 30 }, // self (gap 0)
    { idx: 2, estTime: 25 }, // gap = -5
    { idx: 3, estTime: 35 }, // gap = +5
    { idx: 4, estTime: 40 }, // gap = +10
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].gap >= rows[i - 1].gap, 'rows must be sorted by gap ascending');
  }
});

test('computeRelativeRows returns 11 rows when 5 ahead and 5 behind exist', () => {
  const cars = [];
  // 5 behind at -1..-5, self at 0, 5 ahead at +1..+5
  for (let i = -5; i <= 5; i++) {
    cars.push({ idx: i + 100, estTime: 100 + i });
  }
  const myCarIdx = 100;
  const rows = computeRelativeRows(cars, myCarIdx, 90, 5, 5);
  assert.strictEqual(rows.length, 11);
});

test('computeRelativeRows returns fewer rows when fewer cars exist (no padding)', () => {
  const cars = [
    { idx: 1, estTime: 90 }, // self
    { idx: 2, estTime: 95 }, // +5 ahead
    { idx: 3, estTime: 85 }, // -5 behind
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  assert.strictEqual(rows.length, 3);
  assert.strictEqual(rows.find((r) => r.where === 'self').idx, 1);
});

test('computeRelativeRows marks ahead/behind by wrapped gap sign', () => {
  const cars = [
    { idx: 1, estTime: 50 }, // self
    { idx: 2, estTime: 60 }, // +10 ahead
    { idx: 3, estTime: 40 }, // -10 behind
  ];
  const rows = computeRelativeRows(cars, 1, 90, 5, 5);
  assert.strictEqual(rows.find((r) => r.idx === 2).where, 'ahead');
  assert.strictEqual(rows.find((r) => r.idx === 3).where, 'behind');
});
```

- [ ] **Step 2: Verify tests fail (module not yet created)**

Run: `npm test`
Expected: error mentioning `Cannot find module './relative-core.js'`. Existing 87 tests still pass.

- [ ] **Step 3: Implement `relative-core.js`**

Write `scripts/desktop/relative-core.js` with this exact content:

```js
// scripts/desktop/relative-core.js
// Pure helpers for the Relative widget. No Electron, no I/O, no IPC —
// just gap-wrap math and the sort/slice that picks the rows to render.
// Consumed by widgets/relative.html (inline copy) and main.cjs is unaware.

export function normalizeGap(gap, lapTime) {
  if (typeof lapTime !== 'number' || lapTime <= 0) return gap;
  const half = lapTime / 2;
  let out = gap;
  while (out >  half) out -= lapTime;
  while (out < -half) out += lapTime;
  return out;
}

export function computeRelativeRows(cars, myCarIdx, lapTime, before = 5, after = 5) {
  const me = cars.find((c) => c.idx === myCarIdx);
  if (!me) return [];
  const enriched = cars.map((c) => {
    const gap = normalizeGap(c.estTime - me.estTime, lapTime);
    let where;
    if (c.idx === myCarIdx) where = 'self';
    else if (gap > 0) where = 'ahead';
    else where = 'behind';
    return { idx: c.idx, gap, where };
  });
  enriched.sort((a, b) => a.gap - b.gap);
  const j = enriched.findIndex((r) => r.where === 'self');
  if (j < 0) return [];
  const start = Math.max(0, j - before);
  const end = Math.min(enriched.length, j + after + 1);
  return enriched.slice(start, end);
}
```

- [ ] **Step 4: Verify tests pass**

Run: `npm test`
Expected: previously failing relative-core tests now pass. Total: 87 + 10 new = **97 passing, 0 failing**.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/relative-core.js scripts/desktop/relative-core.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): relative-core pure helpers for the Relative widget

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

(Use a HEREDOC via the Bash tool to preserve the blank line before the trailer.)

---

### Task 2: `overlay-state.js` — add `relative` default

**Files:**
- Modify: `scripts/desktop/overlay-state.js`
- Modify: `scripts/desktop/overlay-state.test.js`

A two-line change to register the new widget's default size + a single test asserting it.

- [ ] **Step 1: Add the failing test**

In `scripts/desktop/overlay-state.test.js`, find this existing block:

```js
test('DEFAULTS contains the Wind widget', () => {
  assert.ok(DEFAULTS.wind);
  assert.ok(DEFAULTS.wind.w > 0 && DEFAULTS.wind.h > 0);
});
```

Immediately AFTER it, insert:

```js
test('DEFAULTS contains the Relative widget at 420x280', () => {
  assert.ok(DEFAULTS.relative);
  assert.strictEqual(DEFAULTS.relative.w, 420);
  assert.strictEqual(DEFAULTS.relative.h, 280);
});
```

- [ ] **Step 2: Verify the new test fails**

Run: `npm test`
Expected: the new `DEFAULTS contains the Relative widget at 420x280` test FAILS because `DEFAULTS.relative` is `undefined`. The other 97 tests still pass.

- [ ] **Step 3: Add the relative default**

In `scripts/desktop/overlay-state.js`, find:

```js
export const DEFAULTS = {
  inputs: { x: null, y: null, w: 400, h: 220 },
  wind:   { x: null, y: null, w: 170, h: 170 },
  // Future widgets (standings / relative / fuel) will be added here in
  // their own sub-projects.
};
```

Replace with:

```js
export const DEFAULTS = {
  inputs:   { x: null, y: null, w: 400, h: 220 },
  wind:     { x: null, y: null, w: 170, h: 170 },
  relative: { x: null, y: null, w: 420, h: 280 },
  // Future widgets (standings / fuel) will be added here in their own
  // sub-projects.
};
```

- [ ] **Step 4: Verify the test passes**

Run: `npm test`
Expected: **98 passing, 0 failing**.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/overlay-state.js scripts/desktop/overlay-state.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): overlay-state default for the Relative widget (420x280)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: `bridge.js` — read session YAML + emit roster + 500 ms relative tick

**Files:**
- Modify: `scripts/live/bridge.js`

No new unit tests; verified by the manual smoke at the end (Task 5 Step 7).

This task extends the bridge to:
1. Parse driver roster (names, iRatings, class colors) from iRacing's session info on connect.
2. Broadcast `{ kind: 'roster', myCarIdx, estLapTime, drivers }` once after connect and on every new client connection (cached).
3. Broadcast `{ kind: 'relative', cars }` every 500 ms while connected (cached).
4. Clear caches + interval on disconnect.

- [ ] **Step 1: Add the roster + relative state + the YAML parser helper**

In `scripts/live/bridge.js`, find this existing block near the top:

```js
let iracingConnected = false;
let onTrack = false;
let retrying = false;
let lastWeather = null; // { windSpeed, windDir } — cached so reconnecting clients get it
```

Replace with:

```js
let iracingConnected = false;
let onTrack = false;
let retrying = false;
let lastWeather = null;   // { windSpeed, windDir } — cached so reconnecting clients get it
let lastRoster = null;    // { kind:'roster', myCarIdx, estLapTime, drivers }
let lastRelative = null;  // { kind:'relative', cars }
let relativeInterval = null;

// Tiny YAML helpers: iRacing's session info is well-structured but huge; we
// only need a few fields. Use the existing convert.js-style regex approach
// rather than pulling in a YAML library. Returns null on failure.
function ymlField(block, key) {
  const m = block.match(new RegExp('\\n\\s*' + key + ':\\s*(.*)'));
  return m ? m[1].trim() : null;
}

function buildRosterFromSessionInfo(yamlOrObj, playerCarIdx, estLapTime) {
  // The SDK's getSessionInfo() may return a parsed object OR the raw YAML
  // string depending on version. Handle both.
  let yaml;
  if (typeof yamlOrObj === 'string') {
    yaml = yamlOrObj;
  } else if (yamlOrObj && typeof yamlOrObj === 'object') {
    yaml = JSON.stringify(yamlOrObj); // fall back: parse fields out of the stringified form
  } else {
    return null;
  }
  const drivers = [];
  // Split the DriverInfo > Drivers list by the "- CarIdx:" markers (same
  // technique convert.js uses). Each block represents one driver.
  const blocks = yaml.split(/\n\s*-\s*CarIdx:\s*/).slice(1);
  for (const b of blocks) {
    const idx = parseInt(b, 10);
    if (!Number.isFinite(idx)) continue;
    const name   = ymlField(b, 'UserName') || ('CarIdx ' + idx);
    const number = ymlField(b, 'CarNumber') || '';
    const irRaw  = ymlField(b, 'IRating');
    const iRating = irRaw ? parseInt(irRaw, 10) : 0;
    const classId = parseInt(ymlField(b, 'CarClassID') || '0', 10);
    let classColor = ymlField(b, 'CarClassColor') || '';
    // CarClassColor in YAML is usually a decimal int (e.g. "16711680" = red).
    // Convert to #RRGGBB. If it already looks like #hex, leave it.
    if (/^\d+$/.test(classColor)) {
      const n = parseInt(classColor, 10) & 0xFFFFFF;
      classColor = '#' + n.toString(16).padStart(6, '0');
    } else if (!classColor.startsWith('#')) {
      classColor = '';
    }
    drivers.push({ idx, name, number, iRating, classId, classColor });
  }
  if (!drivers.length) return null;
  return {
    kind: 'roster',
    myCarIdx: Number.isFinite(playerCarIdx) ? playerCarIdx : 0,
    estLapTime: Number.isFinite(estLapTime) && estLapTime > 0 ? estLapTime : 90,
    drivers,
  };
}
```

- [ ] **Step 2: Add the roster + relative broadcast functions**

In `scripts/live/bridge.js`, find this existing block (the `pushWeather` definition you added earlier):

```js
function pushWeather() {
  if (!ir) return;
  try {
    const wSpeed = ir.get(VARS.WIND_VEL)[0];
    const wDir   = ir.get(VARS.WIND_DIR)[0];
    if (typeof wSpeed !== 'number' || typeof wDir !== 'number') return;
    const frame = { kind: 'weather', windSpeed: wSpeed, windDir: wDir };
    lastWeather = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop will surface disconnects */ }
}
```

Immediately AFTER it, append:

```js
function pushRoster() {
  if (!ir) return;
  try {
    const info = ir.getSessionInfo ? ir.getSessionInfo() : null;
    if (!info) return;
    const playerCarIdx = ir.get(VARS.PLAYER_CAR_IDX)[0];
    const estLapTime   = ir.get(VARS.LAP_BEST_LAP_TIME)
                          ? ir.get(VARS.LAP_BEST_LAP_TIME)[0]
                          : 90;
    const frame = buildRosterFromSessionInfo(info, playerCarIdx, estLapTime);
    if (!frame) return;
    lastRoster = frame;
    broadcast(frame);
  } catch (err) {
    console.warn('[bridge] roster build failed:', err.message);
  }
}

function pushRelative() {
  if (!ir) return;
  try {
    const lapDistPct = ir.get(VARS.CAR_IDX_LAP_DIST_PCT) || [];
    const lap        = ir.get(VARS.CAR_IDX_LAP) || [];
    const inPit      = ir.get(VARS.CAR_IDX_ON_PIT_ROAD) || [];
    const pos        = ir.get(VARS.CAR_IDX_POSITION) || [];
    const estTime    = ir.get(VARS.CAR_IDX_EST_TIME) || [];
    const cars = [];
    const len = Math.max(lapDistPct.length, lap.length, pos.length, estTime.length);
    for (let i = 0; i < len; i++) {
      const dp = lapDistPct[i];
      const et = estTime[i];
      // Filter empty slots: lapDistPct < 0 means no car at this idx
      if (typeof dp !== 'number' || dp < 0) continue;
      if (typeof et !== 'number' || et === 0) continue;
      cars.push({
        idx: i,
        pos: typeof pos[i] === 'number' ? pos[i] : 0,
        lap: typeof lap[i] === 'number' ? lap[i] : 0,
        lapDistPct: dp,
        inPit: !!inPit[i],
        estTime: et,
      });
    }
    const frame = { kind: 'relative', cars };
    lastRelative = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop will surface disconnects */ }
}
```

- [ ] **Step 3: Send cached roster + relative to new clients**

In `scripts/live/bridge.js`, find this existing block:

```js
wss.on('connection', (ws) => {
  clients.add(ws);
  console.log('[bridge] client connected (' + clients.size + ' total)');
  // Send current status (and last known weather) to the new client immediately
  ws.send(JSON.stringify({ kind: 'status', iracing: iracingConnected, onTrack }));
  if (lastWeather) ws.send(JSON.stringify(lastWeather));
  ws.on('close', () => {
    clients.delete(ws);
    console.log('[bridge] client gone (' + clients.size + ' total)');
  });
});
```

Replace with:

```js
wss.on('connection', (ws) => {
  clients.add(ws);
  console.log('[bridge] client connected (' + clients.size + ' total)');
  // Send current status (and last known weather / roster / relative) to the new client immediately
  ws.send(JSON.stringify({ kind: 'status', iracing: iracingConnected, onTrack }));
  if (lastWeather)  ws.send(JSON.stringify(lastWeather));
  if (lastRoster)   ws.send(JSON.stringify(lastRoster));
  if (lastRelative) ws.send(JSON.stringify(lastRelative));
  ws.on('close', () => {
    clients.delete(ws);
    console.log('[bridge] client gone (' + clients.size + ' total)');
  });
});
```

- [ ] **Step 4: Start roster + relative on iRacing connect**

In `scripts/live/bridge.js`, find this existing block (inside `tryConnect`):

```js
    iracingConnected = true;
    console.log('[bridge] iRacing connected');
    pushStatus();
    pushWeather();
    weatherInterval = setInterval(pushWeather, 5000);
    startTelemetry();
```

Replace with:

```js
    iracingConnected = true;
    console.log('[bridge] iRacing connected');
    pushStatus();
    pushWeather();
    weatherInterval = setInterval(pushWeather, 5000);
    pushRoster();
    pushRelative();
    relativeInterval = setInterval(pushRelative, 500);
    startTelemetry();
```

- [ ] **Step 5: Clear roster + relative on iRacing disconnect**

In `scripts/live/bridge.js`, find this existing block (inside the telemetry-loop error handler):

```js
      // iRacing disconnected mid-session
      clearInterval(telemetryInterval);
      telemetryInterval = null;
      if (weatherInterval) { clearInterval(weatherInterval); weatherInterval = null; }
      lastWeather = null;
      ir = null;
```

Replace with:

```js
      // iRacing disconnected mid-session
      clearInterval(telemetryInterval);
      telemetryInterval = null;
      if (weatherInterval)  { clearInterval(weatherInterval);  weatherInterval  = null; }
      if (relativeInterval) { clearInterval(relativeInterval); relativeInterval = null; }
      lastWeather = null;
      lastRoster = null;
      lastRelative = null;
      ir = null;
```

- [ ] **Step 6: Update the file header comment**

In `scripts/live/bridge.js`, find this existing block at the top:

```js
// Wire format (same as mock-bridge.js):
//   status frame:    { kind: 'status',  iracing: bool, onTrack: bool }
//   telemetry frame: { t: ms, thr: 0-1, brk: 0-1, onTrack: true }
//   weather frame:   { kind: 'weather', windSpeed: m/s, windDir: rad } — every ~5 s
```

Replace with:

```js
// Wire format:
//   status frame:    { kind: 'status',   iracing: bool, onTrack: bool }
//   telemetry frame: { t: ms, thr: 0-1, brk: 0-1, onTrack: true }
//   weather frame:   { kind: 'weather',  windSpeed: m/s, windDir: rad } — every ~5 s
//   roster frame:    { kind: 'roster',   myCarIdx, estLapTime, drivers: [...] } — on connect / new clients
//   relative frame:  { kind: 'relative', cars: [{idx,pos,lap,lapDistPct,inPit,estTime}] } — every 500 ms
```

- [ ] **Step 7: Syntax-check + tests**

Run: `node -c scripts/live/bridge.js && npm test`
Expected: bridge syntax OK, tests **98 passing, 0 failing**.

- [ ] **Step 8: Commit**

```bash
git add scripts/live/bridge.js
git commit -m "$(cat <<'EOF'
feat(live): bridge emits roster + relative frames for the Relative widget

On iRacing connect, parses the session YAML for the driver roster
(name, car number, iRating, class color) and broadcasts a cached
{kind:'roster', myCarIdx, estLapTime, drivers}. Then every 500 ms
broadcasts {kind:'relative', cars[]} with per-car position, lap,
lapDistPct, pit status, and estTime — exactly what the Relative widget
needs to compute gap-to-you and render 5+self+5 rows.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: `widgets/relative.html` — the overlay UI

**Files:**
- Create: `widgets/relative.html`

A self-contained HTML file, structurally similar to `widgets/inputs.html` and `widgets/wind.html` (same drag/edit/lock chrome pattern). Inlines the `relative-core.js` helpers because the renderer can't import ESM modules.

- [ ] **Step 1: Create `widgets/relative.html`**

Write `widgets/relative.html` with this exact content:

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Primus &mdash; Relative</title>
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
  .drag-overlay {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: none;
    cursor: move;
  }
  body.edit .drag-overlay {
    display: block;
    -webkit-app-region: drag;
    background: linear-gradient(180deg, rgba(167, 139, 250, 0.06), transparent 30%);
  }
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
  .label {
    position: absolute; top: 6px; left: 8px;
    font-size: 9px;
    color: rgba(255, 255, 255, 0.7);
    letter-spacing: 0.16em;
    text-transform: uppercase;
    z-index: 4;
  }
  .grid {
    position: absolute;
    top: 22px; left: 0; right: 0; bottom: 4px;
    overflow: hidden;
  }
  table.rel {
    width: 100%;
    border-collapse: collapse;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  table.rel th {
    text-align: left;
    padding: 2px 6px;
    color: rgba(255, 255, 255, 0.55);
    font-weight: 500;
    font-size: 8.5px;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  }
  table.rel td {
    padding: 3px 6px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.04);
    white-space: nowrap;
  }
  table.rel tr.self td { background: rgba(167, 139, 250, 0.18); font-weight: 600; }
  table.rel td.cstripe { width: 3px; padding: 0; }
  table.rel td.pos { text-align: right; width: 18px; color: rgba(255, 255, 255, 0.85); }
  table.rel td.num { text-align: right; width: 28px; color: rgba(255, 255, 255, 0.75); }
  table.rel td.name {
    max-width: 0; width: 100%;
    overflow: hidden; text-overflow: ellipsis;
    color: #e8e8ee;
  }
  table.rel td.ir { text-align: right; width: 36px; color: rgba(255, 255, 255, 0.85); }
  table.rel td.gap { text-align: right; width: 50px; font-weight: 500; }
  table.rel td.gap.ahead { color: #00cc66; }
  table.rel td.gap.behind { color: #ff5566; }
  table.rel td.gap.self { color: #A78BFA; }
  .pit-tag {
    display: inline-block;
    background: rgba(255, 170, 0, 0.5);
    color: #1a1a1a;
    border-radius: 2px;
    font-size: 7.5px;
    padding: 0 4px;
    margin-left: 4px;
    letter-spacing: 0.1em;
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
  body.empty .status::before { content: 'Waiting for grid&hellip;'; }
</style>
</head>
<body class="bridge-offline">
  <div class="drag-overlay"></div>
  <div class="chrome">
    <button id="lockBtn" title="Lock overlay (Ctrl+Shift+O)">&#128274;</button>
    <button id="closeBtn" title="Close overlay">&times;</button>
  </div>
  <div class="label">Relative</div>
  <div class="grid"><table class="rel" id="relTable"></table></div>
  <div class="status"></div>
<script>
// Inline copy of scripts/desktop/relative-core.js — keeps the widget
// dependency-free (single-file pattern shared with other widgets).
function normalizeGap(gap,lapTime){
  if(typeof lapTime!=='number'||lapTime<=0)return gap;
  var half=lapTime/2,out=gap;
  while(out>half)out-=lapTime;
  while(out<-half)out+=lapTime;
  return out;
}
function computeRelativeRows(cars,myCarIdx,lapTime,before,after){
  if(before==null)before=5;if(after==null)after=5;
  var me=null;
  for(var i=0;i<cars.length;i++)if(cars[i].idx===myCarIdx){me=cars[i];break;}
  if(!me)return [];
  var enriched=cars.map(function(c){
    var gap=normalizeGap(c.estTime-me.estTime,lapTime);
    var where=c.idx===myCarIdx?'self':(gap>0?'ahead':'behind');
    return {idx:c.idx,gap:gap,where:where};
  });
  enriched.sort(function(a,b){return a.gap-b.gap;});
  var j=enriched.findIndex(function(r){return r.where==='self';});
  if(j<0)return [];
  var start=Math.max(0,j-before),end=Math.min(enriched.length,j+after+1);
  return enriched.slice(start,end);
}

var STATE={ws:null,_reconnect:0,roster:null,relative:null};
function setStatus(cls){
  document.body.classList.remove('bridge-offline','waiting','empty','live');
  if(cls)document.body.classList.add(cls);
}
function fmtIR(ir){
  if(!ir||ir<100)return '';
  if(ir>=1000)return (ir/1000).toFixed(1)+'k';
  return String(ir);
}
function fmtGap(g){
  if(g>=0)return '+'+g.toFixed(1);
  return g.toFixed(1);
}
function esc(s){
  return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
function truncate(s,n){if(!s)return '';return s.length>n?s.slice(0,n-1)+'…':s;}
function render(){
  var tbl=document.getElementById('relTable');
  if(!tbl)return;
  var roster=STATE.roster,relative=STATE.relative;
  if(!relative){tbl.innerHTML='';setStatus('empty');return;}
  var myCarIdx=roster?roster.myCarIdx:-1;
  var lapTime=roster?roster.estLapTime:90;
  var rows=computeRelativeRows(relative.cars||[],myCarIdx,lapTime,5,5);
  if(!rows.length){tbl.innerHTML='';setStatus('empty');return;}
  setStatus('live');
  var carsByIdx={};for(var i=0;i<(relative.cars||[]).length;i++){carsByIdx[relative.cars[i].idx]=relative.cars[i];}
  var driversByIdx={};if(roster&&roster.drivers)for(var j=0;j<roster.drivers.length;j++){driversByIdx[roster.drivers[j].idx]=roster.drivers[j];}
  var html='<thead><tr>'
    +'<th></th><th>P</th><th>#</th><th>Name</th><th>iR</th><th>Gap</th>'
    +'</tr></thead><tbody>';
  for(var k=0;k<rows.length;k++){
    var r=rows[k];
    var car=carsByIdx[r.idx]||{};
    var drv=driversByIdx[r.idx]||{};
    var classColor=drv.classColor||'#555';
    var pitTag=car.inPit?'<span class="pit-tag">PIT</span>':'';
    var name=esc(truncate(drv.name||('CarIdx '+r.idx),14));
    var gapStr=r.where==='self'?'&#9733;':fmtGap(r.gap);
    var gapCls=r.where==='self'?'self':(r.where==='ahead'?'ahead':'behind');
    html+='<tr class="'+(r.where==='self'?'self':'')+'">';
    html+=  '<td class="cstripe" style="background:'+esc(classColor)+';"></td>';
    html+=  '<td class="pos">'+(car.pos||'')+'</td>';
    html+=  '<td class="num">'+esc(drv.number?'#'+drv.number:'')+'</td>';
    html+=  '<td class="name">'+name+pitTag+'</td>';
    html+=  '<td class="ir">'+esc(fmtIR(drv.iRating))+'</td>';
    html+=  '<td class="gap '+gapCls+'">'+gapStr+'</td>';
    html+='</tr>';
  }
  html+='</tbody>';
  tbl.innerHTML=html;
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
git add widgets/relative.html
git commit -m "$(cat <<'EOF'
feat(overlay): Relative widget — 5 ahead + 5 behind table

widgets/relative.html: small frameless overlay that joins the bridge's
roster + relative frames, computes 11 rows via inline relative-core
helpers, and renders a compact monospace-numbers table with class
color stripes, PIT tags, iRating, and signed gap-to-you. Auto-opens
via the existing enable + iRacing-detected flow.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: `index.html` — register the Relative row + end-to-end smoke

**Files:**
- Modify: `index.html`

A two-line change to `OVERLAYS_AVAILABLE`. The existing Primus Live page automatically picks up the new row.

- [ ] **Step 1: Append the Relative entry to `OVERLAYS_AVAILABLE`**

In `index.html`, find this existing block:

```js
var OVERLAYS_AVAILABLE = [
  { name: 'inputs', title: 'Inputs', subtitle: 'Throttle (green) + brake (red) rolling trace, last ~10 seconds.' },
  { name: 'wind',   title: 'Wind',   subtitle: 'Live wind speed (mph) and direction compass from iRacing.' }
];
```

Replace with:

```js
var OVERLAYS_AVAILABLE = [
  { name: 'inputs',   title: 'Inputs',   subtitle: 'Throttle (green) + brake (red) rolling trace, last ~10 seconds.' },
  { name: 'wind',     title: 'Wind',     subtitle: 'Live wind speed and direction compass from iRacing.' },
  { name: 'relative', title: 'Relative', subtitle: 'Drivers 5 ahead + 5 behind on track, with gap, iRating, and pit status.' }
];
```

(While here, also drop the unit-specific "(mph)" from the Wind subtitle — units now follow the user's Metric / Imperial preference automatically.)

- [ ] **Step 2: Run the test suite to confirm nothing regressed**

Run: `npm test`
Expected: **98 passing, 0 failing**.

- [ ] **Step 3: Background smoke launch (sanity)**

Run via Bash with `run_in_background: true`:

```
cmd /c "set ELECTRON_RUN_AS_NODE= && npm start"
```

Wait ~5 seconds, read output. Expected: no fatal stderr. The known harness quirk (`ELECTRON_RUN_AS_NODE=1`) may keep Electron from rendering a window — that's acceptable; visual verification is the user's job.

If you see a `SyntaxError` mentioning `index.html`, you broke the JS array — read the relevant area to fix.

Stop the background process via TaskStop and:

```
powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\" | Stop-Process -Force"
```

- [ ] **Step 4: Commit**

```bash
git add index.html
git commit -m "$(cat <<'EOF'
feat(ui): Relative row added to Primus Live page

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 5: Report user-facing verification steps**

In your final report, include verbatim:

1. Close Primus completely, reopen via `Primus.bat`.
2. ☰ → Primus Live. A new "Relative" row appears under Wind.
3. Flip the "Relative" toggle ON.
4. Launch iRacing and join a practice or AI session.
5. As soon as the bridge sees iRacing, the Relative overlay should auto-appear with 11 rows (or fewer if the grid is small). Your row is highlighted purple with a ★ in the gap column. Cars ahead show `+X.X` (green), cars behind show `-X.X` (red). Each row's left edge has a colored stripe matching its class.
6. AI pits → confirm a "PIT" tag appears next to that driver's name.
7. Press Ctrl+Shift+O to drag/resize the overlay; Ctrl+Shift+O again to lock and pass clicks through.
8. Quit iRacing → all overlays auto-close (Inputs, Wind, Relative).

---

## Self-review notes (coverage against the spec)

- **§2 Architecture (bridge YAML parse → roster, 500 ms relative tick, widget joins by carIdx)** — Task 3 (bridge), Task 1 (helpers consumed inline by Task 4). ✓
- **§3 Wire formats (roster + relative shape)** — Task 3 Step 1 (buildRosterFromSessionInfo) and Step 2 (pushRelative) match field names and types. ✓
- **§4 Gap formula (normalizeGap + sort + slice)** — Task 1 implementation matches. ✓
- **§5 Widget layout (table, class stripe, PIT tag, your-row highlight)** — Task 4 HTML + CSS covers each visual element listed. ✓
- **§6 `relative-core.js` exports + tested behaviours** — Task 1 implementation exports `normalizeGap` and `computeRelativeRows`; tests cover the 7 listed behaviours plus a couple extras. ✓
- **§7 Widget design (caches roster + relative, computes, renders)** — Task 4 covers all of these including the inline core helpers and 2-second reconnect. ✓
- **§8 Bridge changes (YAML parse, roster build, relative interval, cache on connect)** — Task 3 Steps 1-6 cover each. ✓
- **§9 `overlay-state.js` change (relative default 420×280)** — Task 2 covers it + 1 test. ✓
- **§10 `index.html` change (add Relative row)** — Task 5 Step 1 covers it. ✓
- **§11 Failure handling (YAML missing, session not started, no estLapTime fallback 90s)** — Task 3 buildRosterFromSessionInfo fallback for estLapTime, pushRelative filters empty slots; the widget's `body.empty` state covers waiting-for-grid. ✓
- **§14 Testing (relative-core: ~8 tests, overlay-state: 1 new test)** — Task 1 has 10 tests, Task 2 has 1 test. ✓
- **§15 Build order** — Tasks 1→2→3→4→5 mirror the spec ordering. ✓

**Placeholder scan:** no TBD / TODO / "add appropriate". Every code block is concrete; every command has an expected outcome.

**Type/name consistency:**
- `normalizeGap(gap, lapTime)` and `computeRelativeRows(cars, myCarIdx, lapTime, before, after)` — same signatures across Task 1 implementation, Task 1 tests, and Task 4 inline copy.
- Returned row shape `{ idx, gap, where: 'self' | 'ahead' | 'behind' }` — defined in Task 1, consumed in Task 4.
- Wire frame keys (`kind`, `myCarIdx`, `estLapTime`, `drivers`, `cars`) — defined in Task 3, consumed in Task 4.
- Driver shape `{ idx, name, number, iRating, classId, classColor }` and car shape `{ idx, pos, lap, lapDistPct, inPit, estTime }` — defined in Task 3, consumed identically in Task 4.
- Widget body status classes (`bridge-offline`, `waiting`, `empty`, `live`, `edit`) — single set defined in Task 4 CSS and toggled by Task 4 JS.
