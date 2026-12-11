// Minimal Electron main process used only to get a real BrowserWindow with the exact
// Electron/Chromium build @mumo/desktop ships, so the profiling harness measures the GPU/codec
// path the real app actually uses (instead of fighting a standalone Playwright Chromium's GPU
// setup, which — per profiling/README.md — behaves very differently from a real app window).
const { app, BrowserWindow } = require('electron')

function arg(name) {
  const prefix = `--${name}=`
  const found = process.argv.find(a => a.startsWith(prefix))
  return found ? found.slice(prefix.length) : null
}

const port = arg('remote-debug-port') ?? '9333'
const url  = arg('harness-url')
if (!url) { console.error('[electron-shell] missing --harness-url'); process.exit(1) }

// Must be set before 'ready'.
app.commandLine.appendSwitch('remote-debugging-port', port)

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    webPreferences: {
      // Mirrors @mumo/desktop's real window (packages/desktop/src/main/index.ts) — no
      // special GPU/sandbox flags there, so none are added here either.
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  void win.loadURL(url)
})
