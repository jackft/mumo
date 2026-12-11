import { describe, it, expect } from 'vitest'
import { isAnnotationReferenced } from '../src/query.js'
import { AnnotationStore } from '../src/store.js'

describe('isAnnotationReferenced', () => {
  it('is false for a plain, unreferenced annotation', () => {
    const store = new AnnotationStore()
    const ann = store.addAnnotation('textlet', [])
    expect(isAnnotationReferenced(store, ann.id)).toBe(false)
  })

  it('is true when a pattern slot points at it', () => {
    const store = new AnnotationStore()
    const ann = store.addAnnotation('textlet', [])
    store.addPattern('schema-1', [{ id: 'slot-1', schemaSlotId: 'ss-1', annotationId: ann.id, metrics: [] }])
    expect(isAnnotationReferenced(store, ann.id)).toBe(true)
  })

  it('is true when a relation names it as source', () => {
    const store = new AnnotationStore()
    const ann = store.addAnnotation('textlet', [])
    const entity = store.addEntity('button', { digit: 7 })
    store.addRelation('mentions', ann.id, entity.id)
    expect(isAnnotationReferenced(store, ann.id)).toBe(true)
  })

  it('is true when a relation names it as target', () => {
    const store = new AnnotationStore()
    const annA = store.addAnnotation('textlet', [])
    const annB = store.addAnnotation('textlet', [])
    store.addRelation('some-link', annA.id, annB.id)
    expect(isAnnotationReferenced(store, annB.id)).toBe(true)
  })

  it('is true when another annotation names it via parentAnnId', () => {
    const store = new AnnotationStore()
    const parent = store.addAnnotation('turn', [])
    store.addAnnotation('word', [], { parentAnnId: parent.id })
    expect(isAnnotationReferenced(store, parent.id)).toBe(true)
  })

  it('does NOT know app-private feature keys — insertNear is the app layer\'s own check', () => {
    const store = new AnnotationStore()
    const anchor = store.addAnnotation('interpretation', [])
    store.addAnnotation('interpretation', [], { insertNear: { id: anchor.id, side: 'below' } })
    expect(isAnnotationReferenced(store, anchor.id)).toBe(false)
  })

  it('is false once the only referencing slot has been replaced', () => {
    const store = new AnnotationStore()
    const ann = store.addAnnotation('textlet', [])
    const other = store.addAnnotation('textlet', [])
    store.addPattern('schema-1', [{ id: 'slot-1', schemaSlotId: 'ss-1', annotationId: ann.id, metrics: [] }], {}, 'pat-1')
    // refill the slot with a different annotation — mirrors fillSlot's non-variadic replace
    store.updatePattern('pat-1', { slots: [{ id: 'slot-1', schemaSlotId: 'ss-1', annotationId: other.id, metrics: [] }] })
    expect(isAnnotationReferenced(store, ann.id)).toBe(false)
  })

  it('is true when the SAME annotation fills a second slot elsewhere (shared, not orphaned)', () => {
    const store = new AnnotationStore()
    const ann = store.addAnnotation('textlet', [])
    store.addPattern('schema-1', [{ id: 'slot-1', schemaSlotId: 'ss-1', annotationId: ann.id, metrics: [] }], {}, 'pat-1')
    store.addPattern('schema-1', [{ id: 'slot-2', schemaSlotId: 'ss-2', annotationId: ann.id, metrics: [] }], {}, 'pat-2')
    // pat-1's slot gets refilled, but pat-2's slot still points at `ann` — not an orphan
    store.updatePattern('pat-1', { slots: [{ id: 'slot-1', schemaSlotId: 'ss-1', annotationId: store.addAnnotation('textlet', []).id, metrics: [] }] })
    expect(isAnnotationReferenced(store, ann.id)).toBe(true)
  })
})
