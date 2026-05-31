// main.cjs
// Electron main process for Primus Systems.
// Sub-project #2: auto-spawn the bridge + watcher as managed children,
// route their logs to %APPDATA%/Primus/logs/, surface health via IPC.
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { fork } = require('child_process');
const path = require('path');
const fs = require('fs');

const CHILDREN = {
  bridge:  { script: path.join(__dirname, 'scripts', 'live',      'bridge.js') },
  watcher: { script: path.join(__dirname, 'scripts', 'telemetry', 'watch.js') },
};

// ESM helpers imported dynamically (main.cjs is CommonJS).
let supervisorCore = null;
let logWriter = null;
let lapsLibrary = null;
const helpersReady = (async () => {
  supervisorCore = await import('./scripts/desktop/supervisor-core.js');
  logWriter      = await import('./scripts/desktop/log-writer.js');
  lapsLibrary    = await import('./scripts/desktop/laps-library.js');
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
  mainWindow.on('closed', () => { mainWindow = null; });
  // Re-emit current statuses when the renderer (re)loads, so the status
  // bar reflects reality after F5 / DevTools reload.
  mainWindow.webContents.on('did-finish-load', () => {
    for (const sup of Object.values(supervisors)) pushStatus(sup);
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

app.whenReady().then(async () => {
  await helpersReady;
  ensureLogsDir();
  createMainWindow();
  startSupervisors();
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
