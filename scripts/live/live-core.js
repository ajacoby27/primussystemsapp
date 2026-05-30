// scripts/live/live-core.js
// Pure helpers for the live throttle/brake rolling trace (no DOM, no I/O).

// Append `sample` to `buffer`, drop entries older than (now - maxAgeMs).
// Returns a new buffer; never mutates the input.
export function pushSample(buffer, sample, maxAgeMs, now) {
  const cutoff = now - maxAgeMs;
  const out = [];
  for (const s of buffer) if (s.t >= cutoff) out.push(s);
  out.push(sample);
  return out;
}

// True iff `o` matches the locked wire schema:
//   { t:number, thr:0..1, brk:0..1, onTrack:boolean }
export function validateFrame(o) {
  if (!o || typeof o !== 'object') return false;
  if (typeof o.t !== 'number' || !Number.isFinite(o.t)) return false;
  if (typeof o.thr !== 'number' || o.thr < 0 || o.thr > 1) return false;
  if (typeof o.brk !== 'number' || o.brk < 0 || o.brk > 1) return false;
  if (typeof o.onTrack !== 'boolean') return false;
  return true;
}

// Map a sample timestamp `t` to a screen-x pixel given the canvas width,
// horizontal padding, the visible time window (ms), and current wall time `now`.
// `now` lands on the right edge, `now - windowMs` lands on the left edge.
export function xForTime(t, now, windowMs, widthPx, padPx) {
  const usable = widthPx - 2 * padPx;
  const ageMs = now - t;
  return padPx + usable * (1 - ageMs / windowMs);
}
