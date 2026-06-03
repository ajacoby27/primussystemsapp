// scripts/desktop/radar-core.js
// Pure helpers for the Radar widget. No Electron, no I/O, no IPC —
// just lap-distance wrap math, a proximity classifier, and a
// CarLeftRight enum decoder. Consumed by widgets/radar.html (inline
// copy) and unit-tested with node:test.

export function normaliseDistPct(delta) {
  if (typeof delta !== 'number' || !Number.isFinite(delta)) return 0;
  let d = delta;
  while (d >  0.5) d -= 1;
  while (d < -0.5) d += 1;
  return d;
}

export function proximityBand(distMeters /*, rangeMeters */) {
  const d = Math.abs(distMeters);
  if (!Number.isFinite(d)) return 'far';
  if (d <= 5)  return 'close';
  if (d <= 15) return 'mid';
  return 'far';
}

export function sideIndicatorsFor(leftRight) {
  // CarLeftRight enum: 1 clear, 2 car-left, 3 car-right, 4 both,
  // 5 two-cars-left, 6 two-cars-right.
  switch (leftRight) {
    case 2: return { left: 1, right: 0 };
    case 3: return { left: 0, right: 1 };
    case 4: return { left: 1, right: 1 };
    case 5: return { left: 2, right: 0 };
    case 6: return { left: 0, right: 2 };
    default: return { left: 0, right: 0 };
  }
}
