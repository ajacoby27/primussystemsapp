// scripts/desktop/overlay-state.js
// Pure helpers for overlay window position/size persistence and clamp math.
// No Electron, no fs, no IPC — just defaults, JSON parsing, and bounds math.
// Consumed by main.cjs via dynamic import.

export const DEFAULTS = {
  inputs:   { x: null, y: null, w: 400, h: 220 },
  wind:     { x: null, y: null, w: 170, h: 170 },
  relative: { x: null, y: null, w: 420, h: 280 },
  // Future widgets (standings / fuel) will be added here in their own
  // sub-projects.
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

export function settingsFor(state, name) {
  const s = state && state._settings && state._settings[name];
  const out = { ...DEFAULT_SETTINGS };
  if (s && typeof s === 'object') {
    if (typeof s.bg === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.bg)) out.bg = s.bg;
    if (typeof s.opacity === 'number' && s.opacity >= 0 && s.opacity <= 1) out.opacity = s.opacity;
    if (typeof s.hl === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.hl)) out.hl = s.hl;
  }
  return out;
}

export function mergeSettings(state, name, partial) {
  const next = { ...(state || {}) };
  if (!next._settings) next._settings = {};
  const current = settingsFor(next, name);
  if (partial && typeof partial === 'object') {
    if (typeof partial.bg === 'string' && /^#[0-9a-fA-F]{6}$/.test(partial.bg)) current.bg = partial.bg;
    if (typeof partial.opacity === 'number' && partial.opacity >= 0 && partial.opacity <= 1) current.opacity = partial.opacity;
    if (typeof partial.hl === 'string' && /^#[0-9a-fA-F]{6}$/.test(partial.hl)) current.hl = partial.hl;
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
