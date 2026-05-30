// scripts/live/mock-bridge.js
// Stand-in for the real bridge: fabricates throttle/brake frames so the Live
// page can be developed and demoed without iRacing running.
// Run with:  node scripts/live/mock-bridge.js   (or  npm run live-mock)
import { WebSocketServer } from 'ws';

const PORT = 8088;
const HOST = '127.0.0.1';

const wss = new WebSocketServer({ port: PORT, host: HOST });
const clients = new Set();

wss.on('connection', (ws) => {
  clients.add(ws);
  console.log('[mock] client connected (' + clients.size + ' total)');
  ws.on('close', () => { clients.delete(ws); console.log('[mock] client gone (' + clients.size + ' total)'); });
});

console.log('mock-bridge listening on ws://' + HOST + ':' + PORT);

const t0 = Date.now();
setInterval(() => {
  const now = Date.now();
  const phase = (now - t0) / 1000;
  // throttle: slow sine biased high
  const thr = Math.max(0, Math.min(1, 0.65 + 0.35 * Math.sin(phase * 0.6)));
  // brake: occasional stabs
  const brk = Math.sin(phase * 0.4) > 0.85 ? 0.8 : 0;
  const frame = {
    t: now,
    thr: Math.round(thr * 100) / 100,
    brk: Math.round(brk * 100) / 100,
    onTrack: true,
  };
  const msg = JSON.stringify(frame);
  for (const c of clients) if (c.readyState === 1) c.send(msg);
}, 1000 / 60);
