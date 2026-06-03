// scripts/live/bridge.js
// Reads live iRacing telemetry via @emiliosp/node-iracing-sdk and broadcasts
// { t, thr, brk, onTrack } frames on ws://127.0.0.1:8088 at ~20 Hz.
// Run with:  node scripts/live/bridge.js   (or  npm run live)
//
// Wire format:
//   status frame:    { kind: 'status',   iracing: bool, onTrack: bool }
//   telemetry frame: { t: ms, thr: 0-1, brk: 0-1, clt: 0-1, str: rad, onTrack: true, yaw: rad }
//   weather frame:   { kind: 'weather',  windSpeed: m/s, windDir: rad, trackTemp: C, airTemp: C, simTime: sec } — every ~500 ms
//   roster frame:    { kind: 'roster',   myCarIdx, estLapTime, drivers: [...] } — on connect / new clients
//   relative frame:  { kind: 'relative', cars: [{idx,pos,lap,lapDistPct,inPit,estTime,f2Time,lastLap}] } — every 100 ms (10 Hz)
//   fuel frame:      { kind: 'fuel', current, avgPerLap, lapsThisStint, sessionType, lapsRemainInSession, lapsLeftAtPace, refuelToFinish } — every 1000 ms
//   tyres frame:     { kind: 'tyres', lf:[i,m,o], rf:[i,m,o], lr:[i,m,o], rr:[i,m,o] } — every 500 ms; °C
//   radar frame:     { kind: 'radar', cars:[{idx,distPct,distM}], leftRight, trackLengthM } — every 200 ms
import { WebSocketServer } from 'ws';
import { IRSDK, VARS, SESSION_DATA_KEYS } from '@emiliosp/node-iracing-sdk';
import { normalizeClassName, resolveClassColor } from '../desktop/class-names.js';
import { normaliseDistPct, proximityBand, sideIndicatorsFor } from '../desktop/radar-core.js';

const PORT = 8088;
const HOST = '127.0.0.1';

const wss = new WebSocketServer({ port: PORT, host: HOST });
const clients = new Set();
// Widget clients identify themselves with `?w=1` on the connection URL so the
// bridge can skip the heavy push* SDK reads when nothing visual is listening.
// The Primus main process connects without that flag and only consumes status.
const widgetClients = new Set();

function broadcast(obj) {
  if (clients.size === 0) return;
  const msg = JSON.stringify(obj);
  for (const c of clients) if (c.readyState === 1) c.send(msg);
}

function hasWidgetClients() {
  return widgetClients.size > 0;
}

let iracingConnected = false;
let onTrack = false;
let retrying = false;
let lastWeather = null;   // { windSpeed, windDir } — cached so reconnecting clients get it
let lastRoster = null;    // { kind:'roster', myCarIdx, estLapTime, drivers }
let lastRelative = null;  // { kind:'relative', cars }
let lastFuel = null;      // { kind:'fuel', current, avgPerLap, ... }
let lastTyres = null;     // { kind:'tyres', lf, rf, lr, rr } — every 200 ms
let lastRadar = null;     // { kind:'radar', cars, leftRight, trackLengthM } — every 100 ms
let relativeInterval = null;
let fuelInterval = null;
let tyresInterval = null;
let radarInterval = null;

// Stint accounting state — see fuel-core.pushLapDelta.
const fuelState = {
  lapDeltas: [],
  lastFuelAtLap: null,
  lastLapNum: null,
};

// fuel-core helpers are loaded asynchronously (ESM). Filled in at iRacing
// connect by an inline `await import` in tryConnect. Defaults to null so
// pushFuel can no-op until ready.
let fuelCore = null;

