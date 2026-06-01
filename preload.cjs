// preload.cjs
// Runs in an isolated, sandboxed context. Bridges a minimal API surface
// from the main process to the renderer (index.html). With sandbox: true
// and "type": "module" in package.json, preload must be CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('primus', {
  // Subscribe to child-process status updates from the main process.
  onStatus: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('primus:status', handler);
    return () => ipcRenderer.removeListener('primus:status', handler);
  },
  // Ask main to open a child's log file in the OS default editor.
  openLog: (name) => ipcRenderer.invoke('primus:openLog', name),
  // My Laps library.
  listLaps:  ()         => ipcRenderer.invoke('primus:listLaps'),
  readLap:   (filename) => ipcRenderer.invoke('primus:readLap', filename),
  deleteLap: (filename) => ipcRenderer.invoke('primus:deleteLap', filename),
  // Overlay control (sub-project #4).
  openOverlay:        (name)  => ipcRenderer.invoke('primus:openOverlay', name),
  closeOverlay:       (name)  => ipcRenderer.invoke('primus:closeOverlay', name),
  setOverlayEditMode: (on)    => ipcRenderer.invoke('primus:setOverlayEditMode', !!on),
  overlayIsOpen:      (name)  => ipcRenderer.invoke('primus:overlayIsOpen', name),
  overlayEditMode:    ()      => ipcRenderer.invoke('primus:overlayEditMode'),
  // Per-overlay enable preference + iRacing presence (sub-project #4.5).
  setOverlayEnabled:  (name, on) => ipcRenderer.invoke('primus:setOverlayEnabled', name, !!on),
  overlayEnabled:     (name)     => ipcRenderer.invoke('primus:overlayEnabled', name),
  iracingState:       ()         => ipcRenderer.invoke('primus:iracingState'),
  onIracingState: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('primus:iracingState', handler);
    return () => ipcRenderer.removeListener('primus:iracingState', handler);
  },
  // Units preference (metric / imperial).
  getUnits: () => ipcRenderer.invoke('primus:getUnits'),
  setUnits: (u) => ipcRenderer.invoke('primus:setUnits', u),
  onUnitsChange: (cb) => {
    const handler = (_event, u) => cb(u);
    ipcRenderer.on('primus:units', handler);
    return () => ipcRenderer.removeListener('primus:units', handler);
  },
  // Per-overlay visual config (bg / opacity / highlight color).
  getOverlayConfig: (name)          => ipcRenderer.invoke('primus:getOverlayConfig', name),
  setOverlayConfig: (name, partial) => ipcRenderer.invoke('primus:setOverlayConfig', name, partial),
});
