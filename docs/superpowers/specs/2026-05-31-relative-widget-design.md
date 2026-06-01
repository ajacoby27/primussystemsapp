# Relative Widget — Design Spec

**Date:** 2026-05-31
**Project:** Primus Systems — desktop pivot
**Feature:** A small frameless overlay window listing the 5 drivers ahead and 5 drivers behind on track (plus your own row in the middle) with their position, car number, name, gap to you in seconds, iRating, and a PIT tag for cars in the pits. All car classes shown together, color-coded by class. Updates every 500 ms while iRacing is connected. Auto-opens via the existing "enabled + iRacing detected" flow established in sub-projects #4 / #4.5.

This is **sub-project #4.7** of the Primus desktop pivot. It is the second iRacing-channel-expansion widget after Wind (#4.6) and uses the same overlay infrastructure (#4).

---

## 1. Goal

While driving in iRacing, glance at the Relative overlay and instantly see who's closing on you, who's pulling away, and which of them are slow GT3s in your way vs your own LMP2 class. The widget answers "who's around me right now?" without taking your eyes off the road for more than ~0.3 s. iRating gives you a quick read on whether the car closing in is likely to make a clean move or a stupid one.

---

## 2. Architecture (decided)

```
iRacing telemetry ─→ scripts/live/bridge.js
                       ├─ on iRacing connect:
                       │    parse session YAML once
                       │    → build roster { myCarIdx, estLapTime,
                       │                     drivers[{idx,name,number,iRating,classId,classColor}] }
                       │    → broadcast { kind:'roster', ... } (cached)
                       ├─ every 500 ms while iRacing connected:
                       │    read CarIdxLapDistPct, CarIdxLap, CarIdxOnPitRoad,
                       │         CarIdxPosition, CarIdxEstTime
                       │    → broadcast { kind:'relative', cars[...] } (cached)
                       ├─ on iRacing disconnect: clear cached roster + relative
                       └─ on reconnect: re-parse YAML, re-emit roster

widgets/relative.html
   opens WS to ws://127.0.0.1:8088 (same as Inputs + Wind)
   ├─ caches the latest roster + relative
   ├─ on every relative frame:
   │    call relativeCore.computeRelativeRows()
   │    render the 11-row table
   └─ subscribes to overlay edit-mode (gaps stay in seconds regardless of units)

scripts/desktop/relative-core.js  (pure helpers, unit-tested)
   normalizeGap(gap, lapTime)
   computeRelativeRows(cars, myCarIdx, lapTime, before=5, after=5)
```

**Why two wire frames (roster + relative) instead of one combined frame:** driver names + iRatings + class colors change rarely (roster level — only when someone joins / leaves the session). Per-tick state changes constantly. Splitting saves ~3× bandwidth at the 500 ms tick rate without complicating the widget — it just remembers the roster and joins by `idx`.

**Why 500 ms tick (not 100 ms):** the displayed gaps round to 0.1 s; at 100 ms the user can't perceive the difference, the CPU cost is real, and most updates are redundant. 500 ms feels "live" while staying cheap.

**Why pure helpers in `relative-core.js`:** the gap-wrap math and the 5-above-5-below sorting are the most error-prone parts of the feature (off-by-one bugs, sign confusion, edge cases when fewer than 5 cars exist). Putting them in a small testable module is cheap insurance.

---

## 3. Wire formats

Added to the existing bridge messages (`status` / telemetry / `weather`):

**Roster frame** — sent on iRacing connect and on YAML changes, cached so new clients get it immediately:

```js
{
  kind: 'roster',
  myCarIdx: 5,
  estLapTime: 87.34,
  drivers: [
    { idx: 0, name: 'Joe Smith', number: '42', iRating: 2600, classId: 84, classColor: '#FFD700' },
    { idx: 1, name: 'K Pilot',   number: '7',  iRating: 1400, classId: 84, classColor: '#FFD700' },
    ...
  ],
}
```

Field provenance from the iRacing session YAML's `DriverInfo > Drivers` block: `CarIdx → idx`, `UserName → name`, `CarNumber → number`, `IRating → iRating`, `CarClassID → classId`, `CarClassColor → classColor` (already a `#RRGGBB` string in iRacing). `DriverInfo > DriverCarIdx → myCarIdx`. `SessionInfo > Sessions[<currentSession>] > IncidentLimit` is ignored. `estLapTime` comes from `EstLapTime` channel; if not yet populated, fall back to `90.0`.

