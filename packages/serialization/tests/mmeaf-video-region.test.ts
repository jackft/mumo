import { describe, expect, it } from 'vitest'
import { AnnotationStore, REL_MENTIONS } from '@mumo/core'
import type { AnchorJSON } from '@mumo/core'
import { emitBoxesCSV, emitMMEAF, parseMMEAF } from '../src/index.js'
import type { PMNodeJSON } from '../src/types.js'

const EMPTY_DOC: PMNodeJSON = { type: 'doc', content: [] }

describe('MMEAF video-region anchors', () => {
  it('round-trips a box annotation on a tier alongside its time anchor', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('Tracker A')
    const region: AnchorJSON = {
      type: 'video-region', mediaKey: '/data/baboons/day3.mp4',
      keyframes: [
        { t: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
        { t: 2.5, x: 0.4, y: 0.2, width: 0.3, height: 0.25 },
      ],
    }
    store.addAnnotation('Kibo', [{ type: 'time', start: 1, end: 2.5 }, region], { tierId: tier.id }, 'box-1')

    const parsed = parseMMEAF(emitMMEAF(EMPTY_DOC, store))
    const ann = parsed.annotations.find(a => a.id === 'box-1')

    expect(ann?.type).toBe('Kibo')
    expect(ann?.anchors).toContainEqual({ type: 'time', start: 1, end: 2.5 })
    expect(ann?.anchors).toContainEqual(region)
  })

  it('round-trips track-segment anchors (previously dropped on save)', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('Gaze')
    const seg: AnchorJSON = { type: 'track-segment', trackSetId: 'ts1', trackId: 't1', frameStart: 10, frameEnd: 40, keypointIds: ['nose', 'left_eye'] }
    store.addAnnotation('look', [{ type: 'time', start: 0, end: 1 }, seg], { tierId: tier.id }, 'seg-1')

    const parsed = parseMMEAF(emitMMEAF(EMPTY_DOC, store))
    expect(parsed.annotations.find(a => a.id === 'seg-1')?.anchors).toContainEqual(seg)
  })
})

describe('video boxes CSV', () => {
  it('lists who was in view, in which video, when', () => {
    const store = new AnnotationStore()
    const tracker = store.addTier('Tracker A')
    const kf = (t: number) => ({ t, x: 0, y: 0, width: 0.5, height: 0.2 })
    store.addAnnotation('Kibo', [
      { type: 'time', start: 10, end: 12 },
      { type: 'video-region', mediaKey: '/data/camA.mp4', keyframes: [kf(10)] },
      { type: 'video-region', mediaKey: '/data/camB.mp4', keyframes: [kf(10), kf(12)] },
    ], { tierId: tracker.id })
    const b = store.addAnnotation('', [
      { type: 'time', start: 2, end: 2 },
      { type: 'video-region', mediaKey: 'camA.mp4', keyframes: [kf(2)] },
    ], { tierId: tracker.id })
    store.addAnnotation('no box', [{ type: 'time', start: 20, end: 21 }], { tierId: tracker.id })
    const amara = store.addEntity('baboon', 'Amara')
    store.addRelation(REL_MENTIONS, b.id, amara.id)

    expect(emitBoxesCSV(store).split('\n')).toEqual([
      'who,entities,value,tier,participant,video,begin_time,end_time,duration,keyframes,mean_box_area',
      'Amara,Amara,,Tracker A,,camA.mp4,2,2,0,1,0.1',
      'Kibo,,Kibo,Tracker A,,camA.mp4,10,10,0,1,0.1',
      'Kibo,,Kibo,Tracker A,,camB.mp4,10,12,2,2,0.1',
    ])
  })
})

describe('tiers tied to a video', () => {
  it('round-trips the tier’s video', () => {
    const store = new AnnotationStore()
    store.addTier('Kibo · cam A', { videoKey: '/data/camA.mp4' })
    store.addTier('Anyone')
    const parsed = parseMMEAF(emitMMEAF(EMPTY_DOC, store))
    expect(parsed.tiers.find(t => t.name === 'Kibo · cam A')?.videoKey).toBe('/data/camA.mp4')
    expect(parsed.tiers.find(t => t.name === 'Anyone')?.videoKey).toBeUndefined()
  })
})
