// Token lanes (promote, demote, typing), cutting annotations that have
// children, and changing what kind of tier a tier is.
import { describe, it, expect } from 'vitest'
import { TokenStore, controllerKey, docFromBlocks, newId, TOKEN_LT_ID, TOKEN_LT_II_ID } from '@mumo/core'
import type { Annotation, ID, TierConstraint } from '@mumo/core'
import type { EditorState } from 'prosemirror-state'
import { createDocumentSync } from '../src/document/documentSync.svelte.js'
import { createTierEditing } from '../src/timeline/tierEditing.svelte.js'
import { createBarMenu } from '../src/timeline/barMenu.svelte.js'
import { createTimelineEditing } from '../src/timeline/timelineEditing.svelte.js'
import type { TimelineEditingDeps } from '../src/timeline/timelineEditing.svelte.js'
import { ask, settleAsk } from '../src/shell/ask.svelte.js'
import { cutAnnotation, mergeAnnotations, placeNewTokens, tileTokens, timeAnchor } from '../src/document/docOps.js'
import { docToTimeline } from '../src/timeline/docToTimeline.js'
import { makeSession, inert } from './helpers/session.js'

const UTT = 'utt'

function setup(text = 'one two three four', start = 0, end = 4) {
  const session = makeSession()
  const { store } = session
  session.mirrorStore(() => {})
  const tokenStore = session.tokenStore
  const load = (words: string) => {
    const doc = docFromBlocks([{ type: 'utterance', participant: 'A', text: words, startTimeSeconds: start, endTimeSeconds: end, id: UTT }])
    session.currentDoc = doc
    session.timelineDoc = doc
    return doc
  }
  let doc = load(text)
  tokenStore.buildFromDoc(doc)
  const push = () => {
    session.timelineData = docToTimeline(session.currentDoc, store.allTiers(), store.allAnnotations(), tokenStore, store.allLinguisticTypes(), new Map(), store)
  }
  const docSync = createDocumentSync(session, { isUndoRedo: () => false, checkGapWarnings() {}, pushTimelineData: push, docFile: inert() })
  const tierEditing = createTierEditing(session, { pushTimelineData: push, checkGapWarnings() {}, autoPopulateChildTiers: docSync.autoPopulateChildTiers })
  const barMenu = createBarMenu(session, { pushTimelineData: push, handleCommitBars() {}, entityTools: inert() })
  push()
  const tokens = () => tokenStore.getUttTokens(UTT).filter(t => t.kind !== 'ws')
  const tokenLane = () => session.timelineData.lanes.find(l => l.type === 'token')!.id
  const tokenBars = () => session.timelineData.bars.filter(b => b.type === 'token')
    .map(b => [b.label, +b.start.toFixed(3), +b.end.toFixed(3)])
  const stored = () => tokens().map(t => { const at = store.getTokenTime(t.id); return at ? [at.start, at.end] : null })
  const onLane = (act: () => void) => { tierEditing.handleLaneContextMenu(tokenLane(), 0, 0); act(); push() }
  /** Replace the transcript's words, as typing does: tokens that are still
   *  there keep their ids, and the sync is told which are new. */
  const retype = (words: string, opts: { shrunk?: boolean } = {}) => {
    const old = tokens()
    doc = load(words)
    const next = new TokenStore()
    next.buildFromDoc(doc)
    const fresh = next.getUttTokens(UTT)
    const newIds = new Set<string>()
    for (const tok of fresh.filter(t => t.kind !== 'ws')) {
      const kept = old.find(o => o.text === tok.text)
      if (kept) { (tok as { id: string }).id = kept.id } else newIds.add(tok.id)
    }
    tokenStore.getUttTokens(UTT).splice(0, Infinity, ...fresh)
    const meta = { newIds, shrunkBlocks: new Set(opts.shrunk ? [UTT] : []), removedIds: new Set<string>() }
    docSync.handleDocChange(doc, { [(controllerKey as unknown as { key: string }).key]: meta } as unknown as EditorState)
    push()
  }
  const span = (id: ID): [number, number] | null => {
    const ta = store.getAnnotation(id)?.anchors.find(a => a.type === 'time')
    return ta?.type === 'time' ? [ta.start, ta.end] : null
  }
  const tiles = (tierId: ID, parentId?: ID) => store.getOrderedAnnotations(tierId, parentId).map(a => [a.type, ...(span(a.id) ?? [])])
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  return { session, store, push, docSync, tierEditing, barMenu, tokens, tokenBars, stored, onLane, retype, span, tiles, settle }
}

describe('tileTokens', () => {
  it('spaces tokens with no times evenly', () => {
    expect(tileTokens([undefined, undefined], 0, 4)).toEqual([{ start: 0, end: 2 }, { start: 2, end: 4 }])
  })
  it('keeps a stored boundary and spaces the unknown ones between known neighbours', () => {
    const at = tileTokens([undefined, { start: 1, end: null }, undefined, undefined], 0, 4)
    expect(at.map(t => t.start)).toEqual([0, 1, 2, 3])
  })
  it('pins the outer edges to the utterance and closes a gap at its midpoint', () => {
    expect(tileTokens([{ start: 0.5, end: 1 }, { start: 2, end: 3 }], 0, 4)).toEqual([{ start: 0, end: 1.5 }, { start: 1.5, end: 4 }])
  })
  it('gives a new token between two that touch a share of both', () => {
    expect(tileTokens([{ start: 0, end: 3 }, undefined, { start: 3, end: 6 }], 0, 6)).toEqual([{ start: 0, end: 2 }, { start: 2, end: 4 }, { start: 4, end: 6 }])
  })
  it('gives a new last token a share of the one before it', () => {
    expect(tileTokens([{ start: 0, end: 2 }, { start: 2, end: 4 }, undefined], 0, 4)).toEqual([{ start: 0, end: 2 }, { start: 2, end: 3 }, { start: 3, end: 4 }])
  })
})

