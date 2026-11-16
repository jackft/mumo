// Exercises the exact chain App.svelte wires up for body-orientation
// annotation — trackStore + orientationStore sharing one ydoc, the gizmo's
// onCommit resolving a frame from (focused track, playhead) and writing a
// keyframe, and undo/redo through the app's real Y.UndoManager (scoped to
// orientationStore.getYTypes(), same as App.svelte). No Svelte, no browser —
// same "test the chain, not the component" approach as plugin-machines-e2e.
import { describe, it, expect } from 'vitest'
import * as Y from 'yjs'
import { TrackSetStore, OrientationStore, USER_ORIGIN } from '@mumo/core'

describe('orientation gizmo wiring (focus -> commit -> undo)', () => {
  function setup() {
    const ydoc = new Y.Doc()
    const trackStore = new TrackSetStore(ydoc)
    const orientationStore = new OrientationStore(ydoc)
    // Mirrors App.svelte: [yXmlFragment, ...store.getYTypes(), ...orientationStore.getYTypes()] —
    // trackStore itself is deliberately NOT in scope (see track-store.ts's undo caveat); only
    // orientationStore needs to be, since its values are plain Yjs with no parallel buffer.
    const undoManager = new Y.UndoManager(orientationStore.getYTypes(), { trackedOrigins: new Set([USER_ORIGIN]) })

    const ts = trackStore.addTrackSet('doc', 'video.mp4', 30)
    const track = trackStore.addTrack(ts.id, {
      name: 'person-1', type: 'bbox', coordinateSpace: 'video', frameStart: 0, frameCount: 300,
    })!
    for (let f = 0; f < 300; f++) trackStore.setDetection(ts.id, track.id, f, [0.5, 0.5, 0.1, 0.2, 1])

    const focusedTrackRef = { trackSetId: ts.id, trackId: track.id }

    // The exact logic App.svelte's orientationOverlay.onCommit callback runs.
    function commit(levelId: string, deg: number, playheadSeconds: number): void {
      const frameTs = trackStore.getTrackSet(focusedTrackRef.trackSetId)!
      const frame = Math.round(playheadSeconds * frameTs.frameRate)
      orientationStore.setKeyframe(focusedTrackRef.trackSetId, focusedTrackRef.trackId, levelId, frame, deg)
    }

    return { trackStore, orientationStore, undoManager, focusedTrackRef, commit }
  }

  it('resolves the frame from the focused track + playhead, and writes a keyframe', () => {
    const { orientationStore, focusedTrackRef, commit } = setup()
    commit('head', 190, 2) // 2s @ 30fps = frame 60
    const kfs = orientationStore.get(focusedTrackRef.trackSetId, focusedTrackRef.trackId).head
    expect(kfs).toEqual([{ frame: 60, deg: 190 }])
  })

  it('undoes/redoes a commit through the real Y.UndoManager (not a bespoke snapshot)', () => {
    const { orientationStore, undoManager, focusedTrackRef, commit } = setup()
    commit('head', 190, 0)
    commit('hips', 45, 0)
    expect(Object.keys(orientationStore.get(focusedTrackRef.trackSetId, focusedTrackRef.trackId))).toHaveLength(2)

    undoManager.undo()
    undoManager.undo()
    expect(orientationStore.get(focusedTrackRef.trackSetId, focusedTrackRef.trackId)).toEqual({})

    undoManager.redo()
    undoManager.redo()
    const final = orientationStore.get(focusedTrackRef.trackSetId, focusedTrackRef.trackId)
    expect(final.head).toEqual([{ frame: 0, deg: 190 }])
    expect(final.hips).toEqual([{ frame: 0, deg: 45 }])
  })

  it('reading orientation for a track that was never focused/committed to is empty, not an error', () => {
    const { orientationStore } = setup()
    expect(orientationStore.get('some-other-set', 'some-other-track')).toEqual({})
  })
})
