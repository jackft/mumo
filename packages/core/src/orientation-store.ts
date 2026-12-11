// Body-orientation annotation: sparse per-level keyframes (e.g. head/hips/
// shoulders, or whatever a caller configures — see OrientationLevel), each a
// screen-space compass bearing (0 = up, clockwise positive — see
// angleToDir/dirToAngle). Deliberately NOT tied to camera calibration: a
// screen-space angle is what's actually annotatable without an extrinsic/
// homography fit for the room. The compass-bearing convention (rather than
// raw atan2 radians) is chosen so that *if* a calibration is added later,
// converting a screen bearing into a true ground-plane heading is a
// straightforward follow-up, not a rework.
//
// Stored as plain Yjs values (small JSON, unlike TrackSetStore's detection
// buffers) keyed by "${trackSetId}/${trackId}" in a Y.Doc, so it persists
// and undoes alongside everything else in that doc. Unlike TrackSetStore,
// there's no parallel non-Yjs buffer here — every value is a real Yjs leaf,
// so a plain `Y.UndoManager` scoped via getYTypes() undoes/redoes this
// store correctly on its own; no bespoke snapshot system is needed (contrast
// with TrackSetStore.removeTrack/resizeTrack's undo caveat).
import * as Y from 'yjs'
import type { KeypointDetection } from './track-store.js'
import { USER_ORIGIN } from './store.js'

/**
 * One orientation "level" to annotate (e.g. head, hips, shoulders — or
 * whatever a caller needs). Not a hardcoded enum: callers pass whichever
 * levels they want (see DEFAULT_ORIENTATION_LEVELS for a sensible default)
 * to deriveOrientationGuess() and to whatever renders/iterates the result;
 * OrientationStore itself is level-set-agnostic (just a string-keyed store).
 */
export interface OrientationLevel {
  id: string
  label: string
  /** [leftKeypointId, rightKeypointId] for guess derivation; omit if this level has no automatic guess. */
  keypointPair?: readonly [string, string]
  /** Display color (0xRRGGBB); renderers may fall back to a palette-by-position if omitted. */
  color?: number
}

export const DEFAULT_ORIENTATION_LEVELS: readonly OrientationLevel[] = [
  { id: 'head', label: 'head', keypointPair: ['left_ear', 'right_ear'], color: 0xffa07a },
  { id: 'hips', label: 'hips', keypointPair: ['left_hip', 'right_hip'], color: 0x45b7d1 },
  { id: 'shoulders', label: 'shoulders', keypointPair: ['left_shoulder', 'right_shoulder'], color: 0xbb8fce },
]

export interface OrientationKeyframe {
  frame: number
  /** Degrees, 0 = up, increasing clockwise (compass-bearing convention). */
  deg: number
}

/** Keyframe list per level id. Unknown/absent level ids simply read as an empty list. */
export type TrackOrientations = Record<string, OrientationKeyframe[]>

const EMPTY: TrackOrientations = {}

export function normalizeDeg(d: number): number {
  return ((d % 360) + 360) % 360
}

/** Shortest-path circular interpolation between two bearings. */
export function lerpAngleDeg(a: number, b: number, t: number): number {
  const delta = (((b - a + 540) % 360) - 180) // signed shortest delta in (-180, 180]
  return normalizeDeg(a + delta * t)
}

/** [dx, dy] unit vector for a compass bearing (0=up/-y, 90=right/+x), screen-pixel convention. */
export function angleToDir(deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180
  return [Math.sin(rad), -Math.cos(rad)]
}

/** Inverse of angleToDir: bearing of the vector from (0,0) to (dx,dy). */
export function dirToAngle(dx: number, dy: number): number {
  return normalizeDeg((Math.atan2(dx, -dy) * 180) / Math.PI)
}

// --- Facing-direction guess from keypoints (a suggestion only, never saved on its own) ---
//
// The guess is the left−right keypoint vector turned 90°. If the subject's left
// is on the image's right, they face the camera (180°, down); if it is on the
// image's left, they face away (0°, up). L and R are the subject's own left and
// right (shoulders, say):
//
//   Facing the camera           Facing away
//
//          O                          O
//      R-------L                  L-------R
//          |                          ^
//          v                          |
//     guess: 180°                guess: 0°
//
// In side views the two points nearly coincide and the direction is noise, so
// very close pairs are skipped (a person judges these better).
const MIN_KEYPOINT_CONF = 0.3
/** Below this on-screen separation (as a fraction of frame size) the pair is too foreshortened/degenerate to trust. */
const MIN_PAIR_SEPARATION = 0.01

