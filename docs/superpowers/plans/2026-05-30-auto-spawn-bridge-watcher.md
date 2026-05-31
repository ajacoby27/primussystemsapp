# Auto-Spawn Bridge & Watcher Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When Primus (the Electron app) launches, automatically spawn the bridge and watcher as managed Node child processes, surface their health in a global status bar, and route their logs to rotating files in `%APPDATA%/Primus/logs/`.

**Architecture:** The Electron main process forks each child via `child_process.fork()`, pipes stdout/stderr into a rotating log file (1 MB cap → `.log.1` backup), tracks crash timestamps in a 60-second sliding window, and auto-restarts the child up to 3 times. A `<footer>` strip in `index.html` shows two health dots that subscribe to a `primus:status` IPC message via `preload.cjs`. Clicking a dot opens the child's log file in the OS default editor via `shell.openPath`.

**Tech Stack:** Electron 32 (Node 20), Node's built-in `child_process.fork`, `node:test` for unit tests. No new npm dependencies.

**Spec:** `docs/superpowers/specs/2026-05-30-auto-spawn-bridge-watcher-design.md`

---

## File structure (locked)

```
/                                       repo root
├── main.cjs                            MODIFY — boot supervisors, IPC, graceful shutdown
├── preload.js                          DELETE
├── preload.cjs                         NEW — exposes window.primus = { onStatus, openLog }
├── index.html                          MODIFY — append <footer id="primusStatusBar"> + CSS + JS
├── scripts/
│   └── desktop/                        NEW DIR
│       ├── supervisor-core.js          NEW — pure restart-decision logic (ESM)
│       ├── supervisor-core.test.js     NEW — node:test
│       ├── log-writer.js               NEW — append + rotate-at-1MB (ESM)
│       └── log-writer.test.js          NEW — node:test
└── scripts/live/bridge.js              UNCHANGED
    scripts/telemetry/watch.js          UNCHANGED
```

The `live-bridge.bat` and `watch-telemetry.bat` launchers stay unchanged — they remain useful as dev/debug fallbacks.

---

### Task 1: `supervisor-core.js` — pure restart-policy logic

**Files:**
- Create: `scripts/desktop/supervisor-core.js`
- Create: `scripts/desktop/supervisor-core.test.js`

The functions here decide whether a crashed child should be restarted given its history. No I/O, no timers, no Electron — just math. The supervisor in `main.cjs` (Task 4) will call into these.

- [ ] **Step 1: Create the test file**

Write `scripts/desktop/supervisor-core.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert';
import {
  pruneCrashes,
  shouldRestart,
  restartsLeft,
  MAX_RESTARTS,
} from './supervisor-core.js';

test('pruneCrashes drops timestamps older than the window', () => {
  const now = 100_000;
  const crashes = [now - 70_000, now - 50_000, now - 10_000];
  assert.deepStrictEqual(pruneCrashes(crashes, now), [now - 50_000, now - 10_000]);
});

test('shouldRestart returns false when shutdown requested', () => {
  assert.strictEqual(
    shouldRestart({ shutdownRequested: true, crashTimes: [] }, 1000),
    false,
  );
});

test('shouldRestart returns false when crashes hit the max in the window', () => {
  const now = 100_000;
  const crashes = [now - 30_000, now - 20_000, now - 10_000];
  assert.strictEqual(
    shouldRestart({ shutdownRequested: false, crashTimes: crashes }, now),
    false,
  );
});

test('shouldRestart returns true when crashes are below the max', () => {
  const now = 100_000;
  const crashes = [now - 20_000, now - 10_000];
  assert.strictEqual(
    shouldRestart({ shutdownRequested: false, crashTimes: crashes }, now),
    true,
  );
});

test('shouldRestart returns true when old crashes have aged out', () => {
  const now = 100_000;
  const crashes = [now - 80_000, now - 70_000, now - 30_000, now - 10_000];
  assert.strictEqual(
    shouldRestart({ shutdownRequested: false, crashTimes: crashes }, now),
    true,
  );
});

test('restartsLeft counts remaining restarts in the window', () => {
  const now = 100_000;
  assert.strictEqual(restartsLeft([], now), MAX_RESTARTS);
  assert.strictEqual(restartsLeft([now - 10_000], now), MAX_RESTARTS - 1);
  assert.strictEqual(restartsLeft([now - 20_000, now - 10_000], now), 1);
  assert.strictEqual(restartsLeft([now - 30_000, now - 20_000, now - 10_000], now), 0);
});
```

