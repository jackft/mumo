// Creating and nudging annotations on dependent (child) tiers from the timeline.
import { describe, it, expect } from 'vitest'
import type { Annotation, ID } from '@mumo/core'
import { createDocumentSync } from '../src/document/documentSync.svelte.js'
import { createTimelineEditing } from '../src/timeline/timelineEditing.svelte.js'
import type { TimelineEditingDeps } from '../src/timeline/timelineEditing.svelte.js'
import { timeAnchor } from '../src/document/docOps.js'
import { docToTimeline } from '../src/timeline/docToTimeline.js'
import { makeSession, inert } from './helpers/session.js'

function setup() {
  const session = makeSession()
  const { store } = session
  session.mirrorStore(() => {})
  // The timeline as the user sees it: what a drag is measured against.
  const push = () => {
    session.timelineData = docToTimeline(session.currentDoc, store.allTiers(), store.allAnnotations(), session.tokenStore, store.allLinguisticTypes(), new Map(), store)
  }
  store.on('annotations:changed', push)
  store.on('tiers:changed', push)
  createDocumentSync(session, { isUndoRedo: () => false, checkGapWarnings() {}, pushTimelineData: push, docFile: inert() })
  const editing = createTimelineEditing(session, {
    setTimecode() {}, multiPlayer: inert(), patternTools: inert(), collab: inert(), tierEditing: inert(),
    videoTracks: { focusedTrack: null } as TimelineEditingDeps['videoTracks'],
    syncTimeKeeperFromDoc() {}, recomputeWarnings() {}, pushTimelineData: push,
  })
  /** session.tiers / session.annotations follow the store a microtask later. */
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  const spans = (tierId: ID, parentId?: ID) => store.getOrderedAnnotations(tierId, parentId).map(span)
  return { session, store, editing, settle, spans }
}

function span(ann: Annotation): [number, number] | null {
  const ta = ann.anchors.find(a => a.type === 'time')
  return ta?.type === 'time' ? [ta.start, ta.end] : null
}

describe('drag-create on a tier with dependent tiers', () => {
  it('gives a new parent exactly one symbolic_association child', async () => {
    const { store, editing, settle } = setup()
    const root = store.addTier('gesture')
    const child = store.addTier('meaning', { parentTierId: root.id, constraint: 'symbolic_association' })
    await settle()
    editing.handleSelection(1, 2, `ann:${root.id}`)
    const parent = store.getOrderedAnnotations(root.id)[0]!
    expect(store.getOrderedAnnotations(child.id, parent.id)).toHaveLength(1)
  })
})

describe('drag-create on a child tier', () => {
  async function parentWithEmptyChildTier(constraint: 'time_subdivision' | 'included_in') {
    const ctx = setup()
    const { store } = ctx
    const root = store.addTier('root')
    const child = store.addTier('child', { parentTierId: root.id, constraint })
    const parent = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    // Clear the child that is created to span the parent.
    for (const ann of store.getOrderedAnnotations(child.id, parent.id)) store.removeAnnotation(ann.id)
    await ctx.settle()
    return { ...ctx, root, child, parent }
  }

  it('clamps a drag that overshoots the parent instead of dropping it', async () => {
    const { editing, spans, child, parent } = await parentWithEmptyChildTier('included_in')
    editing.handleSelection(8, 10.4, `ann:${child.id}`)
    expect(spans(child.id, parent.id)).toEqual([[8, 10]])
  })

  it('creates nothing when the drag overlaps no parent', async () => {
    const { editing, spans, child, parent } = await parentWithEmptyChildTier('included_in')
    editing.handleSelection(10.5, 12, `ann:${child.id}`)
    expect(spans(child.id, parent.id)).toEqual([])
  })

  it('belongs to the parent the drag overlaps most', async () => {
    const { store, editing, spans, child, parent, settle } = await parentWithEmptyChildTier('included_in')
    const next = store.addAnnotation('q', [timeAnchor(10, 20)], { tierId: parent.features.tierId! })
    await settle()
    editing.handleSelection(9, 13, `ann:${child.id}`)
    expect(spans(child.id, parent.id)).toEqual([])
    expect(spans(child.id, next.id)).toEqual([[10, 13]])
  })

  it('never overlaps another annotation on its tier', async () => {
    const { editing, spans, child, parent } = await parentWithEmptyChildTier('included_in')
    editing.handleSelection(2, 5, `ann:${child.id}`)
    editing.handleSelection(4, 8, `ann:${child.id}`)   // runs into the first: starts where it ends
    editing.handleSelection(1, 6, `ann:${child.id}`)   // its middle is taken: nothing
    expect(spans(child.id, parent.id)).toEqual([[2, 5], [5, 8]])
  })

  it('fills an empty time_subdivision parent edge to edge', async () => {
    const { editing, spans, child, parent } = await parentWithEmptyChildTier('time_subdivision')
    editing.handleSelection(3, 4, `ann:${child.id}`)
    expect(spans(child.id, parent.id)).toEqual([[0, 10]])
  })
})

