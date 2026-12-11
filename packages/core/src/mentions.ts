import type { EntityJSON } from './types.js'

/** Annotation type for a reference to an entity that is not in transcript
 *  text (a time, a track). In the transcript a mention is a textlet with a
 *  `mentions` relation (see textlet.ts). */
export const MENTION_TYPE = 'mention'

/** Relation type linking a mention annotation to its entity. */
export const REL_MENTIONS = 'mentions'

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
