// Draggable body-orientation gizmo: one spoke+handle arrow per configured
// level (e.g. head/hips/shoulders — see @mumo/core's OrientationLevel),
// fanning out from a track's current-frame anchor point at increasing radii.
// Drag math/coordinate handling is lifted straight from camera-calibration's
// VideoPane.svelte gizmo (onGizmoPointerDown/Move/Up, distToSegment,
// pointer-events-not-mouse-events) and GizmoPlugin.ts's spoke+handle
// rendering — this is "a similar rotation thing" to that, just N of them
// with no ring (there's no scale concept for a facing direction).
import * as PIXI from 'pixi.js'
import type { VideoPlugin } from './VideoPlugin.js'
import type { VideoRenderer } from '../../VideoRenderer.js'
import { angleToDir, dirToAngle } from '@mumo/core'

export interface LevelState {
  id: string
  color?: number
  deg: number | null
  hasKeyframeHere: boolean
  /** Keypoint-derived suggestion, drawn as a thin dotted reference line — never authoritative, never draggable itself. */
  guessDeg: number | null
}
export interface OrientationGizmoData {
  /** Normalized [0,1] video coordinates. */
  anchor: [number, number]
  /** Order determines radius — index 0 is innermost. */
  levels: LevelState[]
}

const BASE_RADIUS = 22
const RADIUS_STEP = 16
/** Fallback palette for levels with no explicit color, cycled by position (mirrors TrackOverlayPlugin's TRACK_COLORS). */
const PALETTE = [0xffa07a, 0x45b7d1, 0xbb8fce, 0x58d68d, 0xf7dc6f, 0xff6b6b, 0x98d8c8, 0x26a69a]
const GUESS_COLOR = 0x999999
const DEFAULT_DEG = 0
const HIT_PX = 10

export class OrientationPlugin implements VideoPlugin {
  readonly id = 'orientation-gizmo'

  private _renderer: VideoRenderer | null = null
  private _container: PIXI.Container | null = null
  private _gfx: PIXI.Graphics | null = null
  private _data: OrientationGizmoData | null = null
  private _dragging: string | null = null
  private _dragDeg = 0
  private _enabled = true

  /** Fired once on pointer-up, with the final angle — callers write the keyframe (and record undo) here, not on every move. */
  onCommit: ((levelId: string, deg: number) => void) | null = null

  private readonly _onPointerDown: (e: PointerEvent) => void
  private readonly _onPointerMove: (e: PointerEvent) => void
  private readonly _onPointerUp: (e: PointerEvent) => void

  constructor() {
    this._onPointerDown = (e) => { this._handleDown(e) }
    this._onPointerMove = (e) => { this._handleMove(e) }
    this._onPointerUp = () => { this._handleUp() }
  }

  onAttach(renderer: VideoRenderer): void {
    this._renderer = renderer
    this._container = new PIXI.Container()
    this._gfx = new PIXI.Graphics()
    this._container.addChild(this._gfx)
    renderer.stage.addChild(this._container)
    renderer.canvas.addEventListener('pointerdown', this._onPointerDown)
  }

  onDetach(renderer: VideoRenderer): void {
    renderer.canvas.removeEventListener('pointerdown', this._onPointerDown)
    window.removeEventListener('pointermove', this._onPointerMove)
    window.removeEventListener('pointerup', this._onPointerUp)
    this._container?.destroy({ children: true })
    this._container = null
    this._gfx = null
    this._renderer = null
  }

  onFrame(): void { this._redraw() }

  setData(data: OrientationGizmoData | null): void {
    this._data = data
    this._redraw()
    this._renderer?.requestRender()
  }

  setEnabled(enabled: boolean): void {
    this._enabled = enabled
    this._redraw()
    this._renderer?.requestRender()
  }

  get enabled(): boolean { return this._enabled }

  // Geometry

  private _anchorPx(): [number, number] | null {
    if (!this._data || !this._renderer) return null
    const W = this._renderer.displayWidth, H = this._renderer.displayHeight
    if (!W || !H) return null
    return [this._data.anchor[0] * W, this._data.anchor[1] * H]
  }

  private _radiusFor(index: number): number { return BASE_RADIUS + index * RADIUS_STEP }
  private _colorFor(level: LevelState, index: number): number { return level.color ?? PALETTE[index % PALETTE.length]! }

  private _handlePx(index: number, deg: number): [number, number] | null {
    const a = this._anchorPx()
    if (!a) return null
    const [dx, dy] = angleToDir(deg)
    const r = this._radiusFor(index)
    return [a[0] + dx * r, a[1] + dy * r]
  }

