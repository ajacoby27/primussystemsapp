// overlay-preload.cjs
// Preload used ONLY by overlay BrowserWindows (widgets/*.html).
// Exposes a minimal window.primusOverlay surface — kept separate from the
// main window's window.primus preload (preload.cjs) so the overlays can't
// reach the broader IPC surface. Sandbox is on; preload must be CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('primusOverlay', {
  // Subscribe to "edit mode" toggles from the main process. cb receives a
  // boolean. Returns a function that removes the listener.
  onEditMode: (cb) => {
    const handler = (_event, on) => cb(!!on);
    ipcRenderer.on('overlay:editMode', handler);
    return () => ipcRenderer.removeListener('overlay:editMode', handler);
  },
  // Toggle edit mode from inside the overlay (used by the corner lock icon).
  setEditMode: (on) => ipcRenderer.invoke('primus:setOverlayEditMode', !!on),
  // Ask main to destroy this overlay window. Used by the corner close icon.
  close: () => ipcRenderer.send('primus:overlayCloseSelf'),
  // Units preference (metric / imperial). Read once on init + subscribe to
  // changes so widgets re-render when the user flips the toggle in Primus.
  getUnits: () => ipcRenderer.invoke('primus:getUnits'),
  onUnitsChange: (cb) => {
    const handler = (_event, u) => cb(u);
    ipcRenderer.on('primus:units', handler);
    return () => ipcRenderer.removeListener('primus:units', handler);
  },
  // Per-overlay visual config (bg color, opacity 0-1, highlight color).
  // Pushed by main on overlay open + after each setOverlayConfig from the
  // Primus Live page, so the widget can live-update without a reload.
  onConfig: (cb) => {
    const handler = (_event, cfg) => cb(cfg);
    ipcRenderer.on('overlay:config', handler);
    return () => ipcRenderer.removeListener('overlay:config', handler);
  },
});
