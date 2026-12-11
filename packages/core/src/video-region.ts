// Hand-drawn video boxes: the `video-region` anchor's keyframe math.
//
// A box annotation carries a `time` anchor (its span on a tier, like any
// timeline annotation) and one `video-region` anchor per video it is boxed
// in (which video, and the box keyframes) — the same animal seen by two
// cameras at once is one annotation with two boxes. A box belongs to its
// keyframes, not to a span: drawn, it is one keyframe at one frame (an
// instant on the tier) and shows on that frame only. Given more keyframes
// it shows from the first to the last, its rectangle interpolated between
// the two around the playhead, and the annotation's span is what the
// keyframes cover. Pure functions only — callers write the
// result back via store.updateAnnotation.

import type { AnchorJSON, AnnotationJSON, ArtifactRectangleJSON, VideoBoxKeyframeJSON } from './types.js'

export type VideoRegionAnchor = Extract<AnchorJSON, { type: 'video-region' }>

/** Two keyframes closer than this (seconds) are the same keyframe: editing
 *  at a time already holding one replaces it rather than adding a sliver. */
export const KEYFRAME_EPSILON_SEC = 1e-3

/** The smallest box side (normalized) a drawn or resized box may have. */
export const MIN_BOX_SIZE = 0.005

/** An annotation's boxes: at most one per video (mediaKey). */
export function videoRegionsOf(ann: Pick<AnnotationJSON, 'anchors'>): VideoRegionAnchor[] {
  return ann.anchors.filter((a): a is VideoRegionAnchor => a.type === 'video-region')
}

/** The annotation's box on video `mediaKey` (or its first box, when no key is given). */
export function videoRegionOf(ann: Pick<AnnotationJSON, 'anchors'>, mediaKey?: string): VideoRegionAnchor | undefined {
  return videoRegionsOf(ann).find(a => mediaKey === undefined || a.mediaKey === mediaKey)
}

/** The annotation's anchors with its box on `region.mediaKey` replaced by `region` (or added). */
export function withVideoRegion(anchors: readonly AnchorJSON[], region: VideoRegionAnchor): AnchorJSON[] {
  const out = anchors.filter(a => !(a.type === 'video-region' && a.mediaKey === region.mediaKey))
  out.push(region)
  return out
}

/** The annotation's anchors without its box on video `mediaKey`. */
export function withoutVideoRegion(anchors: readonly AnchorJSON[], mediaKey: string): AnchorJSON[] {
  return anchors.filter(a => !(a.type === 'video-region' && a.mediaKey === mediaKey))
}

export function timeSpanOf(ann: Pick<AnnotationJSON, 'anchors'>): { start: number; end: number } | undefined {
  const a = ann.anchors.find(x => x.type === 'time')
  return a?.type === 'time' ? { start: a.start, end: a.end } : undefined
}

/** The box at time `t` (interpolated), or null when there are no keyframes. */
export function boxAt(keyframes: readonly VideoBoxKeyframeJSON[], t: number): ArtifactRectangleJSON | null {
  const n = keyframes.length
  if (n === 0) return null
  const first = keyframes[0]!, last = keyframes[n - 1]!
  if (t <= first.t) return rect(first)
  if (t >= last.t) return rect(last)
  let lo = 0, hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (keyframes[mid]!.t <= t) lo = mid
    else hi = mid
  }
  const a = keyframes[lo]!, b = keyframes[hi]!
  const u = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t)
  return {
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u,
    width: a.width + (b.width - a.width) * u,
    height: a.height + (b.height - a.height) * u,
  }
}

/** Keyframes with a keyframe at `t` set to `box` (replacing one within
 *  KEYFRAME_EPSILON_SEC), sorted. The box is clamped into the frame. */
export function setKeyframe(keyframes: readonly VideoBoxKeyframeJSON[], t: number, box: ArtifactRectangleJSON): VideoBoxKeyframeJSON[] {
  const kf: VideoBoxKeyframeJSON = { t, ...clampBox(box) }
  const out = keyframes.filter(k => Math.abs(k.t - t) > KEYFRAME_EPSILON_SEC)
  out.push(kf)
  out.sort((a, b) => a.t - b.t)
  return out
}

/** Keyframes without the one at `t`. Never removes the last keyframe (a box
 *  with no keyframes has no geometry); returns the input unchanged instead. */
export function removeKeyframe(keyframes: readonly VideoBoxKeyframeJSON[], t: number): VideoBoxKeyframeJSON[] {
  const out = keyframes.filter(k => Math.abs(k.t - t) > KEYFRAME_EPSILON_SEC)
  return out.length === 0 ? [...keyframes] : out
}

export function keyframeAt(keyframes: readonly VideoBoxKeyframeJSON[], t: number): VideoBoxKeyframeJSON | undefined {
  return keyframes.find(k => Math.abs(k.t - t) <= KEYFRAME_EPSILON_SEC)
}

