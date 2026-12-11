// Textlets as what links to transcript text go through (see core's
// textlet.ts): finding the textlet over a stretch of text, making one for a
// link, and taking one away again when its last link has gone.
//
// Every feature that links to text uses these — entity mentions, links to
// the timeline, a proposition's evidence, pattern slots — so one stretch of
// text is one textlet however many things link to it.

import type { Node } from 'prosemirror-model'
import { isAnnotationReferenced, isSpareLinkTextlet, isTextlet, linkTextletFeatures, markAnchorOf, newId, TEXTLET_TYPE, textletOnMark, writeAnnotationAdd } from '@mumo/core'
import type { Annotation, AnnotationFeatures, ID } from '@mumo/core'
import { markExtents } from '../timeline/alignmentCheck.js'
import type { Session } from '../session.svelte.js'

type Range = { from: number; to: number }

/** The id of the utterance a transcript position is in. */
function utteranceIdAt(doc: Node, pos: number): ID | undefined {
  const resolved = doc.resolve(pos)
  return resolved.depth >= 1 ? resolved.node(1).attrs['id'] as ID | undefined : undefined
}

/** The textlet that already marks exactly this stretch of text, if there is
 *  one: a link is added to it rather than making another textlet over the
 *  same words. */
export function textletOver(session: Session, range: Range): Annotation | undefined {
  const doc = session.editor?.getView()?.state.doc
  if (!doc) return undefined
  const resolved = doc.resolve(range.from)
  if (resolved.depth < 1) return undefined
  const utt = resolved.node(1)
  if (utt.type.name !== 'utterance') return undefined
  const base = resolved.start(1)
  for (const [markId, extents] of markExtents(doc)) {
    if (extents.length !== 1) continue
    const extent = extents[0]!
    if (extent.utt !== utt || base + extent.from !== range.from || base + extent.to !== range.to) continue
    const textlet = textletOnMark(session.store, markId)
    if (textlet) return textlet
  }
  return undefined
}

/** The textlet a link to this stretch of text goes through: the one that
 *  already marks exactly that text, or a new one made for the link (which
 *  goes again with its last link, see releaseTextlet). Writes the mark and
 *  the textlet now; call inside a transaction so undo takes them together
 *  with the link. Null when there is no editor to mark the text in. */
export function ensureLinkTextlet(session: Session, range: Range, features: AnnotationFeatures = {}): Annotation | null {
  const existing = textletOver(session, range)
  if (existing) return existing
  const editor = session.editor
  if (!editor) return null
  const markId = newId()
  // A mark is an annotation write, not a text edit: it must land in
  // read-only (annotate) mode too.
  editor.addAnnotationMarkToRange(markId, range.from, range.to, true)
  const doc = editor.liveDoc()
  const utteranceId = doc ? utteranceIdAt(doc, range.from) : undefined
  return session.store.addAnnotation(TEXTLET_TYPE, [{ type: 'mark', markId }],
    linkTextletFeatures({ ...(utteranceId ? { utteranceId } : {}), ...features }))
}

/** The textlet a link to an existing mark goes through: the one on it, or a
 *  new one made for the link. */
export function ensureLinkTextletOnMark(session: Session, markId: ID): Annotation {
  return textletOnMark(session.store, markId)
    ?? session.store.addAnnotation(TEXTLET_TYPE, [{ type: 'mark', markId }], linkTextletFeatures())
}

/** A stretch of transcript as the words it covers — what a textlet that is
 *  still only suggested is anchored to (it becomes a mark when accepted). A
 *  word range lives in ONE utterance: a selection that runs on into the
 *  next is cut at the end of the first it has words in. Null when it covers
 *  no words. */
export function wordRangeFor(session: Session, range: Range): { type: 'word-range'; fromWordId: ID; toWordId: ID } | null {
  const doc = session.editor?.getView()?.state.doc
  if (!doc) return null
  let fromWordId: ID | null = null
  let toWordId: ID | null = null
  doc.forEach((utt, uttPos) => {
    const uttId = utt.attrs['id'] as ID | undefined
    if (!uttId || fromWordId) return
    const base = uttPos + 1
    if (range.from > base + utt.content.size || range.to < base) return
    for (const tok of session.tokenStore.getUttTokens(uttId)) {
      if (tok.kind !== 'word') continue
      if (base + tok.startOffset < range.to && base + tok.endOffset > range.from) {
        fromWordId ??= tok.id
        toWordId = tok.id
      }
    }
  })
  return fromWordId && toWordId ? { type: 'word-range', fromWordId, toWordId } : null
}

/** The id of the textlet to point a link at for this stretch of text, in
 *  the current editing mode: the textlet that already marks exactly that
 *  text; otherwise a new one made for the link — written now, or, while
 *  suggesting, suggested (over the words; a mark once it is accepted). Null
 *  when the range holds no words. */
export function linkTextlet(session: Session, range: Range): ID | null {
  const existing = textletOver(session, range)
  if (existing) return existing.id
  if (!session.suggestMode) return ensureLinkTextlet(session, range)?.id ?? null
  const words = wordRangeFor(session, range)
  if (!words) return null
  // One already suggested over the same words serves again.
  for (const { change } of session.store.allSuggestions()) {
    if (change.type !== 'annotation:add' || change.annotation.type !== TEXTLET_TYPE) continue
    if (change.annotation.anchors.some(a => a.type === 'word-range' && a.fromWordId === words.fromWordId && a.toWordId === words.toWordId)) return change.annotation.id
  }
  return writeAnnotationAdd(session.store, { suggest: true }, TEXTLET_TYPE, [words], linkTextletFeatures())
}

