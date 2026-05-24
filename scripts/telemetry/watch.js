// scripts/telemetry/watch.js
// Watches the iRacing telemetry folder and auto-converts each finished .ibt
// into a primus-telemetry-v2 JSON in a primus-laps/ library folder.
// Run via watch-telemetry.bat (or: node scripts/telemetry/watch.js). Ctrl+C to stop.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertSession } from './convert.js';
import { dedupeName, stableReady } from './watch-core.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let latestMtime = 0;

const POLL_MS = 3000;
const QUIET_MS = 6000;   // size must be stable this long before converting

function telemetryDir() {
  const home = process.env.USERPROFILE || process.env.HOME || '.';
  const cands = [
    path.join(home, 'OneDrive', 'Documents', 'iRacing', 'telemetry'),
    path.join(home, 'Documents', 'iRacing', 'telemetry'),
  ];
  for (const c of cands) { try { if (fs.statSync(c).isDirectory()) return c; } catch (_) {} }
  return cands[0];
}

const DIR = telemetryDir();
const OUT = path.join(DIR, 'primus-laps');
fs.mkdirSync(OUT, { recursive: true });
const STATE = path.join(OUT, '_processed.json');

let processed = {};
try { processed = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (_) {}
const tracking = {};   // ibtName -> { size, since }

function log(...a) { console.log('[' + new Date().toLocaleTimeString() + ']', ...a); }
function saveState() { try { fs.writeFileSync(STATE, JSON.stringify(processed, null, 2)); } catch (_) {} }
function existingOutputs() {
  try { return new Set(fs.readdirSync(OUT).filter((f) => f.endsWith('.json') && f !== '_processed.json')); }
  catch (_) { return new Set(); }
}

function convertOne(ibtName) {
  const full = path.join(DIR, ibtName);
  let res;
  try {
    res = convertSession(fs.readFileSync(full));
  } catch (e) {
    log('skip', ibtName, '—', e.message);
    processed[ibtName] = '(error: ' + e.message + ')';
    saveState();
    return;
  }
  const out = dedupeName(res.suggestedName, existingOutputs());
  fs.writeFileSync(path.join(OUT, out), JSON.stringify(res.json));
  processed[ibtName] = out;
  saveState();
  let mt = 0;
  try { mt = fs.statSync(full).mtimeMs; } catch (_) {}
  writeLatest(res, out, mt);
  const fastest = res.laps.find((l) => l.lap === res.chosenLap) || {};
  log('converted', ibtName, '->', out, '(' + res.laps.length + ' laps, fastest ' + (fastest.timeStr || '—') + ')');
}

// Write the newest session next to index.html so the Telemetry page can offer
// "Analyze last session" without needing to read the telemetry folder.
function writeLatest(res, outName, mtime) {
  if (mtime < latestMtime) return;
  latestMtime = mtime;
  const f = res.laps.find((l) => l.lap === res.chosenLap) || {};
  const payload = {
    file: outName,
    savedUtc: new Date().toISOString(),
    summary: { car: res.json.meta.car, track: res.json.meta.track, laps: res.laps.length, fastest: f.timeStr || null },
    data: res.json,
  };
  try { fs.writeFileSync(path.join(REPO, 'telemetry-latest.js'), 'window.PRIMUS_LATEST=' + JSON.stringify(payload) + ';\n'); }
  catch (e) { log('could not write telemetry-latest.js:', e.message); }
}

function poll() {
  let files = [];
  try { files = fs.readdirSync(DIR).filter((f) => f.toLowerCase().endsWith('.ibt')); } catch (_) {}
  const now = Date.now();
  for (const f of files) {
    if (processed[f]) continue;
    let size = 0;
    try { size = fs.statSync(path.join(DIR, f)).size; } catch (_) { continue; }
    const r = stableReady(tracking[f], size, now, QUIET_MS);
    tracking[f] = r.record;
    if (r.ready) { log('new session settled:', f); convertOne(f); }
  }
}

log('Primus telemetry watcher started.');
log('Watching:    ' + DIR);
log('Saving laps: ' + OUT);
log('Leave this window open while you drive. Close it (or Ctrl+C) to stop.');
poll();
setInterval(poll, POLL_MS);