- [ ] **Step 2: Verify tests fail (module not yet created)**

Run: `npm test`
Expected: at least one error mentioning `Cannot find module './supervisor-core.js'` (or similar). Other 49 existing tests should still pass.

- [ ] **Step 3: Implement `supervisor-core.js`**

Write `scripts/desktop/supervisor-core.js`:

```js
// scripts/desktop/supervisor-core.js
// Pure restart-policy logic for the desktop child supervisors. No I/O,
// no timers, no Electron — just math. Consumed by main.cjs.

export const CRASH_WINDOW_MS = 60_000;
export const MAX_RESTARTS = 3;
export const RESTART_DELAY_MS = 2_000;

export function pruneCrashes(crashTimes, now, windowMs = CRASH_WINDOW_MS) {
  const cutoff = now - windowMs;
  return crashTimes.filter((t) => t >= cutoff);
}

export function restartsLeft(crashTimes, now, max = MAX_RESTARTS) {
  const recent = pruneCrashes(crashTimes, now);
  return Math.max(0, max - recent.length);
}

export function shouldRestart(state, now) {
  if (state.shutdownRequested) return false;
  return restartsLeft(state.crashTimes, now) > 0;
}
```

- [ ] **Step 4: Verify tests pass**

Run: `npm test`
Expected: previously failing supervisor-core tests now pass. Total: prior 49 + 6 new = 55 passing.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/supervisor-core.js scripts/desktop/supervisor-core.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): supervisor-core pure restart-policy helpers

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: `log-writer.js` — rotating log appender

**Files:**
- Create: `scripts/desktop/log-writer.js`
- Create: `scripts/desktop/log-writer.test.js`

A tiny append-with-rotation helper. Each line is prefixed with timestamp + stream tag. When the next write would exceed `maxBytes`, the current file is renamed to `.log.1` (overwriting any existing `.log.1`) and a fresh file is started.

- [ ] **Step 1: Create the test file**

Write `scripts/desktop/log-writer.test.js`:

```js
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendLine } from './log-writer.js';

let tmp;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'primus-logwriter-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('appendLine creates the file if missing and writes a prefixed line', () => {
  const f = path.join(tmp, 'a.log');
  appendLine(f, 'stdout', 'hello', new Date('2026-05-30T12:34:56'));
  const contents = fs.readFileSync(f, 'utf8');
  assert.match(contents, /^\[2026-05-30 12:34:56\] \[stdout\] hello\n$/);
});

test('appendLine appends without overwriting existing content', () => {
  const f = path.join(tmp, 'a.log');
  appendLine(f, 'stdout', 'one', new Date('2026-05-30T12:00:00'));
  appendLine(f, 'stderr', 'two', new Date('2026-05-30T12:00:01'));
  const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 2);
  assert.match(lines[0], /\[stdout\] one$/);
  assert.match(lines[1], /\[stderr\] two$/);
});

test('appendLine rotates when next write would exceed maxBytes', () => {
  const f = path.join(tmp, 'a.log');
  const SMALL = 50;
  appendLine(f, 'stdout', 'A'.repeat(20), new Date('2026-05-30T12:00:00'), SMALL);
  appendLine(f, 'stdout', 'B'.repeat(20), new Date('2026-05-30T12:00:01'), SMALL);
  const main = fs.readFileSync(f, 'utf8');
  const rotated = fs.readFileSync(f + '.1', 'utf8');
  assert.match(main, /B{20}/);
  assert.match(rotated, /A{20}/);
});

test('rotation overwrites an existing .log.1', () => {
  const f = path.join(tmp, 'a.log');
  const SMALL = 50;
  fs.writeFileSync(f + '.1', 'old');
  appendLine(f, 'stdout', 'A'.repeat(20), new Date('2026-05-30T12:00:00'), SMALL);
  appendLine(f, 'stdout', 'B'.repeat(20), new Date('2026-05-30T12:00:01'), SMALL);
  const rotated = fs.readFileSync(f + '.1', 'utf8');
  assert.ok(!rotated.includes('old'), 'expected old .1 contents to be overwritten');
});
```

