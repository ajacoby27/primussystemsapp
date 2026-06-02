# Tyres Widget — Design Spec

**Date:** 2026-06-01
**Project:** Primus Systems — desktop pivot
**Feature:** A small frameless overlay showing live tread temperatures for all 4 tyres in a 4-corner car-shaped layout. Each tyre displays its inner / middle / outer tread zones with color-coded backgrounds driven by user-configurable optimal-range thresholds. Updates every 200 ms while the player is on track.

This is **sub-project #4.10**. Same infrastructure as every other widget: WebSocket to the bridge, overlay-config IPC, auto-open on iRacing-detected + on-track, units (°C / °F) follow the global metric/imperial preference.

---

## 1. Goal

Glance at the overlay during a stint and instantly tell:
- Which corner of the car is overheating (hot red cells)
- Whether the tyres are still warming up (cold blue)
- Whether the cambers are working (inner vs outer split)
- Whether one axle is doing more work than the other (front vs rear)

The whole point is being readable in under a second while driving.

---

## 2. Architecture

```
iRacing telemetry ──→ scripts/live/bridge.js
                      └─ new pushTyres() runs every 200 ms while connected
                         reads 12 tread-temp channels:
                           L_FTEMP_CL / L_FTEMP_CM / L_FTEMP_CR  (LF)
                           R_FTEMP_CL / R_FTEMP_CM / R_FTEMP_CR  (RF)
                           L_RTEMP_CL / L_RTEMP_CM / L_RTEMP_CR  (LR)
                           R_RTEMP_CL / R_RTEMP_CM / R_RTEMP_CR  (RR)
                         normalises track-relative L/M/R into per-tyre
                         inner / middle / outer (the conversion depends on
                         which side of the car the tyre lives on)
                         broadcasts {kind:'tyres', lf, rf, lr, rr} (Celsius)

widgets/tyres.html
   opens its own WebSocket to ws://127.0.0.1:8088
   ├─ caches the latest tyres frame
   ├─ subscribes to overlay edit-mode + config + units changes
   ├─ on each tyres frame, repaints 4 tyre cells × 3 zones
   └─ uses tyres-core.colorForTemp() to pick the cell background per zone

scripts/desktop/tyres-core.js (pure helpers, unit-tested)
   colorForTemp(c, optimalMin, optimalMax)
     → returns one of 'cold'|'warming'|'optimal'|'warm'|'hot' (5 bands)
   formatTemp(celsius, units)  // "85°C" or "185°F"
```

The bridge keeps its existing pattern (interval + cached last frame + broadcast). The widget reuses the same edit-mode / drag-overlay / chrome pattern as every prior widget.

---

## 3. Wire format

New frame, sent every 200 ms (5 Hz) while iRacing is connected. Cached so new clients get it immediately.

```js
{
  kind: 'tyres',
  lf: [innerC, middleC, outerC],
  rf: [innerC, middleC, outerC],
  lr: [innerC, middleC, outerC],
  rr: [innerC, middleC, outerC],
}
```

All values in **Celsius** (the widget converts to °F when the user has imperial selected).

### Inner/middle/outer mapping (bridge-side)

iRacing's L_FTEMP_CL / CM / CR are labelled by their position on the car's reference frame — `CL` = the side of the contact patch closer to the LEFT side of the car, `CR` = the side closer to the RIGHT side. So:

| Tyre | iRacing CL | iRacing CM | iRacing CR |
|------|-----------|-----------|-----------|
| LF   | outer     | middle    | inner     |
| RF   | inner     | middle    | outer     |
| LR   | outer     | middle    | inner     |
| RR   | inner     | middle    | outer     |

The bridge does this mapping once so the widget can render all four tyres with a consistent `[inner, middle, outer]` shape — no per-tyre flipping at render time.

Order in the array is fixed at `[inner, middle, outer]` for every tyre. The widget then decides whether to render outer-on-left or outer-on-right depending on which corner of the layout the tyre sits in (so the visual matches what the driver sees on track).

---

## 4. `tyres-core.js` exports

```js
export function colorForTemp(c, optimalMin = 80, optimalMax = 100) { ... }
export function formatTemp(celsius, units) { ... }
```

### `colorForTemp(c, optimalMin, optimalMax)`

Returns a string identifier for one of 5 bands. The widget maps these to CSS classes / colors:

