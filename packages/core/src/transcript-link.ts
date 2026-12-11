// Showing things over transcript text: timeline annotations linked to it,
// and codes on its textlets.
//
// A link is the same shape as an entity mention: a textlet marks the
// stretch of transcript text (see textlet.ts), and a relation points from it
// to what the text goes with. For a mention that is an entity (`mentions`); here it is a
// timed annotation on a tier (`aligned-with`) — gaze direction over the
// words it accompanies, a gesture phase over the phrase it goes with. The
// transcript draws the annotation beside the textlet's text. The timed
// annotation itself is untouched: it stays an ordinary tier annotation.
//
// Pictures and drawing style belong to vocabularies. A vocabulary entry can
// have a picture (`symbol`), and a vocabulary says where and how its values
// are drawn (`display`). A tier gets its vocabulary through its type, so an
// annotation whose value is an entry with a picture is drawn as that
// picture. A code on a textlet that is such an entry is drawn the same way,
// with no timeline annotation at all.

import type { AnnotationJSON, ID, LinkDisplay, RelationJSON } from './types.js'

/** Relation type linking a textlet (source) to the timed annotation
 *  (target) its text is aligned with. */
export const REL_ALIGNED_WITH = 'aligned-with'

interface RelationReader {
  relationsFrom(id: ID): RelationJSON[]
  relationsTo(id: ID): RelationJSON[]
  getAnnotation(id: ID): AnnotationJSON | undefined
}

/** The timed annotations a textlet's text is aligned with. */
export function alignedAnnotations(store: RelationReader, textletId: ID): AnnotationJSON[] {
  return store.relationsFrom(textletId)
    .filter(relation => relation.type === REL_ALIGNED_WITH)
    .map(relation => store.getAnnotation(relation.target))
    .filter((ann): ann is AnnotationJSON => ann !== undefined)
}

/** The links that align transcript text with a timed annotation. */
export function alignmentsOf(store: Pick<RelationReader, 'relationsTo'>, annotationId: ID): RelationJSON[] {
  return store.relationsTo(annotationId).filter(relation => relation.type === REL_ALIGNED_WITH)
}

interface VocabLike { entries: Array<{ id: ID; value: string; symbol?: string }>; display?: LinkDisplay }

/** The picture for a value in a vocabulary: that of the first entry with
 *  the value (ignoring case and surrounding space); '' when there is none. */
export function symbolForValue(vocab: VocabLike | undefined, value: string): string {
  const wanted = value.trim().toLowerCase()
  if (!vocab || wanted === '') return ''
  const symbol = vocab.entries.find(entry => entry.value.trim().toLowerCase() === wanted)?.symbol
  return symbol?.startsWith('data:image/') ? symbol : ''
}

export const DEFAULT_LINK_DISPLAY: LinkDisplay = { placement: 'above', marking: 'brace' }

/** How a vocabulary's values are drawn; the default without one. */
export function linkDisplayOf(vocab: VocabLike | undefined): LinkDisplay {
  return vocab?.display ?? DEFAULT_LINK_DISPLAY
}