describe('token lanes', () => {
  it('promote times every token, edge to edge', () => {
    const { tierEditing, onLane, stored } = setup()
    onLane(tierEditing.ctxPromoteTokenTimes)
    expect(stored()).toEqual([[0, 1], [1, 2], [2, 3], [3, 4]])
  })

  it('a word typed at the end of a promoted utterance gets a time and nothing overlaps', () => {
    const { tierEditing, onLane, retype, stored, tokenBars } = setup()
    onLane(tierEditing.ctxPromoteTokenTimes)
    retype('one two three four five')
    expect(stored()).toEqual([[0, 1], [1, 2], [2, 3], [3, 3.5], [3.5, 4]])
    expect(tokenBars().map(b => b.slice(1))).toEqual(stored())
  })

  it('deleting a word closes the gap it leaves', () => {
    const { tierEditing, onLane, retype, stored } = setup()
    onLane(tierEditing.ctxPromoteTokenTimes)
    retype('one two four', { shrunk: true })
    expect(stored()).toEqual([[0, 1], [1, 2.5], [2.5, 4]])
  })

  it('re-tiling after typing or deleting carries the timed annotations under each token', () => {
    const { store, tierEditing, onLane, retype, tokens, span, push } = setup('one two')
    onLane(tierEditing.ctxPromoteTokenTimes)   // one [0,2], two [2,4]
    const lane = store.addTier('tokens:utterance:A', { linguisticTypeId: TOKEN_LT_ID, participant: 'A' })
    const phones = store.addTier('phones', { parentTierId: lane.id, constraint: 'time_subdivision' })
    const x = store.addAnnotation('x', [timeAnchor(2, 4)], { tierId: phones.id, tokenNodeId: tokens()[1]!.id })
    push()
    retype('one two three')                     // two [2,3]
    expect(span(x.id)).toEqual([2, 3])
    retype('one two', { shrunk: true })         // two [2,4] again
    expect(span(x.id)).toEqual([2, 4])
  })

  it('typing in a lane that was never promoted stores no times', () => {
    const { retype, stored } = setup()
    retype('one two three four five')
    expect(stored()).toEqual([null, null, null, null, null])
  })

  it('demote removes the times and makes an included-in lane ordinary', () => {
    const { store, tierEditing, onLane, stored, session } = setup('one two')
    onLane(() => tierEditing.ctxSetTokenTierIncludedIn(true))
    onLane(tierEditing.ctxPromoteTokenTimes)
    expect(session.timelineData.bars.filter(b => b.type === 'token').map(b => b.constraint)).toEqual(['included_in', 'included_in'])
    onLane(tierEditing.ctxDemoteTokenTimes)
    expect(stored()).toEqual([null, null])
    expect(store.allTiers().find(t => t.name.startsWith('tokens:'))!.linguisticTypeId).toBe(TOKEN_LT_ID)
    expect(session.timelineData.bars.filter(b => b.type === 'token').map(b => b.constraint)).toEqual(['symbolic_subdivision', 'symbolic_subdivision'])
  })

  /** 'one' [0,3] and 'two' [3,4], with a time-subdivision tier under the lane holding one annotation. */
  function timedLaneWithPhones() {
    const ctx = setup('one two')
    const { store } = ctx
    const [one, two] = ctx.tokens()
    store.setTokenTime(one!.id, 0, 3)
    store.setTokenTime(two!.id, 3, 4)
    const lane = store.addTier('tokens:utterance:A', { linguisticTypeId: TOKEN_LT_ID, participant: 'A' })
    const phones = store.addTier('phones', { parentTierId: lane.id, constraint: 'time_subdivision' })
    const phone = store.addAnnotation('x', [timeAnchor(1.5, 3)], { tierId: phones.id, tokenNodeId: one!.id })
    ctx.push()
    return { ...ctx, phones, phone }
  }

  it('demote asks before making the time-based tiers under the lane symbolic', async () => {
    const { store, tierEditing, onLane, stored, span, push, session, phones, phone, settle } = timedLaneWithPhones()
    onLane(tierEditing.ctxDemoteTokenTimes)
    expect(ask.current?.message).toContain('"phones"')
    expect(stored()).toEqual([[0, 3], [3, 4]])  // nothing yet
    settleAsk(true)
    await settle()
    push()
    expect(stored()).toEqual([null, null])
    expect(store.resolveTierConstraint(phones.id)).toBe('symbolic_subdivision')
    expect(span(phone.id)).toBeNull()
    // It is shown under its token, wherever that now is.
    const bar = session.timelineData.bars.find(b => b.nodeId === phone.id)!
    expect([bar.start, bar.end]).toEqual([0, 2])
  })

  it('demote does nothing when that is declined', async () => {
    const { store, tierEditing, onLane, stored, span, phones, phone, settle } = timedLaneWithPhones()
    onLane(tierEditing.ctxDemoteTokenTimes)
    settleAsk(false)
    await settle()
    expect(stored()).toEqual([[0, 3], [3, 4]])
    expect(store.resolveTierConstraint(phones.id)).toBe('time_subdivision')
    expect(span(phone.id)).toEqual([1.5, 3])
  })

  it('an included-in lane made a time subdivision again closes its gaps', () => {
    const { store, tierEditing, onLane, tokens, stored } = setup('one two')
    onLane(() => tierEditing.ctxSetTokenTierIncludedIn(true))
    const [one, two] = tokens()
    store.setTokenTime(one!.id, 0.5, 1)
    store.setTokenTime(two!.id, 2, 3)
    expect(store.allTiers().some(t => t.linguisticTypeId === TOKEN_LT_II_ID)).toBe(true)
    onLane(() => tierEditing.ctxSetTokenTierIncludedIn(false))
    expect(stored()).toEqual([[0, 1.5], [1.5, 4]])
  })
})

