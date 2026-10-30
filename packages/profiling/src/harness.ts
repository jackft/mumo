// Playback bottleneck harness. Drives the *real* PlayerController (same class used in the
// app) against a video URL, using the existing DecodeDebugPlugin for frame/queue/audio stats
// and the standard Long Tasks API for main-thread jank — no bespoke profiling code.
import { PlayerController } from '../../media-player/src/PlayerController.js'
import { DecodeDebugPlugin } from '../../media-player/src/plugins/video/DecodeDebugPlugin.js'
import type { LongTaskEntry, ProfileResult } from './types.js'

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.floor(p * sorted.length))
  return sorted[idx]!
}

async function main(): Promise<void> {
  const params   = new URLSearchParams(location.search)
  const src      = params.get('src')
  const duration = Number(params.get('duration') ?? '20')
  const speed    = Number(params.get('speed') ?? '1')
  if (!src) throw new Error('missing ?src= query param')

  const longTasks: LongTaskEntry[] = []
  // PerformanceObserver('longtask') is the browser's built-in main-thread-jank signal —
  // any task blocking the main thread for 50ms+ (dropped frames, GC pauses, decode stalls).
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) longTasks.push({ startMs: e.startTime, durationMs: e.duration })
  }).observe({ type: 'longtask', buffered: true })

  const canvas = document.getElementById('canvas') as HTMLCanvasElement
  const controller = new PlayerController(canvas)
  const debugPlugin = new DecodeDebugPlugin(() => false) // collect stats only, never draw overlay
  controller.addPlugin(debugPlugin)

  await controller.renderer.load(src)
  await controller.renderer.startDisplay(0)
  if (speed !== 1) controller.setSpeed(speed)

  const t0 = performance.now()
  await controller.play()
  await new Promise<void>(resolve => setTimeout(resolve, duration * 1000))
  controller.pause()
  const actualDurationSec = (performance.now() - t0) / 1000

  const stats = debugPlugin.getStats()
  const interFrames = stats.map(s => s.interFrameMs).filter(ms => ms > 0)
  const sortedInterFrames = [...interFrames].sort((a, b) => a - b)
  const audio = controller.renderer.getAudioDebugStats()

  const result: ProfileResult = {
    summary: {
      src,
      requestedDurationSec: duration,
      actualDurationSec,
      framerate:       controller.framerate,
      framesRendered:  stats.length,
      starveCount:     stats.filter(s => s.queueDepth === 0).length,
      starvePct:       stats.length ? (100 * stats.filter(s => s.queueDepth === 0).length) / stats.length : 0,
      avgInterFrameMs: interFrames.length ? interFrames.reduce((a, b) => a + b, 0) / interFrames.length : 0,
      p95InterFrameMs: percentile(sortedInterFrames, 0.95),
      maxInterFrameMs: interFrames.length ? Math.max(...interFrames) : 0,
      audioSkipCount:  audio.skipCount,
      audioMaxLateMs:  audio.maxLateMs,
      longTaskCount:   longTasks.length,
      totalLongTaskMs: longTasks.reduce((a, b) => a + b.durationMs, 0),
      maxLongTaskMs:   longTasks.length ? Math.max(...longTasks.map(t => t.durationMs)) : 0,
    },
    stats,
    longTasks,
  }

  window.__PROFILE_RESULT__ = result
  window.__PROFILE_DONE__   = true
}

main().catch((err: unknown) => {
  window.__PROFILE_ERROR__ = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err)
  window.__PROFILE_DONE__  = true
})