- [ ] **Step 2: Verify tests fail**

Run: `npm test`
Expected: at least one error mentioning `Cannot find module './log-writer.js'`. Existing 55 tests still pass.

- [ ] **Step 3: Implement `log-writer.js`**

Write `scripts/desktop/log-writer.js`:

```js
// scripts/desktop/log-writer.js
// Append a timestamped line to a log file; rotate to `.log.1` when the
// next write would exceed maxBytes. Single rotated file is kept (cap ~2x).
import fs from 'node:fs';

export const MAX_BYTES = 1_000_000;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatTimestamp(d) {
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
    `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  );
}

export function appendLine(filePath, stream, message, now = new Date(), maxBytes = MAX_BYTES) {
  const line = `[${formatTimestamp(now)}] [${stream}] ${message}\n`;
  let currentSize = 0;
  try {
    currentSize = fs.statSync(filePath).size;
  } catch (_) {
    currentSize = 0;
  }
  if (currentSize + Buffer.byteLength(line, 'utf8') > maxBytes && currentSize > 0) {
    const rotated = filePath + '.1';
    try { fs.unlinkSync(rotated); } catch (_) {}
    try { fs.renameSync(filePath, rotated); } catch (_) {}
  }
  fs.appendFileSync(filePath, line);
}
```

- [ ] **Step 4: Verify tests pass**

Run: `npm test`
Expected: previously failing log-writer tests now pass. Total: 55 + 4 new = 59 passing.

- [ ] **Step 5: Commit**

```bash
git add scripts/desktop/log-writer.js scripts/desktop/log-writer.test.js
git commit -m "$(cat <<'EOF'
feat(desktop): rotating log-writer for child processes

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Rename `preload.js` → `preload.cjs` and add the IPC surface

**Files:**
- Delete: `preload.js`
- Create: `preload.cjs`
- Modify: `main.cjs` (one line — the `preload:` path in `webPreferences`)

The current `preload.js` is empty. With sandbox enabled and `"type": "module"` set on the package, preload must be CommonJS, so the file becomes `preload.cjs`. This task only renames + adds the `window.primus` surface; it does NOT yet wire status events on the main side (that happens in Task 4).

- [ ] **Step 1: Delete the old `preload.js`**

```bash
git rm preload.js
```

Expected: `rm 'preload.js'`.

- [ ] **Step 2: Create `preload.cjs`**

Write `preload.cjs` (overwrite if it exists):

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
});
```

- [ ] **Step 3: Update `main.cjs` to reference `preload.cjs`**

In `main.cjs`, find the line:

```js
      preload: path.join(__dirname, 'preload.js'),
```

Replace with:

```js
      preload: path.join(__dirname, 'preload.cjs'),
```

That is the only change to `main.cjs` in this task — the rest of `main.cjs` is rewritten in Task 4.

- [ ] **Step 4: Verify the app still boots cleanly (background smoke)**

Run in background (Bash tool, `run_in_background: true`):

```
npm start
```

Wait ~4 seconds, then read the background task's output. Expected: no fatal stderr (benign GPU/Vulkan warnings are fine). The renderer can't call `window.primus.onStatus` yet because Task 4 hasn't created the IPC sender, but `window.primus` itself should exist (the preload ran without error). Stop the background task via TaskStop.

If you see an error like `require is not defined` or `Cannot find module 'electron'`, the preload didn't load as CJS — verify the file is named `preload.cjs` (not `.js`) and the `webPreferences.preload` path was updated.

- [ ] **Step 5: Run tests to confirm nothing else broke**

Run: `npm test`
Expected: 59 passing, 0 failing (the preload change doesn't affect tests).

- [ ] **Step 6: Commit**

```bash
git add preload.cjs main.cjs
git commit -m "$(cat <<'EOF'
feat(desktop): preload.cjs exposes window.primus IPC surface

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: `main.cjs` — supervisors, log routing, IPC, graceful shutdown

