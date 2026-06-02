// scripts/desktop/fuel-core.js
// Pure helpers for the Fuel widget. No Electron, no I/O, no IPC — just
// stint accounting and arithmetic. Consumed by the bridge (which feeds
// real iRacing readings into pushLapDelta) and by the widget's display
// formatter.

const MAX_REASONABLE_BURN_PER_LAP = 50; // litres; anything beyond is bad data

export function pushLapDelta(state, prevFuel, currFuel) {
  const lapDeltas = Array.isArray(state && state.lapDeltas) ? state.lapDeltas.slice() : [];
  if (typeof prevFuel !== 'number' || typeof currFuel !== 'number'
      || !Number.isFinite(prevFuel) || !Number.isFinite(currFuel)) {
    return { lapDeltas };
  }
  const delta = Math.round((prevFuel - currFuel) * 10000) / 10000;
  if (delta < 0) {
    return { lapDeltas: [] };
  }
  if (delta === 0) return { lapDeltas };
  if (delta > MAX_REASONABLE_BURN_PER_LAP) return { lapDeltas };
  lapDeltas.push(delta);
  return { lapDeltas };
}

export function averagePerLap(lapDeltas) {
  if (!Array.isArray(lapDeltas) || lapDeltas.length === 0) return null;
  let sum = 0;
  for (const d of lapDeltas) sum += d;
  return sum / lapDeltas.length;
}

export function lapsLeftAtPace(currentFuel, avgPerLap) {
  if (typeof avgPerLap !== 'number' || !avgPerLap || avgPerLap <= 0) return null;
  if (typeof currentFuel !== 'number' || !Number.isFinite(currentFuel)) return null;
  return currentFuel / avgPerLap;
}

export function refuelToFinish(currentFuel, avgPerLap, lapsRemainInSession) {
  if (typeof avgPerLap !== 'number' || !avgPerLap || avgPerLap <= 0) return null;
  if (typeof lapsRemainInSession !== 'number' || !Number.isFinite(lapsRemainInSession)) return null;
  if (typeof currentFuel !== 'number' || !Number.isFinite(currentFuel)) return null;
  const need = lapsRemainInSession * avgPerLap;
  return Math.max(0, need - currentFuel);
}

const L_TO_GAL = 0.264172;
export function formatFuel(litres, units) {
  if (typeof litres !== 'number' || !Number.isFinite(litres)) return '—';
  if (units === 'imperial') return (litres * L_TO_GAL).toFixed(1) + ' gal';
  return litres.toFixed(1) + ' L';
}