describe('a time_subdivision tier stays gapless', () => {
  /** Parent [0,10] whose child tier holds the one auto-created child [0,10], labelled 'a'. */
  async function tiledParent() {
    const ctx = setup()
    const { store } = ctx
    const root = store.addTier('root')
    const child = store.addTier('child', { parentTierId: root.id, constraint: 'time_subdivision' })
    const parent = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    const first = store.getOrderedAnnotations(child.id, parent.id)[0]!
    store.updateAnnotation(first.id, { type: 'a' })
    await ctx.settle()
    const tiles = () => ctx.spans(child.id, parent.id)
    const labels = () => store.getOrderedAnnotations(child.id, parent.id).map(a => a.type)
    const drag = (start: number, end: number) => ctx.editing.handleSelection(start, end, `ann:${child.id}`)
    const at = (start: number) => store.getOrderedAnnotations(child.id, parent.id).find(a => span(a)![0] === start)!
    return { ...ctx, child, parent, tiles, labels, drag, at }
  }

  it('a drag cuts its range out of the annotation under it', async () => {
    const { tiles, labels, drag } = await tiledParent()
    drag(2, 4)
    expect(tiles()).toEqual([[0, 2], [2, 4], [4, 10]])
    expect(labels()).toEqual(['a', '', ''])
  })

  it('a drag from the very start leaves the original after it', async () => {
    const { tiles, labels, drag } = await tiledParent()
    drag(0, 3)
    expect(tiles()).toEqual([[0, 3], [3, 10]])
    expect(labels()).toEqual(['', 'a'])
  })

  it('a drag to the very end adds one annotation, not two', async () => {
    const { tiles, drag } = await tiledParent()
    drag(7, 10.5)
    expect(tiles()).toEqual([[0, 7], [7, 10]])
  })

  it('a drag over exactly an existing annotation changes nothing', async () => {
    const { tiles, drag } = await tiledParent()
    drag(0, 10)
    expect(tiles()).toEqual([[0, 10]])
  })

  it('stays in time order however it is cut', async () => {
    const { tiles, drag } = await tiledParent()
    drag(6, 8)
    drag(1, 2)
    drag(3, 4)
    expect(tiles()).toEqual([[0, 1], [1, 2], [2, 3], [3, 4], [4, 6], [6, 8], [8, 10]])
  })

  it('nudging an inner edge moves the shared boundary', async () => {
    const { editing, tiles, drag, at } = await tiledParent()
    drag(0, 4)
    editing.handleNudgeEdge(at(0).id, 'right', 1)
    const [[, boundary]] = tiles() as [[number, number], [number, number]]
    expect(boundary).toBeGreaterThan(4)
    expect(tiles()).toEqual([[0, boundary], [boundary, 10]])
  })

  it('nudging an outer edge does nothing: it is the parent\'s edge', async () => {
    const { editing, tiles, drag, at } = await tiledParent()
    drag(0, 4)
    editing.handleNudgeEdge(at(0).id, 'left', 1)
    editing.handleNudgeEdge(at(4).id, 'right', -1)
    expect(tiles()).toEqual([[0, 4], [4, 10]])
  })

  it('a nudge cannot squeeze the neighbour to nothing', async () => {
    const { store, editing, tiles, child, parent } = await tiledParent()
    const first = store.getOrderedAnnotations(child.id, parent.id)[0]!
    store.updateAnnotation(first.id, { anchors: [timeAnchor(0, 9.99)] }, undefined, true)
    store.addAnnotation('', [timeAnchor(9.99, 10)], { tierId: child.id, parentAnnId: parent.id })
    editing.handleNudgeEdge(first.id, 'right', 1)
    expect(tiles()).toEqual([[0, 9.99], [9.99, 10]])
  })

  it('nudging picks the neighbour in time when the list is out of order', async () => {
    const { store, editing, child, parent } = await tiledParent()
    for (const ann of store.getOrderedAnnotations(child.id, parent.id)) store.removeAnnotation(ann.id)
    const late  = store.addAnnotation('', [timeAnchor(6, 10)], { tierId: child.id, parentAnnId: parent.id })
    const early = store.addAnnotation('', [timeAnchor(0, 6)], { tierId: child.id, parentAnnId: parent.id })
    editing.handleNudgeEdge(early.id, 'right', 1)
    const moved = span(store.getAnnotation(early.id)!)![1]
    expect(moved).toBeGreaterThan(6)
    expect(span(store.getAnnotation(late.id)!)).toEqual([moved, 10])
  })

  it('deleting one hands its time to the neighbour before it', async () => {
    const { editing, tiles, labels, drag, at } = await tiledParent()
    drag(2, 4)
    editing.deleteAnnotation(at(2).id)
    expect(tiles()).toEqual([[0, 4], [4, 10]])
    expect(labels()).toEqual(['a', ''])
  })

  it('deleting the first hands its time to the one after', async () => {
    const { editing, tiles, drag, at } = await tiledParent()
    drag(2, 4)
    editing.deleteAnnotation(at(0).id)
    expect(tiles()).toEqual([[0, 4], [4, 10]])
  })
})