**Files:**
- Modify (rewrite): `main.cjs`

This is the integration task. There are no new unit tests; verification is the smoke launch in Step 5 plus the full Task 5 smoke at the end.

- [ ] **Step 1: Rewrite `main.cjs`**

Overwrite `main.cjs` with this entire file:

```js
// main.cjs
// Electron main process for Primus Systems.
// Sub-project #2: auto-spawn the bridge + watcher as managed children,
// route their logs to %APPDATA%/Primus/logs/, surface health via IPC.
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { fork } = require('child_process');
const path = require('path');
const fs = require('fs');

const CHILDREN = {
  bridge:  { script: path.join(__dirname, 'scripts', 'live',      'bridge.js') },
  watcher: { script: path.join(__dirname, 'scripts', 'telemetry', 'watch.js') },
};

// ESM helpers imported dynamically (main.cjs is CommonJS).
let supervisorCore = null;
let logWriter = null;
const helpersReady = (async () => {
  supervisorCore = await import('./scripts/desktop/supervisor-core.js');
  logWriter      = await import('./scripts/desktop/log-writer.js');
})();

const LOGS_DIR = path.join(app.getPath('userData'), 'logs');
function logPathFor(name) {
  return path.join(LOGS_DIR, `${name}.log`);
}

let mainWindow = null;
const supervisors = {};
let isQuitting = false;

function pushStatus(sup) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const now = Date.now();
  mainWindow.webContents.send('primus:status', {
    name: sup.name,
    state: sup.state,
    restartsLeft: supervisorCore ? supervisorCore.restartsLeft(sup.crashTimes, now) : 0,
    exitCode: sup.lastExitCode ?? null,
  });
}

function safeAppendLog(name, stream, message) {
  if (!logWriter) return;
  try {
    logWriter.appendLine(logPathFor(name), stream, message);
  } catch (_) {
    // never let a log failure crash the main process
  }
}

class ChildSupervisor {
  constructor(name, scriptPath) {
    this.name = name;
    this.scriptPath = scriptPath;
    this.child = null;
    this.crashTimes = [];
    this.shutdownRequested = false;
    this.restartTimer = null;
    this.state = 'starting';
    this.lastExitCode = null;
  }

  start() {
    this.state = 'starting';
    pushStatus(this);
    try {
      this.child = fork(this.scriptPath, [], {
        silent: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      });
    } catch (err) {
      safeAppendLog(this.name, 'supervisor', `fork() failed: ${err.message}`);
      this.handleExit(1, null);
      return;
    }
    this.child.stdout.on('data', (buf) => this._pipeStream('stdout', buf));
    this.child.stderr.on('data', (buf) => this._pipeStream('stderr', buf));
    this.child.on('exit', (code, signal) => this.handleExit(code, signal));
    this.state = 'running';
    pushStatus(this);
  }

  _pipeStream(stream, buf) {
    const text = buf.toString('utf8');
    for (const line of text.split('\n')) {
      if (line.length > 0) safeAppendLog(this.name, stream, line);
    }
  }

  handleExit(code, signal) {
    this.child = null;
    this.lastExitCode = code;
    safeAppendLog(
      this.name,
      'supervisor',
      `child exited (code ${code}, signal ${signal})`,
    );
    if (this.shutdownRequested) {
      this.state = 'dead';
      pushStatus(this);
      return;
    }
    const now = Date.now();
    this.crashTimes.push(now);
    if (supervisorCore && supervisorCore.shouldRestart(this, now)) {
      const left = supervisorCore.restartsLeft(this.crashTimes, now);
      safeAppendLog(
        this.name,
        'supervisor',
        `restart scheduled in ${supervisorCore.RESTART_DELAY_MS} ms (${left} restart(s) left)`,
      );
      this.state = 'restarting';
      pushStatus(this);
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        this.start();
      }, supervisorCore.RESTART_DELAY_MS);
    } else {
      safeAppendLog(this.name, 'supervisor', `giving up after ${this.crashTimes.length} crash(es)`);
      this.state = 'dead';
      pushStatus(this);
    }
  }

  stop() {
    this.shutdownRequested = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.child) {
      try { this.child.kill(); } catch (_) {}
    }
  }
}

function ensureLogsDir() {
  try {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  } catch (err) {
    console.error('[primus] could not create logs dir:', LOGS_DIR, err.message);
  }
}

function startSupervisors() {
  for (const [name, cfg] of Object.entries(CHILDREN)) {
    supervisors[name] = new ChildSupervisor(name, cfg.script);
    supervisors[name].start();
  }
}

function stopAllSupervisors() {
  return new Promise((resolve) => {
    const live = Object.values(supervisors).filter((s) => s.child);
    if (live.length === 0) return resolve();
    let remaining = live.length;
    const done = () => {
      remaining--;
      if (remaining === 0) resolve();
    };
    for (const sup of live) {
      const c = sup.child;
      const t = setTimeout(() => {
        try { c.kill('SIGKILL'); } catch (_) {}
        done();
      }, 2000);
      c.once('exit', () => {
        clearTimeout(t);
        done();
      });
      sup.stop();
    }
  });
}

async function gracefulQuit() {
  if (isQuitting) return;
  isQuitting = true;
  await stopAllSupervisors();
  app.exit(0);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'Primus Systems',
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#0f0f14',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  // Re-emit current statuses when the renderer (re)loads, so the status
  // bar reflects reality after F5 / DevTools reload.
  mainWindow.webContents.on('did-finish-load', () => {
    for (const sup of Object.values(supervisors)) pushStatus(sup);
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

ipcMain.handle('primus:openLog', async (_event, name) => {
  if (!CHILDREN[name]) return 'unknown child';
  return shell.openPath(logPathFor(name));
});

app.whenReady().then(async () => {
  await helpersReady;
  ensureLogsDir();
  createMainWindow();
  startSupervisors();
});

app.on('window-all-closed', () => {
  gracefulQuit();
});

app.on('before-quit', (e) => {
  if (isQuitting) return;
  e.preventDefault();
  gracefulQuit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
});
```

