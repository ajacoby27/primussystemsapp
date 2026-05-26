// scripts/telemetry/report-core.js
// Pure analysis helpers for the Session Report Card (no DOM, no I/O).

// Parse "m:ss.mmm" lap time into milliseconds. Returns Infinity for invalid input.
export function lapMs(str) {
  if (!str) return Infinity;
  const m = /(\d+):(\d+(?:\.\d+)?)/.exec(String(str));
  return m ? (+m[1]) * 60000 + (+m[2]) * 1000 : Infinity;
}

export function mean(xs) {
  if (!xs || !xs.length) return null;
  let s = 0;
  for (const v of xs) s += v;
  return s / xs.length;
}

// Population std-dev. Returns null if fewer than 2 values (not enough to spread).
export function stdev(xs) {
  if (!xs || xs.length < 2) return null;
  const m = mean(xs);
  let s = 0;
  for (const v of xs) { const d = v - m; s += d * d; }
  return Math.sqrt(s / xs.length);
}

// Least-squares slope of ys against xs. Returns null if fewer than 2 points.
export function linearTrend(xs, ys) {
  if (!xs || !ys || xs.length < 2 || ys.length < 2) return null;
  const n = Math.min(xs.length, ys.length);
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i]; sxx += xs[i] * xs[i]; sxy += xs[i] * ys[i]; }
  const denom = (n * sxx - sx * sx);
  if (denom === 0) return null;
  return (n * sxy - sx * sy) / denom;
}

// Fractions of samples on throttle (>0.5), on brake (>0.05), and coasting (rest).
export function inputPercents(throttle, brake) {
  const t = throttle || [], b = brake || [];
  const n = Math.max(t.length, b.length);
  if (!n) return { thr: 0, brk: 0, coast: 0 };
  let thr = 0, brk = 0;
  for (let i = 0; i < n; i++) {
    const ti = t[i], bi = b[i];
    if (bi != null && bi > 0.05) brk++;
    else if (ti != null && ti > 0.5) thr++;
  }
  return { thr: thr / n, brk: brk / n, coast: (n - thr - brk) / n };
}

// Mean fuel drop between consecutive complete laps' start-of-lap fuel.
// Returns null if fewer than 2 complete laps carry a fuel channel.
export function fuelUsePerLap(laps) {
  const drops = [];
  for (let i = 0; i < laps.length - 1; i++) {
    const a = laps[i], b = laps[i + 1];
    if (!a.complete || !b.complete) continue;
    const fa = a.channels && a.channels.fuel, fb = b.channels && b.channels.fuel;
    if (!fa || !fb || fa.length === 0 || fb.length === 0) continue;
    const drop = fa[0] - fb[0];
    if (Number.isFinite(drop)) drops.push(drop);
  }
  return drops.length ? mean(drops) : null;
}

// Fastest complete lap by lap-time string. Returns null if none.
export function bestLap(laps) {
  let best = null, bt = Infinity;
  for (const L of laps) {
    if (!L.complete) continue;
    const t = lapMs(L.lapTime);
    if (t < bt) { bt = t; best = L; }
  }
  return best;
}
