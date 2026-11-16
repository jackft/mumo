import { describe, it, expect } from 'vitest'
import * as Y from 'yjs'
import {
  OrientationStore, USER_ORIGIN,
  angleAt, lerpAngleDeg, angleToDir, dirToAngle, deriveOrientationGuess,
} from '../src/index.js'
import type { KeypointDetection } from '../src/index.js'

function close(a: number, b: number, eps = 1e-6): boolean { return Math.abs(a - b) < eps }

function kpDet(points: Record<string, [number, number, number]>): KeypointDetection {
  return {
    type: 'keypoint', frame: 0,
    keypoints: Object.entries(points).map(([id, [x, y, conf]]) => ({ id, x, y, conf })),
  }
}

describe('circular angle math', () => {
  it('lerpAngleDeg takes the shortest path across the 0/360 wrap', () => {
    expect(close(lerpAngleDeg(350, 10, 0.5), 0)).toBe(true)
    expect(close(lerpAngleDeg(10, 350, 0.5), 0)).toBe(true)
  })

  it('a true 180° flip resolves to a consistent direction, not NaN', () => {
    const r = lerpAngleDeg(0, 180, 0.5)
    expect(close(r, 90) || close(r, 270)).toBe(true)
  })

  it('angleToDir/dirToAngle round-trip for all quadrants (compass: 0=up, 90=right)', () => {
    for (const deg of [0, 45, 90, 135, 180, 225, 270, 315]) {
      const [dx, dy] = angleToDir(deg)
      expect(close(dirToAngle(dx, dy), deg, 1e-3)).toBe(true)
    }
  })

  it('0° points up, 90° points right', () => {
    expect(close(angleToDir(90)[0]!, 1) && close(angleToDir(90)[1]!, 0)).toBe(true)
    expect(close(angleToDir(0)[0]!, 0) && close(angleToDir(0)[1]!, -1)).toBe(true)
  })
})

describe('angleAt', () => {
  const kfs = [{ frame: 100, deg: 350 }, { frame: 110, deg: 10 }, { frame: 200, deg: 200 }]

  it('holds the first keyframe before it and the last keyframe after it', () => {
    expect(angleAt(kfs, 50)).toBe(350)
    expect(angleAt(kfs, 300)).toBe(200)
  })

  it('circularly interpolates between bracketing keyframes, wrapping through 0', () => {
    expect(close(angleAt(kfs, 105)!, 0)).toBe(true)
  })

  it('returns the exact value at an exact keyframe frame', () => {
    expect(angleAt(kfs, 100)).toBe(350)
    expect(angleAt(kfs, 110)).toBe(10)
  })

  it('returns null when there are no keyframes at all', () => {
    expect(angleAt([], 50)).toBeNull()
  })
})

describe('deriveOrientationGuess', () => {
  it('facing the camera: the derived direction points toward the viewer (bottom of frame)', () => {
    const det = kpDet({ left_ear: [0.6, 0.3, 0.9], right_ear: [0.4, 0.3, 0.9] })
    expect(close(deriveOrientationGuess(det).head!, 180)).toBe(true)
  })

  it('facing away: mirrored keypoints flip the derived direction', () => {
    const det = kpDet({ left_ear: [0.4, 0.3, 0.9], right_ear: [0.6, 0.3, 0.9] })
    expect(close(deriveOrientationGuess(det).head!, 0)).toBe(true)
  })

  it('suppresses a guess when either keypoint is below the confidence threshold, without affecting other levels', () => {
    const det = kpDet({
      left_ear: [0.6, 0.3, 0.9], right_ear: [0.4, 0.3, 0.05],
      left_hip: [0.55, 0.7, 0.9], right_hip: [0.45, 0.7, 0.9],
    })
    const guess = deriveOrientationGuess(det)
    expect(guess.head).toBeUndefined()
    expect(guess.hips).toBeDefined()
  })

  it('suppresses a guess for a near-coincident (profile-view-degenerate) keypoint pair', () => {
    const det = kpDet({ left_shoulder: [0.5, 0.4, 0.9], right_shoulder: [0.5001, 0.4, 0.9] })
    expect(deriveOrientationGuess(det).shoulders).toBeUndefined()
  })

  it('returns an empty object, not a crash, when no relevant keypoints are present', () => {
    expect(Object.keys(deriveOrientationGuess(kpDet({})))).toHaveLength(0)
  })
})

