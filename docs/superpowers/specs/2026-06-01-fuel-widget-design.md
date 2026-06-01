# Fuel Widget — Design Spec

**Date:** 2026-06-01
**Project:** Primus Systems — desktop pivot
**Feature:** A small frameless overlay that shows current fuel, average per-lap consumption (this stint), laps remaining at current pace, and the amount to refuel to finish the race. Includes a manual "target" number the driver can type in as a memory aid (no math, just stored + displayed).

This is **sub-project #4.9**, shipping immediately after Standings (#4.8). It is the last "data widget" before distribution (#5).

---

## 1. Goal

While driving, the user glances at one small panel and instantly answers:
- **Will I make it?** (laps remaining at current consumption)
- **How much do I need to top up?** (refuel-to-finish calc)
- **What was my plan?** (the target number they wrote down before the session)

Designed to be glanceable in ~0.3 seconds. Updates live; the per-lap average converges as the stint progresses.

---

## 2. Architecture (decided)

```
iRacing telemetry ──→ scripts/live/bridge.js
                      ├─ new pushFuel() runs every 500 ms while iRacing is on track
                      ├─ keeps a per-stint accumulator: lapDeltas[] + lastFuelAtLap
                      ├─ on every player lap-tick, records (lastFuelAtLap - currentFuel)
                      │    and resets accumulator when the delta is negative
                      │    (refuel detected during the lap)
                      └─ broadcasts { kind:'fuel', current, avgPerLap, lapsThisStint,
                                       sessionType, lapsRemainInSession, lapsLeftAtPace,
                                       refuelToFinish }

widgets/fuel.html
   opens WS to ws://127.0.0.1:8088 (same pattern as every other widget)
   ├─ caches the latest fuel frame
   ├─ on each frame, renders the five values + the user's manual target
   ├─ subscribes to overlay:editMode + overlay:config (opacity / bg / hl / target)
   └─ target value is persisted as part of the overlay config (any color/bool/number
       passes the existing settingsFor validator once we extend it for numbers)

scripts/desktop/fuel-core.js (pure helpers, unit-tested)
   pushLapDelta(state, prevFuel, currFuel)
     → returns { lapDeltas, lastFuel } — adds delta, resets on refuel
   averagePerLap(lapDeltas) → number or null
   lapsLeftAtPace(currentFuel, avgPerLap) → number or null
   refuelToFinish(currentFuel, avgPerLap, lapsRemainInSession, safetyLitres=0)
     → number or null
   formatFuel(litres, units)  // "39.5 L" or "10.4 gal"
```

The bridge does the accumulation (it has the high-frequency iRacing access); the widget just renders. Pure helpers are tested with `node:test` so the math is verified independent of Electron + iRacing.

---

## 3. Wire format

**New frame** — sent every 500 ms while iRacing is connected, cached for new clients:

```js
{
  kind: 'fuel',
  current:            39.5,        // litres, from FuelLevel
  avgPerLap:          2.4,         // litres, average over this stint
  lapsThisStint:      8,           // count of measured laps in the running average
  sessionType:        'race',      // 'race' | 'qualify' | 'practice' | null
  lapsRemainInSession: 16,         // null for practice / when unknown
  lapsLeftAtPace:     16.5,        // current / avgPerLap (null if no avg yet)
  refuelToFinish:     2.1,         // litres needed; 0 if already enough; null if unknown
}
```

Field provenance:
- `current` from `FUEL_LEVEL`.
- `avgPerLap`, `lapsThisStint` derived in the bridge from the player's `LAP_COMPLETED` channel + `FUEL_LEVEL` deltas. Reset whenever the lap-delta is negative (refuel detected).
- `sessionType`: from session info — practice / qualify / race based on the current session's `SessionType`.
- `lapsRemainInSession`: for a race, prefer `SESSION_LAPS_REMAIN_EX` (lap-based) when it's a positive integer; else fall back to `SESSION_TIME_REMAIN / avgLapTime` (timed). For practice / qualify, `null`.
- `lapsLeftAtPace`: `current / avgPerLap`, or `null` if no avg yet.
- `refuelToFinish`: `max(0, lapsRemainInSession * avgPerLap - current)`; `null` if any input is unknown.

---

## 4. Per-stint average algorithm (in the bridge)

State kept in bridge memory:
```js
const fuelState = {
  lapDeltas: [],      // per-lap fuel deltas in litres (positive = burned)
  lastFuelAtLap: null,
  lastLapNum: null,
};
```

Every telemetry tick (60 Hz), after refreshing shared memory:
```
currLap  = ir.get(LAP_COMPLETED)[0]
currFuel = ir.get(FUEL_LEVEL)[0]

if currLap !== lastLapNum:                     # lap just ticked over
    if lastFuelAtLap != null:
        delta = lastFuelAtLap - currFuel
        if delta > 0 and delta < someSane:     # burned (not refueled)
            lapDeltas.push(delta)
        else:                                  # refuel or garbage
            lapDeltas = []                     # reset the stint
    lastFuelAtLap = currFuel
    lastLapNum    = currLap
```