```
c < optimalMin - 20                    → 'cold'      (deep blue)
optimalMin - 20 ≤ c < optimalMin       → 'warming'   (cyan)
optimalMin     ≤ c ≤ optimalMax        → 'optimal'   (green)
optimalMax     < c ≤ optimalMax + 10   → 'warm'      (yellow)
c > optimalMax + 10                    → 'hot'       (red)
```

If `c` is null / NaN / not a number → returns `'empty'` (rendered as grey).

**Tested behaviours:**
- `colorForTemp(50, 80, 100)` → `'cold'`
- `colorForTemp(70, 80, 100)` → `'warming'`
- `colorForTemp(90, 80, 100)` → `'optimal'`
- `colorForTemp(105, 80, 100)` → `'warm'`
- `colorForTemp(120, 80, 100)` → `'hot'`
- `colorForTemp(null, 80, 100)` → `'empty'`
- Custom thresholds: `colorForTemp(85, 90, 110)` → `'warming'` (85 is between 70 and 90)
- Threshold boundary: `colorForTemp(80, 80, 100)` → `'optimal'` (inclusive lower bound)
- Threshold boundary: `colorForTemp(100, 80, 100)` → `'optimal'` (inclusive upper bound)

### `formatTemp(celsius, units)`

```
formatTemp(85, 'metric')   → '85°C'
formatTemp(85, 'imperial') → '185°F'   (185 = 85 × 9/5 + 32)
formatTemp(null, 'metric') → '—'
formatTemp(NaN, 'metric')  → '—'
```

Rounds to integer.

---

## 5. Widget visual layout (default 260 × 260)

```
┌──────────────────────────────────┐
│ TYRES                            │
│                                  │
│   ┌──┬──┬──┐      ┌──┬──┬──┐    │
│   │82│88│94│      │95│89│83│    │  ← LF / RF
│   └──┴──┴──┘      └──┴──┴──┘    │
│                                  │
│   ┌──┬──┬──┐      ┌──┬──┬──┐    │
│   │78│85│92│      │93│86│79│    │  ← LR / RR
│   └──┴──┴──┘      └──┴──┴──┘    │
└──────────────────────────────────┘
```

- Each tyre is a 3-cell strip. Cells are color-filled per `colorForTemp` band; text on top is the temp number (white over saturated backgrounds, black over yellow/green).
- **Outer / middle / inner** ordering matches the car's geometry:
  - **LF**: rendered as `[outer | middle | inner]` (outer on the LEFT)
  - **RF**: rendered as `[inner | middle | outer]` (outer on the RIGHT)
  - **LR**: `[outer | middle | inner]`
  - **RR**: `[inner | middle | outer]`
  - The widget knows this from which cell of the grid the tyre is in — no extra data needed.
- "TYRES" label top-left (10 px, letter-spaced, muted) — same style as other widgets.
- Empty cells (when no frame received yet) render in muted grey.

**Cell color palette (defaults, used as CSS classes `.t-cold`, `.t-warming`, `.t-optimal`, `.t-warm`, `.t-hot`, `.t-empty`):**

| Band      | Background       | Text       |
|-----------|------------------|------------|
| cold      | `#1f5fbf`        | `#fff`     |
| warming   | `#3bb1c4`        | `#0e0e14`  |
| optimal   | `#57c25b`        | `#0e0e14`  |
| warm      | `#e0c041`        | `#0e0e14`  |
| hot       | `#d6534b`        | `#fff`     |
| empty     | `rgba(255,255,255,0.08)` | `rgba(255,255,255,0.45)` |

These are fixed visual choices — the user can't recolor individual bands. What they CAN configure is the temperature ranges that map onto them (`optimalMin` / `optimalMax` sliders).

**Status states:**
- `bridge-offline`: small grey pill bottom-left.
- `waiting`: amber "Waiting for iRacing" pill.
- `empty`: hidden (cells just show as grey dashes until a frame arrives).

---

## 6. `index.html` change

Append to `OVERLAYS_AVAILABLE`:

```js
{ name: 'tyres', title: 'Tyres', subtitle: 'Live tread temperatures for all 4 tyres (inner / middle / outer).',
  config: [
    { type:'opacity' },
    { type:'color',  key:'bg',         label:'Background' },
    { type:'color',  key:'hl',         label:'Highlight color' },
    { type:'number', key:'optimalMin', label:'Optimal min (°C)', min:40, max:140, def:80 },
    { type:'number', key:'optimalMax', label:'Optimal max (°C)', min:40, max:140, def:100 }
  ]
}
```

