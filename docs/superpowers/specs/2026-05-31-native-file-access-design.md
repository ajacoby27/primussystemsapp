# Native File Access (Laps Library) — Design Spec

**Date:** 2026-05-31
**Project:** Primus Systems — desktop pivot
**Feature:** Add a "My Laps" view inside Primus that lists every saved telemetry session in `primus-laps/` with track, car, lap count, fastest lap, and date. Clicking a row loads the lap into the existing Telemetry view; a trash icon deletes the file. As a freebie, retire the `telemetry-latest.js` script-tag workaround — the Welcome and Telemetry "Analyze Last Session" cards now use the same IPC. This is **sub-project #3 of 5** in the desktop pivot.

This sub-project introduces the first **real filesystem reads via IPC**, building on the IPC plumbing established in sub-project #2.

---

## 1. Goal

Today, to load a previously-recorded lap, you have to either remember which file is which and drag it onto a dropzone, or browse the filesystem manually. The watcher silently saves laps to `<iRacing telemetry>/primus-laps/` but the renderer has no way to see them.

After this sub-project, opening Primus → ☰ → "My Laps" shows a sortable table of every saved lap. One click loads it for analysis. A trash button removes it. The latest-session card on the Welcome page continues to work, but through clean IPC instead of a generated script file.

---

## 2. Architecture (decided)

```
Renderer (index.html)
   ☰ menu adds "My Laps"
   #mylapsView (new): table populated from window.primus.listLaps()
   Row click  → window.primus.readLap(filename) → existing telLoad(data)
   Row trash  → confirm() → window.primus.deleteLap(filename) → refresh
   Welcome / Telemetry latest-session card: also via listLaps()[0] + readLap()
                                  │
                                  ▼ preload.cjs exposes
                                    window.primus.listLaps()
                                    window.primus.readLap(name)
                                    window.primus.deleteLap(name)
                                  │
                                  ▼ ipcRenderer.invoke('primus:listLaps' | 'primus:readLap' | 'primus:deleteLap')
                                  │
Main process (main.cjs)
   ipcMain.handle('primus:listLaps')   → scans <iRacing>/telemetry/primus-laps/*.json,
                                         parses metadata, returns sorted-by-mtime-desc
   ipcMain.handle('primus:readLap')    → fs.readFile + JSON.parse + return payload
   ipcMain.handle('primus:deleteLap')  → fs.unlinkSync + return ok/error
                                  │
                                  ▼ uses
scripts/desktop/laps-library.js (pure helpers, unit-tested)
   resolveLapsDir()                 — same OneDrive/Documents fallback as watch.js
   parseLapMetadata(filename,
                    mtimeMs,
                    jsonText)        — pull { track, car, lapCount, fastestSec, date }
   formatLapTime(seconds)            — render "1:33.456"
   compareLapsByDateDesc(a, b)       — sort comparator
```

**Why lazy reads, not caching or watching:** for ~10–100 lap files in `primus-laps/`, listing + parsing finishes in under 100 ms. A cache adds invalidation complexity for no observable benefit. A directory watcher would re-render the library while the user is on the page, but the only practical scenario where that matters is "I'm staring at My Laps while a session converts," which is rare. Revisit if either assumption breaks.

**Why a pure helpers file (`laps-library.js`):** parsing the metadata out of a v2 telemetry JSON is non-trivial enough to be worth unit-testing (track / car / lap count / fastest lap selection). `main.cjs` stays focused on IPC plumbing.

---

## 3. The "My Laps" view

A new top-level view (`#mylapsView`), sibling to `#telemetryView` / `#liveView` / `#welcomeView`. Reached from the ☰ menu via a new entry **"My Laps"**, placed between "Telemetry" and "Live".

Layout: a single table, full width of the content area.

```
DATE              TRACK / CAR                           LAPS   FASTEST
─────────────────────────────────────────────────────────────────────────────
2026-05-30 15:44  Fuji Speedway · Ligier JS P320         24    1:33.456    🗑
2026-05-28 12:01  Spa-Francorchamps · F296 GTB           14    2:18.092    🗑
2026-05-27 19:05  Daytona · Acura ARX-06 GTP              8    1:39.778    🗑
```

- **Sort:** newest first (by file mtime). No user sort controls in MVP.
- **Click anywhere on a row** (except the trash icon): loads the lap and navigates to Telemetry view.
- **Trash icon:** browser `confirm("Delete this lap?")` → on confirm, delete + refresh table.
- **Empty state:** "No laps yet. Drive a session in iRacing and it'll appear here."
- **Web version (no `window.primus`):** shows "My Laps requires the desktop app." Acceptable; the browser can't read the filesystem anyway.
- **Page entry hook:** when `showView('mylaps')` runs, call `window.primus.listLaps()` and render the table.

---

## 4. Latest-session card cleanup (the freebie)

