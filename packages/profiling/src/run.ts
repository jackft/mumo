// Playback bottleneck analysis driver.
//
// Default mode ("electron"): spawns the *real* Electron binary @mumo/desktop ships, pointed at
// the harness page, and attaches to it over CDP. This measures playback through the exact
// GPU/codec path the shipped app uses — a real BrowserWindow in a real desktop session — instead
// of fighting a standalone Playwright Chromium's GPU setup (see README: that route hit a
// different driver/compositor quirk at every turn and never converged on trustworthy numbers).
//
// Either mode captures:
//   1. App-level stats from the existing DecodeDebugPlugin (frame queue depth, inter-frame
//      gaps, audio skip/lateness) — nothing new invented, just reading what the player already
//      tracks.
//   2. A Chrome DevTools performance trace (browser.startTracing/stopTracing — the same
//      mechanism behind Chrome's own Performance panel) covering GC, compositor, and decode
//      activity, for deep-dive analysis in https://ui.perfetto.dev.
import { chromium } from 'playwright'
import type { Browser, Page } from 'playwright'
import { createServer } from 'vite'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AnyProfileResult } from './types.js'

const ROOT          = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const SAMPLE_MP4     = path.join(ROOT, 'public', 'sample.mp4')
const OUT_DIR        = path.join(ROOT, 'out')
const ELECTRON_SHELL = path.join(ROOT, 'electron-shell', 'main.cjs')

// Trace categories beyond Chromium's defaults: decode spans, media pipeline, and the V8 CPU
// profiler, so the trace actually shows where decode/JS time goes.
const TRACE_CATEGORIES = [
  '-*',
  'devtools.timeline',
  'v8',
  'disabled-by-default-v8.cpu_profiler',
  'disabled-by-default-webcodecs',
  'media',
  'disabled-by-default-video_and_image_capture',
  'toplevel',
  'latencyInfo',
]

interface CliArgs {
  duration: number
  speed:    number
  src:      string | null
  tracks:   string | null // "a.mp4@0,b.mp4@2.5" — files already under public/
  mode:     'electron' | 'standalone'
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { duration: 20, speed: 1, src: null, tracks: null, mode: 'electron' }
  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=')
    if (key === 'duration' && value) args.duration = Number(value)
    else if (key === 'speed' && value) args.speed = Number(value)
    else if (key === 'src' && value) args.src = value
    else if (key === 'tracks' && value) args.tracks = value
    else if (key === 'mode' && (value === 'electron' || value === 'standalone')) args.mode = value
  }
  return args
}

function ensureSampleClip(): string {
  if (!existsSync(SAMPLE_MP4)) {
    console.log('[profile] no fixture clip found — generating a synthetic one with ffmpeg...')
    execFileSync(path.join(ROOT, 'fixtures', 'make-test-clip.sh'), [], { stdio: 'inherit' })
  }
  return SAMPLE_MP4
}

function ensureSyntheticTrack(name: string, durationSec: number, freqHz: number): void {
  const dest = path.join(ROOT, 'public', name)
  if (existsSync(dest)) return
  console.log(`[profile] generating synthetic track ${name} (${freqHz}Hz tone) with ffmpeg...`)
  execFileSync(path.join(ROOT, 'fixtures', 'make-test-clip.sh'), [String(durationSec), name, String(freqHz)], { stdio: 'inherit' })
}

interface TrackArgSpec {
  file:      string
  offsetSec: number
}

// "2" or "3" -> auto-generate N synthetic tracks staggered by 2s (quick multi-track smoke test).
// "a.mp4@0,b.mp4@2.5" -> explicit files already under public/, each with an optional offset.
function resolveTracks(tracksArg: string, durationSec: number): TrackArgSpec[] {
  if (/^\d+$/.test(tracksArg)) {
    const n = Number(tracksArg)
    const specs: TrackArgSpec[] = []
    for (let i = 0; i < n; i++) {
      const file = `multi-track-${i}.mp4`
      ensureSyntheticTrack(file, durationSec + i * 2, 330 + i * 110)
      specs.push({ file, offsetSec: i * 2 })
    }
    return specs
  }
  return tracksArg.split(',').map(entry => {
    const [file, offsetStr] = entry.split('@')
    if (!file) throw new Error(`malformed --tracks entry: "${entry}"`)
    if (!existsSync(path.join(ROOT, 'public', file))) {
      throw new Error(`--tracks file "${file}" must already exist under ${path.join(ROOT, 'public')}`)
    }
    return { file, offsetSec: offsetStr ? Number(offsetStr) : 0 }
  })
}