describe('nudging an included_in child', () => {
  it('stops at the parent\'s edge', () => {
    const { store, editing } = setup()
    const root = store.addTier('root')
    const child = store.addTier('child', { parentTierId: root.id, constraint: 'included_in' })
    const parent = store.addAnnotation('p', [timeAnchor(0, 1)], { tierId: root.id })
    const kid = store.addAnnotation('k', [timeAnchor(0.5, 0.99)], { tierId: child.id, parentAnnId: parent.id })
    for (let i = 0; i < 5; i++) editing.handleNudgeEdge(kid.id, 'right', 1)
    expect(span(store.getAnnotation(kid.id)!)).toEqual([0.5, 1])
  })
})

describe('no overlap on a tier', () => {
  it('a drag on a top-level tier takes only the free time', async () => {
    const { store, editing, spans, settle } = setup()
    const root = store.addTier('root')
    await settle()
    editing.handleSelection(0, 10, `ann:${root.id}`)
    editing.handleSelection(8, 12, `ann:${root.id}`)
    editing.handleSelection(3, 6, `ann:${root.id}`)
    expect(spans(root.id)).toEqual([[0, 10], [10, 12]])
  })

  it('a nudged edge stops at the next annotation', async () => {
    const { store, editing, spans, settle } = setup()
    const root = store.addTier('root')
    const a = store.addAnnotation('a', [timeAnchor(0, 1)], { tierId: root.id })
    store.addAnnotation('b', [timeAnchor(1.01, 2)], { tierId: root.id })
    await settle()
    for (let i = 0; i < 3; i++) editing.handleNudgeEdge(a.id, 'right', 1)
    expect(spans(root.id)).toEqual([[0, 1.01], [1.01, 2]])
  })
})

describe('a child stays inside its parent', () => {
  it('a parent cannot be nudged smaller than the children it includes', async () => {
    const { store, editing, settle } = setup()
    const root = store.addTier('root')
    const child = store.addTier('child', { parentTierId: root.id, constraint: 'included_in' })
    const parent = store.addAnnotation('p', [timeAnchor(20, 21)], { tierId: root.id })
    const kid = store.addAnnotation('k', [timeAnchor(20.9, 20.95)], { tierId: child.id, parentAnnId: parent.id })
    await settle()
    for (let i = 0; i < 6; i++) editing.handleNudgeEdge(parent.id, 'right', -1)
    expect(span(store.getAnnotation(parent.id)!)).toEqual([20, 20.95])
    expect(span(store.getAnnotation(kid.id)!)).toEqual([20.9, 20.95])
  })
})

