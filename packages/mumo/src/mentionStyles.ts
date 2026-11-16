// Mention rendering: mark-anchored annotations linked to an entity via a
// `mentions` relation render as tinted spans. Mention-ness is relation-
// driven, not type-gated — any annotation type can carry a `mentions`
// relation and get coreference rendering (same move already made for
// events: no reserved type does real work, behavior comes from the
// relation). MENTION_TYPE is still what the UI writes by default when
// creating a fresh, mention-only span (App.svelte's linkRangeToEntity) —
// a sensible default, just not a requirement here. Annotation marks
// already emit `<span class="ann-span" data-ann-id="...">`, so rendering
// is pure CSS keyed by mark id — no editor plugin, no new DOM. The app
// injects the stylesheet and refreshes it on store events; hover uses the
// chain selector.

import type { AnnotationStore, EntityJSON, ID } from '@mumo/core'
import { markAnchorOf } from '@mumo/core'

export interface Mention {
  annId: ID
  markId: ID
  entity: EntityJSON
}

// Okabe-Ito categorical palette (colorblind-friendly; same family as the timeline).
const PALETTE = [0xE69F00, 0x56B4E9, 0x009E73, 0x0072B2, 0xD55E00, 0xCC79A7, 0xF0E442]

export function entityColor(entity: EntityJSON): number {
  if (entity.color !== undefined) return entity.color
  let h = 5381
  for (let i = 0; i < entity.id.length; i++) h = (h * 33 ^ entity.id.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]!
}

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0')

/** An entity's display color as a CSS hex string — the one place this
 *  conversion happens; every dialog/panel showing an entity's color swatch
 *  should call this instead of re-deriving it. */
export function entityColorHex(entity: EntityJSON): string {
  return hex(entityColor(entity))
}

// CSS.escape with a fallback for non-browser environments (tests).
const cssEscape = (s: string): string =>
  typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, ch => `\\${ch}`)

/** Every mark-anchored annotation whose `mentions` relation resolves to a
 *  real entity — regardless of the annotation's own type. */
export function collectMentions(store: AnnotationStore): Mention[] {
  const out: Mention[] = []
  for (const ann of store.allAnnotations()) {
    const mark = markAnchorOf(ann.anchors)
    if (!mark) continue
    const entity = store.entityFor(ann.id)
    if (!entity) continue
    out.push({ annId: ann.id, markId: mark.markId, entity })
  }
  return out
}

/** Stylesheet tinting mention spans. Same treatment as a normal textlet —
 *  a flat translucent background, nothing else — only the hue differs: each
 *  entity keeps one color so its mention chain reads as the same referent
 *  (textlet alpha is 0.35 ≈ 0x59). */
export function mentionStylesCSS(mentions: Mention[]): string {
  return mentions.map(m =>
    `.ann-span[data-ann-id="${cssEscape(m.markId)}"]{background:${hex(entityColor(m.entity))}59;}`
  ).join('\n')
}

/** Hover-highlight selector covering an entity's whole mention chain. */
export function chainSelector(mentions: Mention[], entityId: ID): string {
  const ids = mentions.filter(m => m.entity.id === entityId).map(m => m.markId)
  return ids.map(id => `.ann-span[data-ann-id="${cssEscape(id)}"]`).join(', ')
}
