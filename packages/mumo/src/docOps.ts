/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import type { ID, TokenRecord, AnnotationStore, Annotation } from '@mumo/core'
import { USER_ORIGIN } from '@mumo/core'
import { Fragment } from 'prosemirror-model'
import type { Node } from 'prosemirror-model'

const round = (n: number) => +n.toFixed(3)

export type TokenTimeGetter = (id: string) => { start: number; end: number } | undefined
export type TokenTimeSetter = (id: string, start: number, end: number) => void

/** A cut closer than this to an annotation's edge is that edge; an annotation
 *  shorter than this is not one. */
const CUT_MARGIN = 0.001

// Pure helpers

export function timeAnchor(start: number, end: number) {
  return { type: 'time' as const, start: +start.toFixed(3), end: +end.toFixed(3) }
}


export function formatGapDuration(seconds: number): string {
  const tenths = Math.round(seconds * 10) / 10
  return `(${tenths.toFixed(1)})`
}

// Token tiling

export type StoredTokenTime = { start: number | null; end: number | null } | undefined

/** Two times closer than this are the same time. */
const SAME_TIME = 0.0005

/**
 * Where each token of a time-subdivided utterance sits. The tokens tile the
 * utterance: n tokens share n+1 boundaries, the outer two being the
 * utterance's own. A boundary is known when a token on either side has a
 * stored time for it (the midpoint when the two disagree); the unknown ones
 * are spaced evenly between their known neighbours, the way ELAN places
 * unaligned time slots. Tokens with no time squeezed between two that touch
 * take an equal share of both neighbours instead of getting no room.
 */
export function tileTokens(stored: StoredTokenTime[], uttStart: number, uttEnd: number): Array<{ start: number; end: number }> {
  const n = stored.length
  if (n === 0) return []
  // A zero-length stored time says nothing about where the token is.
  const usable = stored.map(t => (t && t.start !== null && t.end !== null && t.end - t.start <= SAME_TIME ? undefined : t))
  const untimed = usable.map(t => !t || (t.start === null && t.end === null))

  const known: Array<number | null> = new Array<number | null>(n + 1).fill(null)
  known[0] = uttStart
  known[n] = uttEnd
  let floor = uttStart
  for (let i = 1; i < n; i++) {
    const before = usable[i - 1]?.end ?? null
    const after  = usable[i]?.start ?? null
    const value = before !== null && after !== null ? (before + after) / 2 : before ?? after
    if (value === null) continue
    floor = Math.max(floor, Math.min(uttEnd, value))
    known[i] = floor
  }

  // Untimed tokens between two known boundaries that coincide have no room:
  // let go of those boundaries so the tokens share their neighbours' time.
  for (let pass = 0; pass < n; pass++) {
    let released = false
    let from = 0
    for (let to = 1; to <= n; to++) {
      if (known[to] === null) continue
      const squeezed = known[to]! - known[from]! <= SAME_TIME && untimed.slice(from, to).some(Boolean)
      if (squeezed && (from > 0 || to < n)) {
        if (from > 0) known[from] = null
        if (to < n) known[to] = null
        released = true
        break
      }
      from = to
    }
    if (!released) break
  }

  const boundary: number[] = new Array<number>(n + 1).fill(uttStart)
  let from = 0
  for (let to = 1; to <= n; to++) {
    if (known[to] === null) continue
    const a = known[from]!
    const b = known[to]!
    for (let i = from; i <= to; i++) {
      boundary[i] = i === from ? a : i === to ? b : round(a + (b - a) * (i - from) / (to - from))
    }
    from = to
  }
  return stored.map((_, i) => ({ start: boundary[i]!, end: boundary[i + 1]! }))
}

// New tokens in an included-in lane

/** The least room a new token is given before its neighbours make room, in seconds. */
const TOKEN_ROOM = 0.02

/**
 * Times for the tokens of an included-in lane that have none — words just
 * typed, mostly. Tokens there keep their own times and may leave gaps, but
 * every one has a time and none overlaps another, so a run of new tokens:
 *  · fills the gap it was typed into (between its timed neighbours, or a
 *    neighbour and the utterance's edge), shared equally; or
 *  · where there is no gap to speak of, shares the time of the neighbours
 *    on either side of it equally with them.
 * `stored` is the utterance's tokens in order (no whitespace). Returns the
 * time of each token that changes — new ones and neighbours that made room —
 * and null for the rest.
 */
