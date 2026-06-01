// scripts/desktop/relative-core.js
// Pure helpers for the Relative widget. No Electron, no I/O, no IPC —
// just gap-wrap math and the sort/slice that picks the rows to render.
// Consumed by widgets/relative.html (inline copy) and main.cjs is unaware.

export function normalizeGap(gap, lapTime) {
  if (typeof lapTime !== 'number' || lapTime <= 0) return gap;
  const half = lapTime / 2;
  let out = gap;
  while (out >  half) out -= lapTime;
  while (out < -half) out += lapTime;
  return out;
}

export function computeRelativeRows(cars, myCarIdx, lapTime, before = 5, after = 5) {
  const me = cars.find((c) => c.idx === myCarIdx);
  if (!me) return [];
  const enriched = cars.map((c) => {
    const gap = normalizeGap(c.estTime - me.estTime, lapTime);
    let where;
    if (c.idx === myCarIdx) where = 'self';
    else if (gap > 0) where = 'ahead';
    else where = 'behind';
    return { idx: c.idx, gap, where };
  });
  enriched.sort((a, b) => a.gap - b.gap);
  const j = enriched.findIndex((r) => r.where === 'self');
  if (j < 0) return [];
  const start = Math.max(0, j - before);
  const end = Math.min(enriched.length, j + after + 1);
  return enriched.slice(start, end);
}
