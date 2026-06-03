// main.cjs
// Electron main process for Primus Systems.
// Sub-project #2: auto-spawn the bridge + watcher as managed children,
// route their logs to %APPDATA%/Primus/logs/, surface health via IPC.
const { app, BrowserWindow, ipcMain, shell, globalShortcut, screen } = require('electron');
const { fork, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { WebSocket } = require('ws');

// Refuse to start a second Primus. The supervisor (bridge + watcher) and the
// overlay BrowserWindows are all owned by this process; if a second instance
// launches it would spawn a parallel set of overlays on top of the existing
// ones — that's the "I have two of everything" bug the user reported.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

const CHILDREN = {
  bridge:  { script: path.join(__dirname, 'scripts', 'live',      'bridge.js') },
  watcher: { script: path.join(__dirname, 'scripts', 'telemetry', 'watch.js') },
};

// ESM helpers imported dynamically (main.cjs is CommonJS).
let supervisorCore = null;
let logWriter = null;
let lapsLibrary = null;
let overlayState = null;
const helpersReady = (async () => {
  supervisorCore = await import('./scripts/desktop/supervisor-core.js');
  logWriter      = await import('./scripts/desktop/log-writer.js');
  lapsLibrary    = await import('./scripts/desktop/laps-library.js');
  overlayState   = await import('./scripts/desktop/overlay-state.js');
})();

const LOGS_DIR = path.join(app.getPath('userData'), 'logs');
function logPathFor(name) {
  return path.join(LOGS_DIR, `${name}.log`);
}

let mainWindow = null;
const supervisors = {};
let isQuitting = false;

function pushStatus(sup) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const now = Date.now();
  mainWindow.webContents.send('primus:status', {
    name: sup.name,
    state: sup.state,
    restartsLeft: supervisorCore ? supervisorCore.restartsLeft(sup.crashTimes, now) : 0,
    exitCode: sup.lastExitCode ?? null,
  });
}

function safeAppendLog(name, stream, message) {
  if (!logWriter) return;
  try {
    logWriter.appendLine(logPathFor(name), stream, message);
  } catch (_) {
    // never let a log failure crash the main process
  }
}

// Drop a Windows process's priority class to BelowNormal so iRacing
// (NormalPriorityClass) wins CPU scheduling under contention. Fire-and-
// forget PowerShell call — overlays still render at their normal rate
// when the CPU has headroom; the throttling only kicks in when iRacing
// is actually competing for cores.
function lowerProcessPriority(pid) {
  if (process.platform !== 'win32') return;
  if (typeof pid !== 'number' || pid <= 0) return;
  try {
    const ps = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `try { (Get-Process -Id ${pid} -ErrorAction Stop).PriorityClass = 'BelowNormal' } catch {}`,
      ],
      { windowsHide: true, stdio: 'ignore' },
    );
    ps.on('error', () => { /* swallow — best effort */ });
  } catch (_) { /* swallow */ }
}

class ChildSupervisor {
  constructor(name, scriptPath) {
    this.name = name;
    this.scriptPath = scriptPath;
    this.child = null;
    this.crashTimes = [];
    this.shutdownRequested = false;
    this.restartTimer = null;
    this.state = 'starting';
    this.lastExitCode = null;
  }

  start() {
    this.state = 'starting';
    pushStatus(this);
    try {
      this.child = fork(this.scriptPath, [], {
        silent: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      });
    } catch (err) {
      safeAppendLog(this.name, 'supervisor', `fork() failed: ${err.message}`);
      this.handleExit(1, null);
      return;
    }
    this.child.stdout.on('data', (buf) => this._pipeStream('stdout', buf));
    this.child.stderr.on('data', (buf) => this._pipeStream('stderr', buf));
    this.child.on('exit', (code, signal) => this.handleExit(code, signal));
    this.state = 'running';
    pushStatus(this);
  }

  _pipeStream(stream, buf) {
    const text = buf.toString('utf8');
    for (const line of text.split('\n')) {
      if (line.length > 0) safeAppendLog(this.name, stream, line);
    }
  }