export function placeNewTokens(
  stored: ReadonlyArray<StoredTokenTime | undefined>,
  uttStart: number | null,
  uttEnd: number | null,
): Array<{ start: number; end: number } | null> {
  const out: Array<{ start: number; end: number } | null> = stored.map(() => null)
  const at = (i: number) => {
    const t = out[i] ?? stored[i]
    return t && t.start != null && t.end != null ? { start: t.start, end: t.end } : null
  }
  let i = 0
  while (i < stored.length) {
    if (at(i)) { i++; continue }
    const from = i
    while (i < stored.length && !at(i)) i++
    const count = i - from
    const left  = from > 0 ? at(from - 1) : null
    const right = i < stored.length ? at(i) : null
    const gapStart = left?.end ?? uttStart
    const gapEnd   = right?.start ?? uttEnd
    let spanStart = gapStart
    let spanEnd = gapEnd
    let first = from
    let slices = count
    if (gapStart === null || gapEnd === null || gapEnd - gapStart < count * TOKEN_ROOM) {
      // No gap: the neighbours share their time with the run.
      if (!left && !right) continue
      spanStart = left?.start ?? gapStart
      spanEnd   = right?.end ?? gapEnd
      if (left) { first = from - 1; slices++ }
      if (right) slices++
    }
    if (spanStart === null || spanEnd === null || spanEnd - spanStart <= 0) continue
    const [lo, hi] = [spanStart, spanEnd]
    const size = (hi - lo) / slices
    const edge = (k: number) => k === 0 ? lo : k === slices ? hi : round(lo + k * size)
    for (let k = 0; k < slices; k++) out[first + k] = { start: edge(k), end: edge(k + 1) }
  }
  return out
}

// Doc ordering & position queries

/** @public Doc position after the last block whose startTimeSeconds ≤ t. */
export function insertPosForTime(doc: Node, t: number): number {
  let pos = 0
  doc.forEach((node, offset) => {
    if ((node.attrs.startTimeSeconds ?? 0) <= t) pos = offset + node.nodeSize
  })
  return pos
}

/** @public Blocks sorted by startTimeSeconds (untimed last). Returns null if already correct. */
export function sortedByTime(doc: Node): Fragment | null {
  const nodes: Node[] = []
  doc.forEach((node: Node) => nodes.push(node))
  const sorted = [...nodes].sort((a, b) => {
    const at: number | null = a.attrs.startTimeSeconds
    const bt: number | null = b.attrs.startTimeSeconds
    if (at === null && bt === null) return 0
    if (at === null) return 1
    if (bt === null) return -1
    return at - bt
  })
  if (sorted.every((node, i) => node === nodes[i])) return null
  return Fragment.fromArray(sorted)
}

// Promoted-block healing

/**
 * Repair timing for a block that already has some tokens timed.
 * Pins first/last token to parent bounds; splits any gap between consecutive timed tokens.
 * Null-time tokens are left alone. Returns true if anything changed.
 */
export function healPromotedBlock(
  tokens: TokenRecord[],
  parentStart: number,
  parentEnd: number,
  getTime: TokenTimeGetter,
  setTime: TokenTimeSetter,
): boolean {
  const timed = tokens.filter(t => {
    if (t.kind !== 'word' && t.kind !== 'gap') return false
    const tt = getTime(t.id)
    if (!tt) return false
    return tt.start !== tt.end  // exclude sentinels (start === end marks an edge anchor, not a real span)
  })
  if (timed.length === 0) return false

  let changed = false

  const first = timed[0]!
  const last  = timed[timed.length - 1]!
  const firstTime = getTime(first.id)!
  const lastTime  = getTime(last.id)!

  if (Math.abs(firstTime.start - parentStart) > 0.0005) {
    setTime(first.id, parentStart, firstTime.end)
    changed = true
  }
  if (Math.abs(lastTime.end - parentEnd) > 0.0005) {
    setTime(last.id, lastTime.start, parentEnd)
    changed = true
  }

  for (let i = 0; i + 1 < timed.length; i++) {
    const leftTime  = getTime(timed[i]!.id)!
    const rightTime = getTime(timed[i + 1]!.id)!
    if (rightTime.start > leftTime.end + 0.0005) {
      const mid = round((leftTime.end + rightTime.start) / 2)
      setTime(timed[i]!.id,     leftTime.start, mid)
      setTime(timed[i + 1]!.id, mid, rightTime.end)
      changed = true
    }
  }

  return changed
}

