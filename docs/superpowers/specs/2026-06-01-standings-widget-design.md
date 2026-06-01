# Standings Widget — Design Spec

**Date:** 2026-06-01
**Project:** Primus Systems — desktop pivot
**Feature:** A compact session leaderboard overlay showing the overall top 3, the 3 cars immediately ahead of the player on the leaderboard, the player, and the 3 cars immediately behind. Shares the existing overlay infrastructure (frameless, transparent, customizable opacity/colors) and the bridge's already-running `roster` + `relative` plumbing.

This is **sub-project #4.8** in the Primus desktop pivot, the last "watch what's around me" widget before Fuel (#4.9) and the distribution pipeline (#5).

---

## 1. Goal

The Relative widget answers "who's right around me on track *right now*." Standings answers "who's actually in front for the win, and where am I against my immediate competition?" Together they make the lap-by-lap race-craft picture complete.

While racing, the user can glance and instantly see:
- The current top 3
- Their three direct competitors ahead and behind on the overall leaderboard
- Each competitor's last lap time (am I closing or losing?)
- Each competitor's gap to the leader (raw P-to-P-1 interval)

---

## 2. Architecture (decided)

```
iRacing telemetry ──→ scripts/live/bridge.js
                      ├─ already sends roster + relative every 100 ms
                      └─ relative frame's per-car records gain two fields:
                          f2Time  — gap to leader, seconds (CarIdxF2Time)
                          lastLap — last lap time, seconds (CarIdxLastLapTime)
                      → no new frame type

widgets/standings.html
   opens its own WebSocket to ws://127.0.0.1:8088 (same as every other widget)
   ├─ caches the latest roster + the latest relative
   ├─ on every relative frame:
   │    standingsCore.pickStandingsRows(cars, myCarIdx)  → 0..10 row objects
   │    join by carIdx with roster to get name / number / iRating / licColor / mfr
   │    render the table
   └─ subscribes to overlay edit-mode + overlay config (opacity / bg / hl)

scripts/desktop/standings-core.js (pure helpers, unit-tested)
   pickStandingsRows(cars, myCarIdx, leaderCount = 3, neighborCount = 3)
     → returns sorted array of { idx, pos, where: 'leader' | 'self' | 'context',
                                  gapToLeader, separator: boolean }
```

**Why two existing frames + new per-car fields, not a new "standings" frame:**
The widget needs exactly the same per-car shape `relative` already ships (pos, lap, inPit, estTime) plus two more fields per car. Splitting it off would force the widget to merge two arrays each tick. Extending the existing frame is cheaper and the bandwidth impact is one float + one float × ~60 cars = ~1 KB per 100 ms = ~10 KB/s. Negligible on localhost.

**Why pure helpers in `standings-core.js`:** the row-selection / deduplication math (overlapping ranges between "top 3" and "3 ahead" plus marking separator points) has subtle off-by-one bugs waiting to happen. Pulling it into a small module with explicit tests is cheap insurance — same pattern as `relative-core.js`.

---

## 3. Wire-format changes

**Existing `relative` frame** (already shipping every 100 ms) — per-car records add two fields:

```js
{
  kind: 'relative',
  cars: [
    {
      idx, pos, lap, lapDistPct, inPit, estTime,
      f2Time,   // NEW: gap to leader, seconds (0 for leader)
      lastLap,  // NEW: last completed lap time, seconds (0 if no lap yet)
    },
    …
  ],
}
```

Provenance: `CarIdxF2Time[idx] → f2Time`, `CarIdxLastLapTime[idx] → lastLap`. Both are standard iRacing telemetry variables.

The `roster` frame is **unchanged** — Standings reuses the same driver records the Relative widget consumes.

---

## 4. Row-selection algorithm

Implemented in `standings-core.js`. Algorithm:

```
inputs: cars[], myCarIdx, leaderCount=3, neighborCount=3
```

1. Filter `cars` to entries with `pos > 0` (cars actually classified). Skip empty grid slots.
2. Sort by `pos` ascending.
3. Find `me = cars.find(c => c.idx === myCarIdx)`. If not found, just return the top `leaderCount` rows tagged as `leader` and no `self`/`context` rows.
4. Build the set of cars to include (selected from the position-sorted list):
   - The first `leaderCount` cars from the sorted list (the leaders, regardless of literal `pos` values — defends against gaps if iRacing ever produces a non-contiguous numbering).
   - The `neighborCount` cars whose `pos` is immediately less than `me.pos`.
   - The car at `me.pos` (the player).
   - The `neighborCount` cars whose `pos` is immediately greater than `me.pos`.