  handleExit(code, signal) {
    this.child = null;
    this.lastExitCode = code;
    safeAppendLog(
      this.name,
      'supervisor',
      `child exited (code ${code}, signal ${signal})`,
    );
    if (this.shutdownRequested) {
      this.state = 'dead';
      pushStatus(this);
      return;
    }
    const now = Date.now();
    this.crashTimes.push(now);
    if (supervisorCore && supervisorCore.shouldRestart(this, now)) {
      const left = supervisorCore.restartsLeft(this.crashTimes, now);
      safeAppendLog(
        this.name,
        'supervisor',
        `restart scheduled in ${supervisorCore.RESTART_DELAY_MS} ms (${left} restart(s) left)`,
      );
      this.state = 'restarting';
      pushStatus(this);
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        this.start();
      }, supervisorCore.RESTART_DELAY_MS);
    } else {
      safeAppendLog(this.name, 'supervisor', `giving up after ${this.crashTimes.length} crash(es)`);
      this.state = 'dead';
      pushStatus(this);
    }
  }

  stop() {
    this.shutdownRequested = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.child) {
      try { this.child.kill(); } catch (_) {}
    }
  }
}

function ensureLogsDir() {
  try {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  } catch (err) {
    console.error('[primus] could not create logs dir:', LOGS_DIR, err.message);
  }
}

function startSupervisors() {
  for (const [name, cfg] of Object.entries(CHILDREN)) {
    supervisors[name] = new ChildSupervisor(name, cfg.script);
    supervisors[name].start();
  }
}

function stopAllSupervisors() {
  return new Promise((resolve) => {
    const live = Object.values(supervisors).filter((s) => s.child);
    if (live.length === 0) return resolve();
    let remaining = live.length;
    const done = () => {
      remaining--;
      if (remaining === 0) resolve();
    };
    for (const sup of live) {
      const c = sup.child;
      const t = setTimeout(() => {
        try { c.kill('SIGKILL'); } catch (_) {}
        done();
      }, 2000);
      c.once('exit', () => {
        clearTimeout(t);
        done();
      });
      sup.stop();
    }
  });
}

