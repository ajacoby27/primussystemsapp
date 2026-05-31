# Auto-Spawn Bridge & Watcher — Design Spec

**Date:** 2026-05-30
**Project:** Primus Systems — desktop pivot
**Feature:** When the Electron app launches, automatically start the live iRacing bridge (`scripts/live/bridge.js`) and the telemetry-folder watcher (`scripts/telemetry/watch.js`) as managed child processes. Surface their health in a global status bar and route their logs to rotating files. This is **sub-project #2 of 5** in the desktop pivot — it builds directly on the Electron shell from #1 and prepares the IPC ground for #3.

This spec adds **no user-visible features** beyond the status bar; everything it does was previously achievable by manually double-clicking two `.bat` files. The goal is to remove that manual step so Primus behaves like a real desktop app.

---

## 1. Goal

When the user launches Primus, the bridge and watcher come up on their own and stay up. When the user quits Primus, both children die cleanly. If a child crashes, the supervisor tries to restart it; if it keeps crashing it gives up and the status bar shows red. The user never has to think about `.bat` files again.

---

## 2. Architecture (decided)

```
                           Electron main process (main.cjs)
                           ├─ supervisor("bridge")  → forks scripts/live/bridge.js
                           ├─ supervisor("watcher") → forks scripts/telemetry/watch.js
                           ├─ children pipe stdout+stderr → LogWriter (rotating files)
                           ├─ supervisors emit status changes → BrowserWindow.webContents.send('primus:status', …)
                           └─ on app quit: SIGTERM both, wait up to 2 s, SIGKILL stragglers
                                       │
                                       ▼
                           preload.cjs exposes window.primus = {
                              onStatus(cb), openLog(name)
                           }
                                       │
                                       ▼
                           Renderer (index.html)
                           └─ <footer id="primusStatusBar"> with two health dots
                               (Bridge / Watcher); click → open the log file
```

- **Spawning:** Node's built-in `child_process.fork()` (not `spawn`, not Electron's `utilityProcess`). The children are already plain Node ESM scripts and already work as `node scripts/...`; `fork` runs them on the same Node binary Electron ships with, gives a free IPC channel for future use, and captures stdout/stderr automatically.
- **Supervisor logic** lives in `scripts/desktop/supervisor-core.js` as pure functions (restart-decision math, crash-window tracking) so it can be unit-tested with `node:test`. The actual `child_process.fork` calls live in `main.cjs`.
- **Logs** go to `%APPDATA%/Primus/logs/{bridge,watcher}.log`, with single-file rotation at 1 MB (`bridge.log.1` keeps the previous slice; total cap ~4 MB across both children).
- **Status IPC** is the first real use of `preload.cjs`. The surface is intentionally tiny — only what the status bar needs. Sub-project #3 will expand it.

---

## 3. Restart policy (concrete)

Each supervisor tracks the timestamps of its child's recent crashes in a rolling 60-second window.

- On crash: if the window holds **< 3** crashes, schedule a restart after a 2-second delay; push state `restarting`.
- On crash: if the window holds **≥ 3** crashes, stop trying; push state `dead`. The child will not come back until the user relaunches the app.
- After 60 seconds of continuous uptime, the crash window empties (the child has stabilised).

The 2-second delay prevents tight crash loops; the 3-in-60-s threshold prevents indefinite spinning when the cause is permanent (port conflict, missing iRacing install, file-permissions error).

---

## 4. Log files

- Directory: `%APPDATA%/Primus/logs/`. Created on first launch if missing.
- Files: `bridge.log`, `watcher.log`. Each child's stdout and stderr are interleaved into the same file, prefixed with `[YYYY-MM-DD HH:MM:SS] [stdout|stderr]`.
- **Rotation:** when a `.log` would exceed 1 MB on the next write, rename it to `.log.1` (overwriting any existing `.log.1`) and start a fresh `.log`. One rotated file per child; total cap per child ~2 MB, total ~4 MB.
- **Restart markers** are written by the supervisor itself: `[supervisor] child exited (code 1, signal null) — restart 1/3 in 2 s`.

