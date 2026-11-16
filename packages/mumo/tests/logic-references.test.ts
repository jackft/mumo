import { describe, expect, it } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import {
  buildEvalEnv,
  FEATURE_NAME,
  FEATURE_SOURCE,
  FEATURE_TERM,
  INTERPRETATION_TYPE,
  parseCell,
  usesRelationType,
} from '@mumo/symbolic'
import { buildLogicModel } from '../src/logic/model.js'
import { envWithReferenceAliases, referenceBindings, syncEntityReferences } from '../src/logic/references.js'

describe('relation-backed symbolic references', () => {
  it('stores the local slot in the term and the durable entity pointer in a relation', () => {
    const store = new AnnotationStore()
    const entity = store.addEntity('button', 'button7')
    store.addAnnotation(INTERPRETATION_TYPE, [], {}, 'cell')

    const parsed = parseCell('chosen = entity("button7")', buildEvalEnv(store))
    expect(parsed.term).toEqual({ kind: 'ref', slot: 'button7' })
    syncEntityReferences(store, 'cell', parsed.references)

    expect(store.relationsFrom('cell')).toMatchObject([
      { type: usesRelationType('button7'), source: 'cell', target: entity.id },
    ])
    expect(referenceBindings(store.allRelations(), 'cell').bySlot.get('button7')).toBe(entity.id)
  })

  it('keeps evaluating and editing through the relation after an entity rename', () => {
    const store = new AnnotationStore()
    const entity = store.addEntity('button', 'button7')
    store.addAnnotation(INTERPRETATION_TYPE, [], {
      [FEATURE_SOURCE]: 'chosen = entity("button7")',
      [FEATURE_NAME]: 'chosen',
      [FEATURE_TERM]: { kind: 'ref', slot: 'button7' },
    }, 'cell')
    store.addRelation(usesRelationType('button7'), 'cell', entity.id)
    store.updateEntity(entity.id, { name: 'red button' })

    const aliased = envWithReferenceAliases(buildEvalEnv(store), store.allRelations(), 'cell')
    expect(parseCell('chosen = entity("button7")', aliased).diagnostics).toEqual([])

    const model = buildLogicModel({
      annotations: store.allAnnotations(), relations: store.allRelations(),
      participants: [], entities: store.allEntities(), artifacts: [],
      groundingByAnnotationId: new Map(), env: buildEvalEnv(store),
      formatValue: (value, names) => names.get(String(value)) ?? String(value),
    })
    expect(model.rows[0]?.output?.value).toBe('red button')
    expect(model.rows[0]?.diagnostics).toEqual([])
  })

  it('becomes explicitly unresolved when its relation is removed', () => {
    const store = new AnnotationStore()
    store.addAnnotation(INTERPRETATION_TYPE, [], {
      [FEATURE_SOURCE]: 'entity("gone")',
      [FEATURE_TERM]: { kind: 'ref', slot: 'gone' },
    }, 'cell')
    const model = buildLogicModel({
      annotations: store.allAnnotations(), relations: [], participants: [], entities: [], artifacts: [],
      groundingByAnnotationId: new Map(), env: buildEvalEnv(store), formatValue: String,
    })
    expect(model.rows[0]?.output?.error).toContain("unbound entity reference 'gone'")
    expect(model.rows[0]?.diagnostics.some(diagnostic => diagnostic.code === 'unbound-reference')).toBe(true)
  })
})