describe('cutting an annotation that has children', () => {
  /** root [0,10] ▸ mid (included_in) [0,10] ▸ leaf (time_subdivision) L[0,4] M[4,6] R[6,10],
   *  plus one symbolic_association note and four symbolic_subdivision parts on mid. */
  async function tree() {
    const ctx = setup()
    const { store } = ctx
    const tier = (name: string, parentTierId?: ID, constraint?: TierConstraint) =>
      store.addTier(name, { ...(parentTierId ? { parentTierId } : {}), ...(constraint ? { constraint } : {}) })
    const root = tier('root')
    const mid = tier('mid', root.id, 'included_in')
    const leaf = tier('leaf', mid.id, 'time_subdivision')
    const note = tier('note', mid.id, 'symbolic_association')
    const parts = tier('parts', mid.id, 'symbolic_subdivision')
    const r = store.addAnnotation('r', [timeAnchor(0, 10)], { tierId: root.id })
    const m = store.addAnnotation('m', [timeAnchor(0, 10)], { tierId: mid.id, parentAnnId: r.id })
    const [auto] = store.getOrderedAnnotations(leaf.id, m.id) as [Annotation]
    store.updateAnnotation(auto.id, { type: 'L', anchors: [timeAnchor(0, 4)] }, undefined, true)
    store.addAnnotation('M', [timeAnchor(4, 6)], { tierId: leaf.id, parentAnnId: m.id })
    store.addAnnotation('R', [timeAnchor(6, 10)], { tierId: leaf.id, parentAnnId: m.id })
    store.updateAnnotation(store.getOrderedAnnotations(note.id, m.id)[0]!.id, { type: 'n' })
    store.updateAnnotation(store.getOrderedAnnotations(parts.id, m.id)[0]!.id, { type: 'p1' })
    for (const label of ['p2', 'p3', 'p4']) store.addAnnotation(label, [], { tierId: parts.id, parentAnnId: m.id })
    await ctx.settle()
    ctx.push()
    return { ...ctx, root, mid, leaf, note, parts, r, m }
  }

  it('each half keeps the children in it; one that straddles the cut is cut too', async () => {
    const { barMenu, tiles, store, mid, leaf, r, m } = await tree()
    barMenu.splitAnnotation(m.id, 5)
    const [left, right] = store.getOrderedAnnotations(mid.id, r.id) as [Annotation, Annotation]
    expect(tiles(mid.id, r.id)).toEqual([['m', 0, 5], ['m', 5, 10]])
    expect(left.id).toBe(m.id)
    expect(tiles(leaf.id, left.id)).toEqual([['L', 0, 4], ['M', 4, 5]])
    expect(tiles(leaf.id, right.id)).toEqual([['M', 5, 6], ['R', 6, 10]])
  })

  it('symbolic parts go by where they are shown; the association stays, and the new half gets its own', async () => {
    const { barMenu, tiles, store, mid, note, parts, r, m } = await tree()
    barMenu.splitAnnotation(m.id, 5)
    const right = store.getOrderedAnnotations(mid.id, r.id)[1]!
    expect(tiles(parts.id, m.id)).toEqual([['p1'], ['p2']])
    expect(tiles(parts.id, right.id)).toEqual([['p3'], ['p4']])
    expect(tiles(note.id, m.id)).toEqual([['n']])
    expect(tiles(note.id, right.id)).toEqual([['']])
  })

  it('a cut on a child boundary cuts no child', async () => {
    const { barMenu, tiles, store, mid, leaf, r, m } = await tree()
    barMenu.splitAnnotation(m.id, 4)
    const right = store.getOrderedAnnotations(mid.id, r.id)[1]!
    expect(tiles(leaf.id, m.id)).toEqual([['L', 0, 4]])
    expect(tiles(leaf.id, right.id)).toEqual([['M', 4, 6], ['R', 6, 10]])
  })

  it('the new piece can be the earlier one', async () => {
    const { tiles, store, mid, leaf, r, m } = await tree()
    const added = cutAnnotation(store, m.id, 5, { newSide: 'left', label: 'empty' })!
    expect(tiles(mid.id, r.id)).toEqual([['', 0, 5], ['m', 5, 10]])
    expect(tiles(leaf.id, added)).toEqual([['L', 0, 4], ['M', 4, 5]])
    expect(tiles(leaf.id, m.id)).toEqual([['M', 5, 6], ['R', 6, 10]])
  })

  it('splitting a symbolic_association child does nothing', async () => {
    const { barMenu, store, note, m } = await tree()
    barMenu.splitAnnotation(store.getOrderedAnnotations(note.id, m.id)[0]!.id, 5)
    expect(store.getOrderedAnnotations(note.id, m.id)).toHaveLength(1)
  })
})

