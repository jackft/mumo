import { describe, it, expect } from 'vitest'
import * as Y from 'yjs'
import { AnnotationStore, USER_ORIGIN, newId } from '../src/index.js'

// Proves the app's real undo setup — new Y.UndoManager(store.getYTypes(), {trackedOrigins:[USER_ORIGIN]})
// — actually covers entities/relations/pluginData, not just the pre-existing annotation/tier types.
describe('Y.UndoManager scope covers entities, relations, pluginData', () => {
  function setup() {
    const ydoc = new Y.Doc()
    const store = new AnnotationStore(ydoc)
    const undoManager = new Y.UndoManager(store.getYTypes(), { trackedOrigins: new Set([USER_ORIGIN]) })
    return { store, undoManager }
  }

  it('undoes an entity creation', () => {
    const { store, undoManager } = setup()
    const ent = store.addEntity('person', 'alice')
    expect(store.getEntity(ent.id)).toBeDefined()
    undoManager.undo()
    expect(store.getEntity(ent.id)).toBeUndefined()
    undoManager.redo()
    expect(store.getEntity(ent.id)?.name).toBe('alice')
  })

  it('undoes a relation (arg:<name>) creation independently of entity undo, when the two are separate undo steps', () => {
    const { store, undoManager } = setup()
    const annId = newId()
    const ent = store.addEntity('thing', 'ball')
    // Y.UndoManager's default captureTimeout (500ms) merges same-origin transactions
    // in quick succession into one stack item — true for every type it tracks, not
    // specific to entities/relations. stopCapturing() forces a new item here so this
    // test exercises two *separate* steps, same as two genuinely distinct user actions.
    undoManager.stopCapturing()
    store.addRelation('arg:object', annId, ent.id)
    expect(store.allRelations()).toHaveLength(1)
    undoManager.undo() // undoes only the relation (separate transact = separate stack item)
    expect(store.allRelations()).toHaveLength(0)
    expect(store.getEntity(ent.id)).toBeDefined() // entity creation is a separate, earlier undo step
    undoManager.redo()
    expect(store.allRelations()).toHaveLength(1)
  })

  it('undoes pluginData writes (e.g. machines config) as their own step', () => {
    const { store, undoManager } = setup()
    store.setPluginData('machines', { version: 1 })
    expect(store.getPluginData('machines')).toEqual({ version: 1 })
    undoManager.undo()
    expect(store.getPluginData('machines')).toBeUndefined()
    undoManager.redo()
    expect(store.getPluginData('machines')).toEqual({ version: 1 })
  })

  it('groups an entity + relation created in one transaction into a single undo step', () => {
    const { store, undoManager } = setup()
    const annId = newId()
    let entId!: string, relId: string
    // Mirrors App.svelte's real usage: one outer ydoc.transact wraps both writes so
    // they undo together (e.g. creating a mention: new entity + mentions relation at
    // once). Nested transact() calls reuse the outer transaction/origin in Yjs.
    store.ydoc.transact(() => {
      const ent = store.addEntity('thing', 'ball')
      entId = ent.id
      relId = store.addRelation('arg:object', annId, ent.id).id
    }, USER_ORIGIN)
    expect(store.getEntity(entId)).toBeDefined()
    expect(store.allRelations()).toHaveLength(1)
    undoManager.undo()
    expect(store.getEntity(entId)).toBeUndefined()
    expect(store.allRelations()).toHaveLength(0)
    undoManager.redo()
    expect(store.getEntity(entId)).toBeDefined()
    expect(store.allRelations()).toHaveLength(1)
    void relId
  })

  it('does not track entity/relation/pluginData writes made with a non-tracked origin', () => {
    const { store, undoManager } = setup()
    const id = newId()
    // Bypass the public API (which always uses USER_ORIGIN) to prove the *mechanism*:
    // writes under an untracked origin are correctly excluded from undo scope.
    store.ydoc.transact(() => {
      store['yEntities'].set(id, { id, type: 'person', name: 'bob', props: {} })
    }, Symbol('derived'))
    expect(store.getEntity(id)).toBeDefined()
    undoManager.undo() // nothing to undo — origin wasn't tracked
    expect(store.getEntity(id)).toBeDefined()
  })

  it('removing an entity cascades relation deletion within the same undo step', () => {
    const { store, undoManager } = setup()
    const annId = newId()
    const ent = store.addEntity('thing', 'ball')
    store.addRelation('mentions', annId, ent.id)
    undoManager.stopCapturing() // start a fresh stack item for the remove below
    store.removeEntity(ent.id)
    expect(store.getEntity(ent.id)).toBeUndefined()
    expect(store.allRelations()).toHaveLength(0)
    undoManager.undo() // undoes the removeEntity step
    expect(store.getEntity(ent.id)).toBeDefined()
    expect(store.allRelations()).toHaveLength(1)
  })
})
