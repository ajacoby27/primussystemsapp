# Primus Electron Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> This MVP introduces no application-level features and no new unit tests. Verification is **`electron --version` works** + **a brief manual launch** (window opens, page renders, close cleanly). The full GUI smoke test (clicking around views) is the user's responsibility after the implementer ships the commit.

**Goal:** Wrap `index.html` in an Electron window so Primus runs as a desktop app (foundation for sub-projects #2–#5 of the pivot).

**Architecture:** Standard Electron — a `main.js` main process creates a `BrowserWindow` with security defaults (contextIsolation on, nodeIntegration off, sandbox on), loads `file://index.html`, hides the default menu bar, owns app lifecycle. An empty `preload.js` stub is added so sub-project #3 (native file access) can populate it without touching `main.js`.

**Tech Stack:** Electron ^32 (Node 24 / Chromium-based). No other new deps.

**Spec:** `docs/superpowers/specs/2026-05-25-electron-shell-design.md`

---

## File structure (locked)

```
/                        repo root
├── index.html           UNCHANGED
├── main.js              NEW — Electron main process (~40 lines)
├── preload.js           NEW — empty stub for future IPC
├── package.json         MODIFY — add `main`, `start` script, electron devDep
├── package-lock.json    auto-updated by npm install
└── …everything else…
```

The web version (opening `index.html` in a browser) is **unchanged** — additive only.

---

### Task 1: Add Electron dependency + scripts

**Files:** Modify `package.json`. `package-lock.json` is auto-updated by `npm install`.

- [ ] **Step 1: Read the current `package.json`**

Run:

```
node -e "console.log(require('fs').readFileSync('package.json','utf8'))"
```

Expected: the current contents look like:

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
    "ws": "^8.18.0",
    "@emiliosp/node-iracing-sdk": "^1.3.3"
  }
}
```

(Order of `ws` and `@emiliosp/node-iracing-sdk` may differ — that's fine.)

- [ ] **Step 2: Replace `package.json` with exactly:**

```json
{
  "name": "primus-reports-pipeline",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "main": "main.js",
  "engines": { "node": ">=20" },
  "scripts": {
    "test": "node --test \"scripts/**/*.test.js\"",
    "build": "node scripts/reports/build-reports.js",
    "watch": "node scripts/telemetry/watch.js",
    "live-mock": "node scripts/live/mock-bridge.js",
    "live": "node scripts/live/bridge.js",
    "start": "electron ."
  },
  "dependencies": {
    "ws": "^8.18.0",
    "@emiliosp/node-iracing-sdk": "^1.3.3"
  },
  "devDependencies": {
    "electron": "^32.0.0"
  }
}
```

The three new keys (vs. the current file) are `"main": "main.js"`, the `"start"` script, and the `devDependencies` block with Electron.

- [ ] **Step 3: Install Electron**

```
npm install
```

Expected: `electron@32.x.x` installed under `node_modules/electron/`. The download is ~150 MB the first time; subsequent installs are cached.

If `npm install` fails (network, permissions, etc.), report BLOCKED with the exact error. Don't retry indefinitely.

- [ ] **Step 4: Verify Electron is callable**

```
npx electron --version
```

Expected: prints something like `v32.x.x` and exits with code 0. If you see `command not found` or a long stack trace, report BLOCKED with the output.

- [ ] **Step 5: Make sure the existing test suite still passes**

```
npm test
```

Expected: `pass 49`, `fail 0`. (Electron didn't replace anything; just added a dep.)

- [ ] **Step 6: Commit**

```
git add package.json package-lock.json
git commit -m "feat(desktop): add electron devDependency + start script"
```

End the commit message with a blank line then:
`Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`

---

### Task 2: Add `main.js` + `preload.js`, smoke-test, commit

**Files:** Create `main.js` and `preload.js` at repo root.

- [ ] **Step 1: Create `preload.js`**

Create `preload.js` at the repo root with exactly:

```js
// preload.js
// Runs in an isolated context bridging the renderer (index.html) to the main
// process. Intentionally empty in sub-project #1; sub-project #3 (native file
// access) will populate this with a small `contextBridge.exposeInMainWorld(...)`
// surface for filesystem reads. Keeping the file in place now means main.js
// can reference it without churn later.
```

(Yes — just a comment header is fine. The file must exist for `main.js`'s `webPreferences.preload` path to be valid; an empty file is the right MVP.)

- [ ] **Step 2: Create `main.js`**

Create `main.js` at the repo root with exactly:

```js
// main.js
// Electron main process for Primus Systems. Sub-project #1 of the desktop
// pivot: wraps the existing index.html UI in a desktop window. No app-level
// features added here — that's what #2–#5 build on top.
import { app, BrowserWindow } from 'electron';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let mainWindow = null;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'Primus Systems',
    autoHideMenuBar: true,        // hide File/Edit/View — Primus has its own ☰
    show: false,                  // wait for ready-to-show to avoid white flash
    backgroundColor: '#0f0f14',   // matches the app theme background
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(createMainWindow);