5. Take the union by `idx` (dedupe — overlaps between the leader chunk and the "ahead of me" chunk disappear naturally).
6. Sort the surviving cars by `pos` ascending and walk through them, tagging each row:
   - `where = 'self'` if `idx === myCarIdx`
   - `where = 'leader'` if `pos <= leaderCount`
   - `where = 'context'` otherwise
7. Walk the sorted list and set `separator = true` on any row whose `pos` is not consecutive with the previous row's `pos` (i.e. there's a numerical gap). This drives the visual "…" divider.
8. Add `gapToLeader = c.f2Time` and `lastLap = c.lastLap` directly from the car records for convenience.

**Edge cases:**
- Player is P1: leader range and self range overlap on P1; `where = 'self'` wins. Three behind become the next three.
- Player is P2 or P3: similar overlap; `where` priority is `self > leader > context`.
- Player is the lap-down P15 in a 15-car race: there are no "3 behind" rows; the table renders 7 rows (top 3 + P12..P15).
- Fewer than `leaderCount` cars on the grid: returns whatever exists.

The function returns an array of `{ idx, pos, where, gapToLeader, lastLap, separator }`. The widget joins by `idx` to add `name`, `number`, `mfr`, `iRating`, `licColor`, `classColor`, `inPit` from the cached `roster` and `relative.cars`.

---

## 5. Widget visual layout (default 500 × 290)

```
TRACK 26°C    SIM 14:32    LIVE 19:45
─────────────────────────────────────────────────────────────
│ P│#  │MFR│ NAME            │ IR  │ LAST     │ GAP    │
│ 1│#42│MER│ J. Smith         │ 4.4k│ 1:31.456 │   —    │
│ 2│#7 │POR│ K. Driver        │ 3.2k│ 1:31.780 │ +0.324 │
│ 3│#15│FER│ L. Pilot         │ 5.1k│ 1:32.020 │ +0.564 │
│ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ ⋯ │
│ 4│#23│BMW│ M. Racer         │ 2.1k│ 1:32.310 │ +0.854 │
│ 5│#9 │FER│ N. Smith         │ 1.8k│ 1:32.500 │ +1.044 │
│ 6│#18│LIG│ YOU         ★    │ 2.5k│ 1:32.711 │ +1.255 │
│ 7│#33│POR│ O. Pilot         │ 1.9k│ 1:32.900 │ +1.444 │
│ 8│#41│BMW│ P. Driver  PIT   │ 1.5k│ 1:33.100 │ +1.644 │
│ 9│#5 │MER│ Q. Racer         │ 2.8k│ 1:33.250 │ +1.794 │
─────────────────────────────────────────────────────────────
```

**Styling:**
- Background, opacity, highlight color: same CSS-variable plumbing the other widgets use (`--bg-r/g/b`, `--bg-opacity`, `--hl`). Driven by `overlay:config` IPC.
- Top bar identical to Relative (track / sim / live).
- 4 px class-color stripe on each row's left edge (`classColor` from roster).
- License-colored iRating pill (`licColor` from roster), text auto-flipped between black and white for contrast.
- 3-letter manufacturer text label (`mfr` from roster).
- Driver name "F. Last" format (first initial + last name), 14-char ellipsis.
- Last lap time formatted `M:SS.mmm`; `—` if `lastLap === 0`.
- Gap to leader formatted `+S.sss`; `—` for the leader (gap 0); negative shouldn't happen but is rendered as-is just in case.
- Self row: subtle purple wash (`color-mix(in srgb, var(--hl) 22%, transparent)`), name bolded, "YOU" or first initial + last with a small ★ glyph in the name cell.
- PIT tag: small orange pill inline after the name, same style as Relative.
- Separator row: a thin centered "⋯" row (height 18 px) rendered between non-consecutive position rows.

**Status states:**
- `bridge-offline`: small grey pill bottom-left.
- `waiting`: amber "Waiting for iRacing" pill.
- `empty`: grey "Waiting for grid…" pill (no relative frame yet, or `pickStandingsRows` returned `[]`).

---

## 6. `standings-core.js` exports

```js
export function pickStandingsRows(cars, myCarIdx, leaderCount = 3, neighborCount = 3) { ... }
```

Returns `[{ idx, pos, where, gapToLeader, lastLap, separator }, …]` sorted by `pos` ascending. Empty array if `cars` is empty or no positive-position entries exist.

