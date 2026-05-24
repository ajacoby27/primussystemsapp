# Telemetry Auto-Watcher — Design Spec

**Date:** 2026-05-24
**Project:** Primus Systems — telemetry pipeline
**Feature:** A background "logger" that watches the iRacing telemetry folder and automatically converts each new `.ibt` into a `primus-telemetry-v2` JSON, building a tidy library of laps — no manual double-clicking.

---

## 1. Goal

Replace the manual "double-click `convert-ibt.bat`" step with a watcher you start once and leave running. While you drive, it notices each finished session's `.ibt`, converts it, and drops the JSON into a laps library folder ready to load into the Primus Telemetry view.

This is the "logger app" (Auto-watch & convert variant). It is **not** a live shared-memory recorder — iRacing already writes the `.ibt`; we just automate consuming it.

---

## 2. Architecture

```
iRacing (auto-logs .ibt)  ->  Documents\iRacing\telemetry\*.ibt
                                       │  watch-telemetry.bat (start once)
                                       ▼
scripts/telemetry/watch.js  (Node, polls every 3s)
   ├─ detects a NEW .ibt whose size has been stable ~6s (finished writing)
   ├─ convertSession()  (reuses the existing converter)
   ├─ writes JSON to  telemetry\primus-laps\<car>-<track>-<N>laps.json
   └─ records it in primus-laps\_processed.json so it isn't redone
                                       ▼
            drop the JSON into Primus Telemetry view
```

- **Reuses `convert.js`** (`convertSession`) — same output as the manual bat, zero new conversion logic.
- **Polling, not `fs.watch`** — `fs.watch` is unreliable on Windows/OneDrive-redirected folders; a 3s `readdir` poll is robust and cheap.
- **Pure helpers in `watch-core.js`** (`dedupeName`, `stableReady`) are unit-tested; `watch.js` is the thin I/O loop.
- **Zero dependencies** (node:fs/path), consistent with the repo.

---

## 3. Behaviour

- **Telemetry folder:** first existing of `%USERPROFILE%\OneDrive\Documents\iRacing\telemetry` then `…\Documents\iRacing\telemetry`.
- **Output:** a `primus-laps\` subfolder (created if missing) — the lap library. Keeps JSON out of the `.ibt` clutter.
- **"Settled" detection:** a file is converted only once its size has been **unchanged for ~6s** (two stable polls), so we never convert a half-written `.ibt` mid-session.
- **Catch-up:** on start, any existing `.ibt` not already processed gets converted (after it reads as settled). So first run clears the backlog.
- **Dedupe:** the output name is the converter's `<car>-<track>-<N>laps.json`; if that name already exists, append `-2`, `-3`, … (e.g., two same-track sessions don't overwrite).
- **State:** `primus-laps\_processed.json` maps each processed `.ibt` name → its output (or an error note). Persists across runs so nothing is reconverted.
- **Errors:** a bad/short `.ibt` (e.g., no complete laps) is logged and marked processed with an error note, so it isn't retried forever.
- **Console:** timestamped lines — started/watching/saving paths, "new file settled", "converted X → Y (N laps, fastest m:ss.mmm)", skips. The window stays open; closing it stops the watcher.

---

## 4. Launcher

`watch-telemetry.bat` (CRLF, like `convert-ibt.bat`): checks Node is present, then `node scripts\telemetry\watch.js`. Double-click to start; leave open while simming; close to stop.

---

## 5. Testing

- `watch-core.test.js`:
  - `dedupeName` — returns the name when free; appends `-2`, then `-3` when taken.
  - `stableReady` — size changed → not ready (resets timer); size stable but < quiet window → not ready; stable past the window → ready.
- Conversion itself is already covered by `convert.test.js`.
- Manual: run the bat, confirm it converts a real session into `primus-laps\`.

---

## 6. Out of scope

- Live shared-memory recording (separate, much larger; redundant with iRacing's own logging).
- Auto-opening the viewer / auto-uploading to the live site.
- A GUI; the console window is the UI.
