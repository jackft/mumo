// The rules every tier keeps, held by the store whoever writes to it:
// annotations on a tier never overlap, a child stays inside its parent, and
// a parent has one association.
import { describe, it, expect, beforeEach } from 'vitest'
import { AnnotationStore, ConstraintError } from '../src/store.js'
import { writeAnnotationAdd, writeAnnotationUpdate } from '../src/suggested-writes.js'
import type { AnchorJSON, ID } from '../src/types.js'

const at = (start: number, end: number): AnchorJSON[] => [{ type: 'time', start, end }]

describe('rules of a tier, in the store', () => {
  let store: AnnotationStore
  let tier: ID
  const span = (id: ID) => {
    const ta = store.getAnnotation(id)?.anchors.find(a => a.type === 'time')
    return ta ? [ta.start, ta.end] : null
  }
  const kind = (act: () => unknown) => {
    try { act() } catch (error) { return error instanceof ConstraintError ? error.violation.kind : 'other error' }
    return 'added'
  }

  beforeEach(() => {
    store = new AnnotationStore()
    tier = store.addTier('actions').id
    store.addAnnotation('a', at(2, 5), { tierId: tier })
  })

  it('fits a new annotation into the room around its middle', () => {
    expect(span(store.addAnnotation('b', at(4, 8), { tierId: tier }).id)).toEqual([5, 8])
    expect(span(store.addAnnotation('c', at(0, 3), { tierId: tier }).id)).toEqual([0, 2])
  })

  it('refuses one whose middle is taken', () => {
    expect(kind(() => store.addAnnotation('b', at(3, 4.5), { tierId: tier }))).toBe('sibling_overlap')
    expect(store.allAnnotations()).toHaveLength(1)
  })

  it('lets annotations share an edge', () => {
    expect(span(store.addAnnotation('b', at(5, 6), { tierId: tier }).id)).toEqual([5, 6])
  })

  it('holds instants to the same rule: not inside a span, not two at one time', () => {
    expect(kind(() => store.addAnnotation('press', at(3, 3), { tierId: tier }))).toBe('sibling_overlap')
    expect(kind(() => store.addAnnotation('press', at(5, 5), { tierId: tier }))).toBe('added')   // on its edge
    expect(kind(() => store.addAnnotation('press', at(7, 7), { tierId: tier }))).toBe('added')
    expect(kind(() => store.addAnnotation('press', at(7, 7), { tierId: tier }))).toBe('sibling_overlap')
    // A span over an instant is fitted like any other: it gives way at the instant.
    expect(span(store.addAnnotation('long', at(6, 8), { tierId: tier }).id)).toEqual([7, 8])
  })

  it('holds for what a plugin writes, added or changed', () => {
    const mode = { suggest: false }
    expect(kind(() => writeAnnotationAdd(store, mode, 'press', at(3, 3), { tierId: tier }))).toBe('sibling_overlap')
    const id = writeAnnotationAdd(store, mode, 'press', at(9, 9), { tierId: tier })
    writeAnnotationUpdate(store, mode, id, { anchors: at(4, 4) })
    expect(span(id)).toEqual([9, 9])
    writeAnnotationUpdate(store, mode, id, { anchors: at(8, 8) })
    expect(span(id)).toEqual([8, 8])
  })

  it('does not let an annotation be moved over another on a tier with no constraint', () => {
    const b = store.addAnnotation('b', at(6, 8), { tierId: tier })
    expect(store.updateAnnotation(b.id, { anchors: at(4, 8) })?.kind).toBe('sibling_overlap')
    expect(span(b.id)).toEqual([6, 8])
  })

  it('keeps a child inside its parent', () => {
    const parent = store.getOrderedAnnotations(tier)[0]!
    const notes = store.addTier('notes', { parentTierId: tier, constraint: 'included_in' }).id
    expect(span(store.addAnnotation('n', at(4, 9), { tierId: notes, parentAnnId: parent.id }).id)).toEqual([4, 5])
    expect(kind(() => store.addAnnotation('n', at(7, 9), { tierId: notes, parentAnnId: parent.id }))).toBe('out_of_parent')
  })

  it('allows one association per parent', () => {
    const parent = store.getOrderedAnnotations(tier)[0]!
    const gloss = store.addTier('gloss', { parentTierId: tier, constraint: 'symbolic_association' }).id
    expect(kind(() => store.addAnnotation('x', [], { tierId: gloss, parentAnnId: parent.id }))).toBe('added')
    expect(kind(() => store.addAnnotation('y', [], { tierId: gloss, parentAnnId: parent.id }))).toBe('one_per_parent')
  })

  it('leaves what is not on a tier alone', () => {
    store.addAnnotation('free', at(3, 4))
    store.addAnnotation('free', at(3, 4))
    expect(store.allAnnotations()).toHaveLength(3)
  })

  it('sees what was added earlier in the same transaction', () => {
    let second = ''
    store.transact(() => {
      store.addAnnotation('b', at(6, 8), { tierId: tier })
      second = kind(() => store.addAnnotation('c', at(6.5, 7.5), { tierId: tier }))
    })
    expect(second).toBe('sibling_overlap')
  })
})
