// Textlets: anchors in the transcript made into things of their own.
//
// A textlet is an annotation over a stretch of transcript text (a mark; a
// word range while it is still only suggested). It needs nothing else to be
// worth having: a user makes one to point at some words, and may then give
// it codes, notes, a highlight.
//
// It is also what everything that links to transcript text links to. An
// entity mention, a link to a timeline annotation, a proposition's
// evidence, a pattern slot: each points at the textlet over the text rather
// than marking the text itself, so one stretch of text is one thing however
// many links it has. Linking to text that has no textlet yet makes one.
//
// A textlet made that way — for a link, not by the user asking for one — is
// marked as such (`madeForLink`), and goes again with its last link unless
// it has since been given something of its own (see isSpareLinkTextlet).

import type { Annotation } from './store.js'
import type { StoreReader } from './store-reader.js'
import { GROUNDING_ACT_TYPE, groundingActFields } from './symbolic.js'
import type { AnnotationFeatures, ID } from './types.js'

/** Annotation type of a textlet. (Textlets made before this was settled have
 *  the empty type; both are textlets.) */
export const TEXTLET_TYPE = 'textlet'

/** Feature set on a textlet that was made as the text end of a link. */
export const FEATURE_MADE_FOR_LINK = 'madeForLink'

/** The features of a new textlet made as the text end of a link. */
export function linkTextletFeatures(features: AnnotationFeatures = {}): AnnotationFeatures {
  return { ...features, [FEATURE_MADE_FOR_LINK]: true }
}

export function isTextlet(ann: Pick<Annotation, 'type' | 'anchors'>): boolean {
  return (ann.type === TEXTLET_TYPE || ann.type === '')
    && ann.anchors.some(anchor => anchor.type === 'mark' || anchor.type === 'word-range')
}

/** The textlet on a mark, if there is one. */
export function textletOnMark(store: Pick<StoreReader, 'byMarkId'>, markId: ID): Annotation | undefined {
  return store.byMarkId(markId).find(isTextlet)
}

/** Features that say where a textlet is or how it came about, not anything
 *  a user gave it. */
const BOOKKEEPING_FEATURES: ReadonlySet<string> = new Set([FEATURE_MADE_FOR_LINK, 'utteranceId', 'blockNodeId'])

const isEmpty = (value: unknown): boolean =>
  value === undefined || value === null || value === ''
  || (Array.isArray(value) && value.length === 0)
  || (typeof value === 'object' && Object.keys(value).length === 0)

/** Whether a textlet has been given anything of its own: codes, notes, a
 *  highlight, or any other feature. */
export function textletHasContent(ann: Pick<Annotation, 'features'>): boolean {
  return Object.entries(ann.features).some(([key, value]) => !BOOKKEEPING_FEATURES.has(key) && !isEmpty(value))
}

/** Whether a textlet was made for a link and has nothing of its own: it is
 *  there only as long as something links to it. */
export function isBareLinkTextlet(ann: Pick<Annotation, 'type' | 'anchors' | 'features'>): boolean {
  return isTextlet(ann) && ann.features[FEATURE_MADE_FOR_LINK] === true && !textletHasContent(ann)
}

/** Whether a textlet should go now that a link to it has gone: it was made
 *  for a link, has nothing of its own, and nothing links to it any more (no
 *  relation either way, no pattern slot, no grounding act said there). A
 *  textlet the user made, or one with a note or a code, always stays. */
export function isSpareLinkTextlet(
  store: Pick<StoreReader, 'getAnnotation' | 'allAnnotations' | 'relationsFor' | 'allPatterns'>, textletId: ID,
): boolean {
  const ann = store.getAnnotation(textletId)
  if (!ann || !isBareLinkTextlet(ann)) return false
  if (store.relationsFor(textletId).length > 0) return false
  if (store.allPatterns().some(pattern => pattern.slots.some(slot => slot.annotationId === textletId))) return false
  return !isSaidAt(store, textletId)
}

/** Whether some grounding act was said at this annotation. */
export function isSaidAt(store: Pick<StoreReader, 'allAnnotations'>, id: ID): boolean {
  return store.allAnnotations().some(ann => ann.type === GROUNDING_ACT_TYPE && groundingActFields(ann.features).said === id)
}