function buildRoster(driverInfo) {
  // The SDK returns DriverInfo as an already-parsed object — Drivers[] is an
  // array of driver records and DriverCarIdx + DriverCarEstLapTime are top-
  // level scalars. (Older versions of this code tried to YAML-parse the
  // session info; that path is gone.)
  if (!driverInfo || typeof driverInfo !== 'object') return null;
  const list = Array.isArray(driverInfo.Drivers) ? driverInfo.Drivers : null;
  if (!list || !list.length) return null;

  const drivers = [];
  for (const d of list) {
    if (!d || typeof d.CarIdx !== 'number') continue;
    const ccc = d.CarClassColor;
    let classColor = '';
    if (typeof ccc === 'number') {
      classColor = '#' + (ccc & 0xFFFFFF).toString(16).padStart(6, '0');
    } else if (typeof ccc === 'string' && /^\d+$/.test(ccc)) {
      classColor = '#' + (parseInt(ccc, 10) & 0xFFFFFF).toString(16).padStart(6, '0');
    } else if (typeof ccc === 'string' && ccc.startsWith('#')) {
      classColor = ccc;
    }
    // License color (iRacing's official R/D/C/B/A/Pro tier color) — used as
    // the iRating pill background in the widget. Stored as a decimal int in
    // the YAML; convert to #RRGGBB.
    let licColor = '';
    if (typeof d.LicColor === 'number') {
      licColor = '#' + (d.LicColor & 0xFFFFFF).toString(16).padStart(6, '0');
    } else if (typeof d.LicColor === 'string' && /^\d+$/.test(d.LicColor)) {
      licColor = '#' + (parseInt(d.LicColor, 10) & 0xFFFFFF).toString(16).padStart(6, '0');
    } else if (typeof d.LicColor === 'string' && d.LicColor.startsWith('#')) {
      licColor = d.LicColor;
    }
    // 3-letter manufacturer abbreviation from CarScreenName (e.g.
    // "BMW M4 GT3 EVO" -> "BMW", "Porsche 911 GT3 R" -> "POR"). Avoids
    // shipping any trademarked logo art; the widget just renders the text.
    let mfr = '';
    if (typeof d.CarScreenName === 'string' && d.CarScreenName.length) {
      const first = d.CarScreenName.trim().split(/[\s-]+/)[0] || '';
      mfr = first.slice(0, 3).toUpperCase();
    }
    // Class display name. iRacing's session info exposes CarClassShortName
    // which is sometimes friendly ("GTP") and sometimes not ("IMSA23",
    // "DALLARA P217"). Normalise via a lookup + pattern fallback so the
    // standings widget shows what drivers actually call these classes.
    let rawClassName = '';
    if (typeof d.CarClassShortName === 'string' && d.CarClassShortName) {
      rawClassName = d.CarClassShortName;
    } else if (typeof d.CarClassRelSpeed === 'string' && d.CarClassRelSpeed) {
      rawClassName = d.CarClassRelSpeed;
    }
    const className = normalizeClassName(rawClassName);
    // Override iRacing's CarClassColor with the canonical IMSA palette for
    // known classes (GT3 red, LMP2 blue, GTP amber). Falls back to whatever
    // iRacing sent for unrecognised classes.
    const finalClassColor = resolveClassColor(className, classColor);
    drivers.push({
      idx: d.CarIdx,
      name: typeof d.UserName === 'string' && d.UserName ? d.UserName : ('CarIdx ' + d.CarIdx),
      number: d.CarNumber != null ? String(d.CarNumber) : '',
      iRating: typeof d.IRating === 'number' ? d.IRating : 0,
      licString: typeof d.LicString === 'string' ? d.LicString : '',
      licLevel: typeof d.LicLevel === 'number' ? d.LicLevel : 0,
      licColor,
      classId: typeof d.CarClassID === 'number' ? d.CarClassID : 0,
      classColor: finalClassColor,
      className,
      mfr,
    });
  }
  if (!drivers.length) return null;
  return {
    kind: 'roster',
    myCarIdx: typeof driverInfo.DriverCarIdx === 'number' ? driverInfo.DriverCarIdx : 0,
    estLapTime: typeof driverInfo.DriverCarEstLapTime === 'number' && driverInfo.DriverCarEstLapTime > 0
      ? driverInfo.DriverCarEstLapTime
      : 90,
    drivers,
  };
}
function pushStatus() {
  broadcast({ kind: 'status', iracing: iracingConnected, onTrack });
}
function pushWeather() {
  if (!ir) return;
  try {
    const wSpeed = ir.get(VARS.WIND_VEL)[0];
    const wDir   = ir.get(VARS.WIND_DIR)[0];
    if (typeof wSpeed !== 'number' || typeof wDir !== 'number') return;
    const tTrack = ir.get(VARS.TRACK_TEMP_CREW);
    const tAir   = ir.get(VARS.AIR_TEMP);
    const sTime  = ir.get(VARS.SESSION_TIME_OF_DAY);
    const frame = {
      kind: 'weather',
      windSpeed: wSpeed,
      windDir:   wDir,
      trackTemp: tTrack && typeof tTrack[0] === 'number' ? tTrack[0] : null,
      airTemp:   tAir   && typeof tAir[0]   === 'number' ? tAir[0]   : null,
      simTime:   sTime  && typeof sTime[0]  === 'number' ? sTime[0]  : null,
    };
    lastWeather = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop will surface disconnects */ }
}

