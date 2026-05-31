// main.cjs
// Electron main process for Primus Systems. Sub-project #1 of the desktop
// pivot: wraps the existing index.html UI in a desktop window. No app-level
// features added here — that's what #2–#5 build on top.
//
// Note: Uses .cjs extension (CommonJS) rather than .js (ESM) because the
// project has "type": "module" in package.json. A static ESM import of
// Electron's built-in modules triggers a Node 20 CJS-prescan bug
// (nodejs/node#49450) that is fixed in Node 21+ but Electron 32 ships
// Node 20. The .cjs extension forces CJS loading and avoids the issue.
const { app, BrowserWindow } = require('electron');
const path = require('path');

let mainWindow = null;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'Primus Systems',
    autoHideMenuBar: true,        // hide File/Edit/View — Primus has its own ☰
    show: false,                  // wait for ready-to-show to avoid white flash
    backgroundColor: '#0f0f14',   // matches the app theme background
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(createMainWindow);

app.on('window-all-closed', () => {
  // Windows-only target; quit when the last window closes.
  app.quit();
});

app.on('activate', () => {
  // macOS-specific; we don't ship to macOS, but handle it gracefully if invoked.
  if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
});