export function deriveOrientationGuess(
  det: KeypointDetection,
  levels: readonly OrientationLevel[] = DEFAULT_ORIENTATION_LEVELS,
): Record<string, number> {
  const byId = new Map(det.keypoints.map((kp) => [kp.id, kp]))
  const out: Record<string, number> = {}
  for (const level of levels) {
    if (!level.keypointPair) continue
    const [leftId, rightId] = level.keypointPair
    const l = byId.get(leftId), r = byId.get(rightId)
    if (!l || !r || l.conf < MIN_KEYPOINT_CONF || r.conf < MIN_KEYPOINT_CONF) continue
    const dx = l.x - r.x, dy = l.y - r.y
    if (Math.hypot(dx, dy) < MIN_PAIR_SEPARATION) continue
    out[level.id] = dirToAngle(-dy, dx)
  }
  return out
}

/**
 * Angle at `frame`: holds the nearest keyframe's value outside the keyframed
 * range, circularly interpolates between the two bracketing keyframes
 * inside it. Returns null only when the level has no keyframes at all.
 */
export function angleAt(keyframes: OrientationKeyframe[], frame: number): number | null {
  if (keyframes.length === 0) return null
  if (frame <= keyframes[0]!.frame) return keyframes[0]!.deg
  const last = keyframes[keyframes.length - 1]!
  if (frame >= last.frame) return last.deg
  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i]!, b = keyframes[i + 1]!
    if (frame >= a.frame && frame <= b.frame) {
      if (a.frame === b.frame) return a.deg
      const t = (frame - a.frame) / (b.frame - a.frame)
      return lerpAngleDeg(a.deg, b.deg, t)
    }
  }
  return last.deg
}

export class OrientationStore {
  private readonly ydoc: Y.Doc
  private readonly y: Y.Map<TrackOrientations>

  constructor(ydoc: Y.Doc, mapName = 'orientations') {
    this.ydoc = ydoc
    this.y = ydoc.getMap(mapName)
  }

  /** Y types owned by this store - pass to Y.UndoManager if undo is desired (correct on its own; no snapshot workaround needed, see header comment). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getYTypes(): Y.AbstractType<any>[] {
    return [this.y]
  }

  private key(trackSetId: string, trackId: string): string { return `${trackSetId}/${trackId}` }

  get(trackSetId: string, trackId: string): TrackOrientations {
    return this.y.get(this.key(trackSetId, trackId)) ?? EMPTY
  }

  /** Set (or replace, if one already exists at this exact frame) a keyframe, keeping the list sorted. */
  setKeyframe(trackSetId: string, trackId: string, levelId: string, frame: number, deg: number): void {
    const key = this.key(trackSetId, trackId)
    const cur = this.y.get(key) ?? {}
    const list = [...(cur[levelId] ?? []).filter((k) => k.frame !== frame), { frame, deg: normalizeDeg(deg) }]
      .sort((a, b) => a.frame - b.frame)
    this.ydoc.transact(() => { this.y.set(key, { ...cur, [levelId]: list }) }, USER_ORIGIN)
  }

  removeKeyframe(trackSetId: string, trackId: string, levelId: string, frame: number): void {
    const key = this.key(trackSetId, trackId)
    const cur = this.y.get(key)
    const existing = cur?.[levelId]
    if (!existing) return
    this.ydoc.transact(() => {
      this.y.set(key, { ...cur, [levelId]: existing.filter((k) => k.frame !== frame) })
    }, USER_ORIGIN)
  }

  /** Deep clone for undo snapshotting. */
  snapshot(trackSetId: string, trackId: string): TrackOrientations {
    const cur = this.get(trackSetId, trackId)
    const out: TrackOrientations = {}
    for (const [levelId, list] of Object.entries(cur)) out[levelId] = [...list]
    return out
  }

  restore(trackSetId: string, trackId: string, snap: TrackOrientations): void {
    const key = this.key(trackSetId, trackId)
    this.ydoc.transact(() => {
      if (Object.values(snap).every((list) => list.length === 0)) {
        this.y.delete(key)
        return
      }
      const copy: TrackOrientations = {}
      for (const [levelId, list] of Object.entries(snap)) copy[levelId] = [...list]
      this.y.set(key, copy)
    }, USER_ORIGIN)
  }

  clear(trackSetId: string, trackId: string): void {
    this.ydoc.transact(() => { this.y.delete(this.key(trackSetId, trackId)) }, USER_ORIGIN)
  }

  onChange(cb: () => void): () => void {
    this.y.observe(cb)
    return () => { this.y.unobserve(cb); }
  }
}
