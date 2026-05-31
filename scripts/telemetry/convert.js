// scripts/telemetry/convert.js
// Maps a parsed .ibt into a primus-telemetry-v1 lap object. Depends on ibt.js;
// knows the Primus contract + channel mapping, nothing about the binary format.
import { parseIbt } from './ibt.js';

const G = 9.81;

function round(v, dp) {
  if (v == null || Number.isNaN(v)) return v;
  const m = Math.pow(10, dp);
  return Math.round(v * m) / m;
}

export function fmtLapMs(ms) {
  const m = Math.floor(ms / 60000);
  const s = (ms % 60000) / 1000;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(3);
}

function slug(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// Pull a `key: value` (to end of line) from a YAML blob.
function field(yaml, key) {
  const m = yaml.match(new RegExp('(?:^|\\n)\\s*' + key + ':\\s*(.*)'));
  return m ? m[1].trim() : null;
}

export function extractMeta(yaml) {
  yaml = yaml || '';
  const track = field(yaml, 'TrackDisplayName') || field(yaml, 'TrackName') || 'Unknown track';
  const driverIdx = parseInt(field(yaml, 'DriverCarIdx') || '0', 10);

  // Each driver entry begins with a "- CarIdx: N" list item; split on that.
  let driver = 'Unknown', car = 'Unknown car';
  const blocks = yaml.split(/\n\s*-\s*CarIdx:\s*/).slice(1);
  let chosen = null, first = null;
  for (const b of blocks) {
    const idx = parseInt(b, 10);
    const entry = {
      idx,
      user: (b.match(/UserName:\s*(.*)/) || [])[1],
      car: (b.match(/CarScreenName:\s*(.*)/) || [])[1],
    };
    if (first === null) first = entry;
    if (idx === driverIdx) { chosen = entry; break; }
  }
  const pick = chosen || first;
  if (pick) {
    if (pick.user) driver = pick.user.trim();
    if (pick.car) car = pick.car.trim();
  }
  return { track, driver, car };
}

// Session type ('Practice' / 'Lone Qualify' / 'Race' / etc) from YAML.
// Returns the first SessionType found, or null. Good enough for solo sessions;
// multi-stint events would need SessionNum matching, deferred until needed.
export function extractSessionType(yaml) {
  yaml = yaml || '';
  const m = yaml.match(/SessionType:\s*(.*)/);
  return m ? m[1].trim() : null;
}

// Sector start fractions (0..1) from the session YAML's SplitTimeInfo.
export function extractSectors(yaml) {
  yaml = yaml || '';
  const idx = yaml.indexOf('SplitTimeInfo:');
  if (idx < 0) return [];
  const seg = yaml.slice(idx);
  const re = /SectorStartPct:\s*([0-9.]+)/g;
  const out = [];
  let m;
  while ((m = re.exec(seg))) out.push(parseFloat(m[1]));
  return out;
}

// Group records into laps by the Lap channel. Returns
// [{lap, startIdx, endIdx, timeSec|null, complete}] in order of appearance.
// A lap is only "complete" (a real timed lap) if it has a successor, covers
// ~the full track distance, AND neither starts nor ends on pit road — this
// rejects out/in-laps and reset/off laps where the Lap counter ticks over
// without a full clean lap being driven.
function splitLaps(lapArr, timeArr, distArr, trackLen, recordCount, pitArr) {
  const segs = [];
  let curLap = lapArr ? lapArr[0] : 1;
  let start = 0;
  for (let i = 1; i < recordCount; i++) {
    if (lapArr && lapArr[i] !== curLap) {
      segs.push({ lap: curLap, startIdx: start, endIdx: i - 1 });
      curLap = lapArr[i];
      start = i;
    }
  }
  segs.push({ lap: curLap, startIdx: start, endIdx: recordCount - 1 });

  return segs.map((s, k) => {
    const next = segs[k + 1];
    let timeSec = null, complete = false;
    if (next && timeArr) {
      timeSec = timeArr[next.startIdx] - timeArr[s.startIdx];
      const span = distArr ? (distArr[s.endIdx] - distArr[s.startIdx]) : trackLen;
      const fullDistance = !trackLen || span >= 0.85 * trackLen;
      const onPitAtStart = pitArr ? !!pitArr[s.startIdx] : false;
      const onPitAtEnd = pitArr ? !!pitArr[s.endIdx] : false;
      complete = timeSec > 0 && fullDistance && !onPitAtStart && !onPitAtEnd;
    }
    return { ...s, timeSec, complete };
  });
}

// channel name -> { var, fn } ; fn maps a raw value to the stored value.
const SCALAR = {
  speed:    { v: 'Speed',              fn: (x) => round(x * 3.6, 0) },
  throttle: { v: 'Throttle',           fn: (x) => round(x, 3) },
  brake:    { v: 'Brake',              fn: (x) => round(x, 3) },
  gear:     { v: 'Gear',               fn: (x) => Math.round(x) },
  rpm:      { v: 'RPM',                fn: (x) => Math.round(x) },
  steering: { v: 'SteeringWheelAngle', fn: (x) => round(x * 180 / Math.PI, 1) }, // rad -> deg
  fuel:     { v: 'FuelLevel',          fn: (x) => round(x, 2) },                  // litres
  latG:     { v: 'LatAccel',           fn: (x) => round(x / G, 2) },
  longG:    { v: 'LongAccel',          fn: (x) => round(x / G, 2) },
  lat:      { v: 'Lat',                fn: (x) => round(x, 6) },
  lon:      { v: 'Lon',                fn: (x) => round(x, 6) },
};
// Tread (surface) middle temps — these update live. The carcass *tempCM
// channels are frozen in iRacing telemetry, so we deliberately avoid them.
const TYRE = { LF: 'LFtempM', RF: 'RFtempM', LR: 'LRtempM', RR: 'RRtempM' };

const MIN_LAP_SAMPLES = 2;   // skip only truly degenerate 0/1-sample segments

function sliceMap(arr, a, b, fn) {
  const out = [];
  for (let i = a; i <= b; i++) out.push(fn(arr[i]));
  return out;
}

// Build one lap's {lap, lapTime, complete, axis, channels} from a segment.
function buildLap(ibt, seg, distVar, timeArr) {
  const a = seg.startIdx, b = seg.endIdx;
  const dist = distVar ? sliceMap(distVar, a, b, (x) => round(x, 1))
                       : Array.from({ length: b - a + 1 }, (_, i) => i);
  const time = timeArr ? sliceMap(timeArr, a, b, (x) => round(x - timeArr[a], 3))
                       : Array.from({ length: b - a + 1 }, (_, i) => i);
  const channels = {};
  for (const [name, def] of Object.entries(SCALAR)) {
    const v = ibt.getVar(def.v);
    if (v) channels[name] = sliceMap(v, a, b, def.fn);
  }
  const tyreTemp = {};
  for (const [corner, varName] of Object.entries(TYRE)) {
    const v = ibt.getVar(varName);
    if (v) tyreTemp[corner] = sliceMap(v, a, b, (x) => round(x, 0));
  }
  if (Object.keys(tyreTemp).length) channels.tyreTemp = tyreTemp;
  // tyreLoad is intentionally not produced (not in standard .ibt).
  return {
    lap: seg.lap,
    lapTime: seg.complete ? fmtLapMs(seg.timeSec * 1000) : null,
    complete: seg.complete,
    axis: { dist, time },
    channels,
  };
}

// Shared front-end: parse, split, pick the fastest complete lap.
function prepare(buf) {
  const ibt = parseIbt(buf);
  const n = ibt.recordCount;
  if (!n) throw new Error('No telemetry records in file.');
  const lapArr = ibt.getVar('Lap');
  const timeArr = ibt.getVar('SessionTime');
  if (!lapArr) throw new Error('No lap data found in file (missing Lap channel).');
  const distVar = ibt.getVar('LapDist');
  const pitVar = ibt.getVar('OnPitRoad');
  let trackLen = 0;
  if (distVar) for (let i = 0; i < distVar.length; i++) if (distVar[i] > trackLen) trackLen = distVar[i];
  const laps = splitLaps(lapArr, timeArr, distVar, trackLen, n, pitVar);
  const meta = extractMeta(ibt.sessionYaml);
  return { ibt, laps, meta, timeArr, distVar };
}

function fastestComplete(laps) {
  const complete = laps.filter((l) => l.complete);
  return complete.length ? complete.reduce((a, b) => (b.timeSec < a.timeSec ? b : a)) : null;
}

// convert(Buffer, {lap?}) -> single-lap v1 object. Kept for tests / single use.
export function convert(buf, opts = {}) {
  const { ibt, laps, meta, timeArr, distVar } = prepare(buf);

  let chosen;
  if (opts.lap != null) {
    chosen = laps.find((l) => l.lap === Number(opts.lap));
    if (!chosen) throw new Error('Lap ' + opts.lap + ' not found in this file.');
  } else {
    chosen = fastestComplete(laps) ||
      laps.reduce((a, b) => ((b.endIdx - b.startIdx) > (a.endIdx - a.startIdx) ? b : a), laps[0]);
    if (!chosen) throw new Error('No lap data found in file.');
  }

  const lapObj = buildLap(ibt, chosen, distVar, timeArr);
  const json = {
    format: 'primus-telemetry-v1',
    meta: { car: meta.car, track: meta.track, driver: meta.driver, lap: lapObj.lap, lapTime: lapObj.lapTime, date: new Date().toISOString() },
    axis: lapObj.axis,
    channels: lapObj.channels,
  };
  const lapsOut = laps.map((l) => ({ lap: l.lap, timeSec: l.timeSec, timeStr: l.complete ? fmtLapMs(l.timeSec * 1000) : null, complete: l.complete }));
  const suggestedName = slug(meta.car) + '-' + slug(meta.track) + '-lap' + chosen.lap + '.json';
  return { json, suggestedName, laps: lapsOut, chosenLap: chosen.lap };
}

// convertSession(Buffer) -> multi-lap v2 object with EVERY usable lap.
export function convertSession(buf) {
  const { ibt, laps, meta, timeArr, distVar } = prepare(buf);
  const usable = laps.filter((l) => (l.endIdx - l.startIdx + 1) >= MIN_LAP_SAMPLES);
  if (!usable.length) throw new Error('No laps with enough data in file.');

  const lapObjs = usable.map((seg) => buildLap(ibt, seg, distVar, timeArr));
  const fastest = fastestComplete(usable);
  const chosenLap = (fastest || usable[0]).lap;

  const json = {
    format: 'primus-telemetry-v2',
    meta: { car: meta.car, track: meta.track, driver: meta.driver, date: new Date().toISOString(), session: extractSessionType(ibt.sessionYaml), sectorsPct: extractSectors(ibt.sessionYaml) },
    laps: lapObjs,
  };
  const lapsOut = lapObjs.map((l) => ({ lap: l.lap, timeStr: l.lapTime, complete: l.complete }));
  const suggestedName = slug(meta.car) + '-' + slug(meta.track) + '-' + lapObjs.length + 'laps.json';
  return { json, suggestedName, laps: lapsOut, chosenLap };
}