function pushRoster() {
  if (!ir) return false;
  try {
    const driverInfo = ir.getSessionInfo ? ir.getSessionInfo(SESSION_DATA_KEYS.DRIVER_INFO) : null;
    const frame = buildRoster(driverInfo);
    if (!frame) return false;
    const isFirst = !lastRoster;
    lastRoster = frame;
    broadcast(frame);
    if (isFirst) console.log('[bridge] roster built: ' + frame.drivers.length + ' drivers, myCarIdx=' + frame.myCarIdx);
    return true;
  } catch (err) {
    console.warn('[bridge] roster build failed:', err.message);
    return false;
  }
}

function pushRelative() {
  if (!ir) return;
  // Skip when not on track — the player is in a menu/garage and overlays
  // are closed anyway. Saves the ~30 Hz cost of reading 8 CarIdx arrays
  // + JSON serialising + broadcasting for nothing.
  if (!onTrack) return;
  if (!hasWidgetClients()) return;  // nobody to render — skip SDK reads too
  // Retry roster every tick until we have one. getSessionInfo() can be empty
  // for the first second or two after iRacing connects (the YAML hasn't been
  // populated yet); without the retry the widget would be stuck "Waiting for
  // grid…" forever.
  if (!lastRoster) pushRoster();
  try {
    // Force a fresh read of shared memory before sampling. The telemetry
    // interval also refreshes at 60 Hz, but if it's ever blocked or
    // behind we'd serve stale data — explicit refresh guarantees freshness.
    if (typeof ir.refreshSharedMemory === 'function') ir.refreshSharedMemory();
    const lapDistPct = ir.get(VARS.CAR_IDX_LAP_DIST_PCT) || [];
    const lap        = ir.get(VARS.CAR_IDX_LAP) || [];
    const inPit      = ir.get(VARS.CAR_IDX_ON_PIT_ROAD) || [];
    const pos        = ir.get(VARS.CAR_IDX_POSITION) || [];
    const estTime    = ir.get(VARS.CAR_IDX_EST_TIME) || [];
    const f2Time     = ir.get(VARS.CAR_IDX_F2_TIME) || [];
    const lastLap    = ir.get(VARS.CAR_IDX_LAST_LAP_TIME) || [];
    const bestLap    = ir.get(VARS.CAR_IDX_BEST_LAP_TIME) || [];
    const cars = [];
    const len = Math.max(lapDistPct.length, lap.length, pos.length, estTime.length);
    for (let i = 0; i < len; i++) {
      const dp = lapDistPct[i];
      const et = estTime[i];
      if (typeof dp !== 'number' || dp < 0) continue;
      if (typeof et !== 'number' || et === 0) continue;
      cars.push({
        idx: i,
        pos: typeof pos[i] === 'number' ? pos[i] : 0,
        lap: typeof lap[i] === 'number' ? lap[i] : 0,
        lapDistPct: dp,
        inPit: !!inPit[i],
        estTime: et,
        f2Time:  typeof f2Time[i]  === 'number' && Number.isFinite(f2Time[i])  ? f2Time[i]  : 0,
        lastLap: typeof lastLap[i] === 'number' && Number.isFinite(lastLap[i]) && lastLap[i] > 0 ? lastLap[i] : 0,
        bestLap: typeof bestLap[i] === 'number' && Number.isFinite(bestLap[i]) && bestLap[i] > 0 ? bestLap[i] : 0,
      });
    }
    const frame = { kind: 'relative', cars, sessionType: getCachedSessionType() };
    lastRelative = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop will surface disconnects */ }
}