Both number controls reuse the `'number'` slider type already shipped for Standings — no new control-type code needed.

The widget reads `cfg.optimalMin` and `cfg.optimalMax` on every `overlay:config` push, falling back to `80` / `100` when not set.

---

## 7. Bridge changes (`scripts/live/bridge.js`)

Three additions:

1. New module-scope `let lastTyres = null;` and `let tyresInterval = null;`.
2. `pushTyres()` function reading the 12 `*TEMP_C*` channels, normalising to per-tyre `[inner, middle, outer]`, packaging into the frame, broadcasting + caching.
3. Start / stop on iRacing connect / disconnect (same pattern as `pushWeather` / `pushFuel`).
4. Send `lastTyres` to newly-connected WS clients (same pattern as the other cached frames).

Reads from the SDK use `ir.get(VARS.L_FTEMP_CL)[0]` etc. Values come back in **Celsius** already from iRacing; the bridge passes them through without conversion. Non-finite reads → `null` in the frame; the widget renders those as 'empty'.

---

## 8. `scripts/desktop/overlay-state.js` change

Add to `DEFAULTS`:
```js
tyres: { x: null, y: null, w: 260, h: 260 },
```

One test asserting the entry exists.

---

## 9. Failure / edge handling

- **Player not on track yet** (no IR session loaded) → `ir.get()` returns 0 or stale values. Frame still sent with whatever's there; widget renders cold cells.
- **iRacing not connected** → bridge doesn't tick; widget shows "Bridge offline" / "Waiting for iRacing" via the standard status frame path.
- **Tyre temp channel reads non-number** → that cell is `null` in the wire frame → widget renders the 'empty' (grey) band.
- **Window resize past sane bounds** → cells flex within the container; minimum sensible size is roughly 200 × 200.
- **User picks `optimalMin > optimalMax`** by accident → the color bands cross over (warming above optimal), but no crash. Acceptable; the sliders let them fix it.

---

## 10. What stays the same

- Inputs / Wind / Relative / Standings / Fuel widgets — **unchanged**.
- All other bridge frames — unchanged. Tyres is a pure addition to the wire.
- Primus Live page gains one new row; existing toggles, configs, sliders untouched.

---

## 11. What's NOT in this sub-project

- **Tyre pressure** (live PSI) — iRacing doesn't expose live pressure via the SDK (only the setup-time cold pressure). Defer indefinitely.
- **Brake disc temps** — not in the SDK either. Same status.
- **Tyre wear** — channels exist but not in the immediate scope; revisit if asked.
- **Carcass temps** — they're available but update slowly and overlap conceptually with tread temps; skip.
- **Per-compound calibration** (different optimal ranges per tyre type) — the user picks one range that fits their car. A future cycle could add a per-car saved preset.
- **Custom band colors** — fixed palette; the user can recolor the overall background / highlight only.

---

## 12. Testing

- `scripts/desktop/tyres-core.test.js` — 10 tests covering `colorForTemp` bands + boundaries + nullable input, and `formatTemp` for C/F + dashes.
- `scripts/desktop/overlay-state.test.js` — 1 new test asserting `DEFAULTS.tyres` exists.
- Manual smoke: enable in Primus Live, drive, watch a tyre go from blue (out lap) → green (mid-stint) → yellow (heavy stint) → cool back down post-stop.

`npm test` goes from 137 → ~148.

---

## 13. Build order (for the plan)

1. `scripts/desktop/tyres-core.js` + tests (pure helpers).
2. `scripts/desktop/overlay-state.js` — add `tyres` default + 1 test.
3. `scripts/live/bridge.js` — add `pushTyres()` + 200 ms interval + cleanup + cache-send.
4. `widgets/tyres.html` — overlay UI + WS client + inline core + units subscription.
5. `index.html` — append Tyres to `OVERLAYS_AVAILABLE` (no new control types needed).
6. Manual smoke + commit per task.

---

## 14. Open questions deferred to future cycles

- Per-car saved presets for `optimalMin`/`optimalMax` (e.g., "GT3 setup", "LMP2 setup").
- Live pressure if iRacing ever exposes it.
- "Long-term temp" trace alongside the live temp (small sparkline showing recent history).