async function gracefulQuit() {
  if (isQuitting) return;
  isQuitting = true;
  globalShortcut.unregisterAll();
  closeAllOverlays();
  await stopAllSupervisors();
  app.exit(0);
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'Primus Systems',
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#0f0f14',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
    // Closing the main Primus window quits the whole app — otherwise the
    // overlays would keep running with no UI to control them. Skip if a
    // shutdown is already in progress (gracefulQuit was triggered).
    if (!isQuitting) gracefulQuit();
  });
  // Re-emit current statuses when the renderer (re)loads, so the status
  // bar reflects reality after F5 / DevTools reload.
  mainWindow.webContents.on('did-finish-load', () => {
    for (const sup of Object.values(supervisors)) pushStatus(sup);
    pushIracingState();
    mainWindow.webContents.send('primus:units', getUnits());
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

ipcMain.handle('primus:openLog', async (_event, name) => {
  if (!CHILDREN[name]) return 'unknown child';
  return shell.openPath(logPathFor(name));
});

ipcMain.handle('primus:listLaps', async () => {
  if (!lapsLibrary) return [];
  const dir = lapsLibrary.resolveLapsDir();
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch (_) { return []; }
  const out = [];
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    if (name.startsWith('_')) continue; // skip the watcher's _processed.json
    const full = path.join(dir, name);
    let stat;
    try { stat = fs.statSync(full); } catch (_) { continue; }
    if (!stat.isFile()) continue;
    let text;
    try { text = fs.readFileSync(full, 'utf8'); } catch (_) { continue; }
    try {
      out.push(lapsLibrary.parseLapMetadata(name, stat.mtimeMs, text));
    } catch (err) {
      console.warn('[laps] skipping', name + ':', err.message);
    }
  }
  out.sort(lapsLibrary.compareLapsByDateDesc);
  return out;
});

function safeJoinInLapsDir(filename) {
  if (typeof filename !== 'string' || !filename) return null;
  const base = path.basename(filename); // neutralise traversal
  if (!base.endsWith('.json') || base.startsWith('_')) return null;
  const dir = lapsLibrary ? lapsLibrary.resolveLapsDir() : null;
  if (!dir) return null;
  const full = path.join(dir, base);
  if (path.dirname(full) !== dir) return null; // belt-and-braces
  return full;
}

ipcMain.handle('primus:readLap', async (_event, filename) => {
  const full = safeJoinInLapsDir(filename);
  if (!full) return { error: 'invalid filename' };
  try {
    const text = fs.readFileSync(full, 'utf8');
    return JSON.parse(text);
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('primus:deleteLap', async (_event, filename) => {
  const full = safeJoinInLapsDir(filename);
  if (!full) return { error: 'invalid filename' };
  try {
    fs.unlinkSync(full);
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

// ── Overlay manager (sub-project #4) ───────────────────────────────────
const overlays = {};        // name -> BrowserWindow
const previewTimers = {};   // name -> timeout — auto-close after preview idle
const PREVIEW_IDLE_MS = 10000;
let overlayEditMode = false;
let iracingActive = false;  // last known iRacing presence from the bridge
let onTrackActive = false;  // last known on-track (driving) state from the bridge
let bridgeWs = null;
let bridgeReconnectTimer = null;

function overlayStateFile() {
  return path.join(app.getPath('userData'), 'overlay-state.json');
}

function loadOverlayState() {
  if (!overlayState) return {};
  try {
    const text = fs.readFileSync(overlayStateFile(), 'utf8');
    return overlayState.loadAll(text);
  } catch (_) {
    return {};
  }
}

function saveOverlayState(stateMap) {
  if (!overlayState) return;
  try {
    fs.writeFileSync(overlayStateFile(), overlayState.serialise(stateMap));
  } catch (err) {
    console.warn('[overlay] could not save state:', err.message);
  }
}

function applyEditModeToWindow(win) {
  if (!win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(!overlayEditMode, { forward: true });
  win.webContents.send('overlay:editMode', overlayEditMode);
}

function setOverlayEditMode(on) {
  overlayEditMode = !!on;
  for (const w of Object.values(overlays)) applyEditModeToWindow(w);
  updateOverlayVisibility();
  return overlayEditMode;
}

function openOverlay(name) {
  if (!overlayState) return false;
  if (overlays[name] && !overlays[name].isDestroyed()) {
    overlays[name].focus();
    return true;
  }
  const all = loadOverlayState();
  const def = overlayState.defaultFor(name);
  const saved = all[name] ? { ...def, ...all[name] } : def;
  const display = screen.getPrimaryDisplay().workArea;
  const clamped = overlayState.clampToScreen(saved, display);

  // Pick an initial position when none was saved (top-right corner).
  let x = clamped.x;
  let y = clamped.y;
  if (x === null) x = display.x + display.width - clamped.w - 60;
  if (y === null) y = display.y + 60;

  const win = new BrowserWindow({
    x, y,
    width: clamped.w,
    height: clamped.h,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    hasShadow: false,
    resizable: true,
    skipTaskbar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'overlay-preload.cjs'),
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');

  let saveTimer = null;
  const queueSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (win.isDestroyed()) return;
      const bounds = win.getBounds();
      const state = loadOverlayState();
      state[name] = { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height };
      saveOverlayState(state);
    }, 500);
  };
  win.on('move', queueSave);
  win.on('resize', queueSave);

  win.on('closed', () => {
    if (saveTimer) clearTimeout(saveTimer);
    delete overlays[name];
  });

  win.loadFile(path.join(__dirname, 'widgets', name + '.html'));
  win.webContents.on('did-finish-load', () => {
    applyEditModeToWindow(win);
    win.webContents.send('primus:units', getUnits());
    broadcastOverlayConfig(name);
    // Drop the renderer's process priority so iRacing wins CPU under
    // contention. Best-effort — if the call fails (PowerShell missing,
    // PID race on close, etc.) the overlay just runs at normal priority.
    try {
      const pid = win.webContents.getOSProcessId();
      if (pid) lowerProcessPriority(pid);
    } catch (_) { /* not fatal */ }
  });

  overlays[name] = win;
  return true;
}

function closeOverlay(name) {
  const w = overlays[name];
  if (w && !w.isDestroyed()) w.destroy();
  cancelPreviewAutoClose(name);
}

function cancelPreviewAutoClose(name) {
  if (previewTimers[name]) {
    clearTimeout(previewTimers[name]);
    previewTimers[name] = null;
  }
}

function schedulePreviewAutoClose(name) {
  cancelPreviewAutoClose(name);
  previewTimers[name] = setTimeout(() => {
    previewTimers[name] = null;
    // Skip auto-close if the overlay is being shown for a "real" reason.
    if (iracingActive && onTrackActive) return;
    if (overlayEditMode) return;
    closeOverlay(name);
  }, PREVIEW_IDLE_MS);
}

ipcMain.handle('primus:openOverlay', async (_event, name) => {
  return openOverlay(name);
});

ipcMain.handle('primus:closeOverlay', async (_event, name) => {
  closeOverlay(name);
  return true;
});

ipcMain.handle('primus:setOverlayEditMode', async (_event, on) => {
  return setOverlayEditMode(on);
});

ipcMain.handle('primus:overlayIsOpen', async (_event, name) => {
  return !!(overlays[name] && !overlays[name].isDestroyed());
});

ipcMain.handle('primus:overlayEditMode', async () => overlayEditMode);

ipcMain.on('primus:overlayCloseSelf', (event) => {
  const senderWin = BrowserWindow.fromWebContents(event.sender);
  for (const [name, w] of Object.entries(overlays)) {
    if (w === senderWin) closeOverlay(name);
  }
});

function registerOverlayHotkey() {
  const ok = globalShortcut.register('CommandOrControl+Shift+O', () => {
    setOverlayEditMode(!overlayEditMode);
  });
  if (!ok) console.warn('[overlay] could not register Ctrl+Shift+O — may be in use by another app');
  // DevTools shortcut — opens devtools on whichever Primus window is focused
  // (main page or any overlay). Global so it works even when iRacing has
  // focus over Primus.
  const dt = globalShortcut.register('CommandOrControl+Shift+I', () => {
    const focused = BrowserWindow.getFocusedWindow();
    const target = focused && focused.webContents ? focused : mainWindow;
    if (target && target.webContents) target.webContents.toggleDevTools();
  });
  if (!dt) console.warn('[overlay] could not register Ctrl+Shift+I devtools shortcut');
}

function closeAllOverlays() {
  for (const name of Object.keys(overlays)) closeOverlay(name);
}

// ── Enabled-pref + iRacing-aware auto open/close ───────────────────────
function isOverlayEnabled(name) {
  const state = loadOverlayState();
  return !!(state && state._enabled && state._enabled[name]);
}

function setOverlayEnabledPref(name, on) {
  const state = loadOverlayState();
  if (!state._enabled) state._enabled = {};
  state._enabled[name] = !!on;
  saveOverlayState(state);
}

function openAllEnabledOverlays() {
  const state = loadOverlayState();
  if (!state || !state._enabled) return;
  for (const name of Object.keys(state._enabled)) {
    if (state._enabled[name]) openOverlay(name);
  }
}

function pushIracingState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('primus:iracingState', {
    iracing: iracingActive,
    onTrack: onTrackActive,
  });
}

function updateOverlayVisibility() {
  // Overlays follow the player's "in the cockpit, driving" state — they
  // appear when iRacing is running AND the car is on track, and they
  // disappear when the user Escapes back to the iRacing menu/garage.
  // Exception: while the user is actively adjusting (edit mode on), leave
  // any open overlays alone so the user isn't fighting the app.
  if (iracingActive && onTrackActive) {
    for (const name of Object.keys(previewTimers)) cancelPreviewAutoClose(name);
    openAllEnabledOverlays();
    return;
  }
  if (overlayEditMode) return;
  closeAllOverlays();
}

function setIracingActive(on) {
  if (iracingActive === !!on) return;
  iracingActive = !!on;
  // Losing iRacing also means we are no longer on track.
  if (!iracingActive && onTrackActive) onTrackActive = false;
  pushIracingState();
  updateOverlayVisibility();
}

function setOnTrackActive(on) {
  if (onTrackActive === !!on) return;
  onTrackActive = !!on;
  pushIracingState();
  updateOverlayVisibility();
}

function connectToBridge() {
  if (bridgeWs) return;
  let ws;
  try { ws = new WebSocket('ws://127.0.0.1:8088'); }
  catch (_) { scheduleBridgeReconnect(); return; }
  bridgeWs = ws;
  ws.on('message', (data) => {
    // Cheap text-level filter before paying for JSON.parse — the bridge sends
    // ~10 Hz of `relative`/`radar`/`weather`/`fuel` frames that this process
    // doesn't care about. Parsing each one for a one-byte kind check wastes
    // ~10k allocations/s in the main process.
    const str = String(data);
    const isStatus = str.startsWith('{"kind":"status"');
    if (str.startsWith('{"t":')) {
      // Telemetry frame — sent only while on track. Acts as a heartbeat.
      // Skip JSON.parse: presence alone is the signal.
      if (!iracingActive)  setIracingActive(true);
      if (!onTrackActive)  setOnTrackActive(true);
      return;
    }
    if (!isStatus) return;  // ignore relative/fuel/radar/weather frames
    let o;
    try { o = JSON.parse(str); } catch (_) { return; }
    setIracingActive(!!o.iracing);
    if (o.iracing) setOnTrackActive(!!o.onTrack);
    else            setOnTrackActive(false);
  });
  ws.on('close', () => {
    if (bridgeWs !== ws) return;
    bridgeWs = null;
    setIracingActive(false);
    scheduleBridgeReconnect();
  });
  ws.on('error', () => { try { ws.close(); } catch (_) {} });
}

function scheduleBridgeReconnect() {
  if (bridgeReconnectTimer) return;
  bridgeReconnectTimer = setTimeout(() => {
    bridgeReconnectTimer = null;
    connectToBridge();
  }, 2000);
}

ipcMain.handle('primus:setOverlayEnabled', async (_event, name, on) => {
  setOverlayEnabledPref(name, on);
  if (on && iracingActive) openOverlay(name);
  if (!on) closeOverlay(name);
  return !!on;
});

ipcMain.handle('primus:overlayEnabled', async (_event, name) => isOverlayEnabled(name));

ipcMain.handle('primus:iracingState', async () => iracingActive);

// ── Per-overlay visual settings (opacity / bg / highlight) ─────────────
function getOverlayConfig(name) {
  if (!overlayState) return { bg: '#080c16', opacity: 0.55, hl: '#A78BFA' };
  const state = loadOverlayState();
  return overlayState.settingsFor(state, name);
}

function broadcastOverlayConfig(name) {
  const w = overlays[name];
  if (!w || w.isDestroyed()) return;
  w.webContents.send('overlay:config', getOverlayConfig(name));
}

ipcMain.handle('primus:getOverlayConfig', async (_event, name) => getOverlayConfig(name));

ipcMain.handle('primus:setOverlayConfig', async (_event, name, partial) => {
  if (!overlayState) return false;
  const state = loadOverlayState();
  const next = overlayState.mergeSettings(state, name, partial);
  saveOverlayState(next);
  // Open the overlay if closed so the user sees a live preview of the new
  // setting without having to drive. Auto-close after PREVIEW_IDLE_MS of
  // inactivity unless iRacing is on track or edit mode is on.
  const wasClosed = !overlays[name] || overlays[name].isDestroyed();
  if (wasClosed) openOverlay(name);
  else broadcastOverlayConfig(name);
  if (!(iracingActive && onTrackActive) && !overlayEditMode) {
    schedulePreviewAutoClose(name);
  }
  return getOverlayConfig(name);
});

// ── Units preference (metric vs imperial) ──────────────────────────────
function getUnits() {
  const state = loadOverlayState();
  return (state && state._units === 'imperial') ? 'imperial' : 'metric';
}

function broadcastUnits(units) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('primus:units', units);
  }
  for (const w of Object.values(overlays)) {
    if (w && !w.isDestroyed()) w.webContents.send('primus:units', units);
  }
}

ipcMain.handle('primus:getUnits', async () => getUnits());
ipcMain.handle('primus:setUnits', async (_event, u) => {
  const next = u === 'imperial' ? 'imperial' : 'metric';
  const state = loadOverlayState();
  state._units = next;
  saveOverlayState(state);
  broadcastUnits(next);
  return next;
});

app.whenReady().then(async () => {
  await helpersReady;
  ensureLogsDir();
  createMainWindow();
  startSupervisors();
  registerOverlayHotkey();
  connectToBridge();
});

app.on('window-all-closed', () => {
  gracefulQuit();
});

app.on('before-quit', (e) => {
  if (isQuitting) return;
  e.preventDefault();
  gracefulQuit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
});
