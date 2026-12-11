// Track changes on the timeline: what is suggested for an edit, and that an
// accepted suggestion follows the same rules as the edit made directly.
import { describe, it, expect } from 'vitest'
import type { Annotation, ID } from '@mumo/core'
import { createDocumentSync } from '../src/document/documentSync.svelte.js'
import { createTimelineEditing } from '../src/timeline/timelineEditing.svelte.js'
import type { TimelineEditingDeps } from '../src/timeline/timelineEditing.svelte.js'
import { createBarMenu } from '../src/timeline/barMenu.svelte.js'
import { timeAnchor } from '../src/document/docOps.js'
import { docToTimeline } from '../src/timeline/docToTimeline.js'
import { makeSession, inert } from './helpers/session.js'

function setup() {
  const session = makeSession()
  const { store } = session
  session.mirrorStore(() => {})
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
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  const spans = (tierId: ID, parentId?: ID) => store.getOrderedAnnotations(tierId, parentId).map(span)
  const acceptAll = () => { for (const s of store.allSuggestions()) store.acceptSuggestion(s.id) }
  const barMenu = createBarMenu(session, { pushTimelineData: push, handleCommitBars() {}, entityTools: inert() })
  return { session, store, editing, barMenu, settle, spans, acceptAll, push }
}

function span(ann: Annotation): [number, number] | null {
  const ta = ann.anchors.find(a => a.type === 'time')
  return ta?.type === 'time' ? [+ta.start.toFixed(3), +ta.end.toFixed(3)] : null
}

/** A parent [0, 10] whose time_subdivision children are [0, 4] and [4, 10]. */
async function subdivided() {
  const ctx = setup()
  const { store } = ctx
  const root = store.addTier('root')
  const child = store.addTier('child', { parentTierId: root.id, constraint: 'time_subdivision' })
  const parent = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
  for (const ann of store.getOrderedAnnotations(child.id, parent.id)) store.removeAnnotation(ann.id)
  const a = store.addAnnotation('a', [timeAnchor(0, 4)], { tierId: child.id, parentAnnId: parent.id })
  const b = store.addAnnotation('b', [timeAnchor(4, 10)], { tierId: child.id, parentAnnId: parent.id })
  await ctx.settle()
  ctx.push()
  return { ...ctx, root, child, parent, a, b }
}

describe('a suggested change of time on a time_subdivision tier', () => {
  it('moves the shared boundary for both neighbours when accepted', async () => {
    const { session, store, editing, spans, acceptAll, child, parent, a } = await subdivided()
    session.suggestMode = true
    editing.handleNudgeEdge(a.id, 'right', 1)
    expect(spans(child.id, parent.id)).toEqual([[0, 4], [4, 10]])
    expect(store.allSuggestions()).toHaveLength(1)
    acceptAll()
    expect(spans(child.id, parent.id)).toEqual([[0, 4.033], [4.033, 10]])
    expect(store.allSuggestions()).toHaveLength(0)
  })

  it('keeps one suggestion as the edge is nudged again', async () => {
    const { session, store, editing, spans, acceptAll, child, parent, a } = await subdivided()
    session.suggestMode = true
    editing.handleNudgeEdge(a.id, 'right', 1)
    editing.handleNudgeEdge(a.id, 'right', 1)
    expect(store.allSuggestions()).toHaveLength(1)
    acceptAll()
    expect(spans(child.id, parent.id)).toEqual([[0, 4.066], [4.066, 10]])
  })

  it('suggests one change for a dragged boundary, not one per bar', async () => {
    const { session, store, editing, spans, acceptAll, child, parent, a, b } = await subdivided()
    session.suggestMode = true
    editing.handleCommitBars([
      { nodeId: a.id, start: 0, end: 6, origStart: 0, origEnd: 4 },
      { nodeId: b.id, start: 6, end: 10, origStart: 4, origEnd: 10 },
    ])
    expect(store.allSuggestions()).toHaveLength(1)
    acceptAll()
    expect(spans(child.id, parent.id)).toEqual([[0, 6], [6, 10]])
  })

  it('does not let an accepted move leave the parent or open a gap', async () => {
    const { store, spans, acceptAll, child, parent, b } = await subdivided()
    store.addSuggestion({ type: 'annotation:update', annotationId: b.id, patch: { anchors: [timeAnchor(5, 12)] } }, 'user:other')
    acceptAll()
    expect(spans(child.id, parent.id)).toEqual([[0, 5], [5, 10]])
  })

  it('hands the time of a deleted part to its neighbour when accepted', async () => {
    const { session, store, editing, spans, acceptAll, child, parent, b } = await subdivided()
    session.suggestMode = true
    editing.deleteAnnotation(b.id)
    editing.deleteAnnotation(b.id)
    expect(spans(child.id, parent.id)).toEqual([[0, 4], [4, 10]])
    expect(store.allSuggestions()).toHaveLength(1)
    acceptAll()
    expect(spans(child.id, parent.id)).toEqual([[0, 10]])
  })
})