  private _cssCoords(e: PointerEvent): [number, number] {
    const r = this._renderer!
    const rect = r.canvas.getBoundingClientRect()
    return [(e.clientX - rect.left - r.panX) / r.zoom, (e.clientY - rect.top - r.panY) / r.zoom]
  }

  private _distToSegment(p: [number, number], a: [number, number], b: [number, number]): number {
    const abx = b[0] - a[0], aby = b[1] - a[1]
    const len2 = abx * abx + aby * aby
    const t = len2 > 1e-9 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / len2)) : 0
    return Math.hypot(p[0] - (a[0] + t * abx), p[1] - (a[1] + t * aby))
  }

  // Interaction

  private _handleDown(e: PointerEvent): void {
    if (e.button !== 0 || !this._enabled || !this._data || !this._renderer) return
    const pt = this._cssCoords(e)
    const anchor = this._anchorPx()
    if (!anchor) return
    for (let i = 0; i < this._data.levels.length; i++) {
      const level = this._data.levels[i]!
      const deg = level.deg ?? DEFAULT_DEG
      const handle = this._handlePx(i, deg)
      if (!handle) continue
      if (this._distToSegment(pt, anchor, handle) <= HIT_PX) {
        e.preventDefault()
        this._dragging = level.id
        this._dragDeg = deg
        window.addEventListener('pointermove', this._onPointerMove)
        window.addEventListener('pointerup', this._onPointerUp)
        return
      }
    }
  }

  private _handleMove(e: PointerEvent): void {
    if (!this._dragging) return
    const pt = this._cssCoords(e)
    const anchor = this._anchorPx()
    if (!anchor) return
    this._dragDeg = dirToAngle(pt[0] - anchor[0], pt[1] - anchor[1])
    this._redraw()
    this._renderer?.requestRender()
  }

  private _handleUp(): void {
    if (!this._dragging) return
    this.onCommit?.(this._dragging, this._dragDeg)
    this._dragging = null
    window.removeEventListener('pointermove', this._onPointerMove)
    window.removeEventListener('pointerup', this._onPointerUp)
  }

  // Drawing

  private _dashedLine(g: PIXI.Graphics, x0: number, y0: number, x1: number, y1: number, dash = 5, gap = 4): void {
    const dx = x1 - x0, dy = y1 - y0
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) return
    const ux = dx / len, uy = dy / len
    for (let d = 0; d < len; d += dash + gap) {
      const d2 = Math.min(d + dash, len)
      g.moveTo(x0 + ux * d, y0 + uy * d).lineTo(x0 + ux * d2, y0 + uy * d2)
    }
  }

  private _redraw(): void {
    const g = this._gfx
    if (!g) return
    g.clear()
    if (!this._enabled || !this._data) return
    const anchor = this._anchorPx()
    if (!anchor) return

    for (let i = 0; i < this._data.levels.length; i++) {
      const level = this._data.levels[i]!

      // Guess first (behind), so a real/dragged arrow always reads on top of it.
      if (level.guessDeg !== null) {
        const guessHandle = this._handlePx(i, level.guessDeg)
        if (guessHandle) {
          this._dashedLine(g, anchor[0], anchor[1], guessHandle[0], guessHandle[1], 3, 3)
          g.stroke({ width: 1.25, color: GUESS_COLOR, alpha: 0.7 })
          g.circle(guessHandle[0], guessHandle[1], 3).fill({ color: GUESS_COLOR, alpha: 0.7 })
        }
      }

      const dragging = this._dragging === level.id
      const deg = dragging ? this._dragDeg : (level.deg ?? DEFAULT_DEG)
      const known = dragging || level.deg !== null
      const handle = this._handlePx(i, deg)
      if (!handle) continue
      const color = this._colorFor(level, i)
      const alpha = known ? 0.9 : 0.35

      if (known) g.moveTo(anchor[0], anchor[1]).lineTo(handle[0], handle[1])
      else this._dashedLine(g, anchor[0], anchor[1], handle[0], handle[1])
      g.stroke({ width: dragging ? 3 : 2, color, alpha })

      g.circle(handle[0], handle[1], dragging ? 6.5 : 5).fill({ color, alpha }).stroke({ width: 1.25, color: 0xffffff })
      if (level.hasKeyframeHere) g.circle(handle[0], handle[1], 2).fill({ color: 0xffffff, alpha: 1 })
    }
  }
}