Today:
- `scripts/telemetry/watch.js` writes `telemetry-latest.js` to repo root after every conversion: `window.PRIMUS_LATEST = { data: <lap> };`
- Welcome view (`index.html:705`) and Telemetry view (`index.html:9922`) inject `<script src="telemetry-latest.js?t=...">` to load it.

After:
- The Welcome card and Telemetry "Analyze Last Session" card both call `window.primus.listLaps()` → if non-empty, call `window.primus.readLap(latest.filename)` → call the existing `telShowLatest({ data })` / `welcomeShowLatest({ data })` paths.
- `scripts/telemetry/watch.js` stops writing `telemetry-latest.js`.
- `telemetry-latest.js` is deleted from the repo (and added to `.gitignore` in case any old build resurrects it).

**Web version behaviour:** `window.primus` is undefined, so the latest-session card stays hidden — same end-state as today when a user has never run the watcher.

---

## 5. IPC surface (expanding `window.primus`)

```js
// preload.cjs additions on top of the existing onStatus / openLog:
contextBridge.exposeInMainWorld('primus', {
  ...existing,
  listLaps:   ()             => ipcRenderer.invoke('primus:listLaps'),
  readLap:    (filename)     => ipcRenderer.invoke('primus:readLap', filename),
  deleteLap:  (filename)     => ipcRenderer.invoke('primus:deleteLap', filename),
});
```

**`listLaps()` returns:**
```js
[
  {
    filename: 'ligier-js-p320-fuji-speedway-24laps.json',
    track:    'Fuji Speedway',
    car:      'Ligier JS P320',
    lapCount: 24,
    fastestSec: 93.456,           // null if no complete lap
    fastestStr: '1:33.456',       // formatted; null if no complete lap
    mtimeMs:  1748645067000,      // sort key
    dateStr:  '2026-05-30 15:44', // for display
  },
  ...
]
```
Sorted by `mtimeMs` descending. Empty array if the directory doesn't exist.

**`readLap(filename)` returns:** the parsed JSON of the lap file (the same shape the existing `telLoad()` expects today via the script-tag trick). On error, returns `{ error: 'message' }`.

**`deleteLap(filename)` returns:** `{ ok: true }` on success, `{ error: 'message' }` on failure.

**Security:** `filename` is sanitized — `path.basename(filename)` is applied before resolving against the laps directory, so the renderer can't ask for `../../some/other/path`.

---

## 6. `scripts/desktop/laps-library.js` (pure helpers, unit-tested)

```js
export function resolveLapsDir() { ... }       // returns absolute path; same fallback as watch.js
export function parseLapMetadata(filename, mtimeMs, jsonText) { ... }
export function formatLapTime(seconds) { ... } // "1:33.456" or null
export function compareLapsByDateDesc(a, b) { ... }
```

**`parseLapMetadata`:**
- Reads `obj.meta.track`, `obj.meta.car` for display fields. Defaults to "Unknown" if missing.
- `lapCount` = `obj.laps.length` (or 0 if missing).
- `fastestSec` = smallest lap time across `obj.laps` where `lapTime` is not null AND `complete: true`. The lap's seconds value comes from whichever field the v2 JSON exposes — if a numeric seconds field is present, use it directly; otherwise parse the formatted `lapTime` string (e.g. `"1:33.456"`) back to seconds. The implementer should pick the source by inspecting an actual converted file in `primus-laps/` during Task 1. `null` if no complete laps.
- `fastestStr` = `formatLapTime(fastestSec)`.
- `dateStr` = formatted from `mtimeMs` (the file's mtime, since the JSON doesn't carry its own timestamp).

**Tested behaviours:**
- `parseLapMetadata` returns the expected fields for a representative v2 JSON.
- `parseLapMetadata` defaults track/car/lapCount when missing fields.
- `parseLapMetadata` returns `fastestSec=null` and `fastestStr=null` when no complete laps.
- `formatLapTime(93.456) → '1:33.456'`.
- `formatLapTime(null) → null`.
- `compareLapsByDateDesc` orders newer first.

---

## 7. File layout

```
/                                       repo root
├── main.cjs                            MODIFY — add 3 ipcMain.handle calls
├── preload.cjs                         MODIFY — expose 3 new methods on window.primus
├── index.html                          MODIFY — new #mylapsView + ☰ entry + table JS;
│                                                 rewrite latest-session card to IPC
├── telemetry-latest.js                 DELETE if present at repo root
├── .gitignore                          MODIFY — add telemetry-latest.js
├── scripts/
│   ├── telemetry/
│   │   └── watch.js                    MODIFY — stop writing telemetry-latest.js
│   └── desktop/
│       ├── laps-library.js             NEW — pure helpers (ESM)
│       └── laps-library.test.js        NEW — node:test
└── (everything else)                   UNCHANGED
```

---

## 8. Lifecycle / flow

**App start:** unchanged. Main process spawns supervisors, opens window. No eager lap reads.

**User opens ☰ → My Laps:**
1. `showView('mylaps')` runs.
2. Renderer calls `window.primus.listLaps()`.
3. Main reads `resolveLapsDir()`, iterates `*.json`, parses metadata, sorts, returns.
4. Renderer renders the table.

