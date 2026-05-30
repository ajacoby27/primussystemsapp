# Primus Electron Shell — Design Spec

**Date:** 2026-05-25
**Project:** Primus Systems — pivot to a desktop app
**Feature:** Wrap the existing `index.html` Primus UI in an Electron window so it ships and launches as a desktop app instead of a browser page. **First of five planned sub-projects** in the pivot (this → auto-spawn bridge/watcher → native file access → live overlay window → distribution pipeline).

This MVP introduces **zero new features**. Its only job is to put the existing UI in a desktop window, providing the foundation every subsequent sub-project needs.

---

## 1. Goal

The user double-clicks `Primus.exe` (or runs `npm start` during development) and gets a dedicated app window showing the full Primus UI — the same five views (Welcome, Setup, Telemetry, Reports, Live) and every feature that exists today, including the Track Map page, Session Report, Optimal lap, Compare, watcher's "Analyze Last Session" card, and the Live page connecting to the bridge.

Nothing about the in-page experience changes. The change is **where the page lives**: a desktop window instead of a browser tab.

---

## 2. Architecture (decided)

```
                 ┌──────────────────────────────────────┐
double-click  →  │  main.js  (Electron main process)    │
Primus.exe       │  ─ creates BrowserWindow              │
or npm start     │  ─ loads file:// index.html           │
                 │  ─ hides default menu bar             │
                 │  ─ wires app lifecycle (close, quit)  │
                 └──────────┬───────────────────────────┘
                            │
                            ▼
                 ┌──────────────────────────────────────┐
                 │  Renderer (Chromium) → index.html    │
                 │  ─ existing UI, unchanged             │
                 │  ─ preload.js (empty stub for now)    │
                 └──────────────────────────────────────┘
```

- **Standard Electron pattern.** Main process owns the OS-level window + lifecycle; renderer is the existing web page.
- **Security defaults are on:** `contextIsolation:true`, `nodeIntegration:false`, sandboxing on. The page is treated like an untrusted web page; future sub-projects that need filesystem or bridge spawning will go through `preload.js` + IPC (added in #2 / #3).
- **`preload.js` is an empty stub** in this MVP — exists so #3 can fill it in without changing `main.js`.

---

## 3. The window

- Title: **Primus Systems**.
- Default size: **1400 × 900**, centred on first launch.
- Native Windows title bar (min / max / close). Not frameless. (#4's overlay will be frameless; this main window stays normal.)
- Menu bar hidden — Primus has its own ☰ menu in the page.
- `show: false` initially, then shown on `ready-to-show` to avoid the white flash.
- `webPreferences`:
  - `contextIsolation: true`
  - `nodeIntegration: false`
  - `sandbox: true`
  - `preload: path.join(__dirname, 'preload.js')`
- **F12 toggles DevTools** (useful for debugging this MVP and the next sub-projects). Not opened by default. Can be locked down later before #5 distribution.
- Resizable, minimizable, maximizable — standard window behaviour.

---

## 4. App lifecycle

- On `app.whenReady()`: create the window.
- On `window-all-closed`: quit (Windows-standard behaviour; we don't run on macOS).
- On `activate`: no-op (macOS-only event; we ignore it gracefully).
- No tray icon yet — that arrives with #4 (overlay) or #5 (dist).
- No auto-update yet — #5.

---

## 5. Repo layout

Root-level additions (kept simple — single app, no need for a `desktop/` subfolder yet):

```
/                        (repo root)
├── index.html           (UNCHANGED)
├── main.js              (NEW — Electron main, ~40 lines)
├── preload.js           (NEW — empty stub)
├── package.json         (MODIFY — add `main`, `start` script, electron devDep)
├── scripts/             (UNCHANGED)
├── docs/                (UNCHANGED)
└── …everything else…
```

**`package.json` changes:**
- Add `"main": "main.js"`.
- Add `"start": "electron ."` to scripts.
- Add `"electron": "^32.0.0"` to `devDependencies`. Electron is a dev-only dep — the runtime is bundled by `electron-builder` in #5; until then the user runs `npm start`.

**`.gitignore`** — already covers `node_modules/`. No changes needed.

---

## 6. What stays the same

Every existing surface keeps working, byte-identical:

| Surface | Status in this MVP |
|---|---|
| Web version (open `index.html` in a browser) | **Unchanged.** Same code; the Electron build is additive. |
| GitHub Pages deploy | **Unchanged.** Same `index.html` served. |
| All five views inside the app | **Unchanged.** |
| Watcher (`watch-telemetry.bat`) + "Analyze Last Session" card | **Unchanged.** User still double-clicks the bat. (Auto-spawn arrives in #2.) |
| Bridge (`live-bridge.bat`) + Live page | **Unchanged.** Bat-launched manually. (Auto-spawn in #2.) |
| Telemetry converter (`convert-ibt.bat`) | **Unchanged.** |
| `npm test` (49 tests) | **Unchanged.** |
| `scripts/` ESM modules | **Unchanged.** |

---

## 7. What's explicitly NOT in this MVP

Each becomes its own future cycle:

- **Auto-spawning the bridge / watcher** as child processes of the app → **#2**.
- **Native filesystem access** (replacing the `telemetry-latest.js` workaround with real `primus-laps\` reads, native file dialogs) → **#3**.
- **The live overlay window** (transparent, always-on-top, edit-mode hotkey, remembered position) → **#4**.
- **Distribution pipeline** (`electron-builder` → `Primus-Setup.exe`, code-signing concerns, auto-update) → **#5**.
- **macOS / Linux** ports. iRacing is Windows-only; we stay Windows-only.
- **Frameless main window** / custom title bar / custom drag region. The main window keeps a normal title bar.

---

## 8. Failure / edge handling

- **`index.html` missing** (something broke the build) → Electron will fail to load and show its default error. The main window still appears so the user can see it. (Better diagnostics deferred until #5 dist.)
- **Window closed mid-session** (Live, Telemetry mid-load, etc.) → the renderer process exits cleanly; main process quits per `window-all-closed`. No background processes to clean up in this MVP (bridge/watcher are still external).
- **Second launch while the first window is open** → Electron's default behaviour spawns a second window. We don't add `requestSingleInstanceLock` in this MVP; revisit in #5 if the user finds it annoying.

---

## 9. Testing

- **`npm test`** still passes (49 tests). No change.
- **Manual smoke test** — documented in the plan:
  1. `npm install` (pulls Electron — ~150 MB download, one-time).
  2. `npm start` — window opens with the Welcome page.
  3. Navigate ☰ → Telemetry → Load a sample lap → verify the trace renders.
  4. Navigate ☰ → Live → verify the page shows (pill grey, "Bridge offline"). Optional: start `live-bridge.bat` separately, verify the trace renders inside the Electron window.
  5. Close the window — app exits cleanly (no zombie processes).
- No Electron-specific unit tests in this MVP (Electron testing is its own rabbit hole; revisit if #2–#5 introduce real IPC contracts worth testing).

---

## 10. Build order (for the plan)

1. Add `electron` to `devDependencies` + `"main"` + `"start"` script in `package.json`. `npm install`.
2. Create `preload.js` (empty stub) and `main.js` (window creator + lifecycle).
3. Manual smoke (`npm start`, walk through the views, close).
4. Commit.

That's the whole sub-project. Small, concrete, ships.

---

## 11. Open questions deferred to future cycles

- Do we maintain the web version forever, or drop it once the desktop app is reliable? (Decide during/after **#5** distribution. For now, both work.)
- DevTools in production builds — leave F12 on for power users, or strip out? (#5.)
- App icon — placeholder until #5 introduces real branding for the installer.