describe('changing what kind of tier a tier is', () => {
  function parentAndParts() {
    const ctx = setup()
    const { store } = ctx
    const root = store.addTier('root')
    const parent = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    const parts = store.addTier('parts', { parentTierId: root.id, constraint: 'symbolic_subdivision' })
    store.updateAnnotation(store.getOrderedAnnotations(parts.id, parent.id)[0]!.id, { type: 'a' })
    store.addAnnotation('b', [], { tierId: parts.id, parentAnnId: parent.id })
    const lt = (constraint: TierConstraint) => store.addLinguisticType(newId(), { constraint }).id
    const shown = () => ctx.session.timelineData.bars.filter(b => b.laneId === `ann:${parts.id}`).sort((x, y) => x.start - y.start).map(b => [b.label, b.start, b.end])
    ctx.push()
    return { ...ctx, root, parent, parts, lt, shown }
  }

  it('symbolic → time-based gives each annotation the time it was shown at', () => {
    const { tierEditing, tiles, shown, parts, parent, lt } = parentAndParts()
    tierEditing.confirmAssignLingType({ tierId: parts.id, linguisticTypeId: lt('time_subdivision') })
    expect(tiles(parts.id, parent.id)).toEqual([['a', 0, 5], ['b', 5, 10]])
    expect(shown()).toEqual([['a', 0, 5], ['b', 5, 10]])
  })

  it('time-based → symbolic drops the times, keeping the order in time', () => {
    const { store, tierEditing, tiles, shown, parts, parent, lt } = parentAndParts()
    tierEditing.confirmAssignLingType({ tierId: parts.id, linguisticTypeId: lt('included_in') })
    const [a, b] = store.getOrderedAnnotations(parts.id, parent.id) as [Annotation, Annotation]
    // 'b' now comes first in time, though second in the list.
    store.updateAnnotation(a.id, { anchors: [timeAnchor(6, 9)] }, undefined, true)
    store.updateAnnotation(b.id, { anchors: [timeAnchor(1, 2)] }, undefined, true)
    tierEditing.confirmAssignLingType({ tierId: parts.id, linguisticTypeId: lt('symbolic_subdivision') })
    expect(tiles(parts.id, parent.id)).toEqual([['b'], ['a']])
    expect(shown()).toEqual([['b', 0, 5], ['a', 5, 10]])
  })

  it('changing the constraint of a linguistic type converts every tier of that type', () => {
    const { store, tierEditing, tiles, parts, parent } = parentAndParts()
    tierEditing.setLinguisticTypeConstraint(store.getTier(parts.id)!.linguisticTypeId, 'time_subdivision')
    expect(tiles(parts.id, parent.id)).toEqual([['a', 0, 5], ['b', 5, 10]])
  })

  it('a top-level tier made symbolic keeps its times: it has no parent to take them from', () => {
    const { store, tierEditing, tiles, root, lt } = parentAndParts()
    tierEditing.confirmAssignLingType({ tierId: root.id, linguisticTypeId: lt('symbolic_association') })
    expect(tiles(root.id)).toEqual([['p', 0, 10]])
    expect(store.getOrderedAnnotations(root.id)).toHaveLength(1)
  })
})

describe('a symbolic subdivision of an utterance', () => {
  it('is shown as equal shares of the utterance', () => {
    const { store, session, push } = setup()
    const tier = store.addTier('phrases', { constraint: 'symbolic_subdivision', participant: 'A' })
    store.addAnnotation('x', [], { tierId: tier.id, blockNodeId: UTT })
    store.addAnnotation('y', [], { tierId: tier.id, blockNodeId: UTT })
    push()
    expect(session.timelineData.bars.filter(b => b.laneId === `ann:${tier.id}`).map(b => [b.label, b.start, b.end]))
      .toEqual([['x', 0, 2], ['y', 2, 4]])
  })
})