**User clicks a row:**
1. Renderer calls `window.primus.readLap(filename)`.
2. Main returns the parsed JSON.
3. Renderer calls existing `telLoad(data)` and `showView('telemetry')`.

**User clicks trash:**
1. Renderer shows `confirm("Delete this lap?")`.
2. On confirm, renderer calls `window.primus.deleteLap(filename)`.
3. Main deletes the file, returns `{ok:true}`.
4. Renderer re-runs `listLaps()` to refresh.

**Welcome page on load:**
1. If `window.primus` exists, call `listLaps()`.
2. If non-empty, call `readLap(latest.filename)`.
3. Render the "Analyze Last Session" card with the result.
4. If `window.primus` is undefined (web version) or list is empty, hide the card.

---

## 9. What stays the same

- The web version (open `index.html` in a browser): My Laps view shows the desktop-only message; latest-session card stays hidden. Everything else (Setup, Telemetry drag-drop, Reports, Live page UI) is identical.
- The drag-drop / "click to browse" file picker on the Telemetry view still works for one-off `.json` files outside `primus-laps/`. The library covers the 90% case; the picker remains for the long tail.
- `scripts/live/bridge.js`, `scripts/desktop/supervisor-core.js`, `scripts/desktop/log-writer.js` — untouched.
- `npm test` continues to pass. New tests are additive.

---

## 10. What's explicitly NOT in this sub-project

- **Native OS "Open file" / "Save file" dialogs** — drag-drop / browse-input still cover the rare one-off-file case.
- **Search / filter / sort controls** on the library — defer until 100+ laps becomes painful.
- **Rename** a lap (display-name field) — defer.
- **Reveal in Explorer** — defer.
- **Bulk delete** — defer.
- **Lap library on Welcome page** — Welcome still shows just the latest-session card. Full library lives in its own view.
- **Cloud / multi-user sync** — out of scope; iRacing is single-user.
- **Auto-refresh while on the My Laps page** when a new session converts — would need a directory watcher in main.cjs. Re-evaluate if it becomes a usability gap.

---

## 11. Failure / edge handling

- **`primus-laps/` directory doesn't exist** (user hasn't driven yet) → `listLaps()` returns `[]`. Library shows the empty-state copy. Welcome card stays hidden.
- **One lap file is corrupt JSON** → main logs a warning to its console (`[laps] skipping <filename>: <error>`) and excludes it from the returned list. Other laps load normally.
- **`readLap` called with a filename that doesn't exist** → `{ error: 'file not found' }`. Renderer alerts the user, refreshes the table.
- **`readLap` called with a path-traversal attempt** (e.g. `../../../etc/passwd`) → `path.basename()` neutralizes it before joining against the laps dir. If the basename still doesn't resolve inside the laps dir, return `{ error: 'invalid filename' }`.
- **`deleteLap` fails** (file locked, already removed, permissions) → return `{ error: '<reason>' }`. Renderer alerts the user, refreshes anyway (in case the file is actually gone).
- **iRacing telemetry folder doesn't exist on this machine** (no iRacing install) → `resolveLapsDir()` returns the OneDrive fallback path; if that doesn't exist either, `listLaps()` returns `[]`. No crash.
- **Lap file is enormous** (1+ GB telemetry) → `readLap` may take seconds; acceptable. No streaming in MVP; revisit only if it becomes painful.

---

## 12. Testing

- `scripts/desktop/laps-library.test.js` — unit tests for `parseLapMetadata` (happy path, missing fields, no complete laps), `formatLapTime` (normal, null, edge), `compareLapsByDateDesc` (basic ordering).
- No new Electron-specific tests. The IPC handlers + UI table are verified by manual smoke (open the view, see laps, click one, delete one, restart watcher with a new conversion and reopen the view).
- `npm test` total: 59 → ~67 (rough; exact count set by what the implementation adds).

---

## 13. Build order (for the plan)

1. `scripts/desktop/laps-library.js` + tests (pure helpers).
2. Add the 3 IPC handlers to `main.cjs`, using laps-library.
3. Add the 3 methods to `preload.cjs`.
4. New `#mylapsView` HTML + CSS + JS in `index.html`; add ☰ entry; render table.
5. Rewrite the Welcome and Telemetry latest-session cards to use IPC.
6. Stop the watcher from writing `telemetry-latest.js`; delete the file; ignore it.
7. Manual smoke: open My Laps, click a row, delete a row, verify Welcome latest-session card still works.
8. Commits per task in build order.

---

## 14. Open questions deferred to future cycles

- Should the library auto-refresh when a new conversion lands while the page is open? (Add only if a user notices the stale state.)
- Should `readLap` stream large JSONs to avoid main-process spike? (Current files are <50 MB; revisit at 500 MB+.)
- Lap-card thumbnails (a tiny track sparkline rendered from the lap data)? (Nice-to-have; defer.)