// Cache sessionType by SessionNum so we don't YAML-parse 30 times per second.
// Invalidates automatically when iRacing advances to the next session phase
// (practice -> qualify -> race) and on bridge disconnect (see telemetry loop).
let cachedSessionNum = -1;
let cachedSessionType = null;
let cachedTrackLengthM = null;
function getCachedSessionType() {
  try {
    const numArr = ir && ir.get ? ir.get(VARS.SESSION_NUM) : null;
    const num = numArr && typeof numArr[0] === 'number' ? numArr[0] : 0;
    if (num !== cachedSessionNum) {
      cachedSessionNum = num;
      cachedSessionType = detectSessionType();
    }
  } catch (_) { /* swallow — fall through to cached value */ }
  return cachedSessionType;
}

function detectSessionType() {
  if (!ir || !ir.getSessionInfo) return null;
  try {
    const sessionInfo = ir.getSessionInfo(SESSION_DATA_KEYS.SESSION_INFO);
    if (!sessionInfo || !Array.isArray(sessionInfo.Sessions)) return null;
    const numArr = ir.get(VARS.SESSION_NUM);
    const num = numArr && typeof numArr[0] === 'number' ? numArr[0] : 0;
    const sess = sessionInfo.Sessions.find((s) => s && s.SessionNum === num);
    const type = sess && typeof sess.SessionType === 'string' ? sess.SessionType.toLowerCase() : null;
    if (!type) return null;
    if (type.includes('race')) return 'race';
    if (type.includes('qual')) return 'qualify';
    if (type.includes('practice') || type.includes('warmup')) return 'practice';
    return type;
  } catch (_) { return null; }
}

function lapsRemainForSession(sessionType) {
  if (sessionType !== 'race') return null;
  try {
    const lapsRemEx = ir.get(VARS.SESSION_LAPS_REMAIN_EX);
    if (lapsRemEx && typeof lapsRemEx[0] === 'number' && lapsRemEx[0] > 0 && Number.isFinite(lapsRemEx[0])) {
      return Math.floor(lapsRemEx[0]);
    }
    const timeRem = ir.get(VARS.SESSION_TIME_REMAIN);
    const lastLap = ir.get(VARS.LAP_LAST_LAP_TIME);
    if (timeRem && lastLap
        && typeof timeRem[0] === 'number' && timeRem[0] > 0
        && typeof lastLap[0] === 'number' && lastLap[0] > 0) {
      return timeRem[0] / lastLap[0];
    }
  } catch (_) { /* noop */ }
  return null;
}

function pushFuel() {
  if (!ir || !fuelCore) return;
  if (!onTrack) return;  // same reasoning as pushRelative
  if (!hasWidgetClients()) return;
  try {
    const fuelArr = ir.get(VARS.FUEL_LEVEL);
    const lapArr  = ir.get(VARS.LAP_COMPLETED);
    if (!fuelArr || !lapArr) return;
    const current = typeof fuelArr[0] === 'number' && Number.isFinite(fuelArr[0]) ? fuelArr[0] : null;
    const currLap = typeof lapArr[0] === 'number' ? lapArr[0] : null;
    if (current === null || currLap === null) return;

    if (fuelState.lastLapNum === null) {
      fuelState.lastLapNum = currLap;
      fuelState.lastFuelAtLap = current;
    } else if (currLap !== fuelState.lastLapNum) {
      const next = fuelCore.pushLapDelta(
        { lapDeltas: fuelState.lapDeltas },
        fuelState.lastFuelAtLap,
        current,
      );
      fuelState.lapDeltas = next.lapDeltas;
      fuelState.lastFuelAtLap = current;
      fuelState.lastLapNum = currLap;
    }

    const avg = fuelCore.averagePerLap(fuelState.lapDeltas);
    const sessionType = detectSessionType();
    const lapsRemainInSession = lapsRemainForSession(sessionType);
    const lapsLeft = fuelCore.lapsLeftAtPace(current, avg);
    const refuel = fuelCore.refuelToFinish(current, avg, lapsRemainInSession);

    const frame = {
      kind: 'fuel',
      current,
      avgPerLap: avg,
      lapsThisStint: fuelState.lapDeltas.length,
      sessionType,
      lapsRemainInSession,
      lapsLeftAtPace: lapsLeft,
      refuelToFinish: refuel,
    };
    lastFuel = frame;
    broadcast(frame);
  } catch (_) { /* ignore; telemetry loop will surface disconnects */ }
}