describe('a suggested move of a parent', () => {
  it('suggests the parent only, and carries its children when accepted', async () => {
    const { session, store, editing, spans, acceptAll, child, parent, a, b } = await subdivided()
    session.suggestMode = true
    editing.handleCommitBars([
      { nodeId: parent.id, start: 2, end: 12, origStart: 0, origEnd: 10 },
      { nodeId: a.id, start: 2, end: 6, origStart: 0, origEnd: 4 },
      { nodeId: b.id, start: 6, end: 12, origStart: 4, origEnd: 10 },
    ])
    expect(store.allSuggestions()).toHaveLength(1)
    acceptAll()
    expect(span(store.getAnnotation(parent.id)!)).toEqual([2, 12])
    expect(spans(child.id, parent.id)).toEqual([[2, 6], [6, 12]])
  })

  it('stops an accepted move at the next annotation on the tier', async () => {
    const { store, acceptAll, root, parent } = await subdivided()
    store.addAnnotation('q', [timeAnchor(11, 15)], { tierId: root.id })
    store.addSuggestion({ type: 'annotation:update', annotationId: parent.id, patch: { anchors: [timeAnchor(0, 13)] } }, 'user:other')
    acceptAll()
    expect(span(store.getAnnotation(parent.id)!)).toEqual([0, 11])
  })
})

describe('a suggested symbolic association', () => {
  async function associated() {
    const ctx = setup()
    const { store } = ctx
    const root = store.addTier('root')
    const child = store.addTier('meaning', { parentTierId: root.id, constraint: 'symbolic_association' })
    const parent = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    for (const ann of store.getOrderedAnnotations(child.id, parent.id)) store.removeAnnotation(ann.id)
    await ctx.settle()
    ctx.push()
    return { ...ctx, root, child, parent }
  }

  it('is suggested once per parent and shown where the parent is', async () => {
    const { session, store, editing, push, child } = await associated()
    session.suggestMode = true
    editing.handleSelection(2, 5, `ann:${child.id}`)
    push()
    editing.handleSelection(3, 6, `ann:${child.id}`)
    expect(store.allSuggestions()).toHaveLength(1)
    push()
    const ghost = session.timelineData.bars.find(b => b.suggestionKind === 'add')
    expect(ghost && [ghost.start, ghost.end, ghost.laneId]).toEqual([0, 10, `ann:${child.id}`])
  })

  it('keeps one association when two suggested for a parent are both accepted', async () => {
    const { store, acceptAll, child, parent } = await associated()
    const features = { tierId: child.id, parentAnnId: parent.id }
    store.addSuggestion({ type: 'annotation:add', annotation: { id: 'one', type: 'x', anchors: [], features } }, 'user:a')
    store.addSuggestion({ type: 'annotation:add', annotation: { id: 'two', type: 'y', anchors: [], features } }, 'user:b')
    acceptAll()
    expect(store.getOrderedAnnotations(child.id, parent.id).map(a => a.type)).toEqual(['x'])
    expect(store.allSuggestions()).toHaveLength(0)
  })
})

describe('splitting while changes are tracked', () => {
  it('leaves a timed annotation as it is', async () => {
    const { session, store, barMenu, spans, child, parent, a } = await subdivided()
    session.suggestMode = true
    barMenu.splitAnnotation(a.id, 2)
    expect(spans(child.id, parent.id)).toEqual([[0, 4], [4, 10]])
    expect(store.allSuggestions()).toHaveLength(0)
  })

  it('suggests the new part of a symbolic subdivision', async () => {
    const { session, store, barMenu, acceptAll, settle, root, parent } = await subdivided()
    const parts = store.addTier('parts', { parentTierId: root.id, constraint: 'symbolic_subdivision' })
    const part = store.addAnnotation('x', [], { tierId: parts.id, parentAnnId: parent.id })
    await settle()
    const before = store.getOrderedAnnotations(parts.id, parent.id).length
    session.suggestMode = true
    barMenu.splitAnnotation(part.id, 5)
    expect(store.getOrderedAnnotations(parts.id, parent.id)).toHaveLength(before)
    expect(store.allSuggestions()).toHaveLength(1)
    acceptAll()
    expect(store.getOrderedAnnotations(parts.id, parent.id)).toHaveLength(before + 1)
  })
})