**Relative frame** — sent every 500 ms while iRacing is connected, cached:

```js
{
  kind: 'relative',
  cars: [
    { idx: 0, pos: 1, lap: 14, lapDistPct: 0.523, inPit: false, estTime: 87.3 },
    { idx: 1, pos: 2, lap: 14, lapDistPct: 0.498, inPit: false, estTime: 88.1 },
    ...
  ],
}
```

Field provenance: `CarIdxPosition[idx] → pos`, `CarIdxLap[idx] → lap`, `CarIdxLapDistPct[idx] → lapDistPct`, `CarIdxOnPitRoad[idx] → inPit`, `CarIdxEstTime[idx] → estTime`.

**Validity rules** (applied by the bridge before sending): exclude car entries where `lapDistPct < 0` (entry is empty / car not in session), or where `estTime` is `0` AND `pos === 0` (clear "not on grid"). Keep AI entries.

---

## 4. Gap formula

Implemented in `relative-core.js`. The raw difference `car.estTime − me.estTime` plus modulo-lap normalisation:

```js
let gap = car.estTime - me.estTime;
const half = lapTime / 2;
while (gap >  half) gap -= lapTime;
while (gap < -half) gap += lapTime;
// gap > 0 → car is ahead; gap < 0 → car is behind
```

This wraps so that a car a full lap ahead doesn't show as `+87 s`; it shows whatever its relative on-track position would be. Half-lap is the natural wrap-around point.

Sort all valid cars (incl. yourself) by `gap` ascending; find your index; take 5 above + 5 below + your row.

If fewer than 5 cars exist above (or below), return fewer rows. **Do not pad with empties** — that hides the actual race state.

---

## 5. Widget layout (default 420 × 280)

Compact table. Mock:

```
RELATIVE
─────────────────────────────────────────────────────
│ P│#  │ NAME           │  IR │  GAP │
│ 1│#42│ Joe Smith       │ 2.6k│ +12.3│   ← class stripe in row's class color
│ 2│#7 │ K Driver        │ 1.4k│  +8.1│
│ 3│#15│ L Pilot         │ 3.2k│  +5.2│
│ 4│#23│ M Racer         │ 2.1k│  +2.4│
│ 5│#9 │ N Smith         │ 1.8k│  +0.8│
│ 6│#18│ YOU             │ 2.5k│   ★  │   ← your row, purple background
│ 7│#33│ O Pilot         │ 1.9k│  -1.1│
│ 8│#41│ P Driver   PIT  │ 1.5k│  -3.4│   ← PIT tag
│ 9│#5 │ Q Racer         │ 2.8k│  -5.7│
│10│#11│ R Smith         │ 2.0k│  -9.0│
│11│#88│ S Pilot         │ 3.1k│ -14.6│
─────────────────────────────────────────────────────
```

**Styling:**

- Background `rgba(8, 12, 22, 0.55)` (semi-transparent dark, same as Inputs/Wind).
- Header label "RELATIVE" at the top-left, 9 px, letter-spaced.
- Table: monospaced numbers (`tabular-nums`), sans-serif for name.
- Column widths: P=20 px, #=40 px, NAME=flex (truncated with ellipsis at ~14 chars), IR=42 px, GAP=58 px.
- Each row's left edge has a 3 px stripe in the car's `classColor`. Default grey `#555` if missing.
- **Your row**: subtle purple background `rgba(167, 139, 250, 0.18)`, bold name, gap column shows `★`.
- PIT tag: small inline pill after the name, background `rgba(255, 170, 0, 0.5)`, color `#1a1a1a`, label `PIT`, 8 px font.
- iRating displayed as `2.6k` when ≥ 1000, else `999`. Hide if 0.
- Gap sign: `+` for ahead, `-` for behind, 1 decimal. `0.0` is allowed (rare).

**Edit-mode chrome:** same pattern as Inputs / Wind — drag-overlay covers the whole body in edit mode; corner 🔒 lock and × close buttons; purple border highlight. Reuses the existing `body.edit` styling pattern.

**Status overlays:**
- `body.bridge-offline` → small grey "Bridge offline" pill bottom-left.
- `body.waiting` → amber "Waiting for iRacing" pill bottom-left.
- `body.empty` (default) → "Waiting for grid…" pill bottom-left until first relative frame arrives.

---

