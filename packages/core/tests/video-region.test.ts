import { describe, expect, it } from 'vitest'
import { boxAt, setKeyframe, removeKeyframe, clampBox, keyframeAt, MIN_BOX_SIZE, videoRegionOf, videoRegionsOf, withVideoRegion, withoutVideoRegion, carryKeyframes, meanBoxArea, boxVisibleAt, keyframeSpanOf, fitSpanToKeyframes } from '../src/video-region.js'
import { AnnotationStore } from '../src/store.js'

const A = { t: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.2 }
const B = { t: 3, x: 0.5, y: 0.3, width: 0.4, height: 0.2 }

describe('video-region keyframes', () => {
  it('interpolates between keyframes and holds outside them', () => {
    expect(boxAt([], 1)).toBeNull()
    expect(boxAt([A, B], 0)).toEqual({ x: 0.1, y: 0.1, width: 0.2, height: 0.2 })
    expect(boxAt([A, B], 9)).toEqual({ x: 0.5, y: 0.3, width: 0.4, height: 0.2 })
    const mid = boxAt([A, B], 2)!
    expect(mid.x).toBeCloseTo(0.3)
    expect(mid.y).toBeCloseTo(0.2)
    expect(mid.width).toBeCloseTo(0.3)
  })

  it('setKeyframe inserts sorted and replaces a keyframe at the same time', () => {
    const kfs = setKeyframe([B], 1, A)
    expect(kfs.map(k => k.t)).toEqual([1, 3])
    const replaced = setKeyframe(kfs, 3.0005, { x: 0, y: 0, width: 0.1, height: 0.1 })
    expect(replaced).toHaveLength(2)
    expect(keyframeAt(replaced, 3)?.width).toBe(0.1)
  })

  it('removeKeyframe never removes the last one', () => {
    expect(removeKeyframe([A, B], 1)).toEqual([B])
    expect(removeKeyframe([A], 1)).toEqual([A])
  })

  it('clampBox keeps the box inside the frame with a minimum size', () => {
    expect(clampBox({ x: 0.9, y: -0.2, width: 0.3, height: 0 })).toEqual({ x: 0.7, y: 0, width: 0.3, height: MIN_BOX_SIZE })
  })
})

describe('one box per video', () => {
  const time = { type: 'time' as const, start: 0, end: 4 }
  const camA = { type: 'video-region' as const, mediaKey: 'a.mp4', keyframes: [A] }
  const camB = { type: 'video-region' as const, mediaKey: 'b.mp4', keyframes: [B] }

  it('finds, replaces and removes the box for one video', () => {
    const ann = { anchors: withVideoRegion([time, camA], camB) }
    expect(videoRegionsOf(ann).map(r => r.mediaKey)).toEqual(['a.mp4', 'b.mp4'])
    expect(videoRegionOf(ann, 'b.mp4')).toBe(camB)
    const moved = { ...camA, keyframes: [B] }
    expect(videoRegionOf({ anchors: withVideoRegion(ann.anchors, moved) }, 'a.mp4')?.keyframes).toEqual([B])
    expect(videoRegionsOf({ anchors: withoutVideoRegion(ann.anchors, 'a.mp4') }).map(r => r.mediaKey)).toEqual(['b.mp4'])
  })
})

describe('keyframes travel with a moved annotation', () => {
  const region = { type: 'video-region' as const, mediaKey: 'a.mp4', keyframes: [A, B] }

  it('store.updateAnnotation re-times keyframes onto a moved or resized span', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('Kibo')
    const ann = store.addAnnotation('', [{ type: 'time', start: 1, end: 3 }, region], { tierId: tier.id })
    const retime = (start: number, end: number) => store.updateAnnotation(ann.id, {
      anchors: store.getAnnotation(ann.id)!.anchors.map(a => a.type === 'time' ? { ...a, start, end } : a),
    })
    const times = () => videoRegionOf(store.getAnnotation(ann.id)!)!.keyframes.map(k => k.t)

    retime(11, 13)          // moved +10 s
    expect(times()).toEqual([11, 13])
    retime(11, 20)          // end dragged out: the last keyframe goes with it
    expect(times()).toEqual([11, 20])
    retime(14, 20)          // start trimmed
    expect(times()).toEqual([14, 20])
    retime(14, 14)          // collapsed to an instant: one keyframe, the first
    expect(videoRegionOf(store.getAnnotation(ann.id)!)!.keyframes).toEqual([{ ...A, t: 14 }])
    retime(14, 16)          // an instant pulled out: the box lasts, same at both ends
    expect(videoRegionOf(store.getAnnotation(ann.id)!)!.keyframes).toEqual([{ ...A, t: 14 }, { ...A, t: 16 }])
  })

  it('a box shows only from its first keyframe to its last', () => {
    expect(boxVisibleAt([], 1)).toBe(false)
    expect([0.9, 1, 1.01, 1.1].map(t => boxVisibleAt([A], t))).toEqual([false, true, true, false])
    expect([0.5, 1, 2, 3, 3.5].map(t => boxVisibleAt([A, B], t))).toEqual([false, true, true, true, false])
  })

  it('a box annotation spans what its keyframes cover', () => {
    const other = { type: 'video-region' as const, mediaKey: 'b.mp4', keyframes: [{ ...A, t: 0.5 }] }
    expect(keyframeSpanOf([{ type: 'time', start: 0, end: 9 }])).toBeUndefined()
    expect(fitSpanToKeyframes([{ type: 'time', start: 0, end: 9 }, region, other])[0]).toEqual({ type: 'time', start: 0.5, end: 3 })
  })

  it('leaves keyframes the caller changed itself', () => {
    const moved = carryKeyframes(
      [{ type: 'time', start: 1, end: 3 }, region],
      [{ type: 'time', start: 2, end: 4 }, { ...region, keyframes: [{ ...A, t: 2.5 }] }],
    )
    expect(videoRegionOf({ anchors: moved })!.keyframes.map(k => k.t)).toEqual([2.5])
  })

  it('meanBoxArea averages over the span', () => {
    expect(meanBoxArea([{ t: 0, x: 0, y: 0, width: 0.5, height: 0.2 }], 0, 4)).toBeCloseTo(0.1)
  })
})
