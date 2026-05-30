# Primus Live — Throttle/Brake Rolling Trace — Design Spec

**Date:** 2026-05-25
**Project:** Primus Systems — new "Live" sub-system (second-monitor dashboard while sim-driving)
**Feature:** A live throttle (green) + brake (red) **rolling trace** of the last ~10 seconds, streamed from a Node bridge that reads iRacing's live shared memory, shown on a new **Live** view in Primus. Visually matches the Kapps-style trace in the user's reference screenshot.

This is the first widget in the planned Primus Live sub-system. Future widgets (Gear, LAST/BEST, fuel-per-lap, tyre press, etc.) will each be small follow-up cycles that plug into the same bridge.

---

## 1. Goal

While you drive iRacing, you can glance at a second monitor (or pop-out browser window) and see your **last ~10 seconds of throttle and brake** as a rolling green/red trace, updating live. No more, no less.

This single widget exists to:
1. Stand up the whole live pipeline (bridge → WebSocket → Live page) end-to-end.
2. Ship one visually clean, useful widget that matches the look of the reference HUD.
3. Make every subsequent widget a small addition on a known-good foundation.

---

## 2. Architecture

```
iRacing.exe (running, you in the car)
   │  Windows shared memory (irsdk)
   ▼
scripts/live/bridge.js   (Node process, started by live-bridge.bat)
   ├─ opens iRacing's shared memory via one chosen node-irsdk-family npm package
   ├─ polls at 60 Hz; reads Throttle, Brake, plus a fewish meta flags
   └─ broadcasts compact JSON frames on  ws://localhost:8088
   ▼
Primus  →  new "Live" top-level view (☰ menu, alongside Setup / Telemetry / Reports)
   ├─ opens a WebSocket to ws://localhost:8088 when the view is shown
   ├─ pushes each incoming sample into a rolling buffer (last ~10 s)
   └─ redraws a single canvas every animation frame: throttle (green) + brake (red)
```

- **Bridge** is the only piece that takes the new npm dependency. It is intentionally isolated under `scripts/live/`; the rest of Primus stays zero-deps.
- **Live page** lives inside `index.html` (consistent with Setup / Reports / Telemetry / Welcome). A new `TEL`-equivalent state object (`LIVE`) keeps live state separate from the offline telemetry stack.
- **WebSocket**, not polling — the browser stays in sync with the bridge at 60 Hz without HTTP overhead.

---

## 3. Wire format

Each WebSocket message is a JSON frame:

```json
{ "t": 1716660123456, "thr": 0.82, "brk": 0.00, "onTrack": true }
```

- **`t`** — bridge timestamp in ms (used to detect dropped frames and to space samples horizontally).
- **`thr`** — throttle 0..1.
- **`brk`** — brake 0..1.
- **`onTrack`** — true when iRacing reports the car is on track (used to switch the page into "live" vs "waiting for car" state).

That's the entire schema for this MVP. Adding more channels later is a one-line addition on each side.

---

## 4. Bridge (`scripts/live/bridge.js`)

- **Picks one** `node-irsdk`-family npm package during the implementation plan (current candidates: `node-irsdk-2024`, `iracing-sdk-js`). Decision criteria: still maintained, builds cleanly on Node ≥ 20, doesn't require Visual Studio installed for the consumer. Whichever is chosen is documented in the plan.
- Listens on `127.0.0.1:8088` (loopback only — never exposes data on the LAN).
- Behaviour:
  - **iRacing not running** → keep a WebSocket server up; new clients receive `{ kind:"status", iracing:false }` immediately. Retry connecting to iRacing every 2 s.
  - **iRacing running but you're not on track** → broadcasts `{ kind:"status", iracing:true, onTrack:false }` once per second; no telemetry frames.
  - **You're on track** → broadcasts the JSON above at the iRacing tick rate (60 Hz).
- Logs each state transition to its console window (so the user can confirm in the `live-bridge.bat` window that things are wired up).
- Clean shutdown on Ctrl+C / window close.

---

## 5. Live page (in `index.html`)

- New top-level view `#liveView`, sibling to `#welcomeView` / `#telemetryView` / `#reportsView`. Reached from the ☰ menu (new "Live" item).
- New `LIVE` state object (separate from `TEL`): `{ ws, status, buffer, lastFrame }`.
- A **status pill** at the top of the page, three states:
  1. **Bridge offline** — grey — "Start `live-bridge.bat` to begin streaming live data."
  2. **Waiting for car** — amber — "Bridge connected; iRacing is open but you're not in the car yet."
  3. **Live** — green — animated heartbeat dot.