function tempOrNull(arr) {
  if (!arr || typeof arr[0] !== 'number' || !Number.isFinite(arr[0])) return null;
  return arr[0];
}

function pushTyres() {
  if (!ir) return;
  if (!onTrack) return;  // skip when player is in menus/garage (same reasoning as pushRelative)
  if (!hasWidgetClients()) return;
  try {
    // iRacing's L_FTEMP_CL/CM/CR are labelled by their position on the car's
    // reference frame: CL = closer to the LEFT side of the car, CR = closer
    // to the RIGHT side. The widget consumes [inner, middle, outer] per tyre,
    // so for left-side tyres CR is the inner (toward car centre) and for
    // right-side tyres CL is the inner. This per-side flip happens here so
    // the widget can render all four tyres with a consistent shape.
    const lfCL = tempOrNull(ir.get(VARS.L_FTEMP_CL));
    const lfCM = tempOrNull(ir.get(VARS.L_FTEMP_CM));
    const lfCR = tempOrNull(ir.get(VARS.L_FTEMP_CR));
    const rfCL = tempOrNull(ir.get(VARS.R_FTEMP_CL));
    const rfCM = tempOrNull(ir.get(VARS.R_FTEMP_CM));
    const rfCR = tempOrNull(ir.get(VARS.R_FTEMP_CR));
    const lrCL = tempOrNull(ir.get(VARS.L_RTEMP_CL));
    const lrCM = tempOrNull(ir.get(VARS.L_RTEMP_CM));
    const lrCR = tempOrNull(ir.get(VARS.L_RTEMP_CR));
    const rrCL = tempOrNull(ir.get(VARS.R_RTEMP_CL));
    const rrCM = tempOrNull(ir.get(VARS.R_RTEMP_CM));
    const rrCR = tempOrNull(ir.get(VARS.R_RTEMP_CR));
    const frame = {
      kind: 'tyres',
      // [inner, middle, outer]
      lf: [lfCR, lfCM, lfCL],   // left-front: CR=inner, CL=outer
      rf: [rfCL, rfCM, rfCR],   // right-front: CL=inner, CR=outer
      lr: [lrCR, lrCM, lrCL],   // left-rear: CR=inner, CL=outer
      rr: [rrCL, rrCM, rrCR],   // right-rear: CL=inner, CR=outer
    };
    lastTyres = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop surfaces disconnects */ }
}

function getCachedTrackLengthM() {
  // WeekendInfo.TrackLength is a string like "4.16 km". Parse once and
  // cache by SessionNum (same trick as getCachedSessionType). Returns
  // null if the YAML isn't ready yet.
  if (cachedTrackLengthM != null) return cachedTrackLengthM;
  if (!ir || !ir.getSessionInfo) return null;
  try {
    const wi = ir.getSessionInfo(SESSION_DATA_KEYS.WEEKEND_INFO);
    if (!wi || typeof wi.TrackLength !== 'string') return null;
    const m = wi.TrackLength.match(/^\s*([\d.]+)\s*km/i);
    if (!m) return null;
    const km = parseFloat(m[1]);
    if (!Number.isFinite(km) || km <= 0) return null;
    cachedTrackLengthM = km * 1000;
    return cachedTrackLengthM;
  } catch (_) { return null; }
}