## 6. `scripts/desktop/relative-core.js` — pure helpers

```js
export function normalizeGap(gap, lapTime) { … }
export function computeRelativeRows(cars, myCarIdx, lapTime, before = 5, after = 5) { … }
```

**`normalizeGap`** wraps `gap` into `[-lapTime/2, +lapTime/2)` by repeatedly adding or subtracting `lapTime`. Returns `gap` unchanged when `lapTime` ≤ 0.

**`computeRelativeRows`** returns an array of `{ idx, gap, where: 'ahead' | 'behind' | 'self' }` representing the rows to render. Algorithm:
1. Find `me = cars.find(c => c.idx === myCarIdx)`. If not found, return `[]`.
2. For each car (including `me`), compute `gap = normalizeGap(c.estTime - me.estTime, lapTime)`.
3. Build list `enriched = cars.map(c => ({ idx: c.idx, gap, where: c.idx === myCarIdx ? 'self' : gap > 0 ? 'ahead' : 'behind' }))`. (`where` is derived from the wrapped gap — on-track position is what matters, so a car a full lap behind on the same track position has gap=0 anyway.)
4. Sort `enriched` by `gap` ascending.
5. Find your index `j`.
6. Return `enriched.slice(max(0, j-before), min(enriched.length, j+after+1))`.

**Tested behaviours** (in `relative-core.test.js`):
- `normalizeGap` happy path, positive and negative wraps, zero, lapTime ≤ 0 (no-op).
- `computeRelativeRows` returns `[]` when `myCarIdx` is not in `cars`.
- `computeRelativeRows` returns 11 rows when there are ≥ 5 ahead and ≥ 5 behind.
- `computeRelativeRows` returns fewer rows when fewer cars exist above (no padding).
- `computeRelativeRows` correctly marks the user's row as `where: 'self'` with gap 0.
- `computeRelativeRows` honors small grid (3 cars total, 1 ahead 1 behind) and returns 3 rows.
- `computeRelativeRows` sorts strictly by gap (so a car ahead by 2 s comes before a car ahead by 5 s).

---

## 7. `widgets/relative.html`

Self-contained HTML, similar shape to `widgets/wind.html`:

- WS client connecting to `ws://127.0.0.1:8088` with 2-second reconnect.
- Two latest-message caches: `latestRoster` and `latestRelative`.
- On every `relative` frame:
  1. If we don't have a roster yet, render placeholder names (`?`).
  2. Call `computeRelativeRows(cars, roster.myCarIdx, roster.estLapTime)`.
  3. For each row, look up the driver in `roster.drivers` by `idx` to get name / number / iRating / classColor.
  4. Look up `inPit` from the same `relative` frame's car entry.
  5. Render the table.
- Subscribes to `window.primusOverlay.onEditMode` for the edit chrome (no units subscription needed — gaps are always in seconds).
- Close (×) and lock (🔒) corner buttons same as Inputs / Wind.

The widget keeps inline copies of the `relative-core.js` helpers because the renderer can't import ESM modules (single-file widget pattern).

---

## 8. Bridge changes (`scripts/live/bridge.js`)

Three new imports / state variables and three new behaviours:

```js
import { IRSDK, VARS } from '@emiliosp/node-iracing-sdk';

let lastRoster = null;      // cached so reconnecting clients get it
let lastRelative = null;    // cached so reconnecting clients get the last tick
let relativeInterval = null;

function parseRosterFromYaml(sessionInfoYaml, driverInfo) {
  // Extract DriverCarIdx, EstLapTime, and the Drivers[] array from the YAML.
  // Returns { myCarIdx, estLapTime, drivers } (or null if YAML missing).
}

function pushRoster() { … }      // builds + caches + broadcasts the roster frame
function pushRelative() { … }    // reads CarIdx* arrays + caches + broadcasts
```

On `tryConnect` success: call `pushRoster()`, then start `setInterval(pushRelative, 500)`.

On disconnect: `clearInterval(relativeInterval)`, `lastRoster = lastRelative = null`.

On new WS client connection: send cached `lastRoster` then `lastRelative` (if present) right after the existing status frame.

Reading the YAML: the SDK exposes session info as a string property. Parse with a tiny YAML-key regex matcher (same approach as `extractMeta` in `convert.js` — no full YAML parser needed). Fields we need are all top-level scalars or one-level nested.

---

## 9. `scripts/desktop/overlay-state.js` change