function printSummary(result: AnyProfileResult): void {
  console.log('')
  if (result.kind === 'single') {
    const s = result.summary
    console.log('=== playback profile summary ===')
    console.log(`source:              ${s.src}`)
    console.log(`requested duration:  ${s.requestedDurationSec}s (actual ${s.actualDurationSec.toFixed(2)}s)`)
    console.log(`framerate:           ${s.framerate.toFixed(2)} fps`)
    console.log(`frames rendered:     ${s.framesRendered}`)
    console.log(`queue starved:       ${s.starveCount} (${s.starvePct.toFixed(1)}%)`)
    console.log(`inter-frame ms:      avg ${s.avgInterFrameMs.toFixed(1)}  p95 ${s.p95InterFrameMs.toFixed(1)}  max ${s.maxInterFrameMs.toFixed(1)}`)
    console.log(`audio:               skipped ${s.audioSkipCount}  max late ${s.audioMaxLateMs.toFixed(1)}ms`)
    console.log(`long tasks (>=50ms): ${s.longTaskCount}  total ${s.totalLongTaskMs.toFixed(0)}ms  max ${s.maxLongTaskMs.toFixed(0)}ms`)
  } else {
    console.log('=== multi-track playback profile summary ===')
    console.log(`requested duration:  ${result.requestedDurationSec}s (actual ${result.actualDurationSec.toFixed(2)}s)`)
    for (const t of result.tracks) {
      console.log('')
      console.log(`track: ${t.src}  offset=${t.offsetSec}s  ${t.framerate.toFixed(2)}fps`)
      console.log(`  frames rendered:  ${t.framesRendered}`)
      console.log(`  queue starved:    ${t.starveCount} (${t.starvePct.toFixed(1)}%)`)
      console.log(`  inter-frame ms:   avg ${t.avgInterFrameMs.toFixed(1)}  p95 ${t.p95InterFrameMs.toFixed(1)}  max ${t.maxInterFrameMs.toFixed(1)}`)
      console.log(`  audio:            skipped ${t.audioSkipCount}  max late ${t.audioMaxLateMs.toFixed(1)}ms`)
    }
    console.log('')
    console.log(`long tasks (>=50ms, shared main thread): ${result.longTaskCount}  total ${result.totalLongTaskMs.toFixed(0)}ms  max ${result.maxLongTaskMs.toFixed(0)}ms`)
    if (result.playerErrors.length > 0) {
      console.log('')
      console.log('player errors:')
      for (const err of result.playerErrors) console.log(`  ${err}`)
    }
  }
  console.log('')
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, () => {
      const addr = srv.address()
      const p = typeof addr === 'object' && addr ? addr.port : null
      srv.close(() => { if (p) resolve(p); else reject(new Error('could not allocate a free port')) })
    })
    srv.on('error', reject)
  })
}

async function waitForCdpEndpoint(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://localhost:${port}/json/version`)
      if (res.ok) return
    } catch { /* not listening yet */ }
    await new Promise(r => setTimeout(r, 300))
  }
  throw new Error(`electron did not expose a CDP endpoint on port ${port} within ${timeoutMs}ms`)
}

async function findFirstPage(browser: Browser, timeoutMs: number): Promise<Page> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    for (const ctx of browser.contexts()) {
      const pages = ctx.pages()
      if (pages.length > 0) return pages[0]!
    }
    await new Promise(r => setTimeout(r, 200))
  }
  throw new Error('no page appeared over the CDP connection')
}

interface Session {
  browser: Browser
  page:    Page
  cleanup: () => Promise<void>
}