---

## 5. Status bar (renderer)

A fixed footer at the bottom of every view inside `index.html`:

```html
<footer id="primusStatusBar">
  <div class="status-pill" data-child="bridge"><span class="status-dot"></span> Bridge</div>
  <div class="status-pill" data-child="watcher"><span class="status-dot"></span> Watcher</div>
</footer>
```

- `height: 24px`, `position: fixed; bottom: 0; left: 0; right: 0`, matches the app theme (`#0f0f14` background).
- Each pill's dot reflects the child's state via CSS class: `starting` (grey), `running` (green), `restarting` (amber pulsing), `dead` (red).
- Clicking a pill calls `window.primus.openLog(name)` → main process calls Electron's `shell.openPath(logFilePath)` to open the file in the OS default editor.
- Initial state: both dots grey ("starting") until the first `primus:status` IPC message arrives.

Main view scrolling needs `padding-bottom: 24px` on whatever container scrolls so the status bar doesn't cover content.

---

## 6. IPC surface (the first real use of `preload.cjs`)

`preload.js` is renamed to `preload.cjs` (sandbox is on; with sandbox + `"type": "module"` the project, preload must be CJS). It exposes exactly two things on `window.primus`:

```js
// preload.cjs
const { contextBridge, ipcRenderer, shell } = require('electron');
contextBridge.exposeInMainWorld('primus', {
  onStatus: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('primus:status', handler);
    return () => ipcRenderer.removeListener('primus:status', handler);
  },
  openLog: (name) => ipcRenderer.invoke('primus:openLog', name),
});
```

`msg` shape: `{ name: 'bridge' | 'watcher', state: 'starting' | 'running' | 'restarting' | 'dead', restartsLeft?: number, exitCode?: number }`.

Main process registers an `ipcMain.handle('primus:openLog', (_, name) => shell.openPath(logPathFor(name)))`.

The surface is tiny on purpose. Sub-project #3 will significantly expand `window.primus` with file dialogs, native session-folder reads, etc.

---

## 7. File layout

```
/                                       repo root
├── main.cjs                            MODIFY — boot supervisors, route logs, IPC
├── preload.js                          RENAME → preload.cjs
├── preload.cjs                         NEW — expose window.primus (status + openLog)
├── index.html                          MODIFY — add <footer id="primusStatusBar"> + CSS + JS
├── scripts/
│   └── desktop/                        NEW DIR
│       ├── supervisor-core.js          NEW — pure restart-decision logic (ESM)
│       ├── supervisor-core.test.js     NEW — node:test
│       ├── log-writer.js               NEW — append + rotate-at-1MB (ESM)
│       └── log-writer.test.js          NEW — node:test
├── live-bridge.bat                     UNCHANGED — kept as dev/debug fallback
├── watch-telemetry.bat                 UNCHANGED — kept as dev/debug fallback
└── scripts/live/bridge.js              UNCHANGED
    scripts/telemetry/watch.js          UNCHANGED
```

Adding `scripts/desktop/` mirrors the existing `scripts/live/` and `scripts/telemetry/` pattern.

---

## 8. Lifecycle

