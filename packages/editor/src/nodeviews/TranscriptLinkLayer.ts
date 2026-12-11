/** A timeline annotation to draw beside the text it is linked to: its
 *  picture or its value, where it sits, and what to say on hover. */
export interface ResolvedTranscriptLink {
  /** The annotation's id. */
  id: string
  /** The picture for its value (an image URL); empty when the value has none. */
  src: string
  /** Its value: written out when there is no picture. */
  text: string
  /** Shown on hover. */
  label: string
  /** What looks wrong with the link (its time is implausible for the
   *  text), if anything: shown on hover, and the link is drawn as doubtful. */
  warning?: string
  /** Which row it sits in (one per tier): rows are stacked in this order,
   *  lowest nearest the text. */
  row: number
  /** Which side of the text it is drawn on. */
  placement: 'above' | 'below'
  /** How the stretch of text is marked: a faint brace over (or under) it,
   *  or not at all. */
  marking: 'brace' | 'none'
}
/** The timed annotations the text under a mark is aligned with, if any. Kept structural so the
 *  editor package doesn't depend on the app's code. */
export type ResolveTranscriptLinks = (markId: string) => ResolvedTranscriptLink[]

/** What a linked annotation tells the page when it is clicked or
 *  right-clicked: a bubbling `mumo:transcript-link` event with this as its
 *  detail. */
export interface TranscriptLinkEventDetail {
  /** The annotation's id. */
  id: string
  /** The mark over the text it was drawn above. */
  markId: string
  action: 'click' | 'menu'
  clientX: number
  clientY: number
}

/** Height (px) of one row. Matches `--tlink-row-h` in TranscriptEditor.svelte. */
const ROW_H = 20
/** Gap (px) between the text and the first row. */
const GAP = 1
/** Height (px) of a brace. Matches `--tlink-brace-h` in TranscriptEditor.svelte. */
const BRACE_H = 5
const SVG_NS = 'http://www.w3.org/2000/svg'

/** A curly brace `width` px long opening downward (its point up), as an
 *  SVG path in a box BRACE_H tall. */
function bracePath(width: number): string {
  const h = BRACE_H - 1
  const mid = h / 2 + 0.5
  const r = Math.min(4, width / 4)
  const half = width / 2
  return `M0.5,${h + 0.5} Q0.5,${mid} ${r},${mid} L${half - r},${mid} Q${half},${mid} ${half},0.5 Q${half},${mid} ${half + r},${mid} L${width - r},${mid} Q${width - 0.5},${mid} ${width - 0.5},${h + 0.5}`
}
/** Room (px) entity-mention badges take above the text, when there are any. */
const MENTION_H = 19

/**
 * Timeline annotations drawn above or below the text they are linked to:
 * each is its picture or value, centred on the stretch of text, which can
 * be marked by a brace so its extent is visible. A stretch that
 * wraps is marked on every line and gets the picture on the first. Rows stack
 * away from the text, one per tier, separately above and below.
 *
 * Owned by UtteranceNodeView. Reads the links through the host's
 * resolveTranscriptLinks callback but does not observe it: the host asks
 * for a redraw (redrawAllRepresentations) when annotations or symbols change.
 */
export class TranscriptLinkLayer {
  /** Made when the utterance first has a linked annotation: most never do. */
  private overlay: HTMLDivElement | null = null

  constructor(
    private uttDom: HTMLElement,
    private contentDOM: HTMLElement,
    private resolveTranscriptLinks: ResolveTranscriptLinks,
  ) {}

  private _ensureOverlay(): HTMLDivElement {
    if (this.overlay) return this.overlay
    const overlay = document.createElement('div')
    overlay.className = 'utt-tlink-overlay'
    overlay.contentEditable = 'false'
    for (const type of ['mousedown', 'click', 'contextmenu'] as const) {
      overlay.addEventListener(type, (e) => { this._handle(e) })
    }
    this.uttDom.appendChild(overlay)
    this.overlay = overlay
    return overlay
  }

  /** True if the event/mutation originated inside the overlay, so the
   *  NodeView can keep it from the editor. */
  contains(target: EventTarget | null): boolean {
    return this.overlay !== null && target instanceof globalThis.Node && this.overlay.contains(target)
  }

  /** True for the change this layer makes to the utterance's own element
   *  when it adds its overlay — which the editor must not take for an edit
   *  (it would rebuild the utterance, and the overlay with it). */
  isOwnMutation(mutation: { type: string; target: globalThis.Node; addedNodes?: NodeList; removedNodes?: NodeList }): boolean {
    if (mutation.type !== 'childList' || mutation.target !== this.uttDom || !this.overlay) return false
    const changed = [...(mutation.addedNodes ?? []), ...(mutation.removedNodes ?? [])]
    return changed.length > 0 && changed.every(node => node === this.overlay)
  }

  destroy(): void {
    this.overlay?.remove()
    this.overlay = null
    this.uttDom.classList.remove('utt--tlink-has-content')
    this.uttDom.style.removeProperty('--tlink-rows')
    this.uttDom.style.removeProperty('--tlink-rows-below')
  }