async function acquireStandaloneChromium(url: string): Promise<Session> {
  const browser = await chromium.launch({
    // Headless Chromium never initializes real GPU acceleration, full stop — not with any
    // combination of flags. It has to run headed (hence `xvfb-run` in the `profile` script,
    // which gives it a real X11 display without needing an actual monitor). On top of that,
    // `--use-angle=vulkan` is what actually gets ANGLE to report a real GPU instead of
    // SwiftShader/llvmpipe software rendering; VA-API flags opt video decode specifically into
    // hardware too. Verify what actually got selected via the trace's "media" category events
    // (Vaapi* vs Ffmpeg*/Dav1d* decoder names) — if it's still software, see README's GPU caveat.
    // Even with all of this, in testing it surfaced a *different* bottleneck (Vulkan-under-Xvfb
    // render throughput) rather than representative numbers — "electron" mode avoids this whole
    // class of problem by using a real app window instead.
    headless: false,
    args: [
      '--use-gl=angle',
      '--use-angle=vulkan',
      '--enable-features=Vulkan,VaapiVideoDecoder,VaapiIgnoreDriverChecks',
      '--ignore-gpu-blocklist',
      '--enable-gpu-rasterization',
    ],
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  await page.goto(url)
  return { browser, page, cleanup: () => browser.close() }
}

async function acquireElectronAttach(url: string): Promise<Session> {
  const desktopPkg = path.join(ROOT, '..', 'desktop', 'package.json')
  if (!existsSync(desktopPkg)) throw new Error(`expected @mumo/desktop at ${desktopPkg}`)
  // The "electron" package's main export, when required from plain Node (not inside Electron
  // itself), is the path to the platform's Electron binary — resolved from @mumo/desktop's own
  // node_modules so we launch the exact version/build the real app ships.
  const electronBinary = createRequire(desktopPkg)('electron') as unknown as string

  const debugPort = await getFreePort()
  console.log(`[profile] spawning ${electronBinary} (remote debug port ${debugPort})`)
  const child = spawn(
    electronBinary,
    [ELECTRON_SHELL, `--remote-debug-port=${debugPort}`, `--harness-url=${url}`],
    { stdio: 'inherit' },
  )
  const childExit = new Promise<void>(resolve => child.once('exit', () => { resolve(); }))

  try {
    await waitForCdpEndpoint(debugPort, 30_000)
    const browser = await chromium.connectOverCDP(`http://localhost:${debugPort}`)
    const page = await findFirstPage(browser, 10_000)
    await page.waitForLoadState('load')
    return { browser, page, cleanup: () => killElectron(child, childExit) }
  } catch (err) {
    await killElectron(child, childExit)
    throw err
  }
}

async function killElectron(child: ChildProcess, exited: Promise<void>): Promise<void> {
  if (child.exitCode !== null) return
  child.kill('SIGTERM')
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>(resolve => setTimeout(() => { resolve(true); }, 5_000)),
  ])
  if (timedOut) child.kill('SIGKILL')
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  mkdirSync(OUT_DIR, { recursive: true })

  const server = await createServer({ root: ROOT, configFile: path.join(ROOT, 'vite.config.ts') })
  await server.listen()
  const address = server.httpServer?.address()
  const vitePort = typeof address === 'object' && address ? address.port : null
  if (!vitePort) throw new Error('vite dev server did not report a port')

  let url: string
  if (args.tracks) {
    const specs = resolveTracks(args.tracks, args.duration)
    const tracksQuery = specs.map(s => `${s.file}@${s.offsetSec}`).join(',')
    url = `http://localhost:${vitePort}/multi.html?tracks=${encodeURIComponent(tracksQuery)}&duration=${args.duration}&speed=${args.speed}`
  } else {
    if (!args.src) ensureSampleClip()
    // Serve the clip under the harness's own origin so `new UrlSource(url)` inside mediabunny
    // can fetch it without CORS friction.
    const clipName = args.src ? path.basename(args.src) : 'sample.mp4'
    if (args.src && !existsSync(path.join(ROOT, 'public', clipName))) {
      throw new Error(`--src must point at a file already under ${path.join(ROOT, 'public')} (vite only serves from its root)`)
    }
    url = `http://localhost:${vitePort}/?src=/${clipName}&duration=${args.duration}&speed=${args.speed}`
  }
  console.log(`[profile] mode=${args.mode} url=${url}`)

  const traceFile = path.join(OUT_DIR, `trace-${Date.now()}.json`)
  const session = args.mode === 'electron' ? await acquireElectronAttach(url) : await acquireStandaloneChromium(url)
  try {
    await session.browser.startTracing(session.page, { path: traceFile, categories: TRACE_CATEGORIES, screenshots: false })
    await session.page.waitForFunction(() => window.__PROFILE_DONE__ === true, { timeout: (args.duration + 30) * 1000 })

    const error = await session.page.evaluate(() => window.__PROFILE_ERROR__)
    if (error) throw new Error(`harness failed: ${error}`)

    const result = await session.page.evaluate(() => window.__PROFILE_RESULT__) as AnyProfileResult
    await session.browser.stopTracing()

    const resultFile = path.join(OUT_DIR, `profile-${Date.now()}.json`)
    writeFileSync(resultFile, JSON.stringify(result, null, 2))
    printSummary(result)
    console.log(`full stats:  ${resultFile}`)
    console.log(`chrome trace: ${traceFile}`)
    console.log('  -> open https://ui.perfetto.dev and load the trace file for a flame-chart view')
    console.log('     (look at the "media" / "disabled-by-default-webcodecs" tracks for decode cost,')
    console.log('      and gaps on the main thread around rAF/tick for jank)')
  } finally {
    await session.cleanup()
    await server.close()
  }
}

main().catch((err: unknown) => {
  console.error(err)
  process.exitCode = 1
})
