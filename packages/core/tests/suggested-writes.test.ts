import { describe, it, expect, beforeEach } from 'vitest'
import { AnnotationStore } from '../src/store.js'
import {
  entitiesWithPending, writeAnnotationAdd, writeAnnotationRemove, writeAnnotationUpdate,
  writeEntityAdd, writeEntityRemove, writeEntityUpdate,
  relationsWithPending, writeRelationAdd, writeRelationRemove, writeModeFor,
} from '../src/suggested-writes.js'

const LIVE = { suggest: false }
const SUGGEST = { suggest: true }

describe('mode-aware writes', () => {
  let store: AnnotationStore
  beforeEach(() => { store = new AnnotationStore() })
  const changes = () => store.allSuggestions().map(suggestion => suggestion.change)

  describe('annotations', () => {
    it('live: the document changes and nothing is suggested', () => {
      const id = writeAnnotationAdd(store, LIVE, 'press', [{ type: 'time', start: 1, end: 1 }], { button: '7' })
      writeAnnotationUpdate(store, LIVE, id, { features: { button: '8' } })
      expect(store.getAnnotation(id)?.features['button']).toBe('8')
      writeAnnotationRemove(store, LIVE, id)
      expect(store.getAnnotation(id)).toBeUndefined()
      expect(changes()).toEqual([])
    })

    it('suggest: an add is pending under the returned id, and edits to it fold into the add', () => {
      const id = writeAnnotationAdd(store, SUGGEST, 'press', [], { button: '7' })
      writeAnnotationUpdate(store, SUGGEST, id, { features: { button: '8', note: undefined } })
      expect(store.getAnnotation(id)).toBeUndefined()
      expect(changes()).toEqual([{ type: 'annotation:add', annotation: { id, type: 'press', anchors: [], features: { button: '8' } } }])
      store.acceptSuggestion(store.allSuggestions()[0]!.id)
      expect(store.getAnnotation(id)?.features['button']).toBe('8')
    })

    it('suggest: edits to a live annotation merge into one update; removal is suggested once', () => {
      const id = writeAnnotationAdd(store, LIVE, 'press', [], { button: '7' })
      writeAnnotationUpdate(store, SUGGEST, id, { features: { button: '8' } })
      writeAnnotationUpdate(store, SUGGEST, id, { features: { hand: 'left' } })
      writeAnnotationRemove(store, SUGGEST, id)
      writeAnnotationRemove(store, SUGGEST, id)
      expect(changes()).toEqual([
        { type: 'annotation:update', annotationId: id, patch: { features: { button: '8', hand: 'left' } } },
        { type: 'annotation:delete', annotationId: id },
      ])
      expect(store.getAnnotation(id)?.features).toEqual({ button: '7' })
    })

    it('suggest: removing a still-pending annotation withdraws it', () => {
      const id = writeAnnotationAdd(store, SUGGEST, 'press', [])
      writeAnnotationRemove(store, SUGGEST, id)
      expect(changes()).toEqual([])
    })
  })

  describe('entities (ground truth)', () => {
    it('live: add, update and remove apply directly', () => {
      const keypad = writeEntityAdd(store, LIVE, 'device', 'keypad', { props: { color: 'white' } })
      writeEntityUpdate(store, LIVE, keypad.id, { props: { color: 'grey' } })
      expect(store.getEntity(keypad.id)?.props).toEqual({ color: 'grey' })
      writeEntityRemove(store, LIVE, keypad.id)
      expect(store.allEntities()).toEqual([])
      expect(changes()).toEqual([])
    })

    it('suggest: changing a true value is a pending update, and the document keeps the old value', () => {
      const keypad = store.addEntity('device', 'keypad', { props: { color: 'white' } })
      writeEntityUpdate(store, SUGGEST, keypad.id, { props: { color: 'grey' } })
      writeEntityUpdate(store, SUGGEST, keypad.id, { name: 'pad' })
      expect(store.getEntity(keypad.id)).toMatchObject({ name: 'keypad', props: { color: 'white' } })
      expect(changes()).toEqual([{ type: 'entity:update', entityId: keypad.id, patch: { props: { color: 'grey' }, name: 'pad' } }])
      // as a reviewer would see it
      expect(entitiesWithPending(store)).toEqual([{ ...keypad, name: 'pad', props: { color: 'grey' } }])
      store.acceptSuggestion(store.allSuggestions()[0]!.id)
      expect(store.getEntity(keypad.id)).toMatchObject({ name: 'pad', props: { color: 'grey' } })
      expect(changes()).toEqual([])
    })

    it('suggest: a new entity is pending; edits fold into it; removing it withdraws it', () => {
      const dial = writeEntityAdd(store, SUGGEST, 'device', 'dial')
      writeEntityUpdate(store, SUGGEST, dial.id, { props: { color: 'red' } })
      expect(store.getEntity(dial.id)).toBeUndefined()
      expect(changes()).toEqual([{ type: 'entity:add', entity: { id: dial.id, type: 'device', name: 'dial', props: { color: 'red' } } }])
      expect(entitiesWithPending(store).map(entity => entity.name)).toEqual(['dial'])
      writeEntityRemove(store, SUGGEST, dial.id)
      expect(changes()).toEqual([])
    })

    it('suggest: deleting a live entity is suggested once and hides it from the reviewed view', () => {
      const keypad = store.addEntity('device', 'keypad')
      writeEntityRemove(store, SUGGEST, keypad.id)
      writeEntityRemove(store, SUGGEST, keypad.id)
      expect(changes()).toEqual([{ type: 'entity:delete', entityId: keypad.id }])
      expect(store.getEntity(keypad.id)).toBeDefined()
      expect(entitiesWithPending(store)).toEqual([])
      store.acceptSuggestion(store.allSuggestions()[0]!.id)
      expect(store.getEntity(keypad.id)).toBeUndefined()
    })

    it('accepting a link to a pending entity accepts the entity first; rejecting the entity rejects the link', () => {
      store.addAnnotation('mention', [], {}, 'm')
      const dial = writeEntityAdd(store, SUGGEST, 'device', 'dial')
      const link = store.addSuggestion({ type: 'relation:add', relation: { id: 'r', type: 'mentions', source: 'm', target: dial.id } }, 'user:local')
      store.acceptSuggestion(link.id)
      expect(store.getEntity(dial.id)).toBeDefined()
      expect(store.allRelations()).toEqual([{ id: 'r', type: 'mentions', source: 'm', target: dial.id }])
      expect(changes()).toEqual([])

      const knob = writeEntityAdd(store, SUGGEST, 'device', 'knob')
      store.addSuggestion({ type: 'relation:add', relation: { id: 'r2', type: 'mentions', source: 'm', target: knob.id } }, 'user:local')
      writeEntityUpdate(store, SUGGEST, knob.id, { name: 'big knob' })
      store.rejectSuggestion(store.allSuggestions().find(suggestion => suggestion.change.type === 'entity:add')!.id)
      expect(changes()).toEqual([])
      expect(store.getEntity(knob.id)).toBeUndefined()
    })
  })

  describe('relations', () => {
    it('live: adds and removes directly', () => {
      writeRelationAdd(store, LIVE, 'mentions', 'm', 'e')
      const [relation] = store.allRelations()
      expect(relation).toMatchObject({ type: 'mentions', source: 'm', target: 'e' })
      writeRelationRemove(store, LIVE, relation!.id)
      expect(store.allRelations()).toEqual([])
      expect(changes()).toEqual([])
    })

    it('suggest: an add is pending, suggested once, and withdrawn by removing it', () => {
      writeRelationAdd(store, SUGGEST, 'mentions', 'm', 'e')
      writeRelationAdd(store, SUGGEST, 'mentions', 'm', 'e')
      expect(store.allRelations()).toEqual([])
      const pending = relationsWithPending(store)
      expect(pending).toHaveLength(1)
      writeRelationRemove(store, SUGGEST, pending[0]!.id)
      expect(changes()).toEqual([])
    })

    it('suggest: removing a live relation is suggested once and hides it from the reviewed view', () => {
      const relation = store.addRelation('mentions', 'm', 'e')
      writeRelationRemove(store, SUGGEST, relation.id)
      writeRelationRemove(store, SUGGEST, relation.id)
      expect(changes()).toEqual([{ type: 'relation:delete', relationId: relation.id }])
      expect(store.allRelations()).toHaveLength(1)
      expect(relationsWithPending(store)).toEqual([])
    })
  })

  // A reviewer with change tracking OFF still sees suggested annotations
  // and can work on them: they stay suggestions.
  describe('live writes to things that are still only suggested', () => {
    it('an edit folds into the pending add instead of vanishing', () => {
      const id = writeAnnotationAdd(store, SUGGEST, 'claim', [], { label: 'a' })
      writeAnnotationUpdate(store, LIVE, id, { features: { label: 'b' } })
      expect(store.getAnnotation(id)).toBeUndefined()
      expect(changes()).toEqual([{ type: 'annotation:add', annotation: { id, type: 'claim', anchors: [], features: { label: 'b' } } }])
    })

    it('a removal withdraws the suggestion', () => {
      const id = writeAnnotationAdd(store, SUGGEST, 'claim', [], {})
      writeAnnotationRemove(store, LIVE, id)
      expect(changes()).toEqual([])
    })

    it('a relation to one is itself suggested, and is withdrawn by removing it', () => {
      const live = writeAnnotationAdd(store, LIVE, 'claim', [], {})
      const pending = writeAnnotationAdd(store, SUGGEST, 'claim', [], {})
      writeRelationAdd(store, LIVE, 'supports', pending, live)
      expect(store.allRelations()).toEqual([])
      const added = changes().find(change => change.type === 'relation:add')
      expect(added).toBeDefined()
      if (added?.type === 'relation:add') writeRelationRemove(store, LIVE, added.relation.id)
      expect(changes().map(change => change.type)).toEqual(['annotation:add'])
    })

    it('writeModeFor suggests only when something involved is pending', () => {
      const live = writeAnnotationAdd(store, LIVE, 'claim', [], {})
      const pending = writeAnnotationAdd(store, SUGGEST, 'claim', [], {})
      expect(writeModeFor(store, LIVE, live).suggest).toBe(false)
      expect(writeModeFor(store, LIVE, live, pending).suggest).toBe(true)
      expect(writeModeFor(store, LIVE, 'nothing-by-this-id').suggest).toBe(false)
    })
  })
})