Add to `DEFAULTS`:

```js
relative: { x: null, y: null, w: 420, h: 280 },
```

One test added to assert the entry exists.

---

## 10. `index.html` change

One line in `OVERLAYS_AVAILABLE`:

```js
{ name: 'relative', title: 'Relative', subtitle: 'Drivers 5 ahead + 5 behind on track, with gap, iRating, and pit status.' }
```

That's it — the Primus Live page picks up the new row automatically and the existing enable / auto-open / edit-mode infrastructure handles the rest.

---

## 11. Failure / edge handling

- **Session YAML missing or malformed** → `pushRoster` logs a warning and skips the broadcast. Widget keeps showing whatever cached roster it has (or "Waiting for grid…" if none).
- **iRacing connected but session not started** (warm-up screen) → CarIdx arrays are all `-1`. The bridge sends an empty `cars: []` and the widget shows "Waiting for grid…"
- **You're not yet on track** (in pit, qualifying not started, etc.) → your entry exists with `lapDistPct = 0`, gap math returns `0` for you; rows render normally.
- **Disconnect mid-session** → both caches clear; widget sees the existing `kind:'status' iracing:false` from the bridge and shows "Bridge offline" / "Waiting for iRacing" the same way Inputs / Wind do today.
- **YAML changes mid-session** (driver joins, leaves, swaps) → forward-fix: the bridge re-reads YAML and re-pushes roster on every reconnect to iRacing's shared memory. For mid-session YAML drift without a disconnect, deferred to a future cycle.
- **`estLapTime` is 0** at the start of a session → fall back to `90 s` for wrap math. Worst case: a gap of ~45 s might wrap to the other side. Recovers within one full lap.
- **Fewer than 11 cars on the grid** → fewer rows render. The 5-up + 5-down counts are caps, not floors.

---

## 12. What stays the same

- Bridge wire format for `status`, telemetry frames, `weather` frames — **unchanged**. Roster + relative are pure additions.
- Inputs widget, Wind widget, Primus Live page, units propagation — all unchanged.
- `npm test` continues to pass; new tests are additive.

---

## 13. What's explicitly NOT in this sub-project

- **License-letter display** (A 4.5 / B 3.2 / etc.) — iRating only.
- **Last lap time column.**
- **Sector deltas** to neighbouring cars.
- **Class filter toggle** (show only your class).
- **Driver photos / car icons.**
- **Custom row counts** — locked at 5 + 5 + you.
- **Mid-session YAML drift handling** beyond reconnect re-read.
- **Local file caching** of driver IRs (not needed; YAML has them fresh each session).
- **Standings widget** (full leaderboard) — different sub-project.
- **Fuel widget** — different sub-project.

---

## 14. Testing

- `scripts/desktop/relative-core.test.js` — unit tests for `normalizeGap` (3 cases) and `computeRelativeRows` (5+ cases). ~8 tests.
- `scripts/desktop/overlay-state.test.js` — one new test asserting `DEFAULTS.relative` exists.
- No Electron-specific tests. The bridge + widget integration is verified manually:
  1. Launch Primus, enable the Relative overlay, start iRacing → drive a practice / race.
  2. Confirm 11 rows render, your row is highlighted, gaps update smoothly.
  3. Pit (or have an AI pit) → confirm `PIT` tag appears.
  4. Quit iRacing → overlay disappears via the existing auto-close behaviour.

`npm test` total goes from 87 → ~96 (rough).

---

## 15. Build order (for the plan)

1. `scripts/desktop/relative-core.js` + tests (pure helpers).
2. `scripts/desktop/overlay-state.js` — add `relative` default + 1 test.
3. `scripts/live/bridge.js` — YAML parse, roster build, relative interval, cache on connect.
4. `widgets/relative.html` — overlay UI + WS client.
5. `index.html` — append Relative to `OVERLAYS_AVAILABLE`.
6. Manual smoke: enable in Primus Live, drive a quick AI session, verify rows update.
7. Commits per task in build order.

---

## 16. Open questions deferred to future cycles

- Mid-session roster updates without a bridge reconnect? (Probably only matters in long races with mid-stint driver swaps.)
- Show pit-laps remaining for cars in the pits?
- Class filter as a per-overlay setting?
- Compact-mode toggle (smaller font, more rows)?
- Last lap time column as a follow-up cleanup once Fuel widget is in?