`avgPerLap = sum(lapDeltas) / lapDeltas.length` if non-empty, else `null`.

`lapDeltas` is **NOT capped** — the user picked "average all completed laps this stint" over "median of last 3", so the running mean reflects the whole stint and stabilises as more data arrives.

`someSane = 50` litres caps obviously-bad data (memory-glitch frame). Real cars burn at most ~5 L/lap.

Stint resets:
- On bridge reconnect to iRacing.
- On player pit-stop refuel (detected by `delta < 0` — fuel went up).
- When the player crosses from `onTrack=false` → `true` after a stop.

---

## 5. Widget visual layout (default 260 × 220)

Compact rectangle. Two rows of 2 cells + the target row at the bottom:

```
┌──────────────────────────────────────┐
│ FUEL                                 │
│                                      │
│   39.5  L          2.4  L/lap        │
│  current          per lap            │
│                                      │
│   16.5             2.1  L            │
│  laps left       refuel to end       │
│                                      │
│ ─────── target ─────────             │
│   45.0  L  [editable]                │
└──────────────────────────────────────┘
```

- Large numerals (Barlow Condensed 22 px), tiny labels (10 px upper-case Barlow) under each.
- Numbers in litres or US gallons depending on the global units pref (already piped through `window.primusOverlay.getUnits / onUnitsChange`). `1 L = 0.264172 gal`.
- "laps left" shows the integer part plus `.5` rounding (`16.5`) — readable at a glance.
- "refuel to end" shows `0.0` if you already have enough, the calc value otherwise, or `—` if unknown (practice).
- Target row: an inline editable number input with a small label "target". Saving the value persists it through `setOverlayConfig`. The value is purely informational — no calc.
- Status pill (bottom-left): "Bridge offline" / "Waiting for iRacing" / hidden when live.

**Customizable settings** (via Primus Live page panel):
- Opacity
- Background color
- Highlight color (used for the target border + "out of fuel" pulse when `lapsLeftAtPace < 1`)
- The target value itself (so it persists across launches)

---

## 6. `fuel-core.js` exports

```js
export function pushLapDelta(state, prevFuel, currFuel) { ... }
export function averagePerLap(lapDeltas) { ... }
export function lapsLeftAtPace(currentFuel, avgPerLap) { ... }
export function refuelToFinish(currentFuel, avgPerLap, lapsRemainInSession) { ... }
export function formatFuel(litres, units) { ... }
```

**Tested behaviours:**
- `pushLapDelta({lapDeltas:[2.4]}, 30, 27.6)` → `lapDeltas` becomes `[2.4, 2.4]`.
- `pushLapDelta({lapDeltas:[2.4]}, 30, 50)` (refuel) → `lapDeltas` resets to `[]`.
- `pushLapDelta({lapDeltas:[]}, 30, -5)` (garbage) → `lapDeltas` stays `[]`.
- `averagePerLap([2.4, 2.5, 2.3])` → `2.4` (within 0.01).
- `averagePerLap([])` → `null`.
- `lapsLeftAtPace(48, 2.4)` → `20`.
- `lapsLeftAtPace(48, 0)` → `null`.
- `refuelToFinish(20, 2.4, 16)` → `~18.4`.
- `refuelToFinish(48, 2.4, 16)` → `0` (already enough).
- `refuelToFinish(48, null, 16)` → `null`.
- `formatFuel(39.5, 'metric')` → `'39.5 L'`.
- `formatFuel(39.5, 'imperial')` → `'10.4 gal'` (within rounding).

---

## 7. `widgets/fuel.html`

Self-contained HTML following the same pattern as other widgets:

- WS client → `ws://127.0.0.1:8088`, 2 s reconnect.
- Inline copy of `formatFuel` from `fuel-core.js`.
- Listens for `{kind:'fuel'}` frames; ignores other kinds.
- Renders the 4 numbers + target. The target value comes from `cfg.target` (a `'number'`-type config field). On user edit, debounce 300 ms and call `window.primus.setOverlayConfig('fuel', { target: <number> })` via... wait — the overlay can't reach `window.primus` (it's on a different preload). The target field has to be edited in the **Primus Live page panel**, not in the overlay. The overlay shows the saved value read-only.
- Same chrome (drag overlay + corner lock + close).

---

## 8. `scripts/desktop/overlay-state.js` change

Add to `DEFAULTS`:
```js
fuel: { x: null, y: null, w: 260, h: 220 },
```

Plus extend the `acceptValue` validator to accept any **finite number** (not just opacity) so `target` can persist:

```js
function acceptValue(key, value) {
  if (key === 'opacity') return typeof value === 'number' && value >= 0 && value <= 1;
  if (typeof value === 'string') return /^#[0-9a-fA-F]{6}$/.test(value);
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number' && Number.isFinite(value)) return true;  // NEW
  return false;
}
```

One test added for each new path.

---

## 9. `index.html` change

Append to `OVERLAYS_AVAILABLE`:
```js
{ name: 'fuel', title: 'Fuel', subtitle: 'Current fuel, per-lap avg, laps left, refuel-to-finish, plus a manual target.',
  config: [
    { type:'opacity' },
    { type:'color',  key:'bg',     label:'Background' },
    { type:'color',  key:'hl',     label:'Highlight color' },
    { type:'number', key:'target', label:'Fuel target (L)', min:0, max:200, def:0 }
  ]
}
```

The existing `'number'`-type renderer from Standings (#4.8) is reused as-is. The target stored as a plain litre value regardless of metric/imperial — the widget converts for display.

---

## 10. Failure / edge handling

- **Session info not loaded yet** (just connected, no roster): `sessionType=null`, `lapsRemainInSession=null` → widget shows `—` for laps-left and refuel.
- **Practice session**: `lapsRemainInSession` always `null`. The two "race" cells render `—`. Current + per-lap still update normally.
- **First lap of a stint** (no completed laps): `avgPerLap=null`, dependent fields all `—`.
- **Refuel detected mid-session**: the bridge resets `lapDeltas`; widget will show `—` for one lap, then re-converge.
- **Fuel < 1 lap**: optionally flash the "laps left" cell red (using the configured highlight color). Defer the flash to a future polish if it adds rendering cost.
- **iRacing not running**: same auto-close behaviour as every other widget (#4.5 / main process listens to bridge state).
- **Session changes** (practice → qualify → race): bridge resets the accumulator on the first lap-tick where `LAP_COMPLETED` reads `0` again.

---

## 11. What stays the same

- Inputs / Wind / Relative / Standings widgets — unchanged.
- The `roster` and `relative` frames — unchanged.
- The Primus Live page just gets one new row in the overlay list; the existing config-renderer types (opacity/color/toggle/number from #4.8) handle everything Fuel needs.

---

## 12. What's NOT in this sub-project

- **Pit stop advisor** ("come in next lap to avoid running dry"). The user reads the numbers themselves.
- **Fuel-saving guidance** ("you need to lift here to make it"). Out of scope; needs lap-distance tracking + smart targets.
- **Per-stint history** (chart of avg over time). Defer.
- **Multiple custom targets** (e.g., a "splash and dash" and a "full stint" target). One target value.
- **Automatic conversion of the target between L and gal**: stored in litres, displayed converted. Edits to the field in the Live page are always in litres (matches the SDK's native units).
- **Refuel actually requested from iRacing** (`DP_FUEL_FILL`). Read-only widget; the user still sets the pit menu manually.

---

## 13. Testing

- `scripts/desktop/fuel-core.test.js` — 11 unit tests covering the behaviours in §6.
- `scripts/desktop/overlay-state.test.js` — 2 new tests: `DEFAULTS.fuel` exists; validator accepts a finite-number value.
- Bridge + widget integration verified manually:
  1. Open Primus, enable the Fuel overlay, drive a few laps in iRacing.
  2. Confirm avg per lap stabilises; laps-left number tracks fuel burn.
  3. Pit and add fuel → stint accumulator resets; avg goes `—` for one lap.
  4. Set a target in the Live page panel → overlay shows the value persistently.
  5. Quit iRacing → overlay disappears.

`npm test` goes from ~121 (after #4.8) → ~134.

---

## 14. Build order (for the plan)

1. `scripts/desktop/fuel-core.js` + tests (pure helpers).
2. `scripts/desktop/overlay-state.js` — add `fuel` default + accept finite-number values, plus the 2 tests.
3. `scripts/live/bridge.js` — add `pushFuel` + 500 ms interval; track stint state in module-scope vars.
4. `widgets/fuel.html` — overlay UI.
5. `index.html` — append Fuel to `OVERLAYS_AVAILABLE` with its config schema.
6. Manual smoke: enable, drive, verify avg + laps-left + refuel-to-end update; check target persistence.
7. Commits per task in build order.

---

## 15. Open questions deferred to future cycles

- Sliding-window options for the average (last N laps) — could become a third config control once the user has driven a stint and felt the lag.
- Pit-window optimiser (given fuel + laps left + safety buffer + tyre wear, recommend next stop).
- Multi-target memory ("Race A target: 45L, Race B target: 38L").
- Auto-detect fuel-save mode (when the user lifts intentionally, weight the average toward recent laps).
