// Mirrors @mumo/media-player's FrameStat shape. Not imported directly: that module's
// types.ts type-only-imports from @mumo/timeline, which resolves through a .svelte file
// that plain `tsc` (no svelte-check) can't parse.
export interface FrameStat {
  frameNum:     number
  tSec:         number
  interFrameMs: number
  queueDepth:   number
}

export interface LongTaskEntry {
  startMs:   number
  durationMs: number
}

export interface ProfileSummary {
  src:               string
  requestedDurationSec: number
  actualDurationSec: number
  framerate:         number
  framesRendered:    number
  starveCount:       number
  starvePct:         number
  avgInterFrameMs:   number
  p95InterFrameMs:   number
  maxInterFrameMs:   number
  audioSkipCount:    number
  audioMaxLateMs:    number
  longTaskCount:      number
  totalLongTaskMs:    number
  maxLongTaskMs:      number
}

export interface ProfileResult {
  kind:      'single'
  summary:   ProfileSummary
  stats:     readonly FrameStat[]
  longTasks: readonly LongTaskEntry[]
}

export interface TrackSummary {
  src:               string
  offsetSec:         number
  framerate:         number
  framesRendered:    number
  starveCount:       number
  starvePct:         number
  avgInterFrameMs:   number
  p95InterFrameMs:   number
  maxInterFrameMs:   number
  audioSkipCount:    number
  audioMaxLateMs:    number
}

export interface MultiProfileResult {
  kind:                 'multi'
  requestedDurationSec: number
  actualDurationSec:    number
  tracks:               readonly TrackSummary[]
  playerErrors:         readonly string[]
  longTaskCount:        number
  totalLongTaskMs:      number
  maxLongTaskMs:        number
  longTasks:            readonly LongTaskEntry[]
}

export type AnyProfileResult = ProfileResult | MultiProfileResult

declare global {
  interface Window {
    __PROFILE_DONE__?:   boolean
    __PROFILE_RESULT__?: AnyProfileResult
    __PROFILE_ERROR__?:  string
  }
}
