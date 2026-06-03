# Radar Widget — Design

**Status:** approved
**Date:** 2026-06-03
**Sub-project:** #4.11

## 1. Goal

Add a top-down proximity radar overlay so the player can see nearby
cars at a glance during wheel-to-wheel racing. The radar's job is
safety, not race-position context — distinct from the Relative and
Standings widgets.

## 2. Architecture

A pure helper module (`scripts/desktop/radar-core.js`) provides three
small functions:

- `normaliseDistPct(delta)` — clamps a raw `otherLapPct - myLapPct`
  into `[-0.5, +0.5]` to handle the start-finish wrap-around.
- `proximityBand(distMeters, rangeMeters)` — returns one of `'close'`
  / `'mid'` / `'far'` (drives the CSS color) for a longitudinal
  distance.
- `sideIndicatorsFor(leftRightEnum)` — maps iRacing's `CarLeftRight`
  enum to `{ left: 0|1|2, right: 0|1|2 }`.

`scripts/live/bridge.js` adds a `pushRadar()` interval at 10 Hz that
reads three SDK channels, builds a `radar` frame, and broadcasts it.
Skipped when not on track or when no widget clients are connected
(same shape as the other push functions).

`widgets/radar.html` renders the top-down view from incoming frames.
Standard config schema (`opacity`, `bg`, `hl`) plus a new `rangeM`
numberInput.

`index.html`'s `OVERLAYS_AVAILABLE` gets a `radar` entry. Default size
in `overlay-state.js` is `{ w: 220, h: 220 }`.

## 3. Wire format

```js
{
  kind: 'radar',
  cars: [{ idx: 7, distPct: 0.0034, distM: 21.5 }, ...],
  leftRight: 4,            // CarLeftRight enum (1..6)
  trackLengthM: 6213.0,    // for widget side rendering and labels
}
```

- `cars` already filtered to within `±rangeM` of the player. Sorted
  by `distM` ascending so close-rank rendering is stable.
- Self car (`myCarIdx`) is excluded.
- `leftRight` is the raw `VARS.CAR_LEFT_RIGHT[0]` (1=clear, 2=car-left,
  3=car-right, 4=both, 5=2-left, 6=2-right). The widget interprets it.
- `trackLengthM` is broadcast every frame for simplicity; cached so
  zero per-tick YAML cost (see §4).

## 4. SDK reads + caching

Per radar tick:

- `VARS.CAR_IDX_LAP_DIST_PCT` — array, already used by `pushRelative`.
- `VARS.CAR_LEFT_RIGHT` — scalar, single integer enum value.
- Player's own `CAR_IDX_LAP_DIST_PCT[myCarIdx]` — derived from the
  array above.

Track length is read once via `getSessionInfo(WEEKEND_INFO).TrackLength`
(returned as a string like `"4.16 km"` — parsed to meters). Cached at
module scope keyed by session number; refreshed when the session
changes. Same pattern as `getCachedSessionType` (§7 of the fuel spec).

If the YAML parse fails (early connect race), the cache stays null and
no radar frame is sent until the next tick.

## 5. Helper module behaviour

```js
// radar-core.js

export function normaliseDistPct(delta) {
  // Wrap into [-0.5, 0.5]; cars within < 1% of the track behind look
  // close, not nearly-a-lap ahead.
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return 0;
  while (delta >  0.5) delta -= 1;
  while (delta < -0.5) delta += 1;
  return delta;
}

export function proximityBand(distMeters, rangeMeters) {
  const d = Math.abs(distMeters);
  if (!Number.isFinite(d)) return 'far';
  if (d <= 5)  return 'close';
  if (d <= 15) return 'mid';
  return 'far';
}

export function sideIndicatorsFor(leftRight) {
  // CarLeftRight: 1 clear, 2 car-left, 3 car-right, 4 both,
  //               5 2-cars-left, 6 2-cars-right.
  switch (leftRight) {
    case 2: return { left: 1, right: 0 };
    case 3: return { left: 0, right: 1 };
    case 4: return { left: 1, right: 1 };
    case 5: return { left: 2, right: 0 };
    case 6: return { left: 0, right: 2 };
    default: return { left: 0, right: 0 };
  }
}
```

## 6. Widget layout

- 220×220 default, frameless, transparent like the others. Resizable.
- Centred dotted-grid background (CSS radial-gradient pattern).
- White rectangle at exact centre, ~16% wide × 24% tall = "you".
- Each `frame.cars[i]` rendered as a small rounded block at
  vertical-y `centerY - (car.distM / rangeM) * (radarH/2 - blockH)`.
  Block stays inside the radar area; the player's car is never
  obscured.
- Each block's CSS class is `t-close` / `t-mid` / `t-far` →
  `background:#d6534b` / `#e07a3b` / `#e0c041`.
- Side bars: a red 6 px column inside the radar area to the left and
  right of the player block, rendered when `sideIndicatorsFor(...)`
  returns a non-zero count for that side. `count === 2` makes the bar
  brighter (two cars stacked on that side).

## 7. Config schema

```js
{ name: 'radar', title: 'Radar',
  subtitle: 'Top-down view of nearby cars for clean side-by-side battles.',
  config: [
    { type:'opacity' },
    { type:'color',       key:'bg',     label:'Background' },
    { type:'color',       key:'hl',     label:'Highlight color' },
    { type:'numberInput', key:'rangeM', label:'Range (m)',
      min:10, max:300, step:5, def:60 },
  ],
}
```

## 8. Default overlay size

`scripts/desktop/overlay-state.js` `DEFAULTS.radar = { x: null, y: null,
w: 220, h: 220 }`. A matching test is added.

## 9. Edge cases

- **No nearby cars**: `frame.cars = []`, `leftRight = 1`. Widget shows
  only the player block + grid.
- **Session change**: cached track length cleared on disconnect and on
  SessionNum advance. Until refreshed, radar pauses (no frame sent).
- **Roster not loaded yet**: `pushRoster()` is retried (already done in
  `pushRelative`); the radar inherits the same retry by reading the
  roster's `myCarIdx` to know which slot is the player.
- **Off-track / in garage**: gated by `onTrack`, same as
  `pushRelative`. Widget shows the "Waiting for iRacing" status pill.

## 10. Testing

Pure-helper unit tests cover:

- `normaliseDistPct`:
  - small positive / negative passes through
  - 0.7 wraps to −0.3 (player nearly lapped)
  - −0.7 wraps to 0.3
  - non-number returns 0
- `proximityBand`:
  - 0, 5, −5 → `'close'`
  - 10, 15, −15 → `'mid'`
  - 16, 60, −300 → `'far'`
  - NaN → `'far'`
- `sideIndicatorsFor`:
  - each enum value (1–6) maps as documented
  - unknown enum → `{ left: 0, right: 0 }`
- `overlay-state` `DEFAULTS.radar` assertion (consistent with other
  widget defaults).

Target: ~15 new tests.

## 11. Build order

1. `scripts/desktop/radar-core.js` + tests.
2. `scripts/desktop/overlay-state.js` default + test.
3. `scripts/live/bridge.js` — `pushRadar()` + 100 ms interval +
   track-length cache.
4. `widgets/radar.html` — overlay UI.
5. `index.html` — append Radar to `OVERLAYS_AVAILABLE`.

## 12. Out of scope

- Lateral (x-axis) positioning of other cars — iRacing doesn't expose
  per-car lateral offset. Side bars are sourced exclusively from
  `CarLeftRight`.
- Class colors on blobs — radar is a safety widget; class context lives
  on Relative and Standings.
- Showing distance numbers — visual position carries the information,
  text would add clutter.
- Audio cues / TTS.
