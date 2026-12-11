// Timeline annotations linked to the transcript, and the pictures and
// drawing style their values get from vocabularies.
import { describe, it, expect } from 'vitest'
import { alignedAnnotations, alignmentsOf, AnnotationStore, isBareLinkTextlet, isSpareLinkTextlet, linkTextletFeatures, TEXTLET_TYPE, DEFAULT_LINK_DISPLAY, linkDisplayOf, REL_ALIGNED_WITH, symbolForValue, TokenStore } from '@mumo/core'
import { schema } from '@mumo/core'
import { emitMMEAF, parseMMEAF } from '@mumo/serialization'
import { docToTimeline } from '../src/timeline/docToTimeline.js'
import { linkableTiers } from '../src/transcript/transcriptLinks.svelte.js'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

const docJSON = {
  type: 'doc',
  content: [{
    type: 'utterance', attrs: { id: 'u1', participant: 'A', startTimeSeconds: 1, endTimeSeconds: 4 },
    content: [{ type: 'text', text: 'hello ' }, { type: 'text', text: 'there', marks: [{ type: 'annotation', attrs: { id: 'm1' } }] }],
  }],
}

/** A timed annotation on a tier, and a textlet on mark m1 aligned with it. */
function linked(store: AnnotationStore) {
  const tier = store.addTier('gaze A')
  const timed = store.addAnnotation('toward', [{ type: 'time', start: 2, end: 3 }], { tierId: tier.id })
  const textlet = store.addAnnotation(TEXTLET_TYPE, [{ type: 'mark', markId: 'm1' }], linkTextletFeatures())
  const relation = store.addRelation(REL_ALIGNED_WITH, textlet.id, timed.id)
  return { tier, timed, textlet, relation }
}

describe('a vocabulary', () => {
  it('gives a value the picture of its entry, ignoring case and space', () => {
    const vocab = { entries: [{ id: 'e1', value: 'Toward', symbol: PNG }, { id: 'e2', value: 'away' }, { id: 'e3', value: 'bad', symbol: 'javascript:alert(1)' }] }
    expect(symbolForValue(vocab, ' toward ')).toBe(PNG)
    expect(symbolForValue(vocab, 'away')).toBe('')
    expect(symbolForValue(vocab, 'bad')).toBe('')
    expect(symbolForValue(vocab, 'down')).toBe('')
    expect(symbolForValue(vocab, '')).toBe('')
    expect(symbolForValue(undefined, 'toward')).toBe('')
  })

  it('says how its values are drawn, above with a brace unless it says otherwise', () => {
    expect(linkDisplayOf(undefined)).toEqual(DEFAULT_LINK_DISPLAY)
    expect(linkDisplayOf({ entries: [] })).toEqual({ placement: 'above', marking: 'brace' })
    const store = new AnnotationStore()
    const vocab = store.addVocabulary('gaze')
    store.updateVocabulary(vocab.id, { display: { placement: 'below', marking: 'brace' } })
    expect(linkDisplayOf(store.getVocabulary(vocab.id))).toEqual({ placement: 'below', marking: 'brace' })
  })

  it('keeps its pictures and drawing style through the file format', () => {
    const store = new AnnotationStore()
    const vocab = store.addVocabulary('gaze', [{ id: 'e1', value: 'toward', symbol: PNG, abbrev: 'T' }, { id: 'e2', value: 'away' }])
    store.updateVocabulary(vocab.id, { display: { placement: 'below', marking: 'none' } })
    store.addVocabulary('plain', [{ id: 'e3', value: 'x' }])
    const parsed = parseMMEAF(emitMMEAF(docJSON as never, store))
    const back = parsed.vocabularies.find(v => v.id === vocab.id)!
    expect(back.display).toEqual({ placement: 'below', marking: 'none' })
    expect(back.entries).toMatchObject([{ id: 'e1', value: 'toward', symbol: PNG, abbrev: 'T' }, { id: 'e2', value: 'away' }])
    expect(back.entries[1]!.symbol).toBeUndefined()
    expect(parsed.vocabularies.find(v => v.name === 'plain')!.display).toBeUndefined()
  })
})