**Tested behaviours:**
- Returns top 3 only when `myCarIdx` not in cars.
- Mid-pack (e.g., P10 in 20 cars): produces 10 unique rows (`P1, P2, P3, P7, P8, P9, P10, P11, P12, P13`), with `separator: true` set on the P7 row (the jump from P3 → P7).
- P1: returns `P1 (self) + P2..P4 (context)` with no separator (the leader range collapses into self).
- P2: returns `P1 (context) + P2 (self) + P3..P5 (context)` — fully contiguous.
- Last place (e.g., P12 in 12): returns `P1..P3 (leader) + P9..P12 (P9..P11 context, P12 self)` with a separator.
- Multi-class grid: all positions sorted as one list (no per-class filtering — the widget just renders class color stripes).
- Cars with `pos: 0` (not classified, e.g. AI off track) are excluded.

---

## 7. `widgets/standings.html`

Self-contained HTML, structurally similar to `widgets/relative.html`:

- Top bar (Track / Sim / Live) — same code path as Relative.
- WS client to `ws://127.0.0.1:8088` with 2-second reconnect.
- Two state caches: `latestRoster`, `latestRelative`. Optional `latestWeather` for the top bar.
- Inline copy of `pickStandingsRows` from `standings-core.js` (single-file widget pattern).
- On every `relative` frame, recompute rows + re-render.
- Subscribes to `window.primusOverlay.onEditMode` (chrome) and `onConfig` (opacity / bg / hl).
- Close (×) and lock (🔒) corner buttons.

---

## 8. `scripts/desktop/overlay-state.js` change

Add to `DEFAULTS`:

```js
standings: { x: null, y: null, w: 500, h: 290 },
```

One test asserting the entry exists.

---

## 9. `index.html` change

Append to `OVERLAYS_AVAILABLE`:

```js
{ name: 'standings', title: 'Standings',
  subtitle: 'Top 3 + the three drivers ahead and behind you on the leaderboard.',
  config: [
    { type:'opacity' },
    { type:'color', key:'bg', label:'Background' },
    { type:'color', key:'hl', label:'Highlight color' }
  ]
}
```

The Primus Live page picks up the new row automatically.

---

## 10. Failure / edge handling

- **`f2Time` missing** (older bridge): `lastLap`/`f2Time` default to `0` in the bridge; widget renders `—`.
- **Practice with no laps yet**: `lastLap` is `0`, gap-to-leader is `0`. Row still renders; both cells show `—`.
- **`myCarIdx` not in cars** (very early in session / AI quirk): widget shows top 3 only, no self/context rows.
- **Fewer than 10 cars on grid**: returns whatever exists.
- **Disconnect mid-session**: same handling as the other widgets — status pill switches to "bridge offline".

---

## 11. What stays the same

- `roster` frame — **unchanged**.
- Inputs / Wind / Relative widgets — **unchanged**.
- `relative` frame gains two fields per car but the existing fields are byte-identical, so other widgets are unaffected.
- Primus Live page just gets one new row in the overlay list; existing toggles still work.

---

## 12. What's NOT in this sub-project

- **Class filter** (always shows mixed classes with color stripes).
- **Fastest-lap-of-session highlight**, **sector-by-sector deltas**, **pit count** column.
- **Auto-scrolling** through a larger range — the slice is fixed.
- **Configurable row counts** (locked at 3 leaders + 3 ahead + self + 3 behind).
- **Fuel widget** — its own follow-up cycle (#4.9).

---

## 13. Testing

- `scripts/desktop/standings-core.test.js` — unit tests for `pickStandingsRows` covering the 7 behaviours listed in §6. ~8 tests.
- `scripts/desktop/overlay-state.test.js` — one new test asserting `DEFAULTS.standings` exists.
- No Electron-specific tests. Bridge + widget integration is verified manually:
  1. Open Primus, enable the Standings overlay, drive a session.
  2. Confirm 10 rows render with correct positions, your row highlighted with ★.
  3. Drive around the grid; rows reshuffle as positions change.
  4. Quit iRacing → overlay disappears via the existing auto-close.

`npm test` goes from 103 → ~112.

---

## 14. Build order (for the plan)

1. `scripts/desktop/standings-core.js` + tests (pure helpers).
2. `scripts/desktop/overlay-state.js` — add `standings` default + 1 test.
3. `scripts/live/bridge.js` — extend the relative frame's per-car records with `f2Time` and `lastLap` (two new `CarIdx*` reads).
4. `widgets/standings.html` — overlay UI + WS client + inline core.
5. `index.html` — append Standings to `OVERLAYS_AVAILABLE`.
6. Manual smoke: enable in Primus Live, drive a session, confirm rows update.
7. Commits per task in build order.

---

## 15. Open questions deferred to future cycles

- A "watch any driver" mode (lock the context window to follow another driver's neighborhood)?
- Sector deltas to neighbours?
- A compact two-column variant for shorter screens?
