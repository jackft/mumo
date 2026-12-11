// What a committed drag does to the bars that follow the dragged one, and
// that each thing done on the timeline is undone in one step.
import { describe, it, expect } from 'vitest'
import * as Y from 'yjs'
import { USER_ORIGIN, TOKEN_LT_ID, docFromBlocks } from '@mumo/core'
import type { Annotation, ID } from '@mumo/core'
import { createDocumentSync } from '../src/document/documentSync.svelte.js'
import { createTimelineEditing } from '../src/timeline/timelineEditing.svelte.js'
import type { TimelineEditingDeps } from '../src/timeline/timelineEditing.svelte.js'
import { createTierEditing } from '../src/timeline/tierEditing.svelte.js'
import { createBarMenu } from '../src/timeline/barMenu.svelte.js'
import { followUtteranceTime, mergeAnnotations, timeAnchor } from '../src/document/docOps.js'
import { docToTimeline } from '../src/timeline/docToTimeline.js'
import { ask, settleAsk } from '../src/shell/ask.svelte.js'
import { makeSession, inert } from './helpers/session.js'

const UTT = 'utt'

function setup() {
  const session = makeSession()
  const { store } = session
  session.mirrorStore(() => {})
  const doc = docFromBlocks([{ type: 'utterance', participant: 'A', text: 'one two', startTimeSeconds: 0, endTimeSeconds: 4, id: UTT }])
  session.currentDoc = doc
  session.timelineDoc = doc
  session.tokenStore.buildFromDoc(doc)
  const push = () => {
    session.timelineData = docToTimeline(session.currentDoc, store.allTiers(), store.allAnnotations(), session.tokenStore, store.allLinguisticTypes(), new Map(), store)
  }
  store.on('annotations:changed', push)
  store.on('tiers:changed', push)
  // Undo as the app sets it up.
  const undo = new Y.UndoManager([session.yXmlFragment, ...store.getYTypes()], { trackedOrigins: new Set<unknown>([USER_ORIGIN]) })
  const isUndoRedo = () => undo.undoing || undo.redoing
  const docSync = createDocumentSync(session, { isUndoRedo, checkGapWarnings() {}, pushTimelineData: push, docFile: inert() })
  const editing = createTimelineEditing(session, {
    setTimecode() {}, multiPlayer: inert(), patternTools: inert(), collab: inert(), tierEditing: inert(),
    videoTracks: { focusedTrack: null } as TimelineEditingDeps['videoTracks'],
    syncTimeKeeperFromDoc() {}, recomputeWarnings() {}, pushTimelineData: push,
  })
  const tierEditing = createTierEditing(session, { pushTimelineData: push, checkGapWarnings() {}, autoPopulateChildTiers: docSync.autoPopulateChildTiers })
  const barMenu = createBarMenu(session, { pushTimelineData: push, handleCommitBars: editing.handleCommitBars, entityTools: inert() })
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  const spans = (tierId: ID, parentId?: ID) => store.getOrderedAnnotations(tierId, parentId).map(span)
  /** Everything the timeline shows, as stored. */
  const snapshot = () => JSON.stringify({
    annotations: store.allAnnotations().sort((x, y) => x.id.localeCompare(y.id)),
    order: store.allTiers().map(t => [t.id, store.resolveTierConstraint(t.id), t.linguisticTypeId, store.getOrderedAnnotations(t.id).map(a => a.id)]),
    tokens: session.tokenStore.getUttTokens(UTT).map(t => store.getTokenTime(t.id) ?? null),
    suggestions: store.allSuggestions().length,
  })
  /** Do something, and check that one undo takes all of it back. */
  const undoes = async (act: () => void | Promise<void>) => {
    await settle()
    push()
    undo.stopCapturing()
    const before = snapshot()
    await act()
    await settle()
    expect(snapshot()).not.toEqual(before)
    undo.undo()
    await settle()
    expect(JSON.parse(snapshot())).toEqual(JSON.parse(before))
  }
  return { session, store, editing, tierEditing, barMenu, settle, spans, push, undoes }
}