  private _handle(e: MouseEvent): void {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('.utt-tlink') : null
    const id = el?.dataset['tlinkId']
    const markId = el?.dataset['tlinkMark']
    if (!id || !markId) return
    // The annotation's own business: not the editor's selection, nor the
    // utterance's right-click menu.
    e.preventDefault()
    e.stopPropagation()
    if (e.type === 'mousedown') return
    const detail: TranscriptLinkEventDetail = { id, markId, action: e.type === 'contextmenu' ? 'menu' : 'click', clientX: e.clientX, clientY: e.clientY }
    this.uttDom.dispatchEvent(new CustomEvent('mumo:transcript-link', { bubbles: true, detail }))
  }

  /** Call after the mention layer has drawn: these sit above its badges. */
  draw(): void {
    this.overlay?.replaceChildren()

    // Which marks have annotations linked to them. One mark can be several
    // spans (it is split wherever other formatting starts or ends), so
    // collect spans per mark.
    const spansByMark = new Map<string, HTMLElement[]>()
    for (const span of this.contentDOM.querySelectorAll<HTMLElement>('.ann-span[data-ann-id]')) {
      const markId = span.dataset['annId']
      if (!markId) continue
      const spans = spansByMark.get(markId)
      if (spans) spans.push(span); else spansByMark.set(markId, [span])
    }
    const items: Array<{ markId: string; spans: HTMLElement[]; link: ResolvedTranscriptLink }> = []
    for (const [markId, spans] of spansByMark) {
      for (const link of this.resolveTranscriptLinks(markId)) items.push({ markId, spans, link })
    }

    // Rows in use on each side, nearest the text first; an utterance only
    // makes room for the rows it has.
    const rowsOn = (placement: ResolvedTranscriptLink['placement']) =>
      [...new Set(items.filter(item => item.link.placement === placement).map(item => item.link.row))].sort((a, b) => a - b)
    const rows = { above: rowsOn('above'), below: rowsOn('below') }

    // Make the room BEFORE measuring: it changes where the text is.
    this.uttDom.classList.toggle('utt--tlink-has-content', items.length > 0)
    if (items.length === 0) {
      this.uttDom.style.removeProperty('--tlink-rows')
      this.uttDom.style.removeProperty('--tlink-rows-below')
      return
    }
    this.uttDom.style.setProperty('--tlink-rows', String(rows.above.length))
    this.uttDom.style.setProperty('--tlink-rows-below', String(rows.below.length))
    const overlay = this._ensureOverlay()

    const uttRect = this.uttDom.getBoundingClientRect()
    const mentions = this.uttDom.classList.contains('utt--mentions-has-content') ? MENTION_H : 0
    for (const { markId, spans, link } of items) {
      const below = link.placement === 'below'
      const away = GAP + (below ? 0 : mentions) + rows[link.placement].indexOf(link.row) * ROW_H
      this._lines(spans).forEach((line, index) => {
        const left = line.left - uttRect.left
        const width = line.right - line.left
        const el = document.createElement('span')
        el.className = `utt-tlink utt-tlink--${link.placement} utt-tlink--${link.marking}`
        el.dataset['tlinkId'] = link.id
        el.dataset['tlinkMark'] = markId
        el.title = link.warning ? `${link.label}\n⚠ ${link.warning}` : link.label
        if (link.warning) el.classList.add('utt-tlink-warn')
        el.style.left = `${left}px`
        el.style.width = `${width}px`
        el.style.top = below ? `${line.bottom - uttRect.top + away}px` : `${line.top - uttRect.top - away}px`
        if (index === 0) {
          const content = document.createElement('span')
          content.className = 'utt-tlink-content'
          if (link.src) {
            const img = document.createElement('img')
            img.src = link.src
            img.alt = link.text
            img.draggable = false
            content.appendChild(img)
          } else {
            content.classList.add('utt-tlink-text')
            content.textContent = link.text
          }
          el.appendChild(content)
        }
        if (link.marking === 'brace') {
          const svg = document.createElementNS(SVG_NS, 'svg')
          svg.setAttribute('class', 'utt-tlink-brace')
          svg.setAttribute('width', String(width))
          svg.setAttribute('height', String(BRACE_H))
          const path = document.createElementNS(SVG_NS, 'path')
          path.setAttribute('d', bracePath(width))
          svg.appendChild(path)
          el.appendChild(svg)
        }
        overlay.appendChild(el)
      })
    }
  }

  /** The stretch of text the spans cover, as one box per visual line. */
  private _lines(spans: HTMLElement[]): Array<{ left: number; right: number; top: number; bottom: number }> {
    const lines: Array<{ left: number; right: number; top: number; bottom: number }> = []
    for (const span of spans) {
      for (const rect of span.getClientRects()) {
        if (rect.width === 0) continue
        // Same line = vertically overlapping by more than half.
        const line = lines.find(l => Math.min(l.bottom, rect.bottom) - Math.max(l.top, rect.top) > rect.height / 2)
        if (line) {
          line.left = Math.min(line.left, rect.left); line.right = Math.max(line.right, rect.right)
          line.top = Math.min(line.top, rect.top); line.bottom = Math.max(line.bottom, rect.bottom)
        } else {
          lines.push({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom })
        }
      }
    }
    return lines.sort((a, b) => a.top - b.top)
  }
}