describe('no time-based tier under a symbolic one', () => {
  function symbolicParent() {
    const ctx = setup()
    const { store } = ctx
    const root = store.addTier('root')
    const parent = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    const gloss = store.addTier('gloss', { parentTierId: root.id, constraint: 'symbolic_association' })
    const lt = (constraint: TierConstraint) => store.addLinguisticType(newId(), { constraint }).id
    ctx.push()
    return { ...ctx, root, parent, gloss, lt }
  }
  const addUnder = (ctx: ReturnType<typeof symbolicParent>, laneId: string, constraint: TierConstraint) => {
    ctx.tierEditing.addTierDlg = { open: true, participant: '', parentLaneId: laneId }
    ctx.tierEditing.confirmAddTier({ name: 'new', participant: '', linguisticTypeId: '', constraint, inlineGloss: false, isBlockTier: false })
    return ctx.store.allTiers().find(t => t.name === 'new')
  }

  it('adding one under a symbolic tier is refused; a symbolic one is fine', () => {
    const ctx = symbolicParent()
    expect(addUnder(ctx, `ann:${ctx.gloss.id}`, 'time_subdivision')).toBeUndefined()
    expect(addUnder(ctx, `ann:${ctx.gloss.id}`, 'symbolic_subdivision')).toBeDefined()
  })

  it('adding one under a token lane with no times is refused, until the lane is promoted', () => {
    const ctx = symbolicParent()
    const lane = ctx.session.timelineData.lanes.find(l => l.type === 'token')!.id
    expect(addUnder(ctx, lane, 'included_in')).toBeUndefined()
    ctx.onLane(ctx.tierEditing.ctxPromoteTokenTimes)
    expect(addUnder(ctx, lane, 'included_in')).toBeDefined()
  })

  it('a tier under a symbolic one cannot be made time-based', () => {
    const { store, tierEditing, gloss, lt } = symbolicParent()
    const sub = store.addTier('sub', { parentTierId: gloss.id, constraint: 'symbolic_subdivision' })
    tierEditing.confirmAssignLingType({ tierId: sub.id, linguisticTypeId: lt('included_in') })
    expect(ask.current?.message).toContain('"sub"')
    settleAsk(true)
    expect(store.resolveTierConstraint(sub.id)).toBe('symbolic_subdivision')
  })

  it('a tier made symbolic takes the time-based tiers below it along', () => {
    const { store, tierEditing, tiles, root, parent, lt } = symbolicParent()
    const mid = store.addTier('mid', { parentTierId: root.id, constraint: 'included_in' })
    const leaf = store.addTier('leaf', { parentTierId: mid.id, constraint: 'time_subdivision' })
    const m = store.addAnnotation('m', [timeAnchor(2, 8)], { tierId: mid.id, parentAnnId: parent.id })
    store.updateAnnotation(store.getOrderedAnnotations(leaf.id, m.id)[0]!.id, { type: 'l' })
    tierEditing.confirmAssignLingType({ tierId: mid.id, linguisticTypeId: lt('symbolic_association') })
    expect(store.resolveTierConstraint(leaf.id)).toBe('symbolic_subdivision')
    expect(tiles(mid.id, parent.id)).toEqual([['m']])
    expect(tiles(leaf.id, m.id)).toEqual([['l']])
  })
})

describe('a tier made a time subdivision', () => {
  it('is tiled: overlaps and gaps become shared boundaries, outer edges the parent\'s', () => {
    const { store, tierEditing, tiles, push } = setup()
    const root = store.addTier('root')
    const parent = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    const child = store.addTier('child', { parentTierId: root.id, constraint: 'included_in' })
    store.addAnnotation('a', [timeAnchor(1, 4)], { tierId: child.id, parentAnnId: parent.id })
    store.addAnnotation('b', [timeAnchor(6, 9)], { tierId: child.id, parentAnnId: parent.id })
    push()
    tierEditing.confirmAssignLingType({ tierId: child.id, linguisticTypeId: store.addLinguisticType('ts', { constraint: 'time_subdivision' }).id })
    expect(tiles(child.id, parent.id)).toEqual([['a', 0, 5], ['b', 5, 10]])
  })
})

describe('a symbolic association of utterances', () => {
  it('a drag over an utterance makes its association, once', () => {
    const { session, store, push } = setup()
    const editing = createTimelineEditing(session, {
      setTimecode() {}, multiPlayer: inert(), patternTools: inert(), collab: inert(), tierEditing: inert(),
      videoTracks: { focusedTrack: null } as TimelineEditingDeps['videoTracks'],
      syncTimeKeeperFromDoc() {}, recomputeWarnings() {}, pushTimelineData: push,
    })
    const tier = store.addTier('translation')
    store.updateTier(tier.id, { linguisticTypeId: store.addLinguisticType('tr', { constraint: 'symbolic_association' }).id })
    push()
    editing.handleSelection(1, 2, `ann:${tier.id}`)
    push()
    editing.handleSelection(0.5, 3, `ann:${tier.id}`)
    const made = store.getOrderedAnnotations(tier.id)
    expect(made.map(a => a.features.blockNodeId)).toEqual([UTT])
    expect(session.selectedId).toBe(made[0]!.id)
    const bar = session.timelineData.bars.find(b => b.nodeId === made[0]!.id)!
    expect([bar.start, bar.end]).toEqual([0, 4])
  })
})