function pushRadar() {
  if (!ir) return;
  if (!onTrack) return;
  if (!hasWidgetClients()) return;
  if (!lastRoster) return;  // need myCarIdx
  const trackLengthM = getCachedTrackLengthM();
  if (trackLengthM == null) return;  // session YAML not ready
  try {
    const myIdx = lastRoster.myCarIdx;
    const lapDistPct = ir.get(VARS.CAR_IDX_LAP_DIST_PCT) || [];
    if (typeof lapDistPct[myIdx] !== 'number') return;
    const myPct = lapDistPct[myIdx];
    const lrArr = ir.get(VARS.CAR_LEFT_RIGHT);
    const leftRight = lrArr && typeof lrArr[0] === 'number' ? lrArr[0] : 1;
    // Settings: range default 60 m. The widget filters further if the user
    // configured a tighter range — but sending a generous slice keeps the
    // wire format simple and bridge config-free.
    const RANGE_M = 300;
    const cars = [];
    for (let i = 0; i < lapDistPct.length; i++) {
      if (i === myIdx) continue;
      const raw = lapDistPct[i];
      if (typeof raw !== 'number' || raw < 0) continue;
      const distPct = normaliseDistPct(raw - myPct);
      const distM = distPct * trackLengthM;
      if (Math.abs(distM) > RANGE_M) continue;
      cars.push({ idx: i, distPct, distM });
    }
    cars.sort((a, b) => Math.abs(a.distM) - Math.abs(b.distM));
    const frame = { kind: 'radar', cars, leftRight, trackLengthM };
    lastRadar = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop surfaces disconnects */ }
}

wss.on('connection', (ws, req) => {
  clients.add(ws);
  const isWidget = !!(req && req.url && req.url.indexOf('w=1') >= 0);
  if (isWidget) widgetClients.add(ws);
  console.log('[bridge] client connected (' + clients.size + ' total, '
    + widgetClients.size + ' widget)');
  // Send current status (and last known weather / roster / relative) to the new client immediately
  ws.send(JSON.stringify({ kind: 'status', iracing: iracingConnected, onTrack }));
  if (lastWeather)  ws.send(JSON.stringify(lastWeather));
  if (lastRoster)   ws.send(JSON.stringify(lastRoster));
  if (lastRelative) ws.send(JSON.stringify(lastRelative));
  if (lastFuel)     ws.send(JSON.stringify(lastFuel));
  if (lastTyres)    ws.send(JSON.stringify(lastTyres));
  if (lastRadar)    ws.send(JSON.stringify(lastRadar));
  ws.on('close', () => {
    clients.delete(ws);
    widgetClients.delete(ws);
    console.log('[bridge] client gone (' + clients.size + ' total, '
      + widgetClients.size + ' widget)');
  });
});

console.log('bridge listening on ws://' + HOST + ':' + PORT);

// Poll loop: try to connect to iRacing; once connected, stream telemetry at 60 Hz.
// If iRacing is not running, IRSDK.connect() throws — we retry every second.
let ir = null;
let telemetryInterval = null;
let weatherInterval = null;

async function tryConnect() {
  if (retrying) return;
  retrying = true;
  try {
    ir = await IRSDK.connect();
    retrying = false;
    iracingConnected = true;
    console.log('[bridge] iRacing connected');
    if (!fuelCore) {
      try { fuelCore = await import('../desktop/fuel-core.js'); }
      catch (err) { console.warn('[bridge] fuel-core failed to load:', err.message); }
    }
    pushStatus();
    pushWeather();
    weatherInterval = setInterval(pushWeather, 500);
    pushRoster();
    pushRelative();
    // Rate-tuned for iRacing FPS: each push wakes the bridge, reads SDK
    // shared memory, JSON-stringifies, and broadcasts. The Standings and
    // Relative widgets already throttle their renders to 5 Hz, so 30 Hz
    // bridge sends were wasted work. 10 Hz keeps gaps visibly fresh while
    // saving ~67 % of bridge CPU on this path.
    relativeInterval = setInterval(pushRelative, 100);
    pushFuel();
    // Fuel changes one delta per lap — 1 Hz is plenty for the readout to
    // stay current and saves another timer wake.
    fuelInterval = setInterval(pushFuel, 1000);
    pushTyres();
    // Tyre temps change on the order of seconds; 2 Hz is the slowest
    // rate that still feels live for the color-band transitions.
    tyresInterval = setInterval(pushTyres, 500);
    pushRadar();
    // Radar at 5 Hz keeps the side-bar / proximity-block updates feeling
    // real-time without the 10 Hz of CarLeftRight + 12-channel reads.
    radarInterval = setInterval(pushRadar, 200);
    startTelemetry();
  } catch {
    // iRacing not running yet — try again in 1 s
    setTimeout(() => { retrying = false; tryConnect(); }, 1000);
  }
}