app.on('window-all-closed', () => {
  // Windows-only target; quit when the last window closes.
  app.quit();
});

app.on('activate', () => {
  // macOS-specific; we don't ship to macOS, but handle it gracefully if invoked.
  if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
});
```

- [ ] **Step 3: Smoke-launch in the background and verify it doesn't crash**

Run the app in the background (Bash tool, `run_in_background: true`):

```
npm start
```

Wait about 4 seconds for Electron to start, then read the background task's output file. Expected: no fatal error in stderr; the process is still running (the window is up).

If the background output shows `Error: Cannot find module …` or an uncaught exception during boot, report BLOCKED with the error text. Don't try to fix the renderer — `index.html` is unchanged, so any error is structural to main.js / preload.js.

If the launch looks clean (no fatal errors after ~4 s), stop the background process (TaskStop on its task id, or `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Stop-Process -Force` via PowerShell).

- [ ] **Step 4: Commit**

```
git add main.js preload.js
git commit -m "feat(desktop): electron shell wraps index.html in a desktop window"
```

End the commit message with a blank line then:
`Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>`

- [ ] **Step 5: Report user-facing verification steps**

In your final report, include the exact manual verification the user should do (they're the only one who can drive the UI):

1. `npm start`
2. The Welcome page appears in a 1400×900 window titled "Primus Systems" (no top menu bar).
3. ☰ → Telemetry → "Load a sample lap" → trace renders.
4. ☰ → Live → page appears with grey "Bridge offline" pill (or green if `live-bridge.bat` is already running).
5. Close the window → app exits cleanly (no zombie Electron process; check Task Manager if curious).

---

## Self-review notes (coverage against the spec)

- **§3 The window** — `width:1400, height:900, title:'Primus Systems', autoHideMenuBar:true, contextIsolation:true, nodeIntegration:false, sandbox:true, preload:preload.js, show:false → ready-to-show, backgroundColor:#0f0f14` — all in Task 2 Step 2.
- **§4 App lifecycle** — `app.whenReady`, `window-all-closed → quit`, `activate → no-op-but-graceful` — all in Task 2 Step 2.
- **§5 Repo layout** — Task 1 modifies `package.json` (adding `main`, `start`, electron devDep); Task 2 creates `main.js` + `preload.js`. No other files touched.
- **§6 What stays the same** — implicitly verified: nothing in `index.html`, `scripts/`, the existing bats, or test suite is touched. Task 1 Step 5 runs `npm test` to confirm.
- **§7 What's NOT in the MVP** — the plan adds NO auto-spawn (#2), NO IPC (#3 will fill `preload.js`), NO transparent window (#4), NO electron-builder (#5). Verified by reading every code block.
- **§8 Failure handling** — Task 1 Steps 3 & 4 surface install/launch failures as BLOCKED. No silent fallbacks.
- **§9 Testing** — Task 1 Step 5 runs `npm test` (49 pass). Task 2 Step 3 does the non-blocking smoke launch. Task 2 Step 5 lists the user's manual verification.
- **§10 Build order** — plan matches: dep → preload → main → smoke → commit (split across Tasks 1 + 2).

**Naming consistency**: `createMainWindow`, `mainWindow`, `preload.js`, `main.js`, the `start` script, and `electron@^32.0.0` all use the same names across Task 1 and Task 2.
