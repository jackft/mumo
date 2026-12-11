// Hand-drawn, keyframed boxes on the video: draw, select, move, resize.
//
// The plugin owns only the gesture and the drawing. Boxes come in through
// setBoxes() (the host derives them from `video-region` annotations), and
// every finished gesture goes back out through a callback — onCreate /
// onEdit — exactly once, on pointer-up, so each edit is one undo step and
// nothing is written to the document mid-drag. The box shown at a moment is
// interpolated from its keyframes (boxAt); an edit becomes a keyframe at the
// time of the frame on screen. A box is on screen only from its first
// keyframe to its last (boxVisibleAt) — one keyframe: that frame only.
//
// A box is either selected or not, and only the selected one can be changed.
// Gestures (left button, no Ctrl — Ctrl+drag stays the renderer's pan):
//   · on a handle of the selected box → resize from that corner/edge
//   · inside the selected box         → move it
//   · inside another visible box      → select it (double-click: relabel;
//                                       right-click: the host's box menu, e.g. link an entity)
//   · elsewhere, in draw mode         → draw a new box (a drag may start on an
//                                       unselected box; a plain click there selects it,
//                                       and a plain click on nothing deselects);
//                                       Shift+drag asks for a box of its own
//   · elsewhere otherwise             → deselect, and let other plugins have it
import * as PIXI from 'pixi.js'
import { boxAt, boxVisibleAt, keyframeAt, clampBox, MIN_BOX_SIZE } from '@mumo/core'
import type { ArtifactRectangleJSON, VideoBoxKeyframeJSON } from '@mumo/core'
import type { VideoPlugin } from './VideoPlugin.js'
import type { VideoRenderer } from '../../VideoRenderer.js'

export interface VideoBox {
  id: string
  /** Drawn above the box; empty → shown as unlabeled. */
  label: string
  color: number
  /** Document seconds. The box is on screen from the first keyframe to the last. */
  keyframes: readonly VideoBoxKeyframeJSON[]
}

type Shown = { b: VideoBox; r: ArtifactRectangleJSON }
type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
type Drag =
  | { kind: 'draw'; x0: number; y0: number; box: ArtifactRectangleJSON; /** The unselected box the drag started on: a plain click selects it. */ over: string | null }
  | { kind: 'move'; id: string; dx: number; dy: number; start: ArtifactRectangleJSON; box: ArtifactRectangleJSON }
  | { kind: 'resize'; id: string; handle: Handle; start: ArtifactRectangleJSON; box: ArtifactRectangleJSON }

const HANDLE_PX = 4.5     // half-size of a resize handle, screen px
const HIT_PAD_PX = 4      // extra hit slop around handles, screen px
const UNLABELED_COLOR = 0xbdbdbd

const LABEL_STYLE = new PIXI.TextStyle({
  fontFamily: 'monospace', fontSize: 11, fontWeight: '600', fill: 0xffffff,
  dropShadow: { blur: 3, distance: 0, color: 0x000000, alpha: 0.85 },
})

const CURSORS: Record<Handle, string> = {
  nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
  n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
}

export class VideoBoxPlugin implements VideoPlugin {
  readonly id = 'video-boxes'

  /** A new box was drawn at document time `t`; `client` is where the pointer was released (for a label popup).
   *  `fresh` (Shift held): the user wants a box of its own, not a continuation of the selected one. */
  onCreate: ((box: ArtifactRectangleJSON, t: number, client: [number, number], fresh: boolean) => void) | null = null
  /** A box was double-clicked: the user wants to (re)label it. */
  onLabel: ((id: string, client: [number, number]) => void) | null = null
  /** Box `id` was moved/resized at document time `t` (becomes a keyframe there). */
  onEdit: ((id: string, box: ArtifactRectangleJSON, t: number) => void) | null = null
  /** The user selected a box (or clicked away: null). */
  onSelect: ((id: string | null) => void) | null = null
  /** A box was right-clicked (the host offers e.g. entity linking). */
  onContextMenu: ((id: string, client: [number, number]) => void) | null = null

  private _renderer: VideoRenderer | null = null
  private _container: PIXI.Container | null = null
  private _gfx: PIXI.Graphics | null = null
  private _labels: PIXI.Container | null = null
  private readonly _labelPool = new Map<string, PIXI.Text>()

