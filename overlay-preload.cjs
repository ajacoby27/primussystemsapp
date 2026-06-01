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
});