function span(ann: Annotation): [number, number] | null {
  const ta = ann.anchors.find(a => a.type === 'time')
  return ta?.type === 'time' ? [+ta.start.toFixed(3), +ta.end.toFixed(3)] : null
}

/** p [0, 10] on root; a [0, 4] and b [4, 10] tile it; g [8, 9] is included in b. */
async function nested() {
  const ctx = setup()
  const { store } = ctx
  const root = store.addTier('root')
  const child = store.addTier('child', { parentTierId: root.id, constraint: 'time_subdivision' })
  const inner = store.addTier('inner', { parentTierId: child.id, constraint: 'included_in' })
  const p = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
  for (const ann of store.getOrderedAnnotations(child.id, p.id)) store.removeAnnotation(ann.id)
  const a = store.addAnnotation('a', [timeAnchor(0, 4)], { tierId: child.id, parentAnnId: p.id })
  const b = store.addAnnotation('b', [timeAnchor(4, 10)], { tierId: child.id, parentAnnId: p.id })
  const g = store.addAnnotation('g', [timeAnchor(8, 9)], { tierId: inner.id, parentAnnId: b.id })
  await ctx.settle()
  ctx.push()
  return { ...ctx, root, child, inner, p, a, b, g }
}

describe('committing a drag', () => {
  it('scales what a resized parent holds, all the way down, losing nothing', async () => {
    const { store, editing, spans, child, inner, p, a, b, g } = await nested()
    // As the timeline sends it: every bar that moved, with where it drew them.
    editing.handleCommitBars([
      { nodeId: p.id, start: 0, end: 5, origStart: 0, origEnd: 10 },
      { nodeId: a.id, start: 0, end: 2, origStart: 0, origEnd: 4 },
      { nodeId: b.id, start: 2, end: 5, origStart: 4, origEnd: 10 },
      { nodeId: g.id, start: 4, end: 4.5, origStart: 8, origEnd: 9 },
    ])
    expect(spans(child.id, p.id)).toEqual([[0, 2], [2, 5]])
    expect(spans(inner.id, b.id)).toEqual([[4, 4.5]])
    expect(store.getAnnotation(g.id)).toBeDefined()
  })

  it('places followers by their parent, whatever the timeline drew for them', async () => {
    const { editing, spans, child, p, a, b } = await nested()
    editing.handleCommitBars([
      { nodeId: p.id, start: 2, end: 12, origStart: 0, origEnd: 10 },
      { nodeId: a.id, start: 0, end: 99, origStart: 0, origEnd: 4 },
      { nodeId: b.id, start: 99, end: 100, origStart: 4, origEnd: 10 },
    ])
    expect(spans(child.id, p.id)).toEqual([[2, 6], [6, 12]])
  })

  it('clips what the dragged boundary itself passes only on the tier that allows it', async () => {
    const { editing, spans, child, inner, p, a, b } = await nested()
    // The boundary between a and b, dragged right as far as b's child allows.
    editing.handleCommitBars([
      { nodeId: a.id, start: 0, end: 8, origStart: 0, origEnd: 4 },
      { nodeId: b.id, start: 8, end: 10, origStart: 4, origEnd: 10 },
    ])
    expect(spans(child.id, p.id)).toEqual([[0, 8], [8, 10]])
    expect(spans(inner.id, b.id)).toEqual([[8, 9]])
  })

  it('brings the annotation that mirrors an utterance, and its children, along', () => {
    const { store, spans } = setup()
    const utterances = store.addTier('A', { isUttTier: true, participant: 'A' })
    const notes = store.addTier('notes', { parentTierId: utterances.id, constraint: 'included_in' })
    store.addAnnotation('', [timeAnchor(0, 4)], { tierId: utterances.id }, UTT)
    store.addAnnotation('n', [timeAnchor(1, 2)], { tierId: notes.id, parentAnnId: UTT })
    store.transact(() => followUtteranceTime(store, UTT, 3, 7))
    expect(span(store.getAnnotation(UTT)!)).toEqual([3, 7])
    expect(spans(notes.id, UTT)).toEqual([[4, 5]])
  })
})