/** The same for a span that is already marked: the textlet on the mark, or
 *  a new one made for the link (suggested, while suggesting). */
export function linkTextletOnMark(session: Session, markId: ID): ID {
  const existing = textletOnMark(session.store, markId)
  if (existing) return existing.id
  if (!session.suggestMode) return ensureLinkTextletOnMark(session, markId).id
  return writeAnnotationAdd(session.store, { suggest: true }, TEXTLET_TYPE, [{ type: 'mark', markId }], linkTextletFeatures())
}

/** A link to this textlet has gone: take the textlet away too if it was
 *  only there for links and none is left, and its mark with it unless
 *  something else is on the mark. A textlet the user made, or one that has
 *  a note, a code or anything else of its own, stays. */
export function releaseTextlet(session: Session, textletId: ID): void {
  const { store } = session
  if (!isSpareLinkTextlet(store, textletId)) return
  const mark = markAnchorOf(store.getAnnotation(textletId)?.anchors ?? [])
  store.transact(() => {
    store.removeAnnotation(textletId)
    if (mark && store.byMarkId(mark.markId).length === 0) session.editor?.removeAnnotationMark(mark.markId)
  })
}

/** A link to this annotation has gone: take it away too if it was only
 *  ever the end of a link and none is left. That is a textlet made for a
 *  link (see releaseTextlet), or the record of an utterance, a word or a
 *  nested pattern that a pattern slot, a relation or another annotation
 *  pointed at. */
export function releaseLinkEnd(session: Session, id: ID): void {
  const { store } = session
  const ann = store.getAnnotation(id)
  if (!ann) return
  if (isTextlet(ann)) { releaseTextlet(session, id); return }
  // A record of an utterance, a word or a pattern — not an annotation on a
  // tier that happens to have that value.
  const isRecord = (ann.type === 'utterance' || ann.type === 'token' || ann.type === 'pattern')
    && !ann.features.tierId && !ann.anchors.some(anchor => anchor.type === 'time')
  if (isRecord && !isAnnotationReferenced(store, id)) store.removeAnnotation(id)
}

/** Keep link-made textlets from outliving their links however the link went
 *  — unlinked here, by a plugin, or because what it pointed at was deleted
 *  (an entity, a timeline annotation, a proposition, a pattern). Watches
 *  the document's relations, pattern slots and the annotations that refer
 *  to others (see the store's reference rules), and releases what one of
 *  them pointed at when it goes. */
export function watchLinkTextlets(session: Session): void {
  const { store } = session
  /** Relations and pattern slots as last seen, so that when one goes it can
   *  be traced to what it linked. */
  const relationEnds = new Map<ID, ID[]>()
  const slotFills = new Map<ID, ID[]>()
  /** What each annotation refers to, for those that refer to anything. */
  const referredBy = new Map<ID, ID[]>()
  const record = () => {
    relationEnds.clear()
    slotFills.clear()
    referredBy.clear()
    for (const ann of store.allAnnotations()) annotationChanged(ann)
    for (const relation of store.allRelations()) relationEnds.set(relation.id, [relation.source, relation.target])
    for (const pattern of store.allPatterns()) slotFills.set(pattern.id, pattern.slots.map(slot => slot.annotationId))
  }
  const loose = new Set<ID>()
  let pending = false
  const annotationChanged = (ann: Annotation) => {
    const before = referredBy.get(ann.id) ?? []
    const now = store.referencesOf(ann)
    if (now.length > 0) referredBy.set(ann.id, now); else referredBy.delete(ann.id)
    letGo(before.filter(id => !now.includes(id)))
  }
  const letGo = (ids: readonly ID[]) => {
    for (const id of ids) loose.add(id)
    if (pending || loose.size === 0) return
    pending = true
    queueMicrotask(() => {
      pending = false
      const going = [...loose]
      loose.clear()
      for (const id of going) releaseLinkEnd(session, id)
    })
  }
  record()
  store.on('reset', () => { record(); loose.clear() })
  store.on('relation:add', relation => { relationEnds.set(relation.id, [relation.source, relation.target]) })
  store.on('relation:remove', id => {
    const ends = relationEnds.get(id)
    relationEnds.delete(id)
    if (ends) letGo(ends)
  })
  store.on('annotation:add', annotationChanged)
  store.on('annotation:update', annotationChanged)
  store.on('annotation:remove', id => {
    const before = referredBy.get(id)
    referredBy.delete(id)
    if (before) letGo(before)
  })
  const patternChanged = (pattern: { id: ID; slots: Array<{ annotationId: ID }> }) => {
    const now = pattern.slots.map(slot => slot.annotationId)
    const before = slotFills.get(pattern.id) ?? []
    slotFills.set(pattern.id, now)
    letGo(before.filter(id => !now.includes(id)))
  }
  store.on('pattern:add', patternChanged)
  store.on('pattern:update', patternChanged)
  store.on('pattern:remove', id => {
    const before = slotFills.get(id)
    slotFills.delete(id)
    if (before) letGo(before)
  })
}