/**
 * Calls healPromotedBlock for every timed utterance/event block in the doc.
 * Returns true if any tokens were updated.
 */
export function healPromotedBlocks(
  doc: Node,
  getBlockTokens: (id: string) => TokenRecord[],
  getTime: TokenTimeGetter,
  setTime: TokenTimeSetter,
): boolean {
  let changed = false
  doc.forEach((node) => {
    if (node.type.name !== 'utterance') return
    const blockId: string = node.attrs.id
    const parentStart: number | null = node.attrs.startTimeSeconds
    const parentEnd:   number | null = node.attrs.endTimeSeconds
    if (parentStart === null || parentEnd === null) return
    if (healPromotedBlock(getBlockTokens(blockId), parentStart, parentEnd, getTime, setTime)) changed = true
  })
  return changed
}

// Child annotation time propagation

/**
 * Recursively update child annotation times when a parent moves or resizes.
 * Reads directly from the store so incremental live-drag updates accumulate correctly.
 * time_subdivision children translate on move, scale on resize. included_in
 * children are clipped to the parent, and removed if nothing is left inside it.
 * symbolic_association children have no stored anchor — just recurse.
 * `scaled`: the parent was itself scaled by a resize further up (it did not
 * choose its new time); everything under it then scales with it, so nothing
 * it includes is clipped or lost.
 */
export function updateChildAnnotations(
  parentId: string,
  newStart: number,
  newEnd: number,
  origStart: number,
  origEnd: number,
  store: AnnotationStore,
  scaled = false,
): void {
  const origDur = origEnd - origStart
  const newDur  = newEnd  - newStart
  for (const child of store.childrenOf(parentId)) {
    const childTier = store.getTier(child.features.tierId as string)
    if (!childTier) continue

    if (store.resolveTierConstraint(childTier.id) === 'symbolic_association') {
      updateChildAnnotations(child.id, newStart, newEnd, origStart, origEnd, store, scaled)
      continue
    }

    const ta = child.anchors.find(a => a.type === 'time')
    if (!ta) continue

    const constraint = store.resolveTierConstraint(childTier.id)
    const isMoved = Math.abs(newDur - origDur) < 0.001
    let cs: number, ce: number

    if (isMoved) {
      const dt = newStart - origStart
      cs = ta.start + dt
      ce = ta.end + dt
    } else if ((constraint === 'time_subdivision' || (scaled && constraint === 'included_in')) && origDur > 0) {
      const rs = (ta.start - origStart) / origDur
      const re = (ta.end   - origStart) / origDur
      cs = newStart + rs * newDur
      ce = newStart + re * newDur
    } else if (constraint === 'included_in') {
      cs = Math.max(ta.start, newStart)
      ce = Math.min(ta.end,   newEnd)
      if (cs === ta.start && ce === ta.end) continue
      // Nothing of it is left inside the parent: it goes, as in ELAN.
      if (ce - cs < CUT_MARGIN) { store.removeAnnotation(child.id); continue }
    } else {
      continue
    }

    store.updateAnnotation(child.id, {
      anchors: child.anchors.map(a => a.type === 'time' ? timeAnchor(cs, ce) : a),
    }, USER_ORIGIN, true)

    updateChildAnnotations(child.id, cs, ce, ta.start, ta.end, store, scaled || constraint === 'time_subdivision')
  }
}

/**
 * An utterance has an annotation that mirrors it (same id), which tiers under
 * the utterance hang from. The editor keeps the two in step for changes made
 * in the transcript; a time written straight to the shared document — a drag
 * on the timeline, an accepted suggestion — has to bring the mirror and its
 * children along here. Call inside the transaction that writes the time.
 */
export function followUtteranceTime(store: AnnotationStore, uttId: ID, start: number, end: number): void {
  const mirror = store.getAnnotation(uttId)
  const ta = mirror?.anchors.find(a => a.type === 'time')
  if (!mirror || ta?.type !== 'time') return
  if (ta.start === start && ta.end === end) return
  store.updateAnnotation(uttId, {
    anchors: mirror.anchors.map(a => a.type === 'time' ? timeAnchor(start, end) : a),
  }, USER_ORIGIN, true)
  updateChildAnnotations(uttId, start, end, ta.start, ta.end, store)
}

