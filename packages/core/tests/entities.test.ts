import { describe, it, expect, beforeEach } from 'vitest'
import { AnnotationStore } from '../src/store.js'
import { REL_MENTIONS, MENTION_TYPE } from '../src/symbolic.js'
import { newId } from '../src/id.js'

describe('entities', () => {
  let store: AnnotationStore
  beforeEach(() => { store = new AnnotationStore() })

  it('adds, retrieves, and lists entities', () => {
    const b = store.addEntity('button', 'button-7', { props: { digit: 7, broken: true } })
    expect(store.getEntity(b.id)).toMatchObject({ type: 'button', name: 'button-7' })
    expect(store.getEntity(b.id)?.props).toEqual({ digit: 7, broken: true })
    expect(store.allEntities()).toHaveLength(1)
  })

  it('indexes entities by type', () => {
    store.addEntity('button', 'button-1')
    store.addEntity('button', 'button-2')
    store.addEntity('rule', 'rule-round')
    expect(store.entitiesByType('button')).toHaveLength(2)
    expect(store.entitiesByType('rule')).toHaveLength(1)
    expect(store.entitiesByType('nope')).toHaveLength(0)
  })

  it('keeps the type index current on update and remove', () => {
    const e = store.addEntity('button', 'x')
    store.updateEntity(e.id, { type: 'rule' })
    expect(store.entitiesByType('button')).toHaveLength(0)
    expect(store.entitiesByType('rule')).toHaveLength(1)
    store.removeEntity(e.id)
    expect(store.entitiesByType('rule')).toHaveLength(0)
    expect(store.getEntity(e.id)).toBeUndefined()
  })

  it('links a mention annotation to its entity via a relation', () => {
    const ent = store.addEntity('button', 'button-7')
    const annId = newId()
    store.addAnnotation(MENTION_TYPE, [{ type: 'time', start: 1, end: 1 }], {}, annId)
    store.addRelation(REL_MENTIONS, annId, ent.id)
    expect(store.entityFor(annId)?.id).toBe(ent.id)
    expect(store.mentionsOf(ent.id)).toEqual([annId])
  })

  it('removing an entity also deletes its mention relations', () => {
    const ent = store.addEntity('button', 'button-7')
    const annId = newId()
    store.addAnnotation(MENTION_TYPE, [], {}, annId)
    store.addRelation(REL_MENTIONS, annId, ent.id)
    store.removeEntity(ent.id)
    expect(store.relationsFor(annId)).toHaveLength(0)
    expect(store.entityFor(annId)).toBeUndefined()
  })
})

describe('plugin data', () => {
  let store: AnnotationStore
  beforeEach(() => { store = new AnnotationStore() })

  it('stores and returns opaque blobs by plugin id', () => {
    const blob = { machines: { keypad: { source: 'machine keypad ...' } } }
    store.setPluginData('machines', blob)
    expect(store.getPluginData('machines')).toEqual(blob)
    expect(store.allPluginData()).toEqual({ machines: blob })
  })
})

describe('entity + pluginData round-trip', () => {
  it('survives toJSON / loadJSON', () => {
    const store = new AnnotationStore()
    const ent = store.addEntity('button', 'button-7', { props: { digit: 7 }, color: 0x123456 })
    const annId = newId()
    store.addAnnotation(MENTION_TYPE, [{ type: 'time', start: 2, end: 2 }], {}, annId)
    store.addRelation(REL_MENTIONS, annId, ent.id)
    store.setPluginData('machines', { k: 1 })

    const json = store.toJSON()
    const store2 = new AnnotationStore()
    store2.loadJSON(json)

    expect(store2.getEntity(ent.id)).toMatchObject({ type: 'button', name: 'button-7', color: 0x123456 })
    expect(store2.entitiesByType('button')).toHaveLength(1)
    expect(store2.entityFor(annId)?.id).toBe(ent.id)
    expect(store2.getPluginData('machines')).toEqual({ k: 1 })
  })
})
