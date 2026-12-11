// Video boxes: drawing a box makes one keyframe — an instant on the tier —
// with a video-region anchor per video; editing sets keyframes, and the
// annotation spans what they cover; linked entities name the box.
import { describe, expect, it } from 'vitest'
import { REL_MENTIONS, videoRegionOf, videoRegionsOf, timeSpanOf } from '@mumo/core'
import type { MediaPlayer, VideoBox, VideoBoxPlugin } from '@mumo/media-player'
import { createVideoBoxes } from '../src/media/videoBoxes.svelte.js'
import { makeSession } from './helpers/session.js'
import { inEffectRoot } from './helpers/effectRoot.svelte.js'

/** An overlay that records what it is shown and lets the test play the user. */
function fakeOverlay() {
  const o = {
    id: 'video-boxes', boxes: [] as VideoBox[], selected: null as string | null, time: 0,
    onCreate: null as VideoBoxPlugin['onCreate'], onEdit: null as VideoBoxPlugin['onEdit'],
    onSelect: null as VideoBoxPlugin['onSelect'], onLabel: null as VideoBoxPlugin['onLabel'],
    onContextMenu: null as VideoBoxPlugin['onContextMenu'],
    setBoxes(b: VideoBox[]) { o.boxes = b },
    setSelected(id: string | null) { o.selected = id },
    setTimeOffset() {}, setDrawMode() {},
  }
  return o
}
type FakeOverlay = ReturnType<typeof fakeOverlay>

function fakePlayer(id: string, path: string): MediaPlayer {
  return {
    id, track: { path, offsetSec: 0 }, state: { filename: path, duration: 60 },
    addVideoPlugin() {}, removeVideoPlugin() {},
  } as unknown as MediaPlayer
}

function setup(players = [fakePlayer('p1', '/v/camA.mp4')]) {
  const session = makeSession()
  const made: FakeOverlay[] = []
  const labelled: string[] = []
  const linked: string[] = []
  const { value: boxes } = inEffectRoot(() => createVideoBoxes(session, {
    players,
    selectAnnotation: (id) => { session.selectedId = id },
    editLabel: (id) => { labelled.push(id) },
    linkEntity: (id) => { linked.push(id) },
    entityVersion: () => 0,
    createOverlay: () => { const o = fakeOverlay(); made.push(o); return o as unknown as VideoBoxPlugin },
  }))
  // Effects are scheduled, not run inline: sync by hand.
  const sync = () => { session.syncFromStore(); boxes.syncPlayers() }
  sync()
  return { session, overlays: made, boxes, labelled, linked, sync }
}

const BOX = { x: 0.1, y: 0.1, width: 0.2, height: 0.3 }

