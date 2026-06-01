// scripts/live/bridge.js
// Reads live iRacing telemetry via @emiliosp/node-iracing-sdk and broadcasts
// { t, thr, brk, onTrack } frames on ws://127.0.0.1:8088 at ~60 Hz.
// Run with:  node scripts/live/bridge.js   (or  npm run live)
//
// Wire format:
//   status frame:    { kind: 'status',   iracing: bool, onTrack: bool }
//   telemetry frame: { t: ms, thr: 0-1, brk: 0-1, onTrack: true }
//   weather frame:   { kind: 'weather',  windSpeed: m/s, windDir: rad } — every ~500 ms
//   roster frame:    { kind: 'roster',   myCarIdx, estLapTime, drivers: [...] } — on connect / new clients
//   relative frame:  { kind: 'relative', cars: [{idx,pos,lap,lapDistPct,inPit,estTime}] } — every 500 ms
import { WebSocketServer } from 'ws';
import { IRSDK, VARS } from '@emiliosp/node-iracing-sdk';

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

function ymlField(block, key) {
  const m = block.match(new RegExp('\\n\\s*' + key + ':\\s*(.*)'));
  return m ? m[1].trim() : null;
}

function buildRosterFromSessionInfo(yamlOrObj, playerCarIdx, estLapTime) {
  let yaml;
  if (typeof yamlOrObj === 'string') yaml = yamlOrObj;
  else if (yamlOrObj && typeof yamlOrObj === 'object') yaml = JSON.stringify(yamlOrObj);
  else return null;
  const drivers = [];
  const blocks = yaml.split(/\n\s*-\s*CarIdx:\s*/).slice(1);
  for (const b of blocks) {
    const idx = parseInt(b, 10);
    if (!Number.isFinite(idx)) continue;
    const name    = ymlField(b, 'UserName') || ('CarIdx ' + idx);
    const number  = ymlField(b, 'CarNumber') || '';
    const irRaw   = ymlField(b, 'IRating');
    const iRating = irRaw ? parseInt(irRaw, 10) : 0;
    const classId = parseInt(ymlField(b, 'CarClassID') || '0', 10);
    let classColor = ymlField(b, 'CarClassColor') || '';
    if (/^\d+$/.test(classColor)) {
      const n = parseInt(classColor, 10) & 0xFFFFFF;
      classColor = '#' + n.toString(16).padStart(6, '0');
    } else if (!classColor.startsWith('#')) {
      classColor = '';
    }
    drivers.push({ idx, name, number, iRating, classId, classColor });
  }
  if (!drivers.length) return null;
  return {
    kind: 'roster',
    myCarIdx: Number.isFinite(playerCarIdx) ? playerCarIdx : 0,
    estLapTime: Number.isFinite(estLapTime) && estLapTime > 0 ? estLapTime : 90,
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
    const frame = { kind: 'weather', windSpeed: wSpeed, windDir: wDir };
    lastWeather = frame;
    broadcast(frame);
  } catch (_) { /* ignore — telemetry loop will surface disconnects */ }
}

function pushRoster() {
  if (!ir) return false;
  try {
    const info = ir.getSessionInfo ? ir.getSessionInfo() : null;
    if (!info) return false;
    const playerCarIdx = ir.get(VARS.PLAYER_CAR_IDX)[0];
    const lbl = ir.get(VARS.LAP_BEST_LAP_TIME);
    const estLapTime = lbl && typeof lbl[0] === 'number' && lbl[0] > 0 ? lbl[0] : 90;
    const frame = buildRosterFromSessionInfo(info, playerCarIdx, estLapTime);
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
    const lapDistPct = ir.get(VARS.CAR_IDX_LAP_DIST_PCT) || [];
    const lap        = ir.get(VARS.CAR_IDX_LAP) || [];
    const inPit      = ir.get(VARS.CAR_IDX_ON_PIT_ROAD) || [];
    const pos        = ir.get(VARS.CAR_IDX_POSITION) || [];
    const estTime    = ir.get(VARS.CAR_IDX_EST_TIME) || [];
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
    relativeInterval = setInterval(pushRelative, 500);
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
      const thr = typeof rawThr === 'number' ? Math.max(0, Math.min(1, rawThr)) : 0;
      const brk = typeof rawBrk === 'number' ? Math.max(0, Math.min(1, rawBrk)) : 0;

      broadcast({
        t: Date.now(),
        thr: Math.round(thr * 100) / 100,
        brk: Math.round(brk * 100) / 100,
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