/** Keep a box inside [0,1]² with at least MIN_BOX_SIZE per side. */
export function clampBox(b: ArtifactRectangleJSON): ArtifactRectangleJSON {
  const width = Math.min(1, Math.max(MIN_BOX_SIZE, b.width))
  const height = Math.min(1, Math.max(MIN_BOX_SIZE, b.height))
  return {
    x: Math.min(1 - width, Math.max(0, b.x)),
    y: Math.min(1 - height, Math.max(0, b.y)),
    width, height,
  }
}

function rect(k: VideoBoxKeyframeJSON): ArtifactRectangleJSON {
  return { x: k.x, y: k.y, width: k.width, height: k.height }
}

/** How far (seconds) the playhead may sit from a box's first/last keyframe and
 *  still show it: under a frame, so a box at one keyframe shows on its frame. */
export const BOX_VISIBLE_SLOP_SEC = 0.02

/** Whether a box with these keyframes is on screen at `t`: only from its
 *  first keyframe to its last (a box at one keyframe shows on that frame only). */
export function boxVisibleAt(keyframes: readonly VideoBoxKeyframeJSON[], t: number): boolean {
  const n = keyframes.length
  return n > 0 && t >= keyframes[0]!.t - BOX_VISIBLE_SLOP_SEC && t <= keyframes[n - 1]!.t + BOX_VISIBLE_SLOP_SEC
}

/** The stretch of time covered by the keyframes of all an annotation's boxes. */
export function keyframeSpanOf(anchors: readonly AnchorJSON[]): { start: number; end: number } | undefined {
  let start = Infinity, end = -Infinity
  for (const a of anchors) {
    if (a.type !== 'video-region') continue
    for (const k of a.keyframes) { start = Math.min(start, k.t); end = Math.max(end, k.t) }
  }
  return start <= end ? { start, end } : undefined
}

/** Anchors with the time span set to what the box keyframes cover: a box
 *  annotation lasts from its first keyframe to its last (one keyframe: an instant). */
export function fitSpanToKeyframes(anchors: readonly AnchorJSON[]): AnchorJSON[] {
  const span = keyframeSpanOf(anchors)
  if (!span) return [...anchors]
  const start = +span.start.toFixed(6), end = +span.end.toFixed(6)
  return anchors.map(a => a.type === 'time' ? { ...a, start, end } : a)
}

/** Keyframes travel with their annotation: when new anchors change the time
 *  span and leave a box's keyframes as they were, the keyframes are re-timed
 *  onto the new span — shifted by a move, stretched by a resize. An instant
 *  pulled out into a span gets its box at both ends (the box now lasts); a
 *  span collapsed to an instant keeps its first keyframe. A caller that
 *  changes any box's keyframes itself is left alone. */
export function carryKeyframes(before: readonly AnchorJSON[], after: AnchorJSON[]): AnchorJSON[] {
  const was = timeSpanOf({ anchors: before as AnchorJSON[] })
  const now = timeSpanOf({ anchors: after })
  if (!was || !now) return after
  if (Math.abs(now.start - was.start) < 1e-9 && Math.abs(now.end - was.end) < 1e-9) return after
  // Only a change to the span alone: a caller that touched any box has set the span to suit.
  const untouched = (list: readonly AnchorJSON[], other: readonly AnchorJSON[]) => list.every(a => {
    if (a.type !== 'video-region') return true
    const o = other.find(b => b.type === 'video-region' && b.mediaKey === a.mediaKey)
    return o?.type === 'video-region' && sameKeyframes(o.keyframes, a.keyframes)
  })
  if (!untouched(before, after) || !untouched(after, before)) return after
  const wasLen = was.end - was.start, nowLen = now.end - now.start
  return after.map(a => {
    if (a.type !== 'video-region' || a.keyframes.length === 0) return a
    const first = a.keyframes[0]!
    let keyframes: VideoBoxKeyframeJSON[]
    if (nowLen < KEYFRAME_EPSILON_SEC) keyframes = [{ ...first, t: now.start }]
    else if (wasLen < KEYFRAME_EPSILON_SEC) keyframes = [{ ...first, t: now.start }, { ...first, t: now.end }]
    else keyframes = a.keyframes.map(k => ({ ...k, t: +(now.start + (k.t - was.start) * nowLen / wasLen).toFixed(6) }))
    return { ...a, keyframes }
  })
}

function sameKeyframes(a: readonly VideoBoxKeyframeJSON[], b: readonly VideoBoxKeyframeJSON[]): boolean {
  return a.length === b.length && a.every((k, i) => {
    const o = b[i]!
    return k.t === o.t && k.x === o.x && k.y === o.y && k.width === o.width && k.height === o.height
  })
}

/** Time-averaged area of a box over [start, end], as a fraction of the frame
 *  (a rough "how close to the camera" figure for exports). */
export function meanBoxArea(keyframes: readonly VideoBoxKeyframeJSON[], start: number, end: number, samples = 32): number {
  let sum = 0, n = 0
  for (let i = 0; i < samples; i++) {
    const b = boxAt(keyframes, start + (end - start) * (i + 0.5) / samples)
    if (b) { sum += b.width * b.height; n++ }
  }
  return n ? sum / n : 0
}
