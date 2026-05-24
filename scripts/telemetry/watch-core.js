// scripts/telemetry/watch-core.js
// Pure helpers for the telemetry auto-watcher (no I/O), so they can be tested.

// Return `name` if free, else append -2, -3, ... before the extension.
// `existing` is a Set of taken names.
export function dedupeName(name, existing) {
  if (!existing.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const base = dot < 0 ? name : name.slice(0, dot);
  const ext = dot < 0 ? '' : name.slice(dot);
  let i = 2;
  while (existing.has(base + '-' + i + ext)) i++;
  return base + '-' + i + ext;
}

// Decide whether a file has finished being written: its size must be unchanged
// for at least `quietMs`. `prev` is the prior {size, since} record (or undefined).
// Returns { record, ready } — store record back for the next poll.
export function stableReady(prev, size, now, quietMs) {
  if (!prev || prev.size !== size) return { record: { size: size, since: now }, ready: false };
  return { record: prev, ready: (now - prev.since) >= quietMs };
}
