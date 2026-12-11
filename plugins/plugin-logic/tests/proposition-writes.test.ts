import { beforeEach, describe, expect, it } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import { FEATURE_TERM, usesRelationSlot } from '@mumo/core'
import { FEATURE_NAME, FEATURE_SOURCE, INTERPRETATION_TYPE } from '../src/vocabulary.js'
import { commitProposition, relationsWithPending, suggestRelationAdd } from '../src/index.js'
import { writeApiFor } from '@mumo/plugin-host'

const LIVE = { suggest: false }
const SUGGEST = { suggest: true }

/** What a Logic writer is given: the store and the write API in this mode. */
const on = (store: AnnotationStore, mode: { suggest: boolean }) => ({ store, write: writeApiFor(store, () => mode) })

describe('proposition writes', () => {
  let store: AnnotationStore
  let keypad: string
  let dial: string
  /** The entities the proposition uses, as the document stands. */
  const uses = (cellId = 'cell') => store.relationsFrom(cellId)
    .filter(relation => usesRelationSlot(relation.type) !== null).map(relation => relation.target)
  const changes = () => store.allSuggestions().map(suggestion => suggestion.change.type)

  beforeEach(() => {
    store = new AnnotationStore()
    keypad = store.addEntity('device', 'keypad', { color: 'white' }).id
    dial = store.addEntity('device', 'dial', { color: 'red' }).id
    store.addAnnotation(INTERPRETATION_TYPE, [], {}, 'cell')
  })

  describe('live', () => {
    it('stores the source, name and compiled term, and links the entities it reads', () => {
      expect(commitProposition(on(store, LIVE), 'cell', 'c = entity("keypad").color')).toBeNull()
      const features = store.getAnnotation('cell')!.features
      expect(features[FEATURE_SOURCE]).toBe('c = entity("keypad").color')
      expect(features[FEATURE_NAME]).toBe('c')
      expect(features[FEATURE_TERM]).toBeDefined()
      expect(uses()).toEqual([keypad])
    })

    it('re-links when the expression reads a different entity', () => {
      commitProposition(on(store, LIVE), 'cell', 'entity("keypad").color')
      commitProposition(on(store, LIVE), 'cell', 'entity("dial").color')
      expect(uses()).toEqual([dial])
      expect(store.getAnnotation('cell')!.features[FEATURE_NAME]).toBeUndefined()
    })

    it('a parse error is returned and nothing is stored', () => {
      commitProposition(on(store, LIVE), 'cell', 'x = 1')
      expect(commitProposition(on(store, LIVE), 'cell', 'x = (1 +')).toEqual(expect.any(String))
      expect(store.getAnnotation('cell')!.features[FEATURE_SOURCE]).toBe('x = 1')
    })

    it('blank input keeps the proposition, without a term or links', () => {
      commitProposition(on(store, LIVE), 'cell', 'entity("keypad").color')
      expect(commitProposition(on(store, LIVE), 'cell', '   ')).toBeNull()
      const features = store.getAnnotation('cell')!.features
      expect(features[FEATURE_SOURCE]).toBe('')
      expect(features[FEATURE_TERM]).toBeUndefined()
      expect(uses()).toEqual([])
    })

    it('writes nothing for a proposition that does not exist (they are created with their row)', () => {
      expect(commitProposition(on(store, LIVE), 'fresh', 'y = 2')).toBeNull()
      expect(store.getAnnotation('fresh')).toBeUndefined()
      expect(store.allSuggestions()).toEqual([])
    })

    it('with change tracking off, an edit to a still-suggested proposition stays inside its suggestion', () => {
      store.addSuggestion({ type: 'annotation:add', annotation: { id: 'new', type: INTERPRETATION_TYPE, anchors: [], features: {} } }, 'user:local')
      commitProposition(on(store, LIVE), 'new', 'c = entity("keypad").color')
      expect(store.getAnnotation('new')).toBeUndefined()
      expect(store.allRelations()).toEqual([])
      expect(store.allSuggestions().map(suggestion => suggestion.change.type).sort()).toEqual(['annotation:add', 'relation:add'])
    })
  })

  describe('suggest mode', () => {
    it('an edit to a live proposition is one pending update plus its link changes; the document is untouched', () => {
      commitProposition(on(store, LIVE), 'cell', 'entity("keypad").color')
      commitProposition(on(store, SUGGEST), 'cell', 'entity("dial").color')
      expect(changes().sort()).toEqual(['annotation:update', 'relation:add', 'relation:delete'])
      expect(store.getAnnotation('cell')!.features[FEATURE_SOURCE]).toBe('entity("keypad").color')
      expect(uses()).toEqual([keypad])
      // as a reviewer would see it once accepted
      expect(relationsWithPending(store).filter(relation => relation.source === 'cell').map(relation => relation.target)).toEqual([dial])
    })

    it('committing unchanged text is not a change', () => {
      commitProposition(on(store, LIVE), 'cell', 'x = 1')
      commitProposition(on(store, SUGGEST), 'cell', 'x = 1')
      expect(changes()).toEqual([])
      commitProposition(on(store, SUGGEST), 'cell', 'x = 2')
      commitProposition(on(store, SUGGEST), 'cell', 'x = 2')   // the blur after the edit
      expect(changes()).toEqual(['annotation:update'])
    })

    it('further edits merge into the one pending update, and withdraw links that are no longer wanted', () => {
      commitProposition(on(store, SUGGEST), 'cell', 'entity("keypad").color')
      commitProposition(on(store, SUGGEST), 'cell', 'entity("dial").color')
      expect(changes().sort()).toEqual(['annotation:update', 'relation:add'])
      expect(relationsWithPending(store).map(relation => relation.target)).toEqual([dial])
    })

    it('an edit to a still-pending proposition folds into its pending add', () => {
      store.addSuggestion({ type: 'annotation:add', annotation: { id: 'new', type: INTERPRETATION_TYPE, anchors: [], features: {} } }, 'user:local')
      commitProposition(on(store, SUGGEST), 'new', 'z = 3')
      expect(changes()).toEqual(['annotation:add'])
      const pending = store.allSuggestions()[0]!.change
      expect(pending.type === 'annotation:add' && pending.annotation.features[FEATURE_NAME]).toBe('z')
    })

    it('a parse error suggests nothing', () => {
      expect(commitProposition(on(store, SUGGEST), 'cell', 'x = (')).toEqual(expect.any(String))
      expect(changes()).toEqual([])
    })

    it('a suggested relation is not suggested twice, nor when it already exists', () => {
      suggestRelationAdd(store, 'supported-by', 'cell', keypad)
      suggestRelationAdd(store, 'supported-by', 'cell', keypad)
      expect(changes()).toEqual(['relation:add'])
      store.addRelation('supported-by', 'cell', dial)
      suggestRelationAdd(store, 'supported-by', 'cell', dial)
      expect(changes()).toEqual(['relation:add'])
    })
  })
})
