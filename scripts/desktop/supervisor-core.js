// scripts/desktop/supervisor-core.js
// Pure restart-policy logic for the desktop child supervisors. No I/O,
// no timers, no Electron — just math. Consumed by main.cjs.

export const CRASH_WINDOW_MS = 60_000;
export const MAX_RESTARTS = 3;
export const RESTART_DELAY_MS = 2_000;

export function pruneCrashes(crashTimes, now, windowMs = CRASH_WINDOW_MS) {
  const cutoff = now - windowMs;
  return crashTimes.filter((t) => t >= cutoff);
}

export function restartsLeft(crashTimes, now, max = MAX_RESTARTS) {
  const recent = pruneCrashes(crashTimes, now);
  return Math.max(0, max - recent.length);
}

export function shouldRestart(state, now) {
  if (state.shutdownRequested) return false;
  return restartsLeft(state.crashTimes, now) > 0;
}
