// Pure zoom-at-cursor / pan-clamp math, lifted out of VideoRenderer's
// _zoomAt/_clampPan so a second surface (display-tile zoom in
// VideoTileLayout.svelte) can reuse the exact same feel without depending on
// Pixi/DOM. Callers clamp pan themselves after zoomAt — same two-step shape
// VideoRenderer's own _zoomAt uses internally.

export interface ZoomState {
  zoom: number
  panX: number
  panY: number
}

export interface ZoomLimits {
  min: number
  max: number
}

/** Zoom by `factor` around viewport point (cx, cy), keeping that point fixed
 *  on screen. Clamped to [min, max]. Does not clamp pan against the
 *  viewport — call `clampPan` after (and reset pan to 0,0 yourself if the
 *  result lands back at `min`, since there's nothing to pan at fit scale). */
export function zoomAt(state: ZoomState, cx: number, cy: number, factor: number, limits: ZoomLimits): ZoomState {
  const newZoom = Math.max(limits.min, Math.min(limits.max, state.zoom * factor))
  if (newZoom === state.zoom) return state
  return {
    zoom: newZoom,
    panX: cx - (cx - state.panX) * (newZoom / state.zoom),
    panY: cy - (cy - state.panY) * (newZoom / state.zoom),
  }
}

/** Clamp pan so zoomed content (whose UNscaled size is `contentW` x
 *  `contentH`) always fully covers a `viewW` x `viewH` viewport whenever
 *  it's big enough to — the content's visible edges can never pull inward
 *  and leave empty space on a side they're meant to cover. When the
 *  (scaled) content is smaller than the viewport on an axis, pan on that
 *  axis collapses to 0 (nothing to pan — content already fits). Content
 *  size and viewport size coincide for video (its canvas IS the fit-scaled
 *  content), so passing the same value for both reduces to the simpler
 *  "collapses to (0,0) at zoom 1" case; they can differ for a panel whose
 *  natural content size doesn't match its tile (e.g. it overflows even
 *  unzoomed), which still needs real pan range at zoom 1. */
export function clampPan(state: ZoomState, contentW: number, contentH: number, viewW: number, viewH: number): { panX: number; panY: number } {
  const minPanX = Math.min(0, viewW - contentW * state.zoom)
  const minPanY = Math.min(0, viewH - contentH * state.zoom)
  return {
    panX: Math.min(0, Math.max(minPanX, state.panX)),
    panY: Math.min(0, Math.max(minPanY, state.panY)),
  }
}
