// scripts/desktop/laps-library.js
// Pure helpers for the "My Laps" feature. No Electron, no IPC, no UI —
// just JSON parsing, time formatting, and sort math. Consumed by main.cjs
// via dynamic import (main.cjs is CommonJS).
import fs from 'node:fs';
import path from 'node:path';

// Re-implements the directory-resolution logic from scripts/telemetry/watch.js
// so main.cjs can find the same primus-laps folder without depending on the
// watcher module.
export function resolveLapsDir(env = process.env) {
  const home = env.USERPROFILE || env.HOME || '.';
  const cands = [
    path.join(home, 'OneDrive', 'Documents', 'iRacing', 'telemetry', 'primus-laps'),
    path.join(home, 'Documents', 'iRacing', 'telemetry', 'primus-laps'),
  ];
  for (const c of cands) {
    try { if (fs.statSync(c).isDirectory()) return c; } catch (_) {}
  }
  return cands[0]; // first candidate as fallback; may not exist
}

export function formatLapTime(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  const sFixed = s.toFixed(3); // "33.456" or "06.123"
  const [intPart, fracPart] = sFixed.split('.');
  const ss = intPart.padStart(2, '0');
  return `${m}:${ss}.${fracPart}`;
}

export function parseLapTime(str) {
  if (typeof str !== 'string') return null;
  const m = str.match(/^(\d+):(\d+)(?:\.(\d+))?$/);
  if (!m) return null;
  const mins = parseInt(m[1], 10);
  const secs = parseInt(m[2], 10);
  const frac = m[3] ? parseFloat('0.' + m[3]) : 0;
  return mins * 60 + secs + frac;
}

export function parseLapMetadata(filename, mtimeMs, jsonText) {
  const obj = JSON.parse(jsonText); // caller catches on invalid JSON
  const meta = (obj && obj.meta) || {};
  const laps = Array.isArray(obj && obj.laps) ? obj.laps : [];
  // Skip lap 0 (out-lap from pit) and lap 1 (warmup / rolling-start). They
  // skew the "fastest lap" picture because cold tyres, traffic, or partial
  // distance make them either unrealistically slow or unrealistically fast.
  const completeTimes = [];
  for (const lap of laps) {
    if (!lap || !lap.complete || typeof lap.lapTime !== 'string') continue;
    if (lap.lap === 0 || lap.lap === 1) continue;
    const t = parseLapTime(lap.lapTime);
    if (t !== null) completeTimes.push(t);
  }
  // Pick the fastest lap, ignoring pathologically-fast partial laps caused
  // by mid-session track resets — those show up as times far below the rest
  // (e.g. 0:55 in a sea of 1:31s). A lap that's < 70% of the next-smallest
  // is almost certainly bogus; drop it and retry. Out-laps (slow outliers)
  // are naturally excluded by taking the minimum, no extra logic needed.
  let fastestSec = null;
  if (completeTimes.length > 0) {
    const sorted = completeTimes.slice().sort((a, b) => a - b);
    while (sorted.length >= 2 && sorted[0] < 0.7 * sorted[1]) {
      sorted.shift();
    }
    fastestSec = sorted[0];
  }
  return {
    filename,
    track:      typeof meta.track === 'string' && meta.track ? meta.track : 'Unknown track',
    car:        typeof meta.car   === 'string' && meta.car   ? meta.car   : 'Unknown car',
    session:    typeof meta.session === 'string' && meta.session ? meta.session : null,
    lapCount:   completeTimes.length,
    fastestSec,
    fastestStr: formatLapTime(fastestSec),
    dateIso:    typeof meta.date === 'string' && meta.date ? meta.date : null,
    mtimeMs,
  };
}

export function compareLapsByDateDesc(a, b) {
  return (b.mtimeMs || 0) - (a.mtimeMs || 0);
}
