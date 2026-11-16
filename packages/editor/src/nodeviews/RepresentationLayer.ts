import type { EntityJSON } from '@mumo/core'
import { isTerm } from '@mumo/symbolic'
import type { TermJSON } from '@mumo/symbolic'

export interface ResolvedMention { entity: EntityJSON }
/** Resolve a mark id to the entity it mentions, if any — same shape as
 *  mentionStyles.ts's Mention, kept structural so the editor package
 *  doesn't depend on mumo's app-level plugin code. */
export type ResolveMention = (markId: string) => ResolvedMention | null

/** Let a plugin draw its own small widget for an entity (e.g. the actual
 *  keypad key for a button entity) instead of the generic text chip. Write
 *  into `el` and return true to claim it; return false to decline, in which
 *  case the layer falls back to a text chip. Same shape as @mumo/plugin-api's
 *  UiApi.registerEntityRenderer callback, kept local so this package
 *  doesn't depend on plugin-api. */
export type RenderEntityWidget = (entity: EntityJSON, el: HTMLElement) => boolean

/** Renders a term-valued prop (e.g. a rule entity's own PROP_TERM transform)
 *  as readable source for a mention badge's hover tooltip — the same source
 *  form a notebook cell itself shows, not raw AST JSON. */
export type RenderTermPreview = (term: TermJSON) => string

const GAP = 3  // px between the top of a mention span and its badge

/**
 * Floating entity-mention badges, one per qualifying mention, each centered
 * above the word it's about, like a gloss on that specific word — so you
 * can tell AT A GLANCE which mention a badge belongs to.
 *
 * Interpretations/notebook cells have no display here at all — authoring,
 * editing, and reading them lives entirely in the Notebook panel now; the
 * transcript only carries the grounding mark itself (stamped via
 * UtteranceNodeView's "Add representation…"), invisible until the panel
 * resolves it into an actual cell. This was a deliberate removal, not an
 * oversight — the inline chip was found too noisy to read alongside mentions.
 */
export class RepresentationLayer {
  private mentionOverlay: HTMLDivElement
  private visible = true

  constructor(
    private uttDom: HTMLElement,
    private contentDOM: HTMLElement,
    private resolveMention: ResolveMention | undefined,
    private renderEntityWidget: RenderEntityWidget | undefined,
    private renderTermPreview: RenderTermPreview | undefined,
  ) {
    this.mentionOverlay = document.createElement('div')
    this.mentionOverlay.className = 'utt-mention-overlay'
    this.mentionOverlay.contentEditable = 'false'
    this.uttDom.appendChild(this.mentionOverlay)
  }

  /** True if the event/mutation originated inside the overlay (so the
   *  NodeView can ignore it) — same contract as ProsodyLayer.contains. */
  contains(target: EventTarget | null): boolean {
    return target instanceof globalThis.Node && this.mentionOverlay.contains(target)
  }


  /** Global show/hide (representation.ts's setRepresentationsVisible) — a
   *  display-only toggle: content underneath is untouched, just not painted. */
  setRepresentationVisible(visible: boolean): void {
    this.visible = visible
    const showMentions = visible && this.mentionOverlay.childElementCount > 0
    this.uttDom.classList.toggle('utt--mentions-has-content', showMentions)
  }

  destroy(): void {
    this.mentionOverlay.remove()
    this.uttDom.classList.remove('utt--mentions-has-content')
  }

  draw(): void {
    this._drawMentions()
  }

  /** Floating badges, one per qualifying mention, each centered above its
   *  own span. */
  private _drawMentions(): void {
    while (this.mentionOverlay.firstChild) this.mentionOverlay.removeChild(this.mentionOverlay.firstChild)

    const qualifying: Array<{ span: HTMLElement; markId: string; entity: EntityJSON }> = []
    if (this.resolveMention) {
      const spans = this.contentDOM.querySelectorAll<HTMLElement>('.ann-span[data-ann-id]')
      const seen = new Set<string>()
      for (const span of spans) {
        const markId = span.dataset['annId']
        if (!markId || seen.has(markId)) continue
        const mention = this.resolveMention(markId)
        if (!mention) continue
        const { entity } = mention
        const grounded = entity.trackRef !== undefined
        const conceptual = Object.keys(entity.props).length > 0
        if (!grounded && !conceptual) continue  // bare entity — nothing to show
        seen.add(markId)
        qualifying.push({ span, markId, entity })
      }
    }

    // Toggle the space-reserving class BEFORE measuring geometry below —
    // the padding-top it triggers changes uttDom's content box, so badge
    // positions must be measured against the post-toggle layout, not the
    // pre-toggle one (otherwise badges land ~20px too high on first draw).
    this.uttDom.classList.toggle('utt--mentions-has-content', this.visible && qualifying.length > 0)

    if (qualifying.length === 0) return
    const uttRect = this.uttDom.getBoundingClientRect()
    for (const { span, markId, entity } of qualifying) {
      const rect = span.getBoundingClientRect()
      const badge = this._mentionBadge(markId, entity)
      // Centered over the span's horizontal midpoint, directly above it —
      // the CSS pairs this with `transform: translate(-50%, -100%)`.
      badge.style.left = `${rect.left + rect.width / 2 - uttRect.left}px`
      badge.style.top = `${rect.top - uttRect.top - GAP}px`
      this.mentionOverlay.appendChild(badge)
    }
  }

  /** The mention's badge is never null here — the "bare entity" filter
   *  already ran in _drawMentions before this is called. */
  private _mentionBadge(markId: string, entity: EntityJSON): HTMLElement {
    const grounded = entity.trackRef !== undefined
    const conceptual = Object.keys(entity.props).length > 0

    const badge = document.createElement('span')
    badge.className = 'utt-representation-chip utt-mention-badge' + (grounded ? ' grounded' : '')
    badge.dataset['annId'] = markId
    // A term-valued prop (PROP_TERM — a rule entity's own declared
    // transform) dumps as raw AST JSON otherwise; show it as real source
    // when the host can render one (same source form a notebook cell
    // itself shows), falling back to an opaque placeholder without.
    const displayProps = Object.fromEntries(
      Object.entries(entity.props).map(([k, v]) =>
        [k, isTerm(v) ? (this.renderTermPreview?.(v) ?? '<term>') : v]),
    )
    badge.title = (grounded ? '📌 ' : '') + `${entity.type}: ${entity.name}` +
      (conceptual ? ` — ${JSON.stringify(displayProps)}` : '')

    const widgetClaimed = this.renderEntityWidget?.(entity, badge) ?? false
    if (widgetClaimed) {
      badge.classList.add('utt-representation-chip--widget')
    } else {
      if (entity.color !== undefined) {
        badge.style.borderLeftColor = '#' + entity.color.toString(16).padStart(6, '0')
      }
      badge.textContent = (grounded ? '📌 ' : '') + `${entity.type}: ${entity.name}`
    }
    return badge
  }
}
