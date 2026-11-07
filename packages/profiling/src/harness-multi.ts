// Multi-track sync profiling harness. Drives the *real* MultiMediaPlayer (same class the app
// uses for synced multi-camera playback) with N tracks, each wired up exactly like the app does
// — addTrackUrl + attachCanvas + DecodeDebugPlugin per track (the same per-track debug stats
// @mumo's DebugTray.svelte already reads via player.getDecodeStats()) — plus the Long Tasks API
// for main-thread jank. Nothing new invented; this just drives more of the real stack than the
// single-track harness.ts does.
import { MultiMediaPlayer } from '../../media-player/src/MultiMediaPlayer.js'
import { DecodeDebugPlugin } from '../../media-player/src/plugins/video/DecodeDebugPlugin.js'
import type { PlatformIO } from '../../media-player/src/platform.js'
import type { LongTaskEntry, MultiProfileResult, TrackSummary } from './types.js'
import { summarizeFrameStats } from './stats.js'

// The harness only ever loads tracks by URL, so none of these need a real implementation.
const platform: PlatformIO = {
  openTextFile:   () => Promise.reject(new Error('not supported in profiling harness')),
  openBinaryFile: () => Promise.reject(new Error('not supported in profiling harness')),
  mediaUrlForFile: () => { throw new Error('not supported in profiling harness') },
}

interface TrackSpec {
  src:       string
  offsetSec: number
}

function parseTracks(spec: string): TrackSpec[] {
  // "a.mp4@0,b.mp4@2.5" — "@offsetSec" is optional, defaults to 0.
  return spec.split(',').map(entry => {
    const [src, offsetStr] = entry.split('@')
    return { src: `/${src}`, offsetSec: offsetStr ? Number(offsetStr) : 0 }
  })
}

// Resolves once every track has either loaded (nonzero videoWidth) or failed (reflected in
// errorCount — a failed track's videoWidth never becomes nonzero, so without this it would
// just hang until the timeout instead of reporting the error immediately.
async function waitUntilSettled(getWidths: () => number[], getErrorCount: () => number, total: number, timeoutMs: number): Promise<void> {
  const deadline = performance.now() + timeoutMs
  while (performance.now() < deadline) {
    const loaded = getWidths().filter(w => w > 0).length
    if (loaded + getErrorCount() >= total) return
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error('timed out waiting for all tracks to finish loading')
}

async function main(): Promise<void> {
  const params   = new URLSearchParams(location.search)
  const tracksParam = params.get('tracks')
  const duration = Number(params.get('duration') ?? '20')
  const speed    = Number(params.get('speed') ?? '1')
  if (!tracksParam) throw new Error('missing ?tracks= query param')
  const specs = parseTracks(tracksParam)

  const longTasks: LongTaskEntry[] = []
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) longTasks.push({ startMs: e.startTime, durationMs: e.duration })
  }).observe({ type: 'longtask', buffered: true })

  const playerErrors: string[] = []
  const multi = new MultiMediaPlayer({ onError: msg => playerErrors.push(msg) }, platform)
  const container = document.getElementById('tracks') as HTMLDivElement
  const plugins: DecodeDebugPlugin[] = []

  for (const spec of specs) {
    const player = await multi.addTrackUrl(spec.src, spec.offsetSec)
    const plugin = new DecodeDebugPlugin(() => false)
    plugins.push(plugin)
    player.addVideoPlugin(plugin)

    const canvas = document.createElement('canvas')
    canvas.width  = 480
    canvas.height = 270
    canvas.style.width  = '480px'
    canvas.style.height = '270px'
    container.appendChild(canvas)
    player.attachCanvas(canvas) // fires off VideoRenderer.load() + startDisplay() internally
  }

  // attachCanvas's video load is fire-and-forget, so wait for every track's VideoRenderer to
  // actually report real dimensions before starting playback (same thing a real UI effectively
  // waits for via onStateChange before enabling the play button).
  await waitUntilSettled(
    () => multi.players.map(p => p._getVideoRenderer()?.videoWidth ?? 0),
    () => playerErrors.length,
    specs.length,
    30_000,
  )

  if (speed !== 1) multi.setSpeed(speed)
  const t0 = performance.now()
  await multi.play()
  await new Promise<void>(resolve => setTimeout(resolve, duration * 1000))
  multi.pause()
  const actualDurationSec = (performance.now() - t0) / 1000

  const tracks: TrackSummary[] = multi.players.map((player, i) => {
    const stats = plugins[i]!.getStats()
    const audio = player._getVideoRenderer()?.getAudioDebugStats() ?? { skipCount: 0, maxLateMs: 0 }
    return {
      src:       specs[i]!.src,
      offsetSec: specs[i]!.offsetSec,
      framerate: player._getVideoRenderer()?.framerate ?? 0,
      ...summarizeFrameStats(stats),
      audioSkipCount: audio.skipCount,
      audioMaxLateMs: audio.maxLateMs,
    }
  })

  const result: MultiProfileResult = {
    kind: 'multi',
    requestedDurationSec: duration,
    actualDurationSec,
    tracks,
    playerErrors,
    longTaskCount:   longTasks.length,
    totalLongTaskMs: longTasks.reduce((a, b) => a + b.durationMs, 0),
    maxLongTaskMs:   longTasks.length ? Math.max(...longTasks.map(t => t.durationMs)) : 0,
    longTasks,
  }

  window.__PROFILE_RESULT__ = result
  window.__PROFILE_DONE__   = true
}

main().catch((err: unknown) => {
  window.__PROFILE_ERROR__ = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err)
  window.__PROFILE_DONE__  = true
})