describe('a suggested new annotation', () => {
  it('holds its place against another, suggested or made directly', async () => {
    const { session, store, editing, spans, acceptAll, push, root } = await subdivided()
    session.suggestMode = true
    editing.handleSelection(12, 15, `ann:${root.id}`)
    push()
    editing.handleSelection(13, 16, `ann:${root.id}`)
    expect(store.allSuggestions()).toHaveLength(1)
    session.suggestMode = false
    editing.handleSelection(14, 18, `ann:${root.id}`)
    acceptAll()
    expect(spans(root.id).sort((x, y) => x![0] - y![0])).toEqual([[0, 10], [12, 15], [15, 18]])
  })

  it('takes the room there is when accepted, or is withdrawn when there is none', async () => {
    const { store, spans, root } = await subdivided()
    const add = (id: string, start: number, end: number) =>
      store.addSuggestion({ type: 'annotation:add', annotation: { id, type: id, anchors: [timeAnchor(start, end)], features: { tierId: root.id } } }, 'user:other')
    add('one', 12, 15)
    add('two', 14, 18)      // its middle is free: it takes what is left
    add('three', 12.5, 14)  // its middle is taken: withdrawn
    for (const id of ['one', 'two', 'three']) {
      const s = store.allSuggestions().find(x => x.change.type === 'annotation:add' && x.change.annotation.id === id)!
      store.acceptSuggestion(s.id)
    }
    expect(spans(root.id).sort((x, y) => x![0] - y![0])).toEqual([[0, 10], [12, 15], [15, 18]])
    expect(store.allSuggestions()).toHaveLength(0)
  })

  it('does not tile a parent twice', async () => {
    const { session, store, editing, spans, acceptAll, push, child, parent, a, b } = await subdivided()
    store.removeAnnotation(a.id)
    store.removeAnnotation(b.id)
    push()
    session.suggestMode = true
    editing.handleSelection(1, 3, `ann:${child.id}`)
    push()
    editing.handleSelection(5, 7, `ann:${child.id}`)
    expect(store.allSuggestions()).toHaveLength(1)
    store.addSuggestion({ type: 'annotation:add', annotation: { id: 'late', type: '', anchors: [timeAnchor(0, 10)], features: { tierId: child.id, parentAnnId: parent.id } } }, 'user:other')
    acceptAll()
    expect(spans(child.id, parent.id)).toEqual([[0, 10]])
  })

  it('stays inside a parent that has moved since, or goes with a parent that is gone', async () => {
    const { store, editing, spans, acceptAll, child, parent, root } = await subdivided()
    const kids = store.addTier('kids', { parentTierId: root.id, constraint: 'included_in' })
    store.addSuggestion({ type: 'annotation:add', annotation: { id: 'kid', type: '', anchors: [timeAnchor(8, 12)], features: { tierId: kids.id, parentAnnId: parent.id } } }, 'user:other')
    store.addSuggestion({ type: 'annotation:add', annotation: { id: 'orphan', type: '', anchors: [timeAnchor(1, 2)], features: { tierId: kids.id, parentAnnId: 'nobody' } } }, 'user:other')
    editing.handleCommitBars([{ nodeId: parent.id, start: 0, end: 9, origStart: 0, origEnd: 10 }])
    acceptAll()
    expect(spans(kids.id, parent.id)).toEqual([[8, 9]])
    expect(store.getAnnotation('orphan')).toBeUndefined()
    expect(spans(child.id, parent.id)).toEqual([[0, 3.6], [3.6, 9]])
  })
})

describe('an accepted move that no longer has room', () => {
  it('keeps its length and its children, going as far as it can', async () => {
    const { store, spans, acceptAll, root } = await subdivided()
    const kids = store.addTier('kids', { parentTierId: root.id, constraint: 'included_in' })
    const mover = store.addAnnotation('m', [timeAnchor(20, 30)], { tierId: root.id })
    store.addAnnotation('k', [timeAnchor(21, 22)], { tierId: kids.id, parentAnnId: mover.id })
    store.addSuggestion({ type: 'annotation:update', annotationId: mover.id, patch: { anchors: [timeAnchor(25, 35)] } }, 'user:other')
    store.addAnnotation('wall', [timeAnchor(32, 40)], { tierId: root.id })
    acceptAll()
    expect(span(store.getAnnotation(mover.id)!)).toEqual([22, 32])
    expect(spans(kids.id, mover.id)).toEqual([[23, 24]])
  })
})
