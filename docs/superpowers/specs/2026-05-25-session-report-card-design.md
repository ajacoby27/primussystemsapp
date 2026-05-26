# Session Report Card — Design Spec

**Date:** 2026-05-25
**Project:** Primus Systems — telemetry analysis
**Feature:** A "Session Report" page in the Telemetry viewer that summarises a loaded session: header stats, a pace + fuel chart with tyre-deg / fuel-use trends, a driver-inputs breakdown, and a lap-by-lap table. First of three planned sub-features (this → Corner Breakdown → Lap Replay).

---

## 1. Goal

When a session is loaded in Telemetry, let the user click **"Session Report ▸"** and immediately see *the story of that session* — how fast, how consistent, where fuel and tyre wear are pushing lap times, and how their inputs add up — without having to scrub through every lap.

This is a pure analysis view on data already in the loaded session (plus one new converter channel for fuel).

---

## 2. Architecture (decided)

```
loaded session (TEL.session)
   │  click "Session Report" on the telemetry page
   ▼
TEL.reportPage = true   →  renderReportPage(b)   (same shell pattern as Track Map)
   ├─ header stats (best/optimal/avg/std/laps)
   ├─ Pace + Fuel chart   (canvas, bars + overlay line + trend callouts)
   ├─ Driver inputs bar   (% throttle / brake / coasting on fastest lap)
   └─ Lap-by-lap table
   ▼
"◂ Back to traces" → TEL.reportPage = false → trace view restored
```

- **Same page-mode pattern** as the Track Map (`TEL.mapPage`): a `TEL.reportPage` flag, a branch at the top of `renderTelemetry`, a `renderReportPage(b)` builder, and a "◂ Back to traces" link.
- **Pure helpers in `scripts/telemetry/report-core.js`** (`stdev`, `linearTrend`, `inputPercents`, `fuelUsePerLap`) — unit-tested independently of the canvas; the viewer wires them to the rendered output.
- **Charts** drawn on `<canvas>` (no chart-library dependency, consistent with the rest of the app).

---

## 3. The page

### 3.1 Header stats (big, scannable)

| Stat | Source |
|---|---|
| **Fastest lap** (lap # + time) | `TEL.session.laps` filtered to `complete` (the partial-lap fix already applied) |
| **Theoretical optimal** | `TEL.session.optimal.lapTime` (already computed from best sectors) |
| **Average lap** | mean lapMs of complete laps |
| **Consistency** | std-dev of complete lap times (`±0.4 s`) — *lower is better* |
| **Laps** | `complete / total` count |

Missing pieces (e.g. no complete laps) render as `—`, never a crash.

### 3.2 Pace + Fuel chart (the combined chart)

- **X-axis** = lap number (= tyre age in laps within the stint).
- **Bars** = lap time per lap; the fastest bar highlighted in the accent colour; partial / out / in laps drawn dimmed (and labelled in the table below).
- **Line overlay** = **fuel level at the START of each lap** (`channels.fuel[0]` of that lap), on a secondary Y-axis on the right.
- **Two trend callouts** under the chart:
  - **Tyre deg trend**: slope of a linear regression of lap time vs lap-in-stint over complete laps, expressed as **`+0.04 s / lap`** (positive = slowing as tyres age).
  - **Fuel use**: mean of `fuelAtStart[i] - fuelAtStart[i+1]` over complete laps, expressed as **`~3.2 L / lap`**.
- If `fuel` data is missing, the line is omitted and the chart shows a small note: *"Fuel data missing — re-record a session with the watcher running to populate this."* (Bars still render.)

### 3.3 Driver inputs bar

A single horizontal bar showing **what the driver was doing on the fastest complete lap**:
`Throttle 64% · Brake 18% · Coasting 18%`

- **Throttle %** = fraction of samples on the fastest lap with `throttle > 0.5`.
- **Brake %** = fraction with `brake > 0.05`.
- **Coasting %** = remainder.
- Computed from samples of the fastest lap only (representative, not muddled by out-laps).

### 3.4 Lap-by-lap table

A compact table with columns:
**Lap · Time · Δ to best · Fuel at start · Notes**

Where *Notes* is one of: `fastest` (the fastest complete lap), `partial` (failed the ≥85% distance check — out/in/reset lap), or blank. Fuel column shows `—` if fuel data is missing.

---

## 4. Data + converter changes

- **Add `FuelLevel`** (litres) to `convert.js`'s `SCALAR` map → emitted per sample as `channels.fuel`. Existing converted files (no fuel) keep working; the chart's fuel line and "Fuel use" callout simply hide with the note above.
- Sample lap (`makeSampleLap`) gains a synthetic decreasing fuel array so the chart can be demoed without iRacing.
- No other channel changes.

---

## 5. Stint scope (v1)

The whole loaded session is treated as **one stint**. So:
- Lap-in-stint = lap index within `TEL.session.laps`.
- "Tyre deg trend" and "Fuel use" cover the full session.

**Pit-stop / multi-stint detection is explicitly out of scope for v1.** Adding it later means splitting `laps` into stints (detected via fuel jumps, long pit-lane segments, or speed-near-zero stretches) and computing per-stint stats — a clean follow-up.

---

## 6. Failure / edge handling

- **No complete laps** (only out-laps / partials): header stats show `—`, chart still draws partial bars dimmed, trend callouts say `—`.
- **Fewer than 2 complete laps** for trend regression: trend callouts show `—` (slope is meaningless with one point).
- **Fuel missing** (existing files): line + fuel-use callout hidden, note shown.
- **Optimal absent** (single complete lap → no optimal): "Optimal" row says `—`.
- Reuses the v2-format viewer normalization (the partial-lap fix is already in `telFixComplete`), so `lap.complete` is trustworthy here.

---

## 7. Out of scope (this cycle)

- Pit / multi-stint detection.
- Per-corner stats (the next sub-feature — Corner Breakdown).
- Lap-time animation / replay (the third sub-feature).
- Interactive chart hover / brush.
- Exporting the report as PDF / image.

---

## 8. Testing

`scripts/telemetry/report-core.test.js` covers the pure helpers:
- **`stdev(numbers)`** — std-dev of a small list, plus edge cases (empty, single value).
- **`linearTrend(xs, ys)`** — returns slope; tested with a known line + a noisy line.
- **`inputPercents(throttle, brake)`** — returns `{thr, brk, coast}` summing to 1 for a known sample stream.
- **`fuelUsePerLap(laps)`** — mean of start-of-lap fuel drops over complete laps; handles missing fuel.

Render code is verified manually in the browser (no harness for canvas), consistent with the rest of the viewer.

---

## 9. Build order (for the implementation plan)

1. Add `FuelLevel` to converter + sample synthetic fuel + a converter test for fuel passthrough.
2. `report-core.js` + tests (`stdev`, `linearTrend`, `inputPercents`, `fuelUsePerLap`).
3. Page mode plumbing (`TEL.reportPage`, branch in `renderTelemetry`, "Session Report ▸" button, "◂ Back" link).
4. Header stats block.
5. Pace + Fuel chart canvas.
6. Driver-inputs bar.
7. Lap-by-lap table + the "fuel missing" note.
8. Polish: spacing / theme alignment with the Track Map page.