// Cutting an annotation in two


function timeOf(ann: Annotation): { start: number; end: number } | null {
  const ta = ann.anchors.find(a => a.type === 'time')
  return ta?.type === 'time' ? { start: ta.start, end: ta.end } : null
}

/**
 * Cut a timed annotation in two at `t`. One piece is the annotation itself;
 * the other is new, on the side `newSide` says, and its id is returned (null
 * when `t` is not inside the annotation).
 *
 * The annotation's children are divided at the same point, all the way down:
 * each piece keeps the children that lie in it, and a child that straddles
 * the cut is cut too. Children with no time of their own (a symbolic
 * subdivision) go by where they are shown; one that is an association (one
 * per parent) stays with the original.
 */
export function cutAnnotation(
  store: AnnotationStore,
  id: ID,
  t: number,
  opts: { newSide?: 'left' | 'right'; label?: 'copy' | 'empty'; newParentId?: ID } = {},
): ID | null {
  const ann = store.getAnnotation(id)
  const span = ann ? timeOf(ann) : null
  if (!ann || !span) return null
  if (t <= span.start + CUT_MARGIN || t >= span.end - CUT_MARGIN) return null
  // A cut within a hair of where two children meet is a cut there: otherwise
  // a child would be left a sliver outside the piece that holds it.
  if (ann.features.tierId) {
    for (const childTier of store.tierChildrenOf(ann.features.tierId)) {
      for (const child of store.getOrderedAnnotations(childTier.id, id)) {
        const at = timeOf(child)
        if (!at) continue
        for (const edge of [at.start, at.end]) {
          if (edge !== t && Math.abs(edge - t) <= CUT_MARGIN && edge > span.start + CUT_MARGIN && edge < span.end - CUT_MARGIN) t = edge
        }
      }
    }
  }
  const newSide = opts.newSide ?? 'right'
  const kept    = newSide === 'right' ? { start: span.start, end: t } : { start: t, end: span.end }
  const created = newSide === 'right' ? { start: t, end: span.end } : { start: span.start, end: t }
  const tierId = ann.features.tierId

  let newId: ID | null = null
  // One transaction: the children are in place before anything reacts to the new piece.
  store.transact(() => {
    // Children by tier, read from the ordered lists: unlike the store's
    // children index, those are current inside a transaction, so a piece made
    // by an earlier cut in the same one already has the children it was given.
    const childOrder = new Map<ID, Annotation[]>()
    if (tierId) {
      for (const childTier of store.tierChildrenOf(tierId)) {
        const ordered = store.getOrderedAnnotations(childTier.id, id)
        if (ordered.length > 0) childOrder.set(childTier.id, ordered)
      }
    }

    // Where the new piece goes among its siblings: next to the original, or
    // at the end of its new parent's list (which is being filled in time order).
    let insertAfter: ID | null | undefined
    if (opts.newParentId) insertAfter = undefined
    else if (newSide === 'right') insertAfter = id
    else {
      const list = tierId ? store.getOrderedAnnotations(tierId, ann.features.parentAnnId) : []
      const index = list.findIndex(a => a.id === id)
      insertAfter = index > 0 ? list[index - 1]!.id : null
    }

    store.updateAnnotation(id, {
      anchors: ann.anchors.map(a => a.type === 'time' ? timeAnchor(kept.start, kept.end) : a),
    }, USER_ORIGIN, true)
    const piece = store.addAnnotation(
      opts.label === 'empty' ? '' : ann.type,
      [timeAnchor(created.start, created.end)],
      { ...ann.features, ...(opts.newParentId ? { parentAnnId: opts.newParentId } : {}) },
      undefined,
      insertAfter,
      true,  // a piece of what was there: the rules held, and hold
    )
    newId = piece.id
    const adopt = (child: Annotation) =>
      store.updateAnnotation(child.id, { features: { parentAnnId: piece.id } }, USER_ORIGIN, true)

    for (const [childTier, ordered] of childOrder) {
      const timed = ordered.filter(child => timeOf(child)).sort((a, b) => timeOf(a)!.start - timeOf(b)!.start)
      for (const child of timed) {
        const at = timeOf(child)!
        const whollyKept = newSide === 'right' ? at.end <= t + CUT_MARGIN : at.start >= t - CUT_MARGIN
        const whollyNew  = newSide === 'right' ? at.start >= t - CUT_MARGIN : at.end <= t + CUT_MARGIN
        if (whollyKept) continue
        if (whollyNew) adopt(child)
        else cutAnnotation(store, child.id, t, { newSide, label: 'copy', newParentId: piece.id })
      }
      if (store.resolveTierConstraint(childTier) !== 'symbolic_subdivision') continue
      // Shown as equal shares of the parent, in list order.
      const duration = span.end - span.start
      const going = ordered.filter((child, index) => {
        if (timeOf(child)) return false
        const shownAt = span.start + duration * (index + 0.5) / ordered.length
        return newSide === 'right' ? shownAt >= t : shownAt < t
      })
      // The original keeps at least one part (the new piece, left with none,
      // is given one like any new annotation).
      if (going.length === ordered.length) going.splice(newSide === 'right' ? 0 : going.length - 1, 1)
      going.forEach(adopt)
    }
  })
  return newId
}