- [ ] **Step 2: Run the existing test suite to make sure nothing regressed**

Run: `npm test`
Expected: 59 passing, 0 failing.

- [ ] **Step 3: Background smoke launch**

Run in background (Bash tool, `run_in_background: true`):

```
npm start
```

Wait ~6 seconds (Electron + spawning two children takes a moment). Read the background task's output.

Expected: no fatal stderr. You may see benign GPU/Vulkan warnings. The bridge child will print its own `[bridge] ...` lines, the watcher prints its timestamped log lines — these go to the log files, not to Electron's console. Don't expect them in the background task's output.

If you see `Error: ENOENT` on the bridge or watcher script path, verify the paths in the `CHILDREN` object match the actual file locations (`scripts/live/bridge.js`, `scripts/telemetry/watch.js`).

- [ ] **Step 4: Verify log files exist**

While the app is still running in the background, check the `userData` logs dir. On Windows, Electron's userData defaults to `%APPDATA%/<productName>` — for this app, that's `%APPDATA%/primus-reports-pipeline/logs/` (because `package.json` `name` is `primus-reports-pipeline`).

Run:

```
ls "$APPDATA/primus-reports-pipeline/logs"
```

Expected: `bridge.log  watcher.log` (both files exist, both non-empty if iRacing is open / files are flowing).

