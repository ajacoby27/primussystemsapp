# Overlay Infrastructure + Inputs Widget — Design Spec

**Date:** 2026-05-31
**Project:** Primus Systems — desktop pivot
**Feature:** A reusable Electron overlay window pattern (frameless, transparent, always-on-top, click-through unless in edit mode, position persisted) hosting the first widget — **Inputs** (the throttle/brake rolling trace, same content as Primus's existing Live view). Future widgets (Live standings, Relative, Fuel, Wind) each get their own overlay window reusing the same pattern in follow-up cycles.

This is **sub-project #4 of 5** in the Primus desktop pivot.

The user's reference layout is the Kapps-style HUD: multiple small floating boxes (standings top-left, relative top-right, fuel bottom-right, inputs trace bottom-center). Each box is its own independently-positionable window. This sub-project establishes the infrastructure for that pattern and ships the first widget.

---

## 1. Goal

When you're driving in iRacing, you open Primus → Live → click "Open Inputs overlay." A small frameless window appears over the game with the throttle/brake rolling trace. It's click-through — your mouse passes through to iRacing. Press **Ctrl+Shift+O** (or click "Edit overlay layout" on the Live view) and the overlay becomes interactive: drag the frame to move, drag edges to resize. Press the same hotkey to lock it back. Position and size are remembered across launches.

Future widgets (standings / relative / fuel / wind) each get an "Open <widget> overlay" button on the Live view and the same infrastructure handles them.

---

## 2. Architecture (decided)

```
Primus main window (index.html)
   Live view gets two new buttons:
     "Open Inputs overlay" / "Close Inputs overlay"
     "Edit overlay layout" / "Lock overlay layout"  (only visible when ≥1 overlay open)
                  │
                  ▼ ipcRenderer.invoke('primus:openOverlay', 'inputs')
                  ▼ ipcRenderer.invoke('primus:closeOverlay', 'inputs')
                  ▼ ipcRenderer.invoke('primus:setOverlayEditMode', true|false)
                  │
Main process (main.cjs)
  ├─ const overlays = {};  // name → BrowserWindow
  ├─ let editMode = false;
  ├─ openOverlay(name):
  │     restore saved {x,y,w,h} for `name` from overlay-state.json (clamped to screen)
  │     create a BrowserWindow with the overlay flags below
  │     load widgets/<name>.html
  │     wire move/resize → debounced save
  │     wire close → delete from overlays map
  ├─ closeOverlay(name): if open, destroy
  ├─ setOverlayEditMode(on):
  │     editMode = on
  │     for each overlay: setIgnoreMouseEvents(!on, { forward: true })
  │     for each overlay: send 'overlay:editMode' IPC so the renderer updates its chrome
  │     return editMode
  ├─ globalShortcut.register('CommandOrControl+Shift+O', () => setOverlayEditMode(!editMode))
  └─ on before-quit: close all overlays; globalShortcut.unregisterAll
                  │
Overlay BrowserWindow loads widgets/inputs.html
  webPreferences: { contextIsolation: true, sandbox: true, preload: overlay-preload.cjs }
  Window flags:    frame: false, transparent: true, alwaysOnTop: true,
                   hasShadow: false, resizable: true, skipTaskbar: true,
                   backgroundColor: '#00000000'  (fully transparent)
                  │
widgets/inputs.html
  ├─ tiny shell: throttle/brake canvas + edit-mode chrome (border + corner lock icon)
  ├─ opens its OWN WebSocket to ws://127.0.0.1:8088 (same bridge the Live view uses)
  ├─ inline copies of livePushSample / liveValidateFrame / liveXForTime (already
  │   present in index.html for the existing Live view — copy them into the widget
  │   so the overlay has no dependency on the main window)
  ├─ window.primus.onEditMode((on) => document.body.classList.toggle('edit', on))
  └─ click corner lock-icon → window.primus.setEditMode(false)
```

**Why each overlay opens its OWN WebSocket** (not main-process IPC forwarding): the bridge already serves multiple clients on `127.0.0.1:8088` (the main Live view + each overlay). No new IPC plumbing required. If the bridge restarts, every client reconnects on its own schedule.

---

## 3. Window flags (locked, do not deviate)

```js
new BrowserWindow({
  width: <restored or default>,
  height: <restored or default>,
  x: <restored or default>,
  y: <restored or default>,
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
```

After creation, also call `overlayWin.setAlwaysOnTop(true, 'screen-saver')` to keep the overlay above iRacing's fullscreen window on Windows.

Default for Inputs widget: **width 400, height 220, position top-right of primary display** (offset 60 px from the right edge and 60 px from the top).

---

## 4. Edit mode (the click-through toggle)

**Global state:** `editMode` is a single boolean in the main process. It applies to ALL currently-open overlays simultaneously — toggling it once unlocks every overlay you have open, toggling again re-locks them. This matches Kapps' behavior and is the simplest mental model.

**Locked (default):**
- Each overlay calls `setIgnoreMouseEvents(true, { forward: true })`. Mouse clicks pass straight through to iRacing.
- The overlay's body class is `''` — no border, no chrome.

**Unlocked:**
- Each overlay calls `setIgnoreMouseEvents(false)`. Clicks are received normally.
- The overlay's body class is `'edit'` — CSS draws a 1 px purple accent border (matching Primus brand) and shows a small "🔒 lock" icon top-right. Drag the frame anywhere to move; the OS handles resize from edges since `resizable: true`.

**Two ways to toggle:**
- **Global hotkey** `Ctrl+Shift+O` — works while iRacing is focused. Registered with `globalShortcut.register('CommandOrControl+Shift+O', ...)` on `app.whenReady`. Unregistered on `before-quit`.
- **Button on Primus's Live view** — "Edit overlay layout" / "Lock overlay layout". Calls `window.primus.setOverlayEditMode(on)` via IPC. Only visible when at least one overlay is open.

The corner lock icon inside the overlay also re-locks it, so the user doesn't have to alt-tab to lock.

**Visual feedback during edit mode:** a faint corner-tag near the lock icon shows the hotkey hint: `"Ctrl+Shift+O"`. This is hidden when locked.

---

## 5. Position / size persistence

**Storage:** `%APPDATA%/Primus/overlay-state.json` (using `app.getPath('userData')`). Keyed by widget name:

```json
{
  "inputs":    { "x": 1500, "y": 60,  "w": 400, "h": 220 },
  "standings": { "x": ..., ..., ... },     // future widgets append here
  "relative":  { ... },
  "fuel":      { ... },
  "wind":      { ... }
}
```

**Write path:** on each overlay's `move` and `resize` events, debounced 500 ms. The debouncer is per-overlay-instance. On close, one final flush ensures the last position is captured.

**Read path:** when `openOverlay(name)` runs, the saved entry is loaded and `clampToScreen` runs (see §6). If no saved entry exists, the widget's default (e.g. `400×220` top-right) is used.

**Safety:** the file is parsed defensively; corrupt JSON triggers a warning log and a defaults-only state (no crash).

---

## 6. `scripts/desktop/overlay-state.js` — pure helpers

The math and JSON shape live here so they can be tested with `node:test`. Main.cjs holds the actual file I/O and BrowserWindow integration.

```js
export const DEFAULTS = {
  inputs:    { x: null, y: null, w: 400, h: 220 },
  // standings / relative / fuel / wind populated in future sub-projects
};

export function defaultFor(name) { ... }              // returns DEFAULTS[name] or generic
export function loadAll(jsonText) { ... }             // parse + tolerate malformed
export function serialise(stateMap) { ... }           // JSON.stringify with stable key order
export function clampToScreen(entry, displayBounds) { ... }
   // takes { x,y,w,h } and a Display.workArea ({ x,y,width,height }); returns a new
   // entry clamped so the overlay is fully on-screen. If width/height exceed display,
   // shrinks to fit. If x/y are null, places the entry at the default offset for `name`.
```

**Tested behaviours:**
- `loadAll('{}') → {}`.
- `loadAll('not json') → {}` (no throw).
- `loadAll('{"inputs":{"x":10,"y":20,"w":400,"h":220}}')` → returns the parsed object.
- `serialise({...})` round-trips through `loadAll`.
- `clampToScreen({x:10000,y:0,w:400,h:220}, {x:0,y:0,width:1920,height:1080})` → `x` snapped into range.
- `clampToScreen({x:-100,y:-50,w:400,h:220}, {x:0,y:0,width:1920,height:1080})` → `x>=0, y>=0`.
- `clampToScreen({x:0,y:0,w:5000,h:5000}, {x:0,y:0,width:1920,height:1080})` → width and height clamped to display size.
- `defaultFor('inputs')` returns the 400×220 spec.
- `defaultFor('unknown')` returns a sensible generic default (e.g. `{x:null, y:null, w:300, h:200}`).

---

## 7. IPC surface (expanding `window.primus`)

`preload.cjs` (main window) gains three new methods on top of the existing `onStatus`, `openLog`, `listLaps`, `readLap`, `deleteLap`:

```js
openOverlay:        (name)  => ipcRenderer.invoke('primus:openOverlay', name),
closeOverlay:       (name)  => ipcRenderer.invoke('primus:closeOverlay', name),
setOverlayEditMode: (on)    => ipcRenderer.invoke('primus:setOverlayEditMode', !!on),
```

A small additional method to query state:

```js
overlayIsOpen:      (name)  => ipcRenderer.invoke('primus:overlayIsOpen', name),
overlayEditMode:    ()      => ipcRenderer.invoke('primus:overlayEditMode'),
```

These let the Live view show the right button labels ("Open" vs "Close", "Edit" vs "Lock") on load.

**`overlay-preload.cjs`** (a SEPARATE preload, used only by overlay BrowserWindows) exposes a different small surface to the widget renderers:

```js
contextBridge.exposeInMainWorld('primusOverlay', {
  onEditMode: (cb) => {                              // main → overlay
    const handler = (_e, on) => cb(!!on);
    ipcRenderer.on('overlay:editMode', handler);
    return () => ipcRenderer.removeListener('overlay:editMode', handler);
  },
  setEditMode: (on) => ipcRenderer.invoke('primus:setOverlayEditMode', !!on),
  close:       ()   => ipcRenderer.send('primus:overlayCloseSelf'),
});
```

The overlay close button uses `primusOverlay.close()` to ask main to destroy its own window (cleaner than `window.close()` for state cleanup).

---

## 8. The Inputs widget (`widgets/inputs.html`)

A self-contained tiny HTML file. Contents:

- One `<canvas id="inputCanvas">` that fills the body.
- Body background `rgba(8, 12, 22, 0.55)` (semi-transparent dark; iRacing shows through).
- A `.edit` body class adds a 1 px `border: 1px solid #A78BFA` and a corner lock icon overlay.
- A `.bridge-offline` body class shows a small grey "Bridge offline" pill bottom-left.
- A `.waiting` body class shows an amber "Waiting for iRacing" pill bottom-left.
- A `.live` body class (default once frames arrive) hides any pill.

Inline `<script>`:
- Opens `new WebSocket('ws://127.0.0.1:8088')`.
- Status messages from the bridge map to the `.bridge-offline` / `.waiting` / `.live` classes.
- Telemetry frames go through `liveValidateFrame` (copied) and `livePushSample` into a buffer.
- `requestAnimationFrame` redraws the canvas at the device-pixel-ratio-aware size; same `liveXForTime` math as the existing Live view.
- Subscribes to `primusOverlay.onEditMode` to flip the `.edit` class.
- Auto-reconnect on disconnect every 2 seconds (same as Live view).
- On `beforeunload`, close the WS.

The widget reuses the **existing** Live core helpers (`scripts/live/live-core.js` exports `pushSample`, `validateFrame`, `xForTime`). Rather than loading that module from the renderer, the widget keeps inline copies of the three functions (same approach the main window uses) so it has zero external dependencies.

---

## 9. Live-view buttons (in `index.html`)

The Live view gets a new horizontal bar of overlay controls, placed just below the existing status pill:

```html
<div class="overlay-controls">
  <button id="overlayInputsBtn" onclick="overlayInputsToggle()">Open Inputs overlay</button>
  <button id="overlayEditBtn"   onclick="overlayEditToggle()"   style="display:none;">Edit overlay layout</button>
</div>
```

JS in `index.html`:
- On Live view init, call `window.primus.overlayIsOpen('inputs')` and `window.primus.overlayEditMode()` to set the button labels correctly.
- `overlayInputsToggle()` checks current state and calls `openOverlay/closeOverlay`. Updates label.
- `overlayEditToggle()` calls `setOverlayEditMode(!current)` and updates label.
- The edit button is shown when any overlay is open and hidden when all are closed (poll on each open/close action).

If `window.primus` is not present (web version), the buttons stay hidden — the overlay only works inside the Electron build.

---

## 10. Failure / edge handling

- **Overlay open when Primus quits** → `app.on('before-quit')` iterates `overlays`, destroys each. `globalShortcut.unregisterAll()`. State file is flushed.
- **Saved position is off-screen** (monitor unplugged or display config changed) → `clampToScreen` runs against the primary display's `workArea` and snaps it back. If width/height exceed the display, they shrink to fit.
- **`overlay-state.json` is corrupt or missing** → `loadAll` returns `{}`, all overlays start with defaults. A warning is logged to main's console.
- **Ctrl+Shift+O is already grabbed by another app** → `globalShortcut.register` returns false. Log a warning to console; user can still use the button on the Live view.
- **Bridge crashes while overlay is open** → WS `onclose` fires inside the widget. It shows the `.bridge-offline` pill, freezes the last second of trace, schedules a 2-second reconnect. When the bridge returns, the WS reconnects and the pill hides.
- **Bridge open but iRacing not running** → bridge broadcasts `{kind:'status', iracing:false}`. Widget shows the `.bridge-offline` pill (same UX as Live view).
- **User drags the overlay completely off-screen via edit mode** → on the next launch, `clampToScreen` recovers the position. Acceptable to require a relaunch in this case.
- **Multiple displays, user moves overlay between them** → Electron handles the move; saved coords are absolute, so the next launch restores to the same physical position.
- **Overlay window receives focus and the user accidentally types into it** → the widget has no input fields, so this is a no-op.

---

## 11. What stays the same

- The existing `Live view` inside the main window keeps working — same canvas, same WS, same status pill. The overlay is additive.
- The bridge is **unchanged** — same wire format, same port. The overlay just adds another connected client.
- `scripts/live/bridge.js`, `scripts/desktop/supervisor-core.js`, `scripts/desktop/log-writer.js`, `scripts/desktop/laps-library.js` — untouched.
- The web version (`index.html` in a browser) keeps working; overlay controls stay hidden because `window.primus` is undefined.
- `npm test` continues to pass; new tests are additive.

---

## 12. What's explicitly NOT in this sub-project

- **The four other widgets** (Live standings, Relative, Fuel, Wind) — each gets its own follow-up sub-project that adds (a) the iRacing channels it needs to the bridge, (b) the widget's HTML file.
- **Auto-open on iRacing launch** — explicitly deferred (user picked the button approach).
- **Tray icon / Windows notification area integration** — deferred.
- **Per-widget edit hotkeys** — one global hotkey only.
- **Themes / color customization** for overlay widgets — defaults match the Live view brand.
- **macOS / Linux** — Windows-only as ever.
- **Per-display defaults** for multi-monitor setups (the user picks where each overlay lives in edit mode; we just remember it).
- **Opacity adjustment slider** — the overlay's transparency is a fixed `rgba(8,12,22,0.55)` background. Customization is a future polish if requested.

---

## 13. Testing

- `scripts/desktop/overlay-state.test.js` — unit tests for `loadAll`, `serialise`, `clampToScreen`, `defaultFor`. ~10 tests.
- No Electron-specific tests for the BrowserWindow / IPC glue — verified manually by:
  1. Open Primus → Live → click "Open Inputs overlay." Window appears at default top-right position.
  2. Drive a session in iRacing — trace animates inside the overlay.
  3. Press Ctrl+Shift+O. Border + lock icon appear. Drag the overlay to bottom-center (matching the Kapps screenshot). Press Ctrl+Shift+O again to lock. Mouse clicks now pass through to iRacing.
  4. Close Primus, reopen. The Inputs overlay (if reopened) appears at bottom-center.
  5. Resize the overlay in edit mode — that's also persisted.
  6. Click "Edit overlay layout" on the Live view — same effect as the hotkey.
  7. Click the corner 🔒 icon in the overlay (in edit mode) — re-locks without needing the hotkey.

`npm test` total: 73 → ~83 (rough; exact count set by what the implementation adds).

---

## 14. Build order (for the plan)

1. `scripts/desktop/overlay-state.js` + tests (pure helpers).
2. `widgets/inputs.html` + `overlay-preload.cjs` (the widget itself + its preload).
3. Add overlay management to `main.cjs` (open/close, IPC handlers, persistence, hotkey).
4. Add `openOverlay` / `closeOverlay` / `setOverlayEditMode` / `overlayIsOpen` / `overlayEditMode` to `preload.cjs`.
5. Add the Live-view buttons + wiring to `index.html`.
6. Manual smoke: open, drag, resize, lock, close, reopen.
7. Commits per task in build order.

---

## 15. Open questions deferred to future cycles

- Should the overlay open automatically when iRacing launches, vs requiring the button click? (User picked button for now; revisit when more widgets exist.)
- Should each widget have its own edit-mode hotkey instead of one global? (Probably not — Kapps has one global lock.)
- Should there be a "default layout" preset that arranges the 5 widgets like the user's Kapps screenshot? (Nice-to-have; defer until all 5 widgets exist.)
- Adjustable opacity slider per widget? (Defer.)
- Custom color themes for widgets? (Defer.)