function startTelemetry() {
  telemetryInterval = setInterval(() => {
    try {
      // Detect a clean iRacing exit: refreshSharedMemory doesn't always throw
      // when the process disappears (the mapped page can stay valid for a
      // while), so explicitly check the SDK's connection status each tick.
      if (typeof ir.isConnected === 'function' && !ir.isConnected()) {
        throw new Error('iRacing disconnected (isConnected returned false)');
      }
      ir.refreshSharedMemory();
      const nowOnTrack = !!(ir.get(VARS.IS_ON_TRACK)[0]);
      if (nowOnTrack !== onTrack) {
        onTrack = nowOnTrack;
        pushStatus();
      }
      if (!nowOnTrack) return;
      // No widget is rendering Inputs/Wind — skip the per-tick channel reads,
      // formatting, and broadcast. Status + heartbeat (the on-track toggle
      // above) is enough for main to keep overlays in the right state.
      if (!hasWidgetClients()) return;

      const rawThr = ir.get(VARS.THROTTLE)[0];
      const rawBrk = ir.get(VARS.BRAKE)[0];
      const rawClt = ir.get(VARS.CLUTCH)[0];
      const rawStr = ir.get(VARS.STEERING_WHEEL_ANGLE)[0];
      const rawYaw = ir.get(VARS.YAW_NORTH)[0];
      const thr = typeof rawThr === 'number' ? Math.max(0, Math.min(1, rawThr)) : 0;
      const brk = typeof rawBrk === 'number' ? Math.max(0, Math.min(1, rawBrk)) : 0;
      // iRacing's CLUTCH is "clutch position" where 1 = released, 0 = pressed.
      // The driver-facing meaning is press amount, so we invert: 1 = pressed.
      const clt = typeof rawClt === 'number' ? Math.max(0, Math.min(1, 1 - rawClt)) : 0;
      const str = typeof rawStr === 'number' && Number.isFinite(rawStr) ? rawStr : 0;
      const yaw = typeof rawYaw === 'number' && Number.isFinite(rawYaw) ? rawYaw : 0;

      broadcast({
        t: Date.now(),
        thr: Math.round(thr * 100) / 100,
        brk: Math.round(brk * 100) / 100,
        clt: Math.round(clt * 100) / 100,
        str: Math.round(str * 1000) / 1000,
        yaw: Math.round(yaw * 1000) / 1000,
        onTrack: true,
      });
    } catch (err) {
      // iRacing disconnected mid-session
      clearInterval(telemetryInterval);
      telemetryInterval = null;
      if (weatherInterval)  { clearInterval(weatherInterval);  weatherInterval  = null; }
      if (relativeInterval) { clearInterval(relativeInterval); relativeInterval = null; }
      if (fuelInterval)     { clearInterval(fuelInterval);     fuelInterval     = null; }
      if (tyresInterval)    { clearInterval(tyresInterval);    tyresInterval    = null; }
      if (radarInterval)    { clearInterval(radarInterval);    radarInterval    = null; }
      lastWeather = null;
      lastRoster = null;
      lastRelative = null;
      lastFuel = null;
      lastTyres = null;
      lastRadar = null;
      cachedSessionNum = -1;
      cachedSessionType = null;
      cachedTrackLengthM = null;
      fuelState.lapDeltas = [];
      fuelState.lastFuelAtLap = null;
      fuelState.lastLapNum = null;
      ir = null;
      iracingConnected = false;
      onTrack = false;
      console.log('[bridge] iRacing disconnected:', err.message);
      pushStatus();
      setTimeout(tryConnect, 1000);
    }
  }, 1000 / 20); // 20 Hz — telemetry covers throttle/brake/clutch/steer.
                 // 20 Hz still reads as smooth on the Inputs trace and
                 // saves another ~33 % of the per-tick refreshSharedMemory.
}

tryConnect();

process.on('SIGINT', () => {
  console.log('[bridge] shutting down');
  try { wss.close(); } catch (_) {}
  process.exit(0);
});