describe('OrientationStore CRUD', () => {
  it('records and separates keyframes per level', () => {
    const store = new OrientationStore(new Y.Doc())
    store.setKeyframe('clean', 't1', 'hips', 50, 90)
    store.setKeyframe('clean', 't1', 'hips', 100, 270)
    store.setKeyframe('clean', 't1', 'head', 50, 0)
    expect(store.get('clean', 't1').hips).toHaveLength(2)
    expect(store.get('clean', 't1').head).toHaveLength(1)
  })

  it('replaces (does not duplicate) a keyframe set at the same frame', () => {
    const store = new OrientationStore(new Y.Doc())
    store.setKeyframe('clean', 't1', 'head', 50, 0)
    store.setKeyframe('clean', 't1', 'head', 50, 180)
    expect(store.get('clean', 't1').head).toHaveLength(1)
    expect(store.get('clean', 't1').head![0]!.deg).toBe(180)
  })

  it('reads an unconfigured level id as an empty list — the store is level-set-agnostic', () => {
    const store = new OrientationStore(new Y.Doc())
    expect(store.get('clean', 't1').torso ?? []).toHaveLength(0)
  })

  it('snapshot/restore round-trips exact data through a real removal', () => {
    const store = new OrientationStore(new Y.Doc())
    store.setKeyframe('clean', 't1', 'hips', 50, 90)
    store.setKeyframe('clean', 't1', 'hips', 100, 270)
    const snap = store.snapshot('clean', 't1')
    store.removeKeyframe('clean', 't1', 'hips', 50)
    expect(store.get('clean', 't1').hips).toHaveLength(1)
    store.restore('clean', 't1', snap)
    expect(store.get('clean', 't1').hips).toHaveLength(2)
    expect(store.get('clean', 't1').hips![0]!.deg).toBe(90)
  })
})

// Regression test for a real bug: setKeyframe/removeKeyframe originally wrote
// to the Y.Map directly (implicit null-origin transaction), so a consumer
// scoping Y.UndoManager to USER_ORIGIN only (exactly what packages/mumo's
// App.svelte does) silently never tracked orientation edits — undo/redo were
// no-ops. Fixed by wrapping every mutation in ydoc.transact(fn, USER_ORIGIN),
// mirroring TrackSetStore's convention. This test fails if that regresses.
describe('Y.UndoManager scope (mirrors packages/mumo App.svelte exactly)', () => {
  function setup() {
    const ydoc = new Y.Doc()
    const store = new OrientationStore(ydoc)
    const undoManager = new Y.UndoManager(store.getYTypes(), { trackedOrigins: new Set([USER_ORIGIN]) })
    return { store, undoManager }
  }

  it('undoes a keyframe set', () => {
    const { store, undoManager } = setup()
    store.setKeyframe('clean', 't1', 'head', 10, 190)
    expect(store.get('clean', 't1').head).toHaveLength(1)
    undoManager.undo()
    expect(store.get('clean', 't1').head ?? []).toHaveLength(0)
    undoManager.redo()
    expect(store.get('clean', 't1').head![0]!.deg).toBe(190)
  })

  it('undoes a keyframe removal', () => {
    const { store, undoManager } = setup()
    store.setKeyframe('clean', 't1', 'hips', 10, 45)
    undoManager.stopCapturing()
    store.removeKeyframe('clean', 't1', 'hips', 10)
    expect(store.get('clean', 't1').hips ?? []).toHaveLength(0)
    undoManager.undo()
    expect(store.get('clean', 't1').hips).toHaveLength(1)
  })

  it('does not track writes made with a non-tracked origin', () => {
    const { store, undoManager } = setup()
    // Bypass the public API to prove the mechanism, same approach as core's
    // undo-symbolic.test.ts: writes under an untracked origin are correctly excluded.
    store['ydoc'].transact(() => {
      store['y'].set('clean/t1', { head: [{ frame: 10, deg: 1 }] })
    }, Symbol('derived'))
    expect(store.get('clean', 't1').head).toHaveLength(1)
    undoManager.undo()
    expect(store.get('clean', 't1').head).toHaveLength(1)
  })
})