describe('creating a symbolic association', () => {
  it('under an annotation: a drag selects the one its parent has, or makes one', async () => {
    const { session, store, editing, settle } = setup()
    const root = store.addTier('root')
    const sa = store.addTier('gloss', { parentTierId: root.id, constraint: 'symbolic_association' })
    const first = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    const second = store.addAnnotation('q', [timeAnchor(10, 20)], { tierId: root.id })
    await settle()
    const existing = store.getOrderedAnnotations(sa.id, second.id)[0]!
    editing.handleSelection(8, 14, `ann:${sa.id}`)       // overlaps q most
    expect(session.selectedId).toBe(existing.id)
    expect(store.getOrderedAnnotations(sa.id, second.id)).toHaveLength(1)
    store.removeAnnotation(store.getOrderedAnnotations(sa.id, first.id)[0]!.id)
    await settle()
    editing.handleSelection(2, 3, `ann:${sa.id}`)
    const made = store.getOrderedAnnotations(sa.id, first.id)
    expect(made).toHaveLength(1)
    expect(session.selectedId).toBe(made[0]!.id)
  })
})

describe('a drag that cuts an annotation with children', () => {
  it('divides the children at both ends of the drag', async () => {
    const { store, editing, spans, settle } = setup()
    const root = store.addTier('root')
    const mid = store.addTier('mid', { parentTierId: root.id, constraint: 'time_subdivision' })
    const leaf = store.addTier('leaf', { parentTierId: mid.id, constraint: 'included_in' })
    const parent = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    const whole = store.getOrderedAnnotations(mid.id, parent.id)[0]!
    for (const [from, to] of [[0, 1], [3, 5], [6, 9]] as const) {
      store.addAnnotation('', [timeAnchor(from, to)], { tierId: leaf.id, parentAnnId: whole.id })
    }
    await settle()
    editing.handleSelection(2, 7, `ann:${mid.id}`)
    await settle()
    const pieces = store.getOrderedAnnotations(mid.id, parent.id)
    expect(spans(mid.id, parent.id)).toEqual([[0, 2], [2, 7], [7, 10]])
    expect(pieces.map(piece => spans(leaf.id, piece.id))).toEqual([[[0, 1]], [[3, 5], [6, 7]], [[7, 9]]])
  })
})

describe('a time_subdivision tier with no parent', () => {
  async function loose() {
    const ctx = setup()
    const { store } = ctx
    const tier = store.addTier('loose', { constraint: 'time_subdivision' })
    const a = store.addAnnotation('a', [timeAnchor(1, 2)], { tierId: tier.id })
    const b = store.addAnnotation('b', [timeAnchor(50, 51)], { tierId: tier.id })
    await ctx.settle()
    return { ...ctx, tier, a, b }
  }

  it('is an ordinary tier: a drag between two annotations does not fill the gap', async () => {
    const { editing, spans, tier } = await loose()
    editing.handleSelection(10, 11, `ann:${tier.id}`)
    expect(spans(tier.id).sort((x, y) => x![0] - y![0])).toEqual([[1, 2], [10, 11], [50, 51]])
  })

  it('nudging and deleting leave the other annotations where they are', async () => {
    const { store, editing, tier, a, b } = await loose()
    editing.handleNudgeEdge(a.id, 'right', 1)
    expect(span(store.getAnnotation(b.id)!)).toEqual([50, 51])
    editing.deleteAnnotation(a.id)
    expect(store.getOrderedAnnotations(tier.id).map(span)).toEqual([[50, 51]])
  })

  it('is shown as freely placed bars', async () => {
    const { session, a } = await loose()
    expect(session.timelineData.bars.find(bar => bar.nodeId === a.id)!.constraint).toBeUndefined()
  })
})
