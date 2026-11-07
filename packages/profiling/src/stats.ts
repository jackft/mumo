import type { FrameStat } from './types.js'

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!
}

export interface FrameStatSummary {
  framesRendered:  number
  starveCount:     number
  starvePct:       number
  avgInterFrameMs: number
  p95InterFrameMs: number
  maxInterFrameMs: number
}

export function summarizeFrameStats(stats: readonly FrameStat[]): FrameStatSummary {
  const interFrames = stats.map(s => s.interFrameMs).filter(ms => ms > 0)
  const sorted = [...interFrames].sort((a, b) => a - b)
  const starveCount = stats.filter(s => s.queueDepth === 0).length
  return {
    framesRendered:  stats.length,
    starveCount,
    starvePct:       stats.length ? (100 * starveCount) / stats.length : 0,
    avgInterFrameMs: interFrames.length ? interFrames.reduce((a, b) => a + b, 0) / interFrames.length : 0,
    p95InterFrameMs: percentile(sorted, 0.95),
    maxInterFrameMs: interFrames.length ? Math.max(...interFrames) : 0,
  }
}
