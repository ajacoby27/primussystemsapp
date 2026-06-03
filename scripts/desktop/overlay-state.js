// scripts/desktop/overlay-state.js
// Pure helpers for overlay window position/size persistence and clamp math.
// No Electron, no fs, no IPC — just defaults, JSON parsing, and bounds math.
// Consumed by main.cjs via dynamic import.

export const DEFAULTS = {
  inputs:    { x: null, y: null, w: 400, h: 220 },
  wind:      { x: null, y: null, w: 170, h: 170 },
  relative:  { x: null, y: null, w: 420, h: 280 },
  standings: { x: null, y: null, w: 500, h: 290 },
  fuel:      { x: null, y: null, w: 260, h: 220 },
  tyres:     { x: null, y: null, w: 260, h: 260 },
  radar:     { x: null, y: null, w: 220, h: 220 },
};

// Per-overlay user-customizable visual settings. Stored in overlay-state.json
// under _settings[name]. Defaults match the original hard-coded look.
export const DEFAULT_SETTINGS = {
  bg: '#080c16',
  opacity: 0.55,
  hl: '#A78BFA',
};

export function defaultSettings() {
  return { ...DEFAULT_SETTINGS };
}

function acceptValue(key, value) {
  if (key === 'opacity') return typeof value === 'number' && value >= 0 && value <= 1;
  if (typeof value === 'string') return /^#[0-9a-fA-F]{6}$/.test(value);
  if (typeof value === 'boolean') return true;
  if (typeof value === 'number' && Number.isFinite(value)) return true;
  return false;
}

export function settingsFor(state, name) {
  const s = state && state._settings && state._settings[name];
  const out = { ...DEFAULT_SETTINGS };
  if (s && typeof s === 'object') {
    for (const [k, v] of Object.entries(s)) {
      if (acceptValue(k, v)) out[k] = v;
    }
  }
  return out;
}

export function mergeSettings(state, name, partial) {
  const next = { ...(state || {}) };
  if (!next._settings) next._settings = {};
  const current = settingsFor(next, name);
  if (partial && typeof partial === 'object') {
    for (const [k, v] of Object.entries(partial)) {
      if (acceptValue(k, v)) current[k] = v;
    }
  }
  next._settings[name] = current;
  return next;
}

const GENERIC_DEFAULT = { x: null, y: null, w: 300, h: 200 };

export function defaultFor(name) {
  if (DEFAULTS[name]) return { ...DEFAULTS[name] };
  return { ...GENERIC_DEFAULT };
}

export function loadAll(jsonText) {
  if (typeof jsonText !== 'string' || jsonText.length === 0) return {};
  try {
    const obj = JSON.parse(jsonText);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    return obj;
  } catch (_) {
    return {};
  }
}

export function serialise(stateMap) {
  // Stable key order for diff-friendly storage.
  const keys = Object.keys(stateMap || {}).sort();
  const ordered = {};
  for (const k of keys) ordered[k] = stateMap[k];
  return JSON.stringify(ordered, null, 2) + '\n';
}

export function clampToScreen(entry, display) {
  const w = Math.max(80, Math.min(entry.w || 0, display.width));
  const h = Math.max(60, Math.min(entry.h || 0, display.height));
  const out = { x: entry.x, y: entry.y, w, h };
  if (entry.x === null || typeof entry.x !== 'number') return out;
  if (entry.y === null || typeof entry.y !== 'number') return out;
  const minX = display.x;
  const minY = display.y;
  const maxX = display.x + display.width - w;
  const maxY = display.y + display.height - h;
  out.x = Math.max(minX, Math.min(entry.x, maxX));
  out.y = Math.max(minY, Math.min(entry.y, maxY));
  return out;
}
