// scripts/desktop/tyres-core.js
// Pure helpers for the Tyres widget. No Electron, no I/O, no IPC — just
// the temperature-to-band classifier and the °C / °F formatter. Consumed
// by widgets/tyres.html (inline copy) and unit-tested with node:test.

export function colorForTemp(c, optimalMin = 80, optimalMax = 100) {
  if (typeof c !== 'number' || !Number.isFinite(c)) return 'empty';
  if (c < optimalMin - 20) return 'cold';
  if (c < optimalMin)      return 'warming';
  if (c <= optimalMax)     return 'optimal';
  if (c <= optimalMax + 10) return 'warm';
  return 'hot';
}

export function formatTemp(celsius, units) {
  if (typeof celsius !== 'number' || !Number.isFinite(celsius)) return '—';
  if (units === 'imperial') return Math.round(celsius * 9 / 5 + 32) + '°F';
  return Math.round(celsius) + '°C';
}
