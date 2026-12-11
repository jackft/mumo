import { describe, it, expect } from 'vitest'
import { metresBetween, nearestIndex, positionAt, segmentsOf, thinFixes, trackLength, trackOrigin } from '../src/track.js'

const track = { t: [0, 10, 100, 104], lat: [0, 0.001, 0.002, 0.003], lon: [10, 10, 10, 10] }

describe('a track', () => {
  it('is where its fixes say, in between by straight line', () => {
    expect(positionAt(track, 5)).toEqual({ lat: 0.0005, lon: 10 })
    expect(positionAt(track, 102)?.lat).toBeCloseTo(0.0025)
    expect(positionAt(track, 104)).toEqual({ lat: 0.003, lon: 10 })
  })

  it('is nowhere before its first fix, after its last, or inside a gap in reception', () => {
    expect(positionAt(track, -1)).toBeNull()
    expect(positionAt(track, 110)).toBeNull()
    expect(positionAt(track, 50)).toBeNull()              // 10 → 100: the lock was lost
    expect(positionAt(track, 10.5)).toEqual({ lat: 0.001, lon: 10 })
    expect(segmentsOf(track)).toEqual([[0, 1], [2, 3]])
  })

  it('measures what was walked, not the jump across a gap', () => {
    const step = metresBetween(0, 10, 0.001, 10)
    expect(step).toBeCloseTo(111.2, 0)
    expect(trackLength(track)).toBeCloseTo(step * 2, 3)
  })

  it('finds its point nearest a place', () => {
    expect(nearestIndex(track, 0.0021, 10.0001)).toBe(2)
    expect(nearestIndex({ lat: [], lon: [] }, 0, 0)).toBe(-1)
  })

  it('keeps one fix a second', () => {
    const fixes = Array.from({ length: 36 }, (_, i) => ({ t: i / 18, lat: i, lon: -i, alt: 0 }))
    expect(thinFixes(fixes)).toEqual({ t: [0, 1], lat: [0, 18], lon: [-0, -18] })
  })

  it('starts where its video starts, plus its own offset', () => {
    const offsets = (key: string) => key === 'camB.mp4' ? 30 : undefined
    expect(trackOrigin({ mediaKey: 'camB.mp4', offset: 1.5 }, offsets)).toBe(31.5)
    expect(trackOrigin({ mediaKey: 'gone.mp4', offset: 1.5 }, offsets)).toBe(1.5)
    expect(trackOrigin({ offset: 2 }, offsets)).toBe(2)
  })
})