describe('linking a tier to a participant', () => {
  it('gives each utterance the annotation that overlaps it most; the rest keep their times', () => {
    const { store, tierEditing, tiles, push } = setup()   // one utterance of A, [0,4]
    const tier = store.addTier('translation')
    const small = store.addAnnotation('small', [timeAnchor(0, 1)], { tierId: tier.id })
    const big = store.addAnnotation('big', [timeAnchor(1, 4)], { tierId: tier.id })
    const away = store.addAnnotation('away', [timeAnchor(8, 9)], { tierId: tier.id })
    const below = store.addTier('below', { parentTierId: tier.id, constraint: 'included_in' })
    push()
    tierEditing.linkParticipantDlg = { open: true, tierId: tier.id }
    tierEditing.confirmLinkParticipant('A')
    expect(store.resolveTierConstraint(tier.id)).toBe('symbolic_association')
    expect(store.getAnnotation(big.id)!.features.blockNodeId).toBe(UTT)
    expect(store.getAnnotation(small.id)!.features.blockNodeId).toBeUndefined()
    expect(tiles(tier.id)).toEqual([['small', 0, 1], ['big'], ['away', 8, 9]])
    expect(store.getAnnotation(away.id)!.features.blockNodeId).toBeUndefined()
    expect(store.resolveTierConstraint(below.id)).toBe('symbolic_subdivision')
  })

  it('a top-level time subdivision is not tiled: only its overlaps are settled', () => {
    const { store, tierEditing, tiles, push } = setup()
    const tier = store.addTier('loose')
    store.addAnnotation('a', [timeAnchor(1, 4)], { tierId: tier.id })
    // As an older document may have it: the store no longer lets one be added over another.
    store.addAnnotation('b', [timeAnchor(3, 6)], { tierId: tier.id }, undefined, undefined, true)
    store.addAnnotation('c', [timeAnchor(50, 51)], { tierId: tier.id })
    push()
    tierEditing.confirmAssignLingType({ tierId: tier.id, linguisticTypeId: store.addLinguisticType('ts', { constraint: 'time_subdivision' }).id })
    expect(tiles(tier.id)).toEqual([['a', 1, 3.5], ['b', 3.5, 6], ['c', 50, 51]])
  })
})

describe('a tier made a symbolic association', () => {
  function includedChildren(count: number) {
    const ctx = setup()
    const { store } = ctx
    const root = store.addTier('root')
    const parent = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    const child = store.addTier('child', { parentTierId: root.id, constraint: 'included_in' })
    for (let i = 0; i < count; i++) store.addAnnotation(`c${i}`, [timeAnchor(i * 2, i * 2 + 1)], { tierId: child.id, parentAnnId: parent.id })
    ctx.push()
    const toAssociation = () => ctx.tierEditing.confirmAssignLingType({
      tierId: child.id, linguisticTypeId: store.addLinguisticType('sa', { constraint: 'symbolic_association' }).id,
    })
    return { ...ctx, parent, child, toAssociation }
  }

  it('stays one when every parent has at most one annotation', () => {
    const { store, tiles, parent, child, toAssociation } = includedChildren(1)
    toAssociation()
    expect(store.resolveTierConstraint(child.id)).toBe('symbolic_association')
    expect(tiles(child.id, parent.id)).toEqual([['c0']])
  })

  it('becomes a subdivision, with a message, when a parent has several', () => {
    const { store, tiles, parent, child, toAssociation } = includedChildren(2)
    toAssociation()
    expect(store.resolveTierConstraint(child.id)).toBe('symbolic_subdivision')
    expect(tiles(child.id, parent.id)).toEqual([['c0'], ['c1']])
    expect(ask.current?.message).toContain('"child"')
    settleAsk(true)
  })
})

describe('deleting an utterance', () => {
  it('removes the tier annotations attached to it, and no others', () => {
    const { session, store, docSync } = setup()
    const tier = store.addTier('translation', { constraint: 'symbolic_association', participant: 'A' })
    const gone = store.addAnnotation('here', [], { tierId: tier.id, blockNodeId: UTT })
    const kept = store.addAnnotation('elsewhere', [], { tierId: tier.id, blockNodeId: 'another' })
    const doc = docFromBlocks([{ type: 'utterance', participant: 'A', text: 'left', startTimeSeconds: 5, endTimeSeconds: 6, id: 'another' }])
    const meta = session.tokenStore.buildFromDoc(doc)
    expect([...meta.removedBlocks!]).toEqual([UTT])
    docSync.handleDocChange(doc, { [(controllerKey as unknown as { key: string }).key]: meta } as unknown as EditorState)
    expect(store.getAnnotation(gone.id)).toBeUndefined()
    expect(store.getAnnotation(kept.id)).toBeDefined()
  })
})

describe('an utterance whose time is changed in the transcript', () => {
  const state = (meta = { newIds: new Set<string>(), shrunkBlocks: new Set<string>(), removedIds: new Set<string>() }) =>
    ({ [(controllerKey as unknown as { key: string }).key]: meta }) as unknown as EditorState
  const retimed = (start: number, end: number) =>
    docFromBlocks([{ type: 'utterance', participant: 'A', text: 'one two', startTimeSeconds: start, endTimeSeconds: end, id: UTT }])

  it('takes its timed tokens, and what is under them, along', () => {
    const { session, store, docSync, tierEditing, onLane, tokens, stored, span, push } = setup('one two')
    docSync.handleDocChange(session.currentDoc, state())
    onLane(tierEditing.ctxPromoteTokenTimes)   // one [0,2], two [2,4]
    const lane = store.addTier('tokens:utterance:A', { linguisticTypeId: TOKEN_LT_ID, participant: 'A' })
    const phones = store.addTier('phones', { parentTierId: lane.id, constraint: 'included_in' })
    const x = store.addAnnotation('x', [timeAnchor(2, 3)], { tierId: phones.id, tokenNodeId: tokens()[1]!.id })
    push()
    docSync.handleDocChange(retimed(10, 14), state())   // moved
    expect(stored()).toEqual([[10, 12], [12, 14]])
    expect(span(x.id)).toEqual([12, 13])
    docSync.handleDocChange(retimed(10, 18), state())   // stretched
    expect(stored()).toEqual([[10, 14], [14, 18]])
  })

  it('leaves tokens alone that already fit the new time', () => {
    const { session, store, docSync, tierEditing, onLane, tokens, stored } = setup('one two')
    docSync.handleDocChange(session.currentDoc, state())
    onLane(tierEditing.ctxPromoteTokenTimes)
    // As a drag, or a collaborator's client, does: tokens first, then the utterance.
    store.setTokenTime(tokens()[0]!.id, 10, 12)
    store.setTokenTime(tokens()[1]!.id, 12, 14)
    docSync.handleDocChange(retimed(10, 14), state())
    expect(stored()).toEqual([[10, 12], [12, 14]])
  })
})