  private _boxes: VideoBox[] = []
  private _selectedId: string | null = null
  private _drawMode = false
  private _enabled = true
  private _timeOffset = 0
  private _mediaTime = 0
  private _drag: Drag | null = null

  private readonly _onDown = (e: PointerEvent): void => { this._handleDown(e) }
  private readonly _onMove = (e: PointerEvent): void => { this._handleDragMove(e) }
  private readonly _onUp = (e: PointerEvent): void => { this._handleUp(e) }
  private readonly _onHover = (e: PointerEvent): void => { this._handleHover(e) }
  private readonly _onContext = (e: MouseEvent): void => { this._handleContext(e) }

  onAttach(renderer: VideoRenderer): void {
    this._renderer = renderer
    this._container = new PIXI.Container()
    this._gfx = new PIXI.Graphics()
    this._labels = new PIXI.Container()
    this._container.addChild(this._gfx)
    this._container.addChild(this._labels)
    renderer.stage.addChild(this._container)
    renderer.canvas.addEventListener('pointerdown', this._onDown)
    renderer.canvas.addEventListener('pointermove', this._onHover)
    renderer.canvas.addEventListener('contextmenu', this._onContext)
  }

  onDetach(renderer: VideoRenderer): void {
    renderer.canvas.removeEventListener('pointerdown', this._onDown)
    renderer.canvas.removeEventListener('pointermove', this._onHover)
    renderer.canvas.removeEventListener('contextmenu', this._onContext)
    window.removeEventListener('pointermove', this._onMove)
    window.removeEventListener('pointerup', this._onUp)
    this._container?.destroy({ children: true })
    this._container = null; this._gfx = null; this._labels = null
    this._labelPool.clear()
    this._renderer = null
  }

  onFrame(_r: VideoRenderer, _frameNum: number, timestampSec: number): void {
    this._mediaTime = timestampSec
    this._redraw()
  }

  // Host API

  setBoxes(boxes: VideoBox[]): void {
    this._boxes = boxes
    const ids = new Set(boxes.map(b => b.id))
    for (const [id, txt] of this._labelPool) if (!ids.has(id)) { txt.destroy(); this._labelPool.delete(id) }
    this._refresh()
  }
  setSelected(id: string | null): void { this._selectedId = id; this._refresh() }
  /** Offset of this video on the document timeline (seconds), so frame timestamps map to document time. */
  setTimeOffset(sec: number): void { this._timeOffset = sec; this._refresh() }
  setDrawMode(on: boolean): void {
    this._drawMode = on
    if (this._renderer) this._renderer.canvas.style.cursor = on ? 'crosshair' : ''
  }
  setEnabled(on: boolean): void { this._enabled = on; this._refresh() }
  get drawMode(): boolean { return this._drawMode }

  /** Document time of the frame on screen. */
  get time(): number { return this._mediaTime + this._timeOffset }

  // Geometry

  /** Boxes on screen now: those with keyframes around the frame on screen. */
  private _visible(): Shown[] {
    const t = this.time
    const out: Shown[] = []
    for (const b of this._boxes) {
      if (!boxVisibleAt(b.keyframes, t)) continue
      const live = this._drag && this._drag.kind !== 'draw' && this._drag.id === b.id ? this._drag.box : null
      const r = live ?? boxAt(b.keyframes, t)
      if (r) out.push({ b, r })
    }
    return out
  }

  /** Pointer → normalized [0,1] video coordinates (accounts for zoom/pan). */
  private _norm(e: MouseEvent): [number, number] | null {
    const r = this._renderer
    if (!r || !r.displayWidth || !r.displayHeight) return null
    const rect = r.canvas.getBoundingClientRect()
    const dx = (e.clientX - rect.left - r.panX) / r.zoom
    const dy = (e.clientY - rect.top - r.panY) / r.zoom
    return [dx / r.displayWidth, dy / r.displayHeight]
  }

  private _handlesOf(r: ArtifactRectangleJSON): Array<[Handle, number, number]> {
    const { x, y, width: w, height: h } = r
    return [
      ['nw', x, y], ['n', x + w / 2, y], ['ne', x + w, y], ['e', x + w, y + h / 2],
      ['se', x + w, y + h], ['s', x + w / 2, y + h], ['sw', x, y + h], ['w', x, y + h / 2],
    ]
  }

