// preload.cjs
// Runs in an isolated, sandboxed context. Bridges a minimal API surface
// from the main process to the renderer (index.html). With sandbox: true
// and "type": "module" in package.json, preload must be CommonJS.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('primus', {
  // Subscribe to child-process status updates from the main process.
  // Callback receives: { name, state, restartsLeft, exitCode? }.
  // Returns a function that removes the listener.
  onStatus: (cb) => {
    const handler = (_event, msg) => cb(msg);
    ipcRenderer.on('primus:status', handler);
    return () => ipcRenderer.removeListener('primus:status', handler);
  },
  // Ask main process to open the log file for the named child
  // ("bridge" or "watcher") in the OS default editor.
  openLog: (name) => ipcRenderer.invoke('primus:openLog', name),
});