describe('merging annotations', () => {
  it('joins two neighbours, their labels and their children, closing the gap between them', () => {
    const { store, tiles } = setup()
    const root = store.addTier('root')
    const parts = store.addTier('parts', { parentTierId: root.id, constraint: 'time_subdivision' })
    const note = store.addTier('note', { parentTierId: root.id, constraint: 'symbolic_association' })
    const a = store.addAnnotation('a', [timeAnchor(0, 4)], { tierId: root.id })
    const b = store.addAnnotation('b', [timeAnchor(6, 10)], { tierId: root.id })
    store.updateAnnotation(store.getOrderedAnnotations(parts.id, a.id)[0]!.id, { type: 'pa' })
    store.updateAnnotation(store.getOrderedAnnotations(parts.id, b.id)[0]!.id, { type: 'pb' })
    store.updateAnnotation(store.getOrderedAnnotations(note.id, a.id)[0]!.id, { type: 'na' })
    store.updateAnnotation(store.getOrderedAnnotations(note.id, b.id)[0]!.id, { type: 'nb' })
    expect(mergeAnnotations(store, a.id, b.id)).toBe(true)
    expect(tiles(root.id)).toEqual([['a b', 0, 10]])
    expect(tiles(parts.id, a.id)).toEqual([['pa', 0, 5], ['pb', 5, 10]])
    expect(tiles(note.id, a.id)).toEqual([['na nb']])
    expect(store.allAnnotations().filter(x => x.features.parentAnnId === b.id)).toEqual([])
  })

  it('offers only neighbours on the same tier under the same parent', () => {
    const { store, barMenu, push, session } = setup()
    const root = store.addTier('root')
    const child = store.addTier('child', { parentTierId: root.id, constraint: 'included_in' })
    const p = store.addAnnotation('p', [timeAnchor(0, 5)], { tierId: root.id })
    const q = store.addAnnotation('q', [timeAnchor(5, 10)], { tierId: root.id })
    const one = store.addAnnotation('1', [timeAnchor(0, 1)], { tierId: child.id, parentAnnId: p.id })
    const two = store.addAnnotation('2', [timeAnchor(3, 4)], { tierId: child.id, parentAnnId: p.id })
    store.addAnnotation('3', [timeAnchor(6, 7)], { tierId: child.id, parentAnnId: q.id })
    push()
    barMenu.openAt(two.id, 3.5, 0, 0)
    expect([barMenu.menu.mergePrevious, barMenu.menu.mergeNext]).toEqual([one.id, null])
    barMenu.mergeWithPrevious()
    expect(session.store.getOrderedAnnotations(child.id, p.id).map(x => x.type)).toEqual(['1 2'])
  })
})

describe('splitting a top-level annotation', () => {
  it('cuts it and divides its children', () => {
    const { store, barMenu, tiles, push } = setup()
    const root = store.addTier('root')
    const child = store.addTier('child', { parentTierId: root.id, constraint: 'time_subdivision' })
    const p = store.addAnnotation('p', [timeAnchor(0, 10)], { tierId: root.id })
    push()
    barMenu.splitAnnotation(p.id, 4)
    const [left, right] = store.getOrderedAnnotations(root.id)
    expect(tiles(root.id)).toEqual([['p', 0, 4], ['p', 4, 10]])
    expect(tiles(child.id, left!.id)).toEqual([['', 0, 4]])
    expect(tiles(child.id, right!.id)).toEqual([['', 4, 10]])
  })
})