If `$APPDATA` is empty (you're on bash inside Git Bash), use `ls "$USERPROFILE/AppData/Roaming/primus-reports-pipeline/logs"` instead.

- [ ] **Step 5: Stop the background process**

Use TaskStop on the npm task. Belt-and-braces: also run:

```
powershell.exe -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='electron.exe'\" | Stop-Process -Force"
```

If neither works, the user can kill Electron from Task Manager.

- [ ] **Step 6: Commit**

```bash
git add main.cjs
git commit -m "$(cat <<'EOF'
feat(desktop): main.cjs auto-spawns bridge+watcher with supervisors

Children are forked via child_process.fork(), their stdout/stderr is
routed through log-writer to %APPDATA%/Primus/logs/{bridge,watcher}.log,
and crashes trigger up to 3 restarts within a 60s window before giving
up. Status is broadcast on the primus:status IPC channel; the status
bar UI lands in the next commit.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: `index.html` — status bar UI + end-to-end smoke

**Files:**
- Modify: `index.html` (one CSS addition, one HTML addition, one JS addition)

The renderer subscribes to `window.primus.onStatus` and updates two dots in a fixed-bottom footer. Clicking a dot calls `window.primus.openLog(name)`.

- [ ] **Step 1: Add the status-bar CSS to `index.html`**

Locate the closing `</style>` tag in `index.html`. Insert this block immediately before it:

```css
/* ── Primus Status Bar (sub-project #2) ─────────────────────────────── */
#primusStatusBar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  height: 24px;
  background: #0f0f14;
  border-top: 1px solid #2a2a35;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 16px;
  font-family: 'Barlow', sans-serif;
  font-size: 11px;
  color: #888;
  z-index: 1000;
  letter-spacing: 0.5px;
  text-transform: uppercase;
}
#primusStatusBar .status-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  user-select: none;
}
#primusStatusBar .status-pill:hover { color: #ccc; }
#primusStatusBar .status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #555;
  transition: background 0.2s;
}
#primusStatusBar .status-pill[data-state="starting"]   .status-dot { background: #555; }
#primusStatusBar .status-pill[data-state="running"]    .status-dot { background: #00cc66; }
#primusStatusBar .status-pill[data-state="restarting"] .status-dot { background: #ffaa00; animation: primusDotPulse 1s infinite; }
#primusStatusBar .status-pill[data-state="dead"]       .status-dot { background: #ff5566; }
@keyframes primusDotPulse {
  0%, 100% { opacity: 1; }
  50%      { opacity: 0.3; }
}
body { padding-bottom: 24px; }
```

- [ ] **Step 2: Add the status-bar HTML to `index.html`**

Locate the closing `</body>` tag in `index.html`. Insert this block immediately before it:

```html
<footer id="primusStatusBar">
  <div class="status-pill" data-child="bridge" data-state="starting"><span class="status-dot"></span>Bridge</div>
  <div class="status-pill" data-child="watcher" data-state="starting"><span class="status-dot"></span>Watcher</div>
</footer>
```

- [ ] **Step 3: Add the status-bar JS to `index.html`**

Locate the closing `</script>` tag at the bottom of the inline `<script>` block in `index.html`. Insert this block immediately before it:

```js
// ── Primus Status Bar wiring (sub-project #2) ────────────────────────
(function () {
  if (!window.primus || typeof window.primus.onStatus !== 'function') return;
  function setState(name, state) {
    var pill = document.querySelector('#primusStatusBar .status-pill[data-child="' + name + '"]');
    if (pill) pill.setAttribute('data-state', state);
  }
  window.primus.onStatus(function (msg) {
    if (!msg || !msg.name || !msg.state) return;
    setState(msg.name, msg.state);
  });
  var pills = document.querySelectorAll('#primusStatusBar .status-pill');
  for (var i = 0; i < pills.length; i++) {
    pills[i].addEventListener('click', function () {
      var name = this.getAttribute('data-child');
      if (window.primus.openLog) window.primus.openLog(name);
    });
  }
})();
```

(This guards on `window.primus` so the web version — no Electron — silently does nothing.)

- [ ] **Step 4: Background smoke launch (end-to-end)**

Run in background (`run_in_background: true`):

```
npm start
```

Wait ~6 seconds. Read the background task's output. Expected: no fatal stderr. The window is up; both dots in the status bar should be green within a second or two (because both children boot quickly).

You can't see the visual result from the agent, but verify no `Uncaught` exception in stderr. Stop the background process via TaskStop + the PowerShell taskkill from Task 4 Step 5.

- [ ] **Step 5: Run the test suite once more**

Run: `npm test`
Expected: 59 passing, 0 failing.

- [ ] **Step 6: Commit**

```bash
git add index.html
git commit -m "$(cat <<'EOF'
feat(desktop): status bar shows bridge+watcher health

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 7: Report user-facing verification steps**

In your final report, include the exact manual verification the user should do:

1. Double-click `Primus.bat` on your desktop. Window opens.
2. Look at the bottom of the window — two dots: "Bridge" and "Watcher". Within ~2 seconds, both should be green.
3. ☰ → Live. The existing per-view "Bridge connected" pill should also be live (since the bridge auto-started).
4. Click the green "Bridge" dot in the bottom bar — your default text editor opens with `bridge.log` showing recent activity.
5. Open Task Manager → find a `node.exe` process (or two) — that's a child. Right-click → End Task. Watch the bottom-bar Bridge dot go amber for ~2 s ("restarting"), then green again ("running"). Open `bridge.log` to see the supervisor's restart marker line.
6. Close the Primus window. Verify in Task Manager that no leftover `node.exe` or `electron.exe` processes remain after a few seconds.

---

## Self-review notes (coverage against the spec)

- **§2 Architecture (fork, supervisor-core, log routing, IPC, shutdown)** — Task 1 (supervisor-core), Task 2 (log-writer), Task 4 (fork + routing + shutdown). ✓
- **§3 Restart policy (3 crashes / 60 s / 2 s delay)** — Task 1 constants (`MAX_RESTARTS=3`, `CRASH_WINDOW_MS=60_000`, `RESTART_DELAY_MS=2_000`), Task 1 tests cover the math, Task 4 uses it. ✓
- **§4 Log files (path, rotation, restart markers)** — Task 2 implements rotation; Task 4 writes the "child exited" and "restart scheduled" markers via `safeAppendLog(name, 'supervisor', ...)`. ✓
- **§5 Status bar (footer, 4 states, click→openLog, padding-bottom)** — Task 5 covers all of this. ✓
- **§6 IPC surface (`primus.onStatus`, `primus.openLog`)** — Task 3 exposes it; Task 4 hosts the `primus:status` sender and the `primus:openLog` handler. ✓
- **§7 File layout** — matches `File structure (locked)` above. ✓
- **§8 Lifecycle (whenReady, window-all-closed, before-quit)** — Task 4 handlers cover all three; `before-quit` is `preventDefault`-ed once so the supervisors can stop. ✓
- **§9 What stays the same (web version, .bat files, npm test still passes, bridge/watch.js unchanged)** — guarded in Task 5 Step 3 (`if (!window.primus) return;`); .bat files untouched; Task 4/5 each run `npm test`. ✓
- **§11 Edge cases**:
  - Port 8088 in use → bridge exits → counted as crash, 3-strike rule applies via Task 4's `handleExit`. ✓
  - APPDATA logs dir cannot be created → `ensureLogsDir` logs to console and continues; `safeAppendLog` swallows fs errors. ✓
  - Child exits with code 0 during shutdown → `shutdownRequested` short-circuits restart in `handleExit`. ✓
  - Child exits cleanly NOT during shutdown → counts as crash (per spec). ✓
  - Renderer reloads → `did-finish-load` re-emits current statuses (Task 4 Step 1, `createMainWindow`). ✓
- **§12 Testing (supervisor-core + log-writer)** — Tasks 1 & 2; total tests 49 → 59. ✓
- **§13 Build order** — Tasks are 1→2→3→4→5 mirroring the spec's 1→2→3→4→5. ✓

**Placeholder scan:** no TBD / TODO / "add appropriate". Every code block is concrete; every command has an expected outcome.

**Type/name consistency:**
- `pruneCrashes`, `shouldRestart`, `restartsLeft`, `MAX_RESTARTS`, `CRASH_WINDOW_MS`, `RESTART_DELAY_MS` — same names in Task 1 implementation and consumed unchanged in Task 4.
- `appendLine(filePath, stream, message, now, maxBytes)` — same signature in Task 2 implementation and called the same way in Task 4 (via `safeAppendLog` which fills in defaults).
- `window.primus.onStatus` / `window.primus.openLog` — exposed in Task 3, consumed in Task 5.
- IPC channels: `primus:status` (main → renderer) and `primus:openLog` (renderer → main, via `invoke`/`handle`) — consistent across Tasks 3 and 4.
- Status states: `starting | running | restarting | dead` — same vocabulary in `ChildSupervisor` (Task 4) and the CSS selectors (Task 5).
