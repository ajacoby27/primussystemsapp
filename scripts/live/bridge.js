// scripts/live/bridge.js
// Reads live iRacing telemetry via @emiliosp/node-iracing-sdk and broadcasts
// { t, thr, brk, onTrack } frames on ws://127.0.0.1:8088 at ~60 Hz.
// Run with:  node scripts/live/bridge.js   (or  npm run live)
//
// Wire format (same as mock-bridge.js):
//   status frame:    { kind: 'status',  iracing: bool, onTrack: bool }
//   telemetry frame: { t: ms, thr: 0-1, brk: 0-1, onTrack: true }
//   weather frame:   { kind: 'weather', windSpeed: m/s, windDir: rad } — every ~5 s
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
let lastWeather = null; // { windSpeed, windDir } — cached so reconnecting clients get it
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

wss.on('connection', (ws) => {
  clients.add(ws);
  console.log('[bridge] client connected (' + clients.size + ' total)');
  // Send current status (and last known weather) to the new client immediately
  ws.send(JSON.stringify({ kind: 'status', iracing: iracingConnected, onTrack }));
  if (lastWeather) ws.send(JSON.stringify(lastWeather));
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
    weatherInterval = setInterval(pushWeather, 5000);
    startTelemetry();
  } catch {
    // iRacing not running yet — try again in 1 s
    setTimeout(() => { retrying = false; tryConnect(); }, 1000);
  }
}

function startTelemetry() {
  telemetryInterval = setInterval(() => {
    try {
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
      if (weatherInterval) { clearInterval(weatherInterval); weatherInterval = null; }
      lastWeather = null;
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