describe('one undo takes back', () => {
  it('a dragged boundary', async () => {
    const { editing, undoes, a, b } = await nested()
    await undoes(() => editing.handleCommitBars([
      { nodeId: a.id, start: 0, end: 6, origStart: 0, origEnd: 4 },
      { nodeId: b.id, start: 6, end: 10, origStart: 4, origEnd: 10 },
    ]))
  })

  it('a resized parent', async () => {
    const { editing, undoes, p } = await nested()
    await undoes(() => editing.handleCommitBars([{ nodeId: p.id, start: 0, end: 5, origStart: 0, origEnd: 10 }]))
  })

  it('a nudged edge', async () => {
    const { editing, undoes, a } = await nested()
    await undoes(() => editing.handleNudgeEdge(a.id, 'right', 1))
  })

  it('a new parent and the children made for it', async () => {
    const { editing, undoes, root } = await nested()
    await undoes(() => editing.handleSelection(12, 15, `ann:${root.id}`))
  })

  it('a drag that cuts a subdivision', async () => {
    const { editing, undoes, child } = await nested()
    await undoes(() => editing.handleSelection(1, 2, `ann:${child.id}`))
  })

  it('a deleted subdivision', async () => {
    const { editing, undoes, a } = await nested()
    await undoes(() => editing.deleteAnnotation(a.id))
  })

  it('a deleted parent, with all under it', async () => {
    const { editing, undoes, p } = await nested()
    await undoes(() => editing.deleteAnnotation(p.id))
  })

  it('a split that divides the children', async () => {
    const { barMenu, undoes, p } = await nested()
    await undoes(() => barMenu.splitAnnotation(p.id, 8.5))
  })

  it('a merge', async () => {
    const { store, undoes, a, b } = await nested()
    await undoes(() => { mergeAnnotations(store, a.id, b.id) })
  })

  it('an accepted suggestion and what followed from it', async () => {
    const { store, undoes, a } = await nested()
    store.addSuggestion({ type: 'annotation:update', annotationId: a.id, patch: { anchors: [timeAnchor(0, 6)] } }, 'user:other')
    await undoes(() => { for (const s of store.allSuggestions()) store.acceptSuggestion(s.id) })
  })

  it('a change of what kind of tier a tier is', async () => {
    const { store, tierEditing, undoes, inner } = await nested()
    const type = store.getTier(inner.id)!.linguisticTypeId!
    await undoes(() => tierEditing.setLinguisticTypeConstraint(type, 'symbolic_subdivision'))
  })

  it('a change of a parent tier that makes the tiers under it symbolic', async () => {
    const { store, tierEditing, undoes, child } = await nested()
    const type = store.getTier(child.id)!.linguisticTypeId!
    await undoes(() => tierEditing.setLinguisticTypeConstraint(type, 'symbolic_subdivision'))
  })

  it('promoting a token lane, and demoting it with the tiers under it', async () => {
    const { session, store, tierEditing, undoes, push } = setup()
    const lane = store.addTier('tokens:utterance:A', { linguisticTypeId: TOKEN_LT_ID, participant: 'A' })
    const phones = store.addTier('phones', { parentTierId: lane.id, constraint: 'time_subdivision' })
    push()
    const onLane = (act: () => void) => {
      push()
      tierEditing.handleLaneContextMenu(session.timelineData.lanes.find(l => l.type === 'token')!.id, 0, 0)
      act()
    }
    await undoes(() => onLane(tierEditing.ctxPromoteTokenTimes))
    onLane(tierEditing.ctxPromoteTokenTimes)
    const [one] = session.tokenStore.getUttTokens(UTT)
    for (const ann of store.getOrderedAnnotations(phones.id)) store.removeAnnotation(ann.id)
    store.addAnnotation('x', [timeAnchor(0.5, 1)], { tierId: phones.id, tokenNodeId: one!.id })
    await undoes(async () => {
      onLane(tierEditing.ctxDemoteTokenTimes)
      if (ask.current) settleAsk(true)
    })
  })
})