describe('video boxes', () => {
  it('drawing makes an instant with one keyframe on the target tier and asks for its label', () => {
    const { session, overlays: [cam], labelled, sync } = setup()
    const tier = session.store.addTier('Tracker A')
    sync()
    cam!.onCreate!(BOX, 5, [0, 0])
    sync()
    const ann = session.store.allAnnotations().find(a => a.features.tierId === tier.id)!
    expect(timeSpanOf(ann)).toEqual({ start: 5, end: 5 })
    expect(videoRegionOf(ann)).toEqual({ type: 'video-region', mediaKey: '/v/camA.mp4', keyframes: [{ t: 5, ...BOX }] })
    expect(labelled).toEqual([ann.id])
    expect(session.selectedId).toBe(ann.id)
    // A tracker tier without a vocabulary shows the tier name until labelled.
    expect(cam!.boxes.map(b => [b.id, b.label])).toEqual([[ann.id, 'Tracker A']])
    session.store.updateAnnotation(ann.id, { type: 'Kibo' })
    sync()
    expect(cam!.boxes[0]!.label).toBe('Kibo')
  })

  it('a box drawn inside an existing annotation is added to it', () => {
    const { session, overlays: [cam], sync } = setup()
    const tier = session.store.addTier('Tracker A')
    const said = session.store.addAnnotation('Kibo', [{ type: 'time', start: 3, end: 6 }], { tierId: tier.id })
    sync()
    cam!.onCreate!(BOX, 4, [0, 0])
    sync()
    expect(session.store.allAnnotations()).toHaveLength(1)
    expect(videoRegionOf(session.store.getAnnotation(said.id)!)?.keyframes).toEqual([{ t: 4, ...BOX }])
  })

  it('an annotation with a span of its own keeps it when given a box', () => {
    const { session, overlays: [cam], sync } = setup()
    const tier = session.store.addTier('Tracker A')
    const said = session.store.addAnnotation('Kibo', [{ type: 'time', start: 3, end: 6 }], { tierId: tier.id })
    sync()
    cam!.onCreate!(BOX, 4, [0, 0])
    sync()
    cam!.onEdit!(said.id, { ...BOX, x: 0.5 }, 5)
    sync()
    expect(timeSpanOf(session.store.getAnnotation(said.id)!)).toEqual({ start: 3, end: 6 })
    expect(videoRegionOf(session.store.getAnnotation(said.id)!)?.keyframes.map(k => k.t)).toEqual([4, 5])
  })

  it('edits set keyframes and the span follows them; the last keyframe stays', () => {
    const { session, overlays: [cam], boxes, sync } = setup()
    session.store.addTier('Tracker A')
    sync()
    cam!.onCreate!(BOX, 5, [0, 0])
    sync()
    const id = session.selectedId!
    cam!.onEdit!(id, { ...BOX, x: 0.5 }, 6)
    sync()
    expect(videoRegionOf(session.store.getAnnotation(id)!)?.keyframes.map(k => [k.t, k.x])).toEqual([[5, 0.1], [6, 0.5]])
    expect(timeSpanOf(session.store.getAnnotation(id)!)).toEqual({ start: 5, end: 6 })
    // An edit a hair off a keyframe's time edits that keyframe.
    cam!.onEdit!(id, { ...BOX, x: 0.6 }, 6.01)
    sync()
    expect(videoRegionOf(session.store.getAnnotation(id)!)?.keyframes.map(k => [k.t, k.x])).toEqual([[5, 0.1], [6, 0.6]])
    cam!.time = 6
    boxes.removeKeyframeHere()
    expect(videoRegionOf(session.store.getAnnotation(id)!)?.keyframes.map(k => k.t)).toEqual([5])
    expect(timeSpanOf(session.store.getAnnotation(id)!)).toEqual({ start: 5, end: 5 })
    boxes.removeKeyframeHere()  // the last keyframe of the only box stays
    expect(videoRegionOf(session.store.getAnnotation(id)!)).toBeDefined()
  })

  it('drawing where the tier already has a box sets that box’s keyframe; elsewhere it is a new box', () => {
    const { session, overlays: [cam], sync } = setup()
    session.store.addTier('Tracker A')
    sync()
    cam!.onCreate!(BOX, 5, [0, 0])
    sync()
    const id = session.selectedId!
    cam!.onCreate!({ ...BOX, x: 0.4 }, 5, [0, 0])   // same frame: redrawn
    sync()
    expect(session.store.allAnnotations()).toHaveLength(1)
    expect(videoRegionOf(session.store.getAnnotation(id)!)?.keyframes).toEqual([{ t: 5, ...BOX, x: 0.4 }])
    session.selectedId = null
    cam!.onCreate!(BOX, 6, [0, 0])                  // another frame, nothing selected: another box
    sync()
    expect(session.store.allAnnotations()).toHaveLength(2)
    expect(cam!.boxes.map(b => b.keyframes.map(k => k.t))).toEqual([[5], [6]])
  })

  it('the same annotation gets one box per camera, each shown only in its own video', () => {
    const { session, overlays: [camA, camB], boxes, sync } = setup([fakePlayer('p1', '/v/camA.mp4'), fakePlayer('p2', '/v/camB.mp4')])
    session.store.addTier('Kibo')
    sync()
    camA!.onCreate!(BOX, 5, [0, 0])
    sync()
    const id = session.selectedId!
    camB!.onCreate!({ ...BOX, x: 0.6 }, 5, [0, 0])
    sync()
    expect(session.store.allAnnotations()).toHaveLength(1)
    expect(videoRegionsOf(session.store.getAnnotation(id)!).map(r => r.mediaKey)).toEqual(['/v/camA.mp4', '/v/camB.mp4'])
    expect(camA!.boxes[0]!.keyframes[0]!.x).toBe(0.1)
    expect(camB!.boxes[0]!.keyframes[0]!.x).toBe(0.6)
    // Edits go to the box in the video they were made in.
    camB!.onEdit!(id, { ...BOX, x: 0.7 }, 6)
    sync()
    expect(videoRegionOf(session.store.getAnnotation(id)!, '/v/camA.mp4')?.keyframes).toHaveLength(1)
    expect(videoRegionOf(session.store.getAnnotation(id)!, '/v/camB.mp4')?.keyframes).toHaveLength(2)
    // A single-keyframe box goes with its last keyframe while another video still has one.
    camA!.time = 5
    camA!.onSelect!(id)
    boxes.removeKeyframeHere()
    expect(videoRegionsOf(session.store.getAnnotation(id)!).map(r => r.mediaKey)).toEqual(['/v/camB.mp4'])
  })

  it('drawing with a box selected carries it on to this frame; deselected, it is a new box; a neighbour blocks it', () => {
    const { session, overlays: [cam], sync } = setup()
    const tier = session.store.addTier('Kibo')
    sync()
    cam!.onCreate!(BOX, 5, [0, 0])
    sync()
    const id = session.selectedId!
    const ann = () => session.store.getAnnotation(id)!
    // Still selected: drawn again at 9 s, the box runs 5–9 s.
    cam!.onCreate!({ ...BOX, x: 0.5 }, 9, [0, 0])
    sync()
    expect(session.store.allAnnotations()).toHaveLength(1)
    expect(timeSpanOf(ann())).toEqual({ start: 5, end: 9 })
    expect(videoRegionOf(ann())!.keyframes.map(k => [k.t, k.x])).toEqual([[5, 0.1], [9, 0.5]])
    // Drawn in between: a keyframe there.
    cam!.onCreate!({ ...BOX, x: 0.2 }, 7, [0, 0])
    sync()
    expect(videoRegionOf(ann())!.keyframes.map(k => k.t)).toEqual([5, 7, 9])
    // Another annotation on the tier is in the way: nothing changes.
    session.store.addAnnotation('', [{ type: 'time', start: 14, end: 15 }], { tierId: tier.id })
    sync()
    cam!.onCreate!(BOX, 20, [0, 0])
    sync()
    expect(timeSpanOf(ann())).toEqual({ start: 5, end: 9 })
    expect(session.store.allAnnotations()).toHaveLength(2)
    // Shift+drag: a box of its own on the same tier, though one is selected.
    session.selectedId = id
    cam!.onCreate!(BOX, 30, [0, 0], true)
    sync()
    expect(session.store.allAnnotations()).toHaveLength(3)
    expect(timeSpanOf(ann())).toEqual({ start: 5, end: 9 })
    // Nothing selected: a new box.
    session.selectedId = null
    cam!.onCreate!(BOX, 20, [0, 0])
    sync()
    expect(session.store.allAnnotations()).toHaveLength(4)
    expect(timeSpanOf(session.store.getAnnotation(session.selectedId!)!)).toEqual({ start: 20, end: 20 })
  })

  it('a tier tied to a video only takes boxes drawn there; drawing switches to the participant’s tier for the video', () => {
    const { session, overlays: [camA, camB], boxes, sync } = setup([fakePlayer('p1', '/v/camA.mp4'), fakePlayer('p2', '/v/camB.mp4')])
    const kiboA = session.store.addTier('Kibo · A', { participant: 'Kibo', videoKey: '/v/camA.mp4' })
    const kiboB = session.store.addTier('Kibo · B', { participant: 'Kibo', videoKey: '/v/camB.mp4' })
    const amaraA = session.store.addTier('Amara · A', { videoKey: '/v/camA.mp4' })
    sync()
    const onTier = (id: string) => session.store.allAnnotations().filter(a => a.features.tierId === id).length

    session.selectedLaneId = `ann:${kiboA.id}`
    camA!.onCreate!(BOX, 5, [0, 0])
    sync()
    camB!.onCreate!(BOX, 5, [0, 0])   // same target, other camera → Kibo's tier for camera B
    sync()
    expect([onTier(kiboA.id), onTier(kiboB.id)]).toEqual([1, 1])
    expect([camA!.boxes[0]!.label, camB!.boxes[0]!.label]).toEqual(['Kibo', 'Kibo'])  // unlabelled: the tier's participant
    expect(boxes.targetTierId).toBe(kiboA.id)

    session.selectedLaneId = `ann:${amaraA.id}`    // no participant, no tier for camera B: refused
    camB!.onCreate!(BOX, 8, [0, 0])
    sync()
    expect(session.store.allAnnotations()).toHaveLength(2)
  })

  it('a linked entity names and colours the box; right-click asks to link', () => {
    const { session, overlays: [cam], linked, sync } = setup()
    session.store.addTier('Tracker A')
    sync()
    cam!.onCreate!(BOX, 5, [0, 0])
    sync()
    const id = session.selectedId!
    const kibo = session.store.addEntity('baboon', 'Kibo', { color: 0x123456 })
    session.store.addRelation(REL_MENTIONS, id, kibo.id)
    sync()
    expect(cam!.boxes[0]).toMatchObject({ label: 'Kibo', color: 0x123456 })
    cam!.onContextMenu!(id, [0, 0])
    expect(linked).toEqual([id])
  })
})
