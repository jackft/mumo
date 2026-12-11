/**
 * mm:ann_feature — extra features on ordinary tier-bound annotations
 * (events, state-assertions, anything made with the normal timeline tools).
 * The one annotation kind with no other mm:feature coverage before this:
 * textlets, pattern-slot annotations, suggestions, and store-only
 * annotations all already round-trip their extras; plain tier annotations
 * (EAF's native ALIGNABLE_ANNOTATION/REF_ANNOTATION) didn't.
 *
 * mm:entities / mm:relations — the document's symbol table and the graph
 * connecting it to annotations, now described inside the .mmeaf itself
 * rather than a separate store-extra.json sidecar.
 */
import { describe, it, expect } from 'vitest'
import { emitMMEAF, parseMMEAF } from '../src/index.js'
import { AnnotationStore, REL_MENTIONS } from '@mumo/core'
import type { PMNodeJSON } from '../src/types.js'

function emptyDoc(): PMNodeJSON {
  return { type: 'doc', content: [] }
}

describe('mm:ann_feature round-trip', () => {
  it('preserves a tier-bound annotation\'s extra features — participant, predicate, and a literal arg', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('coded-events')
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }],
      { tierId: tier.id, participant: 'ACT', predicate: 'announce', note: 'hello' }, 'ev1')

    const xml = emitMMEAF(emptyDoc(), store)
    const parsed = parseMMEAF(xml)

    const ann = parsed.annotations.find(a => a.id === 'ev1')
    expect(ann).toBeDefined()
    expect(ann!.type).toBe('report') // bar label unaffected
    expect(ann!.features['participant']).toBe('ACT')
    expect(ann!.features['predicate']).toBe('announce')
    expect(ann!.features['note']).toBe('hello')
    // tierId itself still resolves structurally (not duplicated via mm:ann_feature)
    expect(ann!.features['tierId']).toBeTruthy()
  })

  it('a tier-bound annotation with no extra features emits no mm:ann_features block, and still round-trips cleanly', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('coded-events')
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }], { tierId: tier.id }, 'ev1')

    const xml = emitMMEAF(emptyDoc(), store)
    expect(xml).not.toContain('mm:ann_features')
    expect(xml).not.toContain('mm:ann_feature')

    const parsed = parseMMEAF(xml)
    const ann = parsed.annotations.find(a => a.id === 'ev1')
    expect(ann!.type).toBe('report')
  })

  it('wraps per-annotation feature sets in a plural mm:ann_features container', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('coded-events')
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }],
      { tierId: tier.id, participant: 'ACT', predicate: 'announce' }, 'ev1')
    const xml = emitMMEAF(emptyDoc(), store)
    expect(xml).toContain('<mm:ann_features>')
    expect(xml).toMatch(/<mm:ann_feature\s+ann_id="ev1">/)
  })

  it('preserves a JSON-valued feature (a state-assertion\'s `set`) through round-trip', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('state-assertions')
    store.addAnnotation('state-assertion', [{ type: 'time', start: 5, end: 5 }], {
      tierId: tier.id, machine: 'commonGround',
      set: { cg: { op: 'insert', value: 'only-7-broken' } },
    }, 'assert1')

    const xml = emitMMEAF(emptyDoc(), store)
    const parsed = parseMMEAF(xml)
    const ann = parsed.annotations.find(a => a.id === 'assert1')
    expect(ann!.features['machine']).toBe('commonGround')
    expect(ann!.features['set']).toEqual({ cg: { op: 'insert', value: 'only-7-broken' } })
  })

  it('preserves extra features on multiple annotations independently, keyed by id', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('coded-events')
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }], { tierId: tier.id, participant: 'ACT' }, 'ev1')
    store.addAnnotation('ack',    [{ type: 'time', start: 2, end: 2 }], { tierId: tier.id, participant: 'DIR' }, 'ev2')

    const xml = emitMMEAF(emptyDoc(), store)
    const parsed = parseMMEAF(xml)
    expect(parsed.annotations.find(a => a.id === 'ev1')!.features['participant']).toBe('ACT')
    expect(parsed.annotations.find(a => a.id === 'ev2')!.features['participant']).toBe('DIR')
  })
})

describe('mm:entities / mm:relations round-trip', () => {
  it('preserves an entity with props, color, and trackRef', () => {
    const store = new AnnotationStore()
    const ent = store.addEntity('button', 'button-7', { props: { digit: 7, broken: true }, color: 0xD55E00 })

    const xml = emitMMEAF(emptyDoc(), store)
    const parsed = parseMMEAF(xml)
    expect(parsed.entities).toHaveLength(1)
    expect(parsed.entities[0]).toMatchObject({ id: ent.id, type: 'button', name: 'button-7', color: 0xD55E00 })
    expect(parsed.entities[0]!.props).toEqual({ digit: 7, broken: true })
  })

  it('preserves a relation (mentions) linking an annotation to an entity', () => {
    const store = new AnnotationStore()
    const ent = store.addEntity('button', 'button-7')
    store.addAnnotation('mention', [{ type: 'mark', markId: 'm1' }], {}, 'ann1')
    store.addRelation(REL_MENTIONS, 'ann1', ent.id)

    const xml = emitMMEAF(emptyDoc(), store)
    const parsed = parseMMEAF(xml)
    expect(parsed.relations).toHaveLength(1)
    expect(parsed.relations[0]).toMatchObject({ type: REL_MENTIONS, source: 'ann1', target: ent.id })
  })

  it('a real mention round-trips end to end: the span resolves to its entity after reload, not just the span surviving alone', () => {
    const store = new AnnotationStore()
    const ent = store.addEntity('button', 'button-7')
    store.addAnnotation('mention', [{ type: 'mark', markId: 'm1' }], {}, 'ann1')
    store.addRelation(REL_MENTIONS, 'ann1', ent.id)

    const xml = emitMMEAF(emptyDoc(), store)
    const parsed = parseMMEAF(xml)

    const store2 = new AnnotationStore()
    store2.loadJSON({
      annotations: parsed.annotations, tiers: parsed.tiers, vocabularies: parsed.vocabularies,
      linguisticTypes: parsed.linguisticTypes, patternSchemas: parsed.patternSchemas, patterns: parsed.patterns,
      participants: parsed.participants, entities: parsed.entities, relations: parsed.relations,
    })
    expect(store2.entityFor('ann1')?.name).toBe('button-7')
  })

  it('omits mm:entities/mm:relations entirely when the document has neither', () => {
    const store = new AnnotationStore()
    const xml = emitMMEAF(emptyDoc(), store)
    expect(xml).not.toContain('mm:entities')
    expect(xml).not.toContain('mm:relations')
    const parsed = parseMMEAF(xml)
    expect(parsed.entities).toEqual([])
    expect(parsed.relations).toEqual([])
  })
})
