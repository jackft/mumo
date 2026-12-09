import { describe, it, expect, beforeEach } from 'vitest'
import { AnnotationStore } from '../src/store.js'
import type { Annotation } from '../src/store.js'

describe('suggestions: relation kinds and symbolic cascades', () => {
  let store: AnnotationStore
  beforeEach(() => { store = new AnnotationStore() })

  const liveCell = (id: string): Annotation =>
    store.addAnnotation('interpretation', [], { source: 'x = 1' }, id)

  it('accepting relation:add applies the edge; identical live edges dedupe', () => {
    liveCell('cell-1')
    const p = store.addParticipant('ACT')
    const s = store.addSuggestion(
      { type: 'relation:add', relation: { id: 'rel-1', type: 'expressed-by', source: 'cell-1', target: p.id } },
      'user:local')
    store.acceptSuggestion(s.id)
    expect(store.allRelations()).toHaveLength(1)
    expect(store.getSuggestion(s.id)).toBeUndefined()
    // concurrent-accept idempotence: same edge suggested again is a no-op
    const s2 = store.addSuggestion(
      { type: 'relation:add', relation: { id: 'rel-2', type: 'expressed-by', source: 'cell-1', target: p.id } },
      'user:remote')
    store.acceptSuggestion(s2.id)
    expect(store.allRelations()).toHaveLength(1)
  })

  it('accepting relation:delete removes the edge', () => {
    liveCell('cell-1')
    const p = store.addParticipant('ACT')
    const rel = store.addRelation('performed-by', 'cell-1', p.id)
    const s = store.addSuggestion({ type: 'relation:delete', relationId: rel.id }, 'user:local')
    store.acceptSuggestion(s.id)
    expect(store.allRelations()).toHaveLength(0)
  })

  it('rejecting relation suggestions leaves the live store untouched', () => {
    liveCell('cell-1')
    const p = store.addParticipant('ACT')
    const rel = store.addRelation('performed-by', 'cell-1', p.id)
    const del = store.addSuggestion({ type: 'relation:delete', relationId: rel.id }, 'user:local')
    const add = store.addSuggestion(
      { type: 'relation:add', relation: { id: 'rel-x', type: 'expressed-by', source: 'cell-1', target: p.id } },
      'user:local')
    store.rejectSuggestion(del.id)
    store.rejectSuggestion(add.id)
    expect(store.allRelations()).toHaveLength(1)
    expect(store.allSuggestions()).toHaveLength(0)
  })

  it('accepting a relation whose endpoint is a PENDING annotation:add cascades the add first', () => {
    const p = store.addParticipant('DIR')
    const pending: Annotation = { id: 'pending-cell', type: 'interpretation', anchors: [], features: { source: 'y = 2' } }
    store.addSuggestion({ type: 'annotation:add', annotation: pending }, 'user:local')
    const rel = store.addSuggestion(
      { type: 'relation:add', relation: { id: 'rel-1', type: 'expressed-by', source: 'pending-cell', target: p.id } },
      'user:local')
    store.acceptSuggestion(rel.id)
    expect(store.getAnnotation('pending-cell')).toBeDefined()
    expect(store.allRelations()).toHaveLength(1)
    expect(store.allSuggestions()).toHaveLength(0)
  })

  it('accepting an update/delete of a PENDING annotation cascades the add first', () => {
    const pending: Annotation = { id: 'pending-ack', type: 'acknowledge', anchors: [], features: {} }
    store.addSuggestion({ type: 'annotation:add', annotation: pending }, 'user:local')
    const upd = store.addSuggestion(
      { type: 'annotation:update', annotationId: 'pending-ack', patch: { features: { participant: 'p-1' } } },
      'user:local')
    store.acceptSuggestion(upd.id)
    expect(store.getAnnotation('pending-ack')?.features['participant']).toBe('p-1')
    expect(store.allSuggestions()).toHaveLength(0)
  })

  it('rejecting a pending annotation:add rejects everything depending on it', () => {
    const p = store.addParticipant('ACT')
    const pending: Annotation = { id: 'pending-cell', type: 'interpretation', anchors: [], features: {} }
    const add = store.addSuggestion({ type: 'annotation:add', annotation: pending }, 'user:local')
    store.addSuggestion(
      { type: 'relation:add', relation: { id: 'rel-1', type: 'expressed-by', source: 'pending-cell', target: p.id } },
      'user:local')
    store.addSuggestion(
      { type: 'annotation:update', annotationId: 'pending-cell', patch: { features: { epistemicStatus: 'observed' } } },
      'user:local')
    // an unrelated suggestion must survive
    liveCell('other')
    const unrelated = store.addSuggestion(
      { type: 'annotation:update', annotationId: 'other', patch: { features: { epistemicStatus: 'inferred' } } },
      'user:local')
    store.rejectSuggestion(add.id)
    expect(store.allSuggestions().map(s => s.id)).toEqual([unrelated.id])
    expect(store.getAnnotation('pending-cell')).toBeUndefined()
    expect(store.allRelations()).toHaveLength(0)
  })
})

describe('no-op writes stay off the undo stack', () => {
  it('re-saving identical features/anchors writes nothing', async () => {
    const Y = await import('yjs')
    const { USER_ORIGIN } = await import('../src/store.js')
    const store = new AnnotationStore()
    const cell = store.addAnnotation('interpretation', [{ type: 'time', start: 1, end: 2 }], { source: 'x = 1', name: 'x' })
    const undo = new Y.UndoManager(store.getYTypes(), { trackedOrigins: new Set<unknown>([USER_ORIGIN]), captureTimeout: 0 })
    store.updateAnnotation(cell.id, { features: { source: 'x = 1', name: 'x' } })
    store.updateAnnotation(cell.id, { anchors: [{ type: 'time', start: 1, end: 2 }] })
    store.updateAnnotation(cell.id, { features: { notThere: undefined } })
    expect(undo.undoStack).toHaveLength(0)
    store.updateAnnotation(cell.id, { features: { source: 'x = 2' } })
    expect(undo.undoStack).toHaveLength(1)
  })
})
