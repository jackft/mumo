import { describe, it, expect } from 'vitest'
import { zoomAt, clampPan } from '../src/zoomMath.js'

const LIMITS = { min: 1, max: 20 }

describe('zoomAt', () => {
  it('keeps the cursor point fixed on screen while zooming in', () => {
    const state = { zoom: 1, panX: 0, panY: 0 }
    const next = zoomAt(state, 50, 50, 2, LIMITS)
    expect(next.zoom).toBe(2)
    // content-space point under the cursor before zoom: (50-0)/1 = 50.
    // after zoom, panX + zoom*50 must still equal the cursor's screen x (50).
    expect(next.panX + next.zoom * 50).toBeCloseTo(50)
    expect(next.panY + next.zoom * 50).toBeCloseTo(50)
  })

  it('clamps to max zoom', () => {
    const state = { zoom: 15, panX: 0, panY: 0 }
    const next = zoomAt(state, 0, 0, 2, LIMITS)
    expect(next.zoom).toBe(20)
  })

  it('clamps to min zoom and is a no-op past it', () => {
    const state = { zoom: 1, panX: 0, panY: 0 }
    const next = zoomAt(state, 0, 0, 0.5, LIMITS)
    expect(next).toBe(state)  // newZoom === state.zoom → returns the same reference
  })

  it('zooming back down to min does not itself reset pan — callers snap pan to 0 at min', () => {
    const state = { zoom: 2, panX: -30, panY: -10 }
    const next = zoomAt(state, 0, 0, 0.5, LIMITS)
    expect(next.zoom).toBe(1)
  })
})

describe('clampPan', () => {
  it('forces pan to (0,0) at zoom 1 when content exactly fills the viewport (the video case)', () => {
    expect(clampPan({ zoom: 1, panX: 40, panY: -40 }, 100, 100, 100, 100)).toEqual({ panX: 0, panY: 0 })
  })

  it('keeps the zoomed content covering the viewport — pan cannot pull an edge inward', () => {
    // zoom 2 on a 100x100 viewport: content is 200x200, pan range is [-100, 0]
    expect(clampPan({ zoom: 2, panX: 50, panY: 50 }, 100, 100, 100, 100)).toEqual({ panX: 0, panY: 0 })
    expect(clampPan({ zoom: 2, panX: -500, panY: -500 }, 100, 100, 100, 100)).toEqual({ panX: -100, panY: -100 })
    expect(clampPan({ zoom: 2, panX: -50, panY: -50 }, 100, 100, 100, 100)).toEqual({ panX: -50, panY: -50 })
  })

  it('allows real pan range at zoom 1 when content overflows the viewport unzoomed', () => {
    // content 300x50 in a 100x100 viewport: horizontal pan range is [-200, 0], vertical nothing to pan
    expect(clampPan({ zoom: 1, panX: -50, panY: 10 }, 300, 50, 100, 100)).toEqual({ panX: -50, panY: 0 })
    expect(clampPan({ zoom: 1, panX: -500, panY: 0 }, 300, 50, 100, 100)).toEqual({ panX: -200, panY: 0 })
  })

  it('collapses to 0 pan on an axis where the (scaled) content already fits the viewport', () => {
    expect(clampPan({ zoom: 1, panX: 40, panY: 40 }, 50, 50, 100, 100)).toEqual({ panX: 0, panY: 0 })
  })
})