- **`app.whenReady`**: create main window (as today), then create both supervisors and start their children. Each supervisor immediately pushes `starting` then `running` once the child's stdout has produced any byte.
- **`window-all-closed`**: trigger graceful shutdown — `SIGTERM` to both children, wait up to **2 seconds**, then `SIGKILL` any survivor. Call `app.quit()` after children are reaped.
- **`before-quit`** (covers Cmd-Q-style flow even though we're Windows-only): same shutdown path, guarded so it only runs once.
- **Supervisor crash recovery**: see §3.

---

## 9. What stays the same

- The web version (open `index.html` in a browser) is **unchanged** — the status bar appears but `window.primus` is undefined, so it stays in its initial "starting" state with both dots grey. Acceptable; the web version was never live-data capable.
- `live-bridge.bat` and `watch-telemetry.bat` still work for dev/debugging. README gets one paragraph noting they're now optional.
- `npm test` continues to pass. New tests are additive (supervisor-core, log-writer).
- `scripts/live/bridge.js` and `scripts/telemetry/watch.js` are **not modified** — they work identically whether launched manually or via `fork`.

---

## 10. What's explicitly NOT in this sub-project

- Per-child enable/disable toggles → revisit if #3 adds a settings page.
- A full in-app log viewer panel → click-to-open-file is sufficient.
- Toast/notification on crash → the status-bar dot turning red is the indication.
- Multi-window status bar coordination → there's one main window; this isn't relevant.
- Restart-on-iRacing-launch heuristics — `bridge.js` already retries the iRacing connection itself; supervisor only restarts on actual process exit.
- Telemetry-watcher pause/resume controls → out of scope; watcher just runs.

---

## 11. Failure / edge handling

- **Port 8088 already in use** (something else, or a leftover bridge from a previous crashed launch) → bridge exits immediately with a clear message; supervisor counts it as a crash and tries the standard retry; after 3 failures the dot stays red. User opens the log file from the status-bar pill to see the port-conflict message.
- **`%APPDATA%/Primus/logs/` cannot be created** (permissions) → log to console only (visible if launched from a terminal), supervisor still works, status still updates. Don't crash the app.
- **Child exits with code 0** (clean exit) → if the exit happens during graceful app shutdown (supervisor sent SIGTERM), it's expected — do not count as a crash, do not restart. If the exit happens spontaneously (the child decided to quit), it counts as a crash and the 3-strike rule applies. The supervisor tracks "shutdown requested" state to disambiguate.
- **App quits before either child has emitted `running`** → SIGTERM is still sent; the supervisor cancels any pending restart timer.
- **Renderer reloads** (DevTools refresh) → IPC handlers persist on the main process; the renderer re-subscribes via `window.primus.onStatus` on load. Status bar reflects current state.

---

## 12. Testing

- `scripts/desktop/supervisor-core.test.js` — unit tests for the crash-window math: 2 crashes in 60 s schedules a restart, 3rd crash gives up, uptime > 60 s clears the window.
- `scripts/desktop/log-writer.test.js` — unit tests for: appends, prefixes each line with timestamp + stream tag, rotates exactly when the next write would exceed 1 MB, overwrites `.log.1` cleanly.
- No new Electron-specific tests. The integration is verified by manual smoke (launch app, watch both dots go green, kill the bridge process from Task Manager, watch the dot go amber then green again).
- `npm test` total goes from 49 → ~60 (rough; final count set by what the implementation actually adds).

---

## 13. Build order (for the plan)

1. `scripts/desktop/supervisor-core.js` + tests (pure logic, no Electron).
2. `scripts/desktop/log-writer.js` + tests (pure logic, no Electron).
3. Rename `preload.js` → `preload.cjs`, update `main.cjs`'s `webPreferences.preload` path, add `contextBridge` surface to `preload.cjs`.
4. Wire `main.cjs` — instantiate two supervisors at `app.whenReady`, route logs through log-writer, send `primus:status` IPC, handle `primus:openLog`, graceful shutdown on quit.
5. Add `<footer id="primusStatusBar">` + CSS + inline JS to `index.html`. Subscribe via `window.primus.onStatus`. Add `padding-bottom: 24px` to whatever scrolls.
6. Manual smoke: launch, both dots green within ~1 s; close the app, verify no zombie Node processes in Task Manager.
7. Commit (probably one commit per task, in build order).

---

## 14. Open questions deferred to future cycles

- Should the status bar also surface "iRacing connected: yes/no" pulled from bridge state, or is the per-view status pill enough? (Deferred until a user complains.)
- Should `openLog` open the log file or a built-in log viewer? (Built-in viewer = much more UI; defer to a future sub-project if file-open turns out to be annoying.)
- Should the supervisor expose a "Restart" button on the dead state? (Today: user relaunches the app. Add the button only if it's actually requested.)
