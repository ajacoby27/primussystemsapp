// scripts/live/bridge.js
// Reads live iRacing telemetry via @emiliosp/node-iracing-sdk and broadcasts
// { t, thr, brk, onTrack } frames on ws://127.0.0.1:8088 at ~60 Hz.
// Run with:  node scripts/live/bridge.js   (or  npm run live)
//
// Wire format:
//   status frame:    { kind: 'status',   iracing: bool, onTrack: bool }
//   telemetry frame: { t: ms, thr: 0-1, brk: 0-1, clt: 0-1, str: rad, onTrack: true, yaw: rad }
//   weather frame:   { kind: 'weather',  windSpeed: m/s, windDir: rad, trackTemp: C, airTemp: C, simTime: sec } — every ~500 ms
//   roster frame:    { kind: 'roster',   myCarIdx, estLapTime, drivers: [...] } — on connect / new clients
//   relative frame:  { kind: 'relative', cars: [{idx,pos,lap,lapDistPct,inPit,estTime,f2Time,lastLap}] } — every 33 ms (30 Hz)
import { WebSocketServer } from 'ws';
import { IRSDK, VARS, SESSION_DATA_KEYS } from '@emiliosp/node-iracing-sdk';

const PORT = 8088;
const HOST = '127.0.0.1';

const wss = new WebSocketServer({ port: PORT, host: HOST });
const clients = new Set();

function broadcast(obj) {
  const msg = JSON.stringify(obj);
  for (const c of clients) if (c.readyState === 1) c.send(msg);
}

let iracingConnected = false;
let onTrack = false;
let retrying = false;
let lastWeather = null;   // { windSpeed, windDir } — cached so reconnecting clients get it
let lastRoster = null;    // { kind:'roster', myCarIdx, estLapTime, drivers }
let lastRelative = null;  // { kind:'relative', cars }
let relativeInterval = null;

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
    drivers.push({
      idx: d.CarIdx,
      name: typeof d.UserName === 'string' && d.UserName ? d.UserName : ('CarIdx ' + d.CarIdx),
      number: d.CarNumber != null ? String(d.CarNumber) : '',
      iRating: typeof d.IRating === 'number' ? d.IRating : 0,
      licString: typeof d.LicString === 'string' ? d.LicString : '',
      licLevel: typeof d.LicLevel === 'number' ? d.LicLevel : 0,
      licColor,
      classId: typeof d.CarClassID === 'number' ? d.CarClassID : 0,
      classColor,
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
      });
    }
    const frame = { kind: 'relative', cars };
    lastRelative = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop will surface disconnects */ }
}

wss.on('connection', (ws) => {
  clients.add(ws);
  console.log('[bridge] client connected (' + clients.size + ' total)');
  // Send current status (and last known weather / roster / relative) to the new client immediately
  ws.send(JSON.stringify({ kind: 'status', iracing: iracingConnected, onTrack }));
  if (lastWeather)  ws.send(JSON.stringify(lastWeather));
  if (lastRoster)   ws.send(JSON.stringify(lastRoster));
  if (lastRelative) ws.send(JSON.stringify(lastRelative));
  ws.on('close', () => {
    clients.delete(ws);
    console.log('[bridge] client gone (' + clients.size + ' total)');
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
    pushStatus();
    pushWeather();
    weatherInterval = setInterval(pushWeather, 500);
    pushRoster();
    pushRelative();
    // 30 Hz keeps the Relative gaps responsive without significantly more
    // bandwidth on localhost. Same data shape as before.
    relativeInterval = setInterval(pushRelative, 33);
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
      lastWeather = null;
      lastRoster = null;
      lastRelative = null;
      ir = null;
      iracingConnected = false;
      onTrack = false;
      console.log('[bridge] iRacing disconnected:', err.message);
      pushStatus();
      setTimeout(tryConnect, 1000);
    }
  }, 1000 / 60);
}

tryConnect();

process.on('SIGINT', () => {
  console.log('[bridge] shutting down');
  try { wss.close(); } catch (_) {}
  process.exit(0);
});
