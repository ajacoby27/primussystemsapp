// main.js
// Electron main process for Primus Systems — ESM edition (reference only).
//
// NOTE: The actual Electron entry point is main.cjs (see package.json "main").
// This file documents the intended ESM form, but Electron 32 ships Node 20
// which has a CJS-prescan bug (nodejs/node#49450) that prevents statically
// importing Electron's built-in modules when the project has "type":"module".
// Once the project upgrades to an Electron version that ships Node 21+, this
// file can replace main.cjs and package.json "main" reverted to "main.js".
//
// Sub-project #1 of the desktop pivot: wraps the existing index.html UI in a
// desktop window. No app-level features added here — that's what #2–#5 build.
import { app, BrowserWindow } from 'electron';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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
      preload: path.join(__dirname, 'preload.js'),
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