  /** Normalized → screen-pixel scale factors (for constant-size hit regions). */
  private _pxScale(): [number, number] {
    const r = this._renderer!
    return [r.displayWidth * r.zoom, r.displayHeight * r.zoom]
  }

  private _hitHandle(p: [number, number]): Handle | null {
    if (!this._selectedId) return null
    const sel = this._visible().find(v => v.b.id === this._selectedId)
    if (!sel) return null
    const [sx, sy] = this._pxScale()
    const reach = HANDLE_PX + HIT_PAD_PX
    for (const [h, hx, hy] of this._handlesOf(sel.r)) {
      if (Math.abs((p[0] - hx) * sx) <= reach && Math.abs((p[1] - hy) * sy) <= reach) return h
    }
    return null
  }

  /** Topmost visible box under p; the selected box wins ties so it stays grabbable when overlapped. */
  private _hitBox(p: [number, number]): Shown | null {
    const inside = this._visible().filter(({ r }) => p[0] >= r.x && p[0] <= r.x + r.width && p[1] >= r.y && p[1] <= r.y + r.height)
    if (inside.length === 0) return null
    return inside.find(v => v.b.id === this._selectedId)
      ?? inside.reduce((a, c) => c.r.width * c.r.height < a.r.width * a.r.height ? c : a)  // smallest = most specific
  }

  // Interaction

  private _handleDown(e: PointerEvent): void {
    if (!this._enabled || e.button !== 0 || e.ctrlKey || !this._renderer) return
    const p = this._norm(e)
    if (!p) return
    const handle = this._hitHandle(p)
    const hit = handle ? null : this._hitBox(p)
    if (handle) {
      const sel = this._visible().find(v => v.b.id === this._selectedId)!
      this._drag = { kind: 'resize', id: sel.b.id, handle, start: sel.r, box: sel.r }
    } else if (hit && e.detail >= 2) {
      e.preventDefault()
      this.onLabel?.(hit.b.id, [e.clientX, e.clientY])
      return
    } else if (hit && hit.b.id === this._selectedId) {
      this._drag = { kind: 'move', id: hit.b.id, dx: p[0] - hit.r.x, dy: p[1] - hit.r.y, start: hit.r, box: hit.r }
    } else if (this._drawMode) {
      this._drag = { kind: 'draw', x0: p[0], y0: p[1], box: { x: p[0], y: p[1], width: 0, height: 0 }, over: hit?.b.id ?? null }
    } else if (hit) {
      // Not selected yet: the click selects, and nothing moves.
      e.preventDefault()
      e.stopPropagation()
      this._select(hit.b.id)
      return
    } else {
      if (this._selectedId) { this._selectedId = null; this.onSelect?.(null); this._refresh() }
      return
    }
    // Ours: keep the compat mousedown/click from reaching other overlays (track scrubbing, play toggles).
    e.preventDefault()
    e.stopPropagation()
    window.addEventListener('pointermove', this._onMove)
    window.addEventListener('pointerup', this._onUp)
    this._refresh()
  }

  private _handleDragMove(e: PointerEvent): void {
    const d = this._drag
    const p = this._norm(e)
    if (!d || !p) return
    if (d.kind === 'draw') {
      d.box = { x: Math.min(d.x0, p[0]), y: Math.min(d.y0, p[1]), width: Math.abs(p[0] - d.x0), height: Math.abs(p[1] - d.y0) }
    } else if (d.kind === 'move') {
      d.box = clampBox({ ...d.start, x: p[0] - d.dx, y: p[1] - d.dy })
    } else {
      d.box = resize(d.start, d.handle, p)
    }
    this._refresh()
  }

  private _handleUp(e: PointerEvent): void {
    window.removeEventListener('pointermove', this._onMove)
    window.removeEventListener('pointerup', this._onUp)
    const d = this._drag
    this._drag = null
    if (!d) return
    const t = this.time
    if (d.kind === 'draw') {
      if (d.box.width >= MIN_BOX_SIZE && d.box.height >= MIN_BOX_SIZE) this.onCreate?.(clampBox(d.box), t, [e.clientX, e.clientY], e.shiftKey)
      else if (d.over) this._select(d.over)
      else if (this._selectedId) { this._selectedId = null; this.onSelect?.(null) }  // a click on nothing lets go of the box
    } else if (!sameBox(d.box, d.start)) {  // a click without movement only selects
      this.onEdit?.(d.id, clampBox(d.box), t)
    }
    this._refresh()
  }