describe('a timed annotation linked to the transcript', () => {
  it('is a textlet over the text with an aligned-with relation to it', () => {
    const store = new AnnotationStore()
    const { tier, timed, textlet, relation } = linked(store)
    expect(store.byMarkId('m1').map(ann => ann.id)).toEqual([textlet.id])
    expect(alignedAnnotations(store, textlet.id).map(ann => ann.id)).toEqual([timed.id])
    expect(alignmentsOf(store, timed.id).map(rel => rel.id)).toEqual([relation.id])
    // The timed annotation is an ordinary tier annotation, untouched.
    expect(store.getAnnotation(timed.id)).toMatchObject({ type: 'toward', anchors: [{ type: 'time', start: 2, end: 3 }], features: { tierId: tier.id } })
    // Unlinking is removing the relation; the annotation stays on its tier.
    store.removeRelation(relation.id)
    expect(alignedAnnotations(store, textlet.id)).toEqual([])
    expect(store.getAnnotation(timed.id)!.features.tierId).toBe(tier.id)
  })

  it('takes its links with it when it is deleted', () => {
    const store = new AnnotationStore()
    const { timed, textlet } = linked(store)
    store.removeAnnotation(timed.id)
    expect(store.allRelations()).toEqual([])
    expect(store.getAnnotation(textlet.id)).toBeDefined()
  })

  it('leaves behind a textlet that goes only if nothing was added to it', () => {
    const anchors = [{ type: 'mark' as const, markId: 'm1' }]
    const made = (features: Record<string, unknown>) => ({ type: TEXTLET_TYPE, anchors, features: linkTextletFeatures(features) })
    expect(isBareLinkTextlet(made({}))).toBe(true)
    expect(isBareLinkTextlet(made({ codes: [], notes: {}, utteranceId: 'u1' }))).toBe(true)
    expect(isBareLinkTextlet(made({ codes: ['repair'] }))).toBe(false)
    expect(isBareLinkTextlet(made({ notes: { me: [{ text: 'hm' }] } }))).toBe(false)
    // One the user made is never bare, however empty.
    expect(isBareLinkTextlet({ type: TEXTLET_TYPE, anchors, features: {} })).toBe(false)
  })

  it('counts a link-made textlet as spare only once nothing links to it', () => {
    const store = new AnnotationStore()
    const { timed, textlet, relation } = linked(store)
    expect(isSpareLinkTextlet(store, textlet.id)).toBe(false)
    // A second link (an entity mention) keeps it when the first goes.
    const entity = store.addEntity('person', 'Ann')
    const mention = store.addRelation('mentions', textlet.id, entity.id)
    store.removeRelation(relation.id)
    expect(isSpareLinkTextlet(store, textlet.id)).toBe(false)
    store.removeRelation(mention.id)
    expect(isSpareLinkTextlet(store, textlet.id)).toBe(true)
    // Given a code, it is the user's from then on.
    store.updateAnnotation(textlet.id, { features: { codes: ['repair'] } })
    expect(isSpareLinkTextlet(store, textlet.id)).toBe(false)
    expect(store.getAnnotation(timed.id)).toBeDefined()
  })

  it('keeps a textlet a pattern slot still uses', () => {
    const store = new AnnotationStore()
    const textlet = store.addAnnotation(TEXTLET_TYPE, [{ type: 'mark', markId: 'm1' }], linkTextletFeatures())
    const schema = store.addPatternSchema({ name: 'pair', slots: [{ id: 's1', name: 'first', anchorKind: 'textlet', metrics: [] }] })
    const pattern = store.addPattern(schema.id)
    store.updatePattern(pattern.id, { slots: [{ id: 'i1', schemaSlotId: 's1', annotationId: textlet.id, metrics: [] }] })
    expect(isSpareLinkTextlet(store, textlet.id)).toBe(false)
    store.updatePattern(pattern.id, { slots: [] })
    expect(isSpareLinkTextlet(store, textlet.id)).toBe(true)
  })

  it('survives the file format: the tier annotation once, the textlet and the relation', () => {
    const store = new AnnotationStore()
    const { timed, textlet, relation } = linked(store)
    const parsed = parseMMEAF(emitMMEAF(docJSON as never, store))
    const back = parsed.annotations.filter(ann => ann.type === 'toward')
    expect(back).toHaveLength(1)
    expect(back[0]!.id).toBe(timed.id)
    expect(back[0]!.anchors).toEqual([{ type: 'time', start: 2, end: 3 }])
    expect(parsed.tiers.find(t => t.id === back[0]!.features.tierId)?.name).toBe('gaze A')
    expect(parsed.annotations.filter(ann => ann.id === textlet.id)).toMatchObject([{ type: TEXTLET_TYPE, anchors: [{ type: 'mark', markId: 'm1' }] }])
    expect(parsed.relations).toContainEqual({ id: relation.id, type: REL_ALIGNED_WITH, source: textlet.id, target: timed.id })
  })

  it('has its bar on its tier\'s timeline lane like any other', () => {
    const store = new AnnotationStore()
    const { tier, timed } = linked(store)
    const { bars } = docToTimeline(schema.nodeFromJSON(docJSON), store.allTiersOrdered(), store.allAnnotations(), new TokenStore(), [], new Map(), store)
    expect(bars.find(bar => bar.id === timed.id)).toMatchObject({ laneId: `ann:${tier.id}`, start: 2, end: 3, label: 'toward', type: 'annotation' })
  })
})

describe('tiers a linked annotation can be added to', () => {
  it('are independent annotation tiers', () => {
    const store = new AnnotationStore()
    const gaze = store.addTier('gaze A')
    store.addTier('gloss', { parentTierId: gaze.id })
    store.addTier('A', { isUttTier: true, participant: 'A' })
    expect(linkableTiers(store.allTiersOrdered()).map(tier => tier.name)).toEqual(['gaze A'])
  })
})
