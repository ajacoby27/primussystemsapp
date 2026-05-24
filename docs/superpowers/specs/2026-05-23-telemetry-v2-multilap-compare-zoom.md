# Telemetry v2 — Multi-lap, Steering, Zoom, Compare — Design Spec

**Date:** 2026-05-23
**Project:** Primus Systems — telemetry viewer + .ibt converter
**Feature:** Upgrade the telemetry pipeline so a converted file holds **all laps** of a session; the viewer lets you pick any lap, shows **steering**, plots against **distance** (so corners line up), supports **zoom** into any stretch of track, and **compares** two laps (your own, or one loaded from another file).

---

## 1. Goals (from user)

1. Converter exports **every lap** in one file; the viewer's lap picker lets you choose which to view (default: fastest).
2. Add a **steering angle** channel (always-on, in the main stack with Speed / Throttle-Brake / Gear).
3. **Fix tyre temps** — they were stuck at 60°C.
4. **Zoom** into each corner (a chosen stretch of the lap).
5. **Compare** button: overlay another lap — from the same session **or** a separately loaded file.

---

## 2. Root causes / findings (from the real .ibt)

- **Tyre temp bug:** the carcass channels `LFtempCM`/`CL`/`CR` are frozen (60.19°C constant) in iRacing telemetry. The **tread** channels `LFtempM`/`RFtempM`/`LRtempM`/`RRtempM` vary correctly (38–127°C). → Map tyre temps to the **tread `*tempM`** channels.
- **Steering:** `SteeringWheelAngle` exists in **radians** (≈ −3.0…+1.4 on the sample lap). → convert to **degrees** (`× 180/π`).
- A session has multiple laps via the `Lap` channel (e.g. 0–4); lap 0 is the out-lap (incomplete).

---

## 3. File contract — `primus-telemetry-v2` (multi-lap)

```json
{
  "format": "primus-telemetry-v2",
  "meta": { "car": "...", "track": "...", "driver": "...", "date": "..." },
  "laps": [
    {
      "lap": 1, "lapTime": "1:38.123", "complete": true,
      "axis": { "dist": [...], "time": [...] },
      "channels": { "speed":[], "throttle":[], "brake":[], "gear":[],
                    "steering":[], "latG":[], "longG":[], "lat":[], "lon":[],
                    "tyreTemp": { "LF":[], "RF":[], "LR":[], "RR":[] } }
    }
  ]
}
```

- **Backward compatibility:** the viewer still reads **`primus-telemetry-v1`** (single lap: `{format, meta, axis, channels}`) and the built-in generated sample (v1). On load the viewer **normalizes** any input into one internal shape: `TEL.session = { meta, laps:[{lap, lapTime, complete, axis, channels}] }`, with `TEL.lapIdx` selecting the active lap. A v1 file becomes a one-lap session.
- `tyreLoad` remains absent (not in `.ibt`).

---

## 4. Converter changes (`scripts/telemetry/convert.js`, `cli.js`)

- **Channel mapping:** tyre temps → `*tempM` (tread middle); add `steering` ← `SteeringWheelAngle` (rad→deg, 1 dp).
- **`convertSession(buf)`** → `{ json (v2, all laps), suggestedName, laps:[{lap,timeStr,complete}], chosenLap }`. Builds a lap object for **every** segment (skipping any with too few samples, e.g. < 10). `complete`/`lapTime` per lap as today (line-to-line `SessionTime`). The fastest complete lap is noted for the viewer's default but **all laps are written**.
- `suggestedName` = `<carSlug>-<trackSlug>-<NN>laps.json` (session-level, no single lap number).
- **CLI** writes the one v2 file and prints the lap table (unchanged format). The optional lap argument is no longer needed (all laps are exported); if given, it's ignored with a note.
- The existing `convert(buf,{lap})` single-lap function is **kept** (used by tests / any single-lap need) and `convertSession` is layered on top by reusing the per-lap builder. Tests updated for tread temps + steering + `convertSession`.

---

## 5. Viewer changes (`index.html`)

### 5.1 Load + normalize + lap picker
- `validateTelemetry` accepts v1 and v2. A normalizer produces `TEL.session`/`TEL.lapIdx`.
- The header **lap picker** (`#telLapPick`) lists all laps as `Lap N — m:ss.mmm` (or "— (in/out lap)"), marks the fastest, and defaults to it. `onchange` switches `TEL.lapIdx`, resets zoom, redraws (keeps any active compare).

### 5.2 Steering (always-on)
- `telBuildRows` adds a **Steering (°)** row to the always-on set (after Gear), symmetric range (left/right). Source: `channels.steering`.

### 5.3 Distance-based x-axis
- Traces plot at `x = (dist - d0) / (d1 - d0)` over the current view range `[d0,d1]` (default = full lap `[min,max]` of `axis.dist`). This aligns corners and makes zoom + compare meaningful.
- The scrub cursor maps pixel → distance → **nearest sample by distance** (per lap), not by index.
- Samples outside `[d0,d1]` are skipped when drawing.

### 5.4 Zoom
- **Drag** horizontally across the plot to select a distance range → the view zooms to it. A **Reset zoom** control (and double-click) restores full lap.
- Click without dragging (movement < ~5 px) is treated as a scrub, not a zoom.
- State: `TEL.view = { d0, d1 }`. Zoom applies to all rows (shared x). Compare lap respects the same `[d0,d1]`.

### 5.5 Compare
- A **Compare** button opens a small chooser: the session's other laps **and** a "Load a file…" option (drop/pick a second telemetry file; its fastest lap, or its lap picker, becomes the compare lap).
- The compare lap (`TEL.compare = {label, lap}`) is drawn on **every matching row** in a contrasting style (distinct colour, ~dashed/again lower weight), aligned by **absolute distance** so corners line up with the primary lap.
- The cursor readout shows the primary value and, when comparing, the compare value (and a Speed delta).
- A **Clear compare** control removes the overlay. Switching the primary lap keeps the compare selection.

---

## 6. Out of scope (this cycle)

- Aligning by *time* instead of distance; delta-time channel across the whole lap (only a cursor-point Speed delta in v1 of compare).
- Named-corner segmentation / auto corner detection (zoom is free-range).
- The live recorder, GPS map (still deferred).

---

## 7. Testing

- **Converter:** unit tests (synthetic `.ibt`) for tread-temp mapping, steering rad→deg, and `convertSession` producing a v2 object with one entry per lap, fastest noted, all laps present. Plus a real-`.ibt` smoke run.
- **Viewer:** no browser harness — JS-parse check + isolated logic checks (normalizer for v1/v2, nearest-by-distance, zoom range math) where extractable; the rest is manual browser verification by the user (pick lap, steering trace, real tyre temps, drag-zoom, compare overlay).