  private _select(id: string): void {
    this._selectedId = id
    this.onSelect?.(id)
    this._refresh()
  }

  private _handleContext(e: MouseEvent): void {
    if (!this._enabled || !this.onContextMenu) return
    const p = this._norm(e)
    const hit = p && this._hitBox(p)
    if (!hit) return
    e.preventDefault()
    e.stopPropagation()
    if (hit.b.id !== this._selectedId) this._select(hit.b.id)
    this.onContextMenu(hit.b.id, [e.clientX, e.clientY])
  }

  private _handleHover(e: PointerEvent): void {
    if (this._drag || !this._enabled || !this._renderer) return
    const p = this._norm(e)
    if (!p) return
    const h = this._hitHandle(p)
    const over = h ? null : this._hitBox(p)
    const cursor = h ? CURSORS[h] : over && over.b.id === this._selectedId ? 'move' : this._drawMode ? 'crosshair' : over ? 'pointer' : null
    // Only claim the cursor when we have something to say; otherwise leave it to other overlays.
    if (cursor) this._renderer.canvas.style.cursor = cursor
    else if (['move', 'pointer', 'crosshair', ...Object.values(CURSORS)].includes(this._renderer.canvas.style.cursor)) this._renderer.canvas.style.cursor = ''
  }

  // Drawing

  private _refresh(): void {
    this._redraw()
    this._renderer?.requestRender()
  }

  private _redraw(): void {
    const g = this._gfx, r = this._renderer
    if (!g || !r) return
    g.clear()
    for (const txt of this._labelPool.values()) txt.visible = false
    if (!this._enabled) return
    const W = r.displayWidth, H = r.displayHeight
    if (!W || !H) return
    const z = r.zoom || 1
    const t = this.time

    for (const { b, r: box } of this._visible()) {
      const selected = b.id === this._selectedId
      const color = b.label ? b.color : UNLABELED_COLOR
      const x = box.x * W, y = box.y * H, w = box.width * W, h = box.height * H
      g.rect(x, y, w, h).stroke({ width: (selected ? 2.5 : 1.5) / z, color, alpha: selected ? 1 : 0.85 })
      if (selected) {
        g.rect(x, y, w, h).fill({ color, alpha: 0.08 })
        const hs = HANDLE_PX / z
        // Filled handles where this frame is a keyframe; hollow where the box is interpolated.
        const onKey = !!keyframeAt(b.keyframes, t)
        for (const [, hx, hy] of this._handlesOf(box)) {
          const rr = g.rect(hx * W - hs, hy * H - hs, hs * 2, hs * 2)
          if (onKey) rr.fill({ color }); else rr.fill({ color: 0x000000, alpha: 0.5 })
          g.rect(hx * W - hs, hy * H - hs, hs * 2, hs * 2).stroke({ width: 1 / z, color: 0xffffff })
        }
      }
      this._label(b, x, y, z, color)
    }

    const d = this._drag
    if (d?.kind === 'draw') {
      g.rect(d.box.x * W, d.box.y * H, d.box.width * W, d.box.height * H).stroke({ width: 1.5 / z, color: 0xffffff, alpha: 0.9 })
    }
  }

  private _label(b: VideoBox, x: number, y: number, z: number, color: number): void {
    if (!this._labels) return
    let txt = this._labelPool.get(b.id)
    if (!txt) {
      txt = new PIXI.Text({ text: '', style: LABEL_STYLE })
      this._labelPool.set(b.id, txt)
      this._labels.addChild(txt)
    }
    const text = b.label || '?'
    if (txt.text !== text) txt.text = text
    txt.style.fill = color
    txt.scale.set(1 / z)
    txt.position.set(x, y - txt.height - 2 / z)
    txt.visible = true
  }
}

function resize(s: ArtifactRectangleJSON, h: Handle, p: [number, number]): ArtifactRectangleJSON {
  let x0 = s.x, y0 = s.y, x1 = s.x + s.width, y1 = s.y + s.height
  if (h.includes('w')) x0 = p[0]
  if (h.includes('e')) x1 = p[0]
  if (h.includes('n')) y0 = p[1]
  if (h.includes('s')) y1 = p[1]
  return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) }
}

function sameBox(a: ArtifactRectangleJSON, b: ArtifactRectangleJSON): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}