- A single **canvas** below it. Drawn ~60 fps via `requestAnimationFrame`:
  - Width fills the container; height ~ 220 px.
  - X-axis represents the last **10 seconds** of wall time (right edge = "now").
  - Green throttle trace (`#00cc66`) and red brake trace (`#ff5566`) overlaid, range 0 (bottom) to 1 (top).
  - A faint mid-line and "0% / 100%" labels on the left for context.
  - Old samples scroll off the left as new ones come in.
- On entering the Live view, opens the WebSocket. On leaving the view, closes it. Auto-reconnects every 2 s when the connection drops.

---

## 6. `scripts/live/live-core.js` (pure helpers, unit-tested)

The math/state bits that *don't* need a WebSocket or a canvas live here so they can be tested with `node:test`:

- **`pushSample(buffer, sample, maxAgeMs, now)`** — append `sample`, drop samples older than `maxAgeMs` from the head, return the updated buffer.
- **`validateFrame(obj)`** — returns `true` for a well-formed frame (`t` number, `thr` 0..1, `brk` 0..1, `onTrack` boolean), false otherwise. Bridge can emit unexpected shapes during a version mismatch; the page should ignore garbage.
- **`xForTime(t, now, windowMs, widthPx, padPx)`** — maps a sample's timestamp into a screen x position given the visible time window and canvas width.

Tested behaviours:
- `pushSample` keeps only the right window of samples (oldest dropped, newest kept).
- `validateFrame` rejects missing/out-of-range fields and accepts a valid one.
- `xForTime` puts `now` at the right edge and `now - windowMs` at the left edge.

---

## 7. `scripts/live/mock-bridge.js` (dev-only, no irsdk dependency)

A tiny Node script that runs the same WebSocket server on `8088` but **fabricates** frames (a slow-changing throttle sine + occasional brake stabs). Used to develop and verify the Live page without iRacing running.

Launched manually (`node scripts/live/mock-bridge.js`) — not wired into a `.bat`. Documented in the plan.

---

## 8. Launcher

**`live-bridge.bat`** at repo root (CRLF, like `convert-ibt.bat` and `watch-telemetry.bat`):
- Checks Node is on PATH; if not, friendly message + pause.
- Runs `node scripts\live\bridge.js`.
- Stays open. Closing the window stops the bridge.

---

## 9. Failure / edge handling

- **Bridge port already in use** (something else on 8088): bridge logs the error and exits with a clear message; the page shows the "bridge offline" state.
- **WebSocket disconnects mid-drive**: the page transitions to "Bridge offline", keeps the last second of the trace frozen on screen so the user can see what happened, and tries to reconnect every 2 s.
- **iRacing closes mid-drive**: the bridge stays running and falls back to broadcasting `{ kind:"status", iracing:false }`; the page shows "Waiting for iRacing".
- **Garbage frame** (wire-version mismatch): `validateFrame` rejects it; nothing is pushed into the buffer; a count is logged once per second to the page's console for debugging.
- **Browser tab in background**: `requestAnimationFrame` throttles; the buffer still trims correctly because `pushSample` uses wall time, not frame count.

---

## 10. Out of scope (this cycle)

- Every other widget from the Kapps-style HUD (Gear / LAST / BEST / fuel / tyre press / etc.). Each will be its own small follow-up cycle on the same bridge.
- Steering angle, clutch — not part of this MVP. The wire format is easily extended later.
- Multi-machine streaming (sim PC → tablet over LAN). The bridge listens on `127.0.0.1` only; remote viewing is a future concern.
- An actual in-game overlay on top of the iRacing window (Path A). This remains Path B (second-monitor browser dashboard).

---

## 11. Testing

- **`scripts/live/live-core.test.js`** with `node:test` covers `pushSample`, `validateFrame`, `xForTime`.
- The bridge and the page are verified manually: start `live-bridge.bat`, open Primus → Live, observe the status pill cycle through its states, and verify the trace animates while you drive.
- **Without iRacing:** the same flow against `mock-bridge.js` produces a believable rolling trace, so the page can be developed and demoed offline.

---

## 12. Build order (for the plan)

1. Pick the `node-irsdk`-family npm package (one decision in the plan).
2. `live-core.js` + tests (pure helpers).
3. `bridge.js` — connects to iRacing, opens WebSocket, broadcasts frames.
4. `mock-bridge.js` — fabricated frames, same WebSocket interface.
5. **Live** view in `index.html` (menu item, view container, status pill, canvas drawing, WebSocket client, reconnect).
6. `live-bridge.bat` launcher.
7. Polish — connection-status transitions, edge cases (port in use, garbage frames).
