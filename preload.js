// preload.js
// Runs in an isolated context bridging the renderer (index.html) to the main
// process. Intentionally empty in sub-project #1; sub-project #3 (native file
// access) will populate this with a small `contextBridge.exposeInMainWorld(...)`
// surface for filesystem reads. Keeping the file in place now means main.js
// can reference it without churn later.