describe('rules that keep tier types coherent', () => {
  const state = () => ({ [(controllerKey as unknown as { key: string }).key]: { newIds: new Set<string>(), shrunkBlocks: new Set<string>(), removedIds: new Set<string>() } }) as unknown as EditorState
  const retimed = (start: number, end: number) =>
    docFromBlocks([{ type: 'utterance', participant: 'A', text: 'one two', startTimeSeconds: start, endTimeSeconds: end, id: UTT }])

  it('an included-in token lane is always a timed one', () => {
    const { tierEditing, onLane, stored } = setup('one two')
    expect(stored()).toEqual([null, null])
    onLane(() => tierEditing.ctxSetTokenTierIncludedIn(true))
    expect(stored()).toEqual([[0, 2], [2, 4]])
  })

  it('tokens of an included-in lane, and of a partly timed one, follow their utterance', () => {
    for (const includedIn of [true, false]) {
      const { session, store, docSync, tierEditing, onLane, tokens, stored } = setup('one two')
      docSync.handleDocChange(session.currentDoc, state())
      if (includedIn) {
        onLane(() => tierEditing.ctxSetTokenTierIncludedIn(true))
        store.setTokenTime(tokens()[0]!.id, 0.5, 1.5)
      } else {
        store.setTokenTime(tokens()[1]!.id, 1, 3)
      }
      docSync.handleDocChange(retimed(10, 14), state())
      expect(stored()).toEqual(includedIn ? [[10.5, 11.5], [12, 14]] : [null, [11, 13]])
    }
  })

  it('a cut leaves the original at least one of its symbolic parts', () => {
    const { store, settle } = setup()
    const root = store.addTier('root')
    const parts = store.addTier('parts', { parentTierId: root.id, constraint: 'symbolic_subdivision' })
    const whole = store.addAnnotation('w', [timeAnchor(0, 10)], { tierId: root.id })
    void settle
    const before = store.getOrderedAnnotations(parts.id, whole.id).length
    expect(before).toBeGreaterThan(0)
    cutAnnotation(store, whole.id, 3)
    expect(store.getOrderedAnnotations(parts.id, whole.id).length).toBeGreaterThan(0)
  })

  it('a cut a hair from where two children meet is a cut there', () => {
    const { store, span } = setup()
    const root = store.addTier('root')
    const parts = store.addTier('parts', { parentTierId: root.id, constraint: 'time_subdivision' })
    const whole = store.addAnnotation('w', [timeAnchor(0, 10)], { tierId: root.id })
    for (const ann of store.getOrderedAnnotations(parts.id, whole.id)) store.removeAnnotation(ann.id)
    store.addAnnotation('a', [timeAnchor(0, 2)], { tierId: parts.id, parentAnnId: whole.id })
    const b = store.addAnnotation('b', [timeAnchor(2, 10)], { tierId: parts.id, parentAnnId: whole.id })
    const piece = cutAnnotation(store, whole.id, 2.0008)!
    expect(span(piece)).toEqual([2, 10])
    expect(store.getAnnotation(b.id)!.features.parentAnnId).toBe(piece)
    expect(span(b.id)).toEqual([2, 10])
  })

  it('a tier under another cannot be left with no constraint', async () => {
    const { store, tierEditing, settle } = setup()
    const root = store.addTier('root')
    const child = store.addTier('child', { parentTierId: root.id, constraint: 'included_in' })
    await settle()
    tierEditing.setLinguisticTypeConstraint(store.getTier(child.id)!.linguisticTypeId!, undefined)
    expect(ask.current?.message).toContain('"child"')
    settleAsk(true)
    expect(store.resolveTierConstraint(child.id)).toBe('included_in')
  })

  it('a type shared by a parent and its child can be made time-based again', async () => {
    const { store, tierEditing, settle } = setup()
    const top = store.addTier('top')
    const mid = store.addTier('mid', { parentTierId: top.id, constraint: 'included_in' })
    const type = store.getTier(mid.id)!.linguisticTypeId!
    const low = store.addTier('low', { parentTierId: mid.id, linguisticTypeId: type })
    await settle()
    tierEditing.setLinguisticTypeConstraint(type, 'symbolic_subdivision')
    tierEditing.setLinguisticTypeConstraint(type, 'included_in')
    expect(ask.current).toBeFalsy()
    expect(store.resolveTierConstraint(low.id)).toBe('included_in')
  })
})

describe('new tokens in an included-in lane', () => {
  const at = (start: number, end: number) => ({ start, end })

  it('fill the gap they are typed into', () => {
    expect(placeNewTokens([at(0, 1), undefined, undefined, at(3, 4)], 0, 4)).toEqual([null, at(1, 2), at(2, 3), null])
    expect(placeNewTokens([at(0, 2), undefined], 0, 4)).toEqual([null, at(2, 4)])
    expect(placeNewTokens([undefined, at(2, 4)], 0, 4)).toEqual([at(0, 2), null])
  })

  it('share the time of their neighbours where there is no gap, never overlapping', () => {
    expect(placeNewTokens([at(0, 2), at(2, 4), undefined], 0, 4)).toEqual([null, at(2, 3), at(3, 4)])
    expect(placeNewTokens([undefined, at(0, 2), at(2, 4)], 0, 4)).toEqual([at(0, 1), at(1, 2), null])
    expect(placeNewTokens([at(0, 2), undefined, at(2, 4)], 0, 4)).toEqual([at(0, 1.333), at(1.333, 2.667), at(2.667, 4)])
  })

  it('get the whole utterance when nothing in it is timed, and nothing when it has no time', () => {
    expect(placeNewTokens([undefined, undefined], 0, 4)).toEqual([at(0, 2), at(2, 4)])
    expect(placeNewTokens([undefined, undefined], null, null)).toEqual([null, null])
  })

  it('typed at the end of an utterance, a word and its punctuation each get their own time', () => {
    const { tierEditing, onLane, retype, tokenBars } = setup('one two')
    onLane(() => tierEditing.ctxSetTokenTierIncludedIn(true))
    retype('one two three.')
    const bars = tokenBars() as Array<[string, number, number]>
    expect(bars.map(b => b[0])).toEqual(['one', 'two', 'three', '.'])
    for (let i = 1; i < bars.length; i++) expect(bars[i]![1]).toBeGreaterThanOrEqual(bars[i - 1]![2])
    expect(bars[bars.length - 1]![2]).toBe(4)
  })
})