// Merging two annotations into one

/**
 * Merge `secondId` into `firstId`, its neighbour before it on the same tier
 * under the same parent. The first comes to span both (and any gap between
 * them), their labels are joined, and the second's children become the
 * first's: on a time-subdivision tier they are made to tile the merged span;
 * of two associations (one per parent) the first is kept, with both labels.
 * Returns false when the two cannot be merged.
 */
export function mergeAnnotations(store: AnnotationStore, firstId: ID, secondId: ID): boolean {
  const first = store.getAnnotation(firstId)
  const second = store.getAnnotation(secondId)
  if (!first || !second || first.id === second.id) return false
  const tierId = first.features.tierId
  if (!tierId || second.features.tierId !== tierId) return false
  if (first.features.parentAnnId !== second.features.parentAnnId) return false
  if (first.features.tokenNodeId !== second.features.tokenNodeId) return false
  if (first.features.blockNodeId !== second.features.blockNodeId) return false
  const a = timeOf(first)
  const b = timeOf(second)
  if (!!a !== !!b) return false
  const joined = (x: string, y: string) => (x && y && x !== y ? `${x} ${y}` : x || y)

  store.transact(() => {
    const merged = a && b ? { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) } : null
    store.updateAnnotation(firstId, {
      type: joined(first.type, second.type),
      ...(merged ? { anchors: first.anchors.map(x => x.type === 'time' ? timeAnchor(merged.start, merged.end) : x) } : {}),
    }, USER_ORIGIN, true)

    for (const childTier of store.tierChildrenOf(tierId)) {
      const constraint = store.resolveTierConstraint(childTier.id)
      const mine = store.getOrderedAnnotations(childTier.id, firstId)
      const theirs = store.getOrderedAnnotations(childTier.id, secondId)
      if (constraint === 'symbolic_association' && mine.length > 0) {
        // One per parent: the first's stays, taking the other's label; the
        // second's goes with the second.
        const label = theirs.reduce((text, child) => joined(text, child.type), mine[0]!.type)
        store.updateAnnotation(mine[0]!.id, { type: label }, USER_ORIGIN, true)
        continue
      }
      for (const child of theirs) store.updateAnnotation(child.id, { features: { parentAnnId: firstId } }, USER_ORIGIN, true)
      if (constraint !== 'time_subdivision' || !merged) continue
      // Tile the merged span: the gap between the two, if any, closes.
      const pieces = [...mine, ...theirs].map(child => ({ child, at: timeOf(child) }))
        .filter((piece): piece is { child: Annotation; at: { start: number; end: number } } => piece.at !== null)
        .sort((x, y) => x.at.start - y.at.start)
      tileTokens(pieces.map(piece => piece.at), merged.start, merged.end).forEach((at, i) => {
        const { child, at: was } = pieces[i]!
        if (Math.abs(at.start - was.start) < SAME_TIME && Math.abs(at.end - was.end) < SAME_TIME) return
        store.updateAnnotation(child.id, {
          anchors: child.anchors.map(x => x.type === 'time' ? timeAnchor(at.start, at.end) : x),
        }, USER_ORIGIN, true)
        updateChildAnnotations(child.id, at.start, at.end, was.start, was.end, store)
      })
      store.setAnnotationOrder(childTier.id, firstId, pieces.map(piece => piece.child.id))
    }
    store.removeAnnotation(secondId)
  })
  return true
}
