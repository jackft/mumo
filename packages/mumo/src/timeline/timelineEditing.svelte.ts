// Timeline editing: what the user does to bars, applied to the document.
//
//  · seeking, selecting a bar, selecting a time range;
//  · committing bars that were moved, resized or created by dragging — one
//    undo step, whether the bar is an utterance, a token or an annotation;
//  · nudging an edge from the keyboard;
//  · the small popover that edits an annotation's value in place.

import type { Node } from 'prosemirror-model'
import type { CommitEntry } from '@mumo/timeline'
import { USER_ORIGIN, isTokenLtId, newId } from '@mumo/core'
import type { TokenRecord, Annotation, ID, TierDef } from '@mumo/core'
import * as Y from 'yjs'
import { SvelteSet } from 'svelte/reactivity'
import { cutAnnotation, followUtteranceTime, formatGapDuration, updateChildAnnotations, timeAnchor } from '../document/docOps.js'
import type { MultiMediaPlayer } from '@mumo/media-player'
import type { createPatternTools } from '../annotation/patternTools.svelte.js'
import type { CollabManager } from '../collab/collab.js'
import type { createVideoTracks } from '../media/videoTracks.svelte.js'
import type { createTierEditing } from './tierEditing.svelte.js'
import type { Session } from '../session.svelte.js'

export interface EditAnnPopoverState {
  open: boolean
  annId: string
  x: number
  y: number
  value: string
  vocabId: string
}

export interface TimelineEditingDeps {
  /** Show this time in the transport's timecode readout. */
  readonly setTimecode: (t: number) => void
  readonly multiPlayer: MultiMediaPlayer
  readonly patternTools: ReturnType<typeof createPatternTools>
  readonly collab: CollabManager
  readonly videoTracks: ReturnType<typeof createVideoTracks>
  /** Re-read utterance times from the transcript. */
  readonly syncTimeKeeperFromDoc: (doc: Node) => void
  readonly recomputeWarnings: (doc?: Node) => void
  /** Rebuild the timeline's lanes and bars now. */
  readonly pushTimelineData: () => void
  readonly tierEditing: ReturnType<typeof createTierEditing>
}

/** The shortest an annotation may be made by an edit, in seconds. */
const MIN_SPAN = 0.001

interface TimedSibling { ann: Annotation; start: number; end: number }

/** Something an annotation can belong to, and where the timeline shows it. */
interface ParentCandidate { kind: 'annotation' | 'token' | 'utterance'; id: ID; start: number; end: number }

/** Where a change of time leaves an annotation and its neighbours. */
interface SettledSpan {
  /** The annotation and the time it has now. */
  self: TimedSibling
  start: number
  end: number
  neighbours: Array<{ sibling: TimedSibling; start: number; end: number }>
}

export function createTimelineEditing(session: Session, app: TimelineEditingDeps) {
  let editAnnPopover = $state<EditAnnPopoverState>({ open: false, annId: '', x: 0, y: 0, value: '', vocabId: '' })
  function handleSeek(t: number) {
    app.setTimecode(t)
    session.timeKeeper.seek(t)
    app.multiPlayer.seek(t)
    session.timeline?.scrollToTime(t)
  }

  function handleBarDblClick(barId: string, clientX: number, clientY: number) {
    const popW = 220, popH = 46
    const x = Math.max(8, Math.min(clientX - popW / 2, window.innerWidth - popW - 8))
    const y = Math.max(8, clientY - popH - 14)

    // Ghost bar for annotation:add suggestion
    if (barId.startsWith('suggestion:')) {
      const sugId = barId.slice('suggestion:'.length)
      const sug = session.store.getSuggestion(sugId)
      if (sug?.change.type !== 'annotation:add') return
      const a = sug.change.annotation
      const tierId = a.features.tierId as string | undefined
      const tier = tierId ? session.store.getTier(tierId) : undefined
      const vocabId = tier ? (session.store.getLinguisticType(tier.linguisticTypeId)?.vocabularyId ?? '') : ''
      editAnnPopover = { open: true, annId: barId, x, y, value: a.type, vocabId }
      return
    }

    const ann = session.store.getAnnotation(barId)
    if (!ann) return
    const tier = session.store.getTier(ann.features.tierId as string)
    if (tier?.isUttTier) return
    const vocabId = tier ? (session.store.getLinguisticType(tier.linguisticTypeId)?.vocabularyId ?? '') : ''
    editAnnPopover = { open: true, annId: barId, x, y, value: ann.type, vocabId }
  }

  function commitEditAnn(value: string) {
    if (!editAnnPopover.annId) return
    const annId = editAnnPopover.annId

    if (annId.startsWith('suggestion:')) {
      // Editing label of an annotation:add ghost bar
      const sugId = annId.slice('suggestion:'.length)
      const sug = session.store.getSuggestion(sugId)
      if (sug?.change.type === 'annotation:add') {
        session.store.updateSuggestionChange(sugId, {
          ...sug.change,
          annotation: { ...sug.change.annotation, type: value },
        })
      }
    } else if (session.suggestMode) {
      session.store.addSuggestion({
        type: 'annotation:update',
        annotationId: annId,
        patch: { type: value },
      }, 'user:local')
    } else {
      session.store.updateAnnotation(annId, { type: value })
    }
    editAnnPopover = { ...editAnnPopover, open: false }
  }

  function closeEditAnn() {
    editAnnPopover = { ...editAnnPopover, open: false }
  }

  function docNodeKind(id: string): 'utterance' | 'token' | null {
    let kind: 'utterance' | 'token' | null = null
    const doc = session.editor?.liveDoc() ?? session.currentDoc
    doc.forEach((block: Node) => {
      if (block.attrs?.id === id) { kind = 'utterance'; return }
      block.forEach((inline: Node) => { if (inline.attrs?.id === id) kind = 'token' })
    })
    return kind
  }

  function handleSelectBar(nodeId: string | null) {
    if (session.slotFillMode && nodeId) {
      const { patternId, slotSchemaId, anchorKind, tierId } = session.slotFillMode
      if (session.store.getAnnotation(nodeId)) {
        const ann = session.store.getAnnotation(nodeId)!
        const itemKind = ann.features.tierId ? 'tier' : 'textlet'
        if (!app.patternTools.slotAccepts(anchorKind, itemKind)) { app.patternTools.rejectSlotFill(`This slot expects a ${anchorKind}`); return }
        if (tierId) {
          if (ann.features.tierId !== tierId) {
            const tierName = session.store.getTier(tierId)?.name ?? tierId
            app.patternTools.rejectSlotFill(`This slot expects an annotation from tier "${tierName}"`)
            return
          }
        }
        app.patternTools.fillSlot(patternId, slotSchemaId, nodeId)
        return
      }
      const kind = docNodeKind(nodeId)
      if (kind === 'utterance') {
        if (!app.patternTools.slotAccepts(anchorKind, 'utterance')) { app.patternTools.rejectSlotFill(`This slot expects a ${anchorKind}`); return }
        app.patternTools.fillSlotWithNewAnnotation(patternId, slotSchemaId, 'utterance', [], { utteranceId: nodeId })
        return
      }
      if (kind === 'token') {
        if (!app.patternTools.slotAccepts(anchorKind, 'token')) { app.patternTools.rejectSlotFill(`This slot expects a ${anchorKind}`); return }
        app.patternTools.fillSlotWithNewAnnotation(patternId, slotSchemaId, 'token', [], { tokenId: nodeId })
        return
      }
    }
    // While a plugin is waiting for the user to point at something, a
    // clicked annotation bar goes to it. A plugin that cannot use the bar
    // (an act needs a TIMED action) re-arms itself, so a miss stays armed.
    if (session.pluginPick && nodeId && session.store.getAnnotation(nodeId)) {
      session.pluginHost.deliverPick({ kind: 'annotations', ids: [nodeId] })
      return
    }
    session.selectedId = nodeId
    session.timeline?.setSelectedId(nodeId)
    app.collab.setLocalState('selectedBarId', nodeId)
    // Focus the corresponding track when a bar in a tracking tier is selected
    if (nodeId) {
      const bar = session.timelineData.bars.find(b => b.nodeId === nodeId)
      if (bar?.laneId.startsWith('ann:')) {
        const barTier = session.tiers.find(t => t.id === bar.laneId.slice(4))
        if (barTier?.trackRef) app.videoTracks._setFocusedTrack(barTier.trackRef)
      }
    }
    if (!nodeId) return
    if (session.store.getAnnotation(nodeId)) return
    session.editor?.focusBlock(nodeId)
  }

  function handleCommitBars(updates: CommitEntry[]) {
    session.isDragging = true
    const pmIds = session.editor?.getBlockIds() ?? new Set<string>()

    const pmUpdates    = updates.filter(u => u.nodeId != null && pmIds.has(u.nodeId) && !u.nodeId.startsWith('track-presence:'))
    const storeUpdates = updates.filter(u => u.nodeId != null && !pmIds.has(u.nodeId) && !u.nodeId.startsWith('track-presence:'))

    // The timeline sends every bar it moved: the dragged one, the neighbour
    // across a shared boundary, and all that follow them. An annotation whose
    // parent is among them is placed by its parent's change, not on its own.
    const moving = new SvelteSet(updates.map(u => u.nodeId))
    const follows = (ann: Annotation) =>
      [ann.features.parentAnnId, ann.features.tokenNodeId].some(parent => parent && moving.has(parent))

    const gapTextUpdates: Array<{ tok: TokenRecord; newText: string }> = []
    const annSuggestUpdates: Array<{ ann: Annotation; start: number; end: number }> = []
    const uttSuggestUpdates: Array<{ nodeId: string; start: number; end: number }> = []

    session.ydoc.transact(() => {
      for (const { nodeId, start, end } of pmUpdates) {
        if (session.suggestMode) {
          uttSuggestUpdates.push({ nodeId, start, end })
          continue
        }
        for (const child of session.yXmlFragment.toArray()) {
          if (child instanceof Y.XmlElement && child.getAttribute('id') === nodeId) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            child.setAttribute('startTimeSeconds', +start.toFixed(3) as any)
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            child.setAttribute('endTimeSeconds',   +end.toFixed(3) as any)
          }
        }
        followUtteranceTime(session.store, nodeId, +start.toFixed(3), +end.toFixed(3))
      }
      for (const { nodeId, start, end, origStart, origEnd } of storeUpdates) {
        const tok = session.tokenStore.getToken(nodeId)
        if (tok) {
          // Token times cannot be suggested, so while changes are being
          // tracked they are not made: the tokens stay with their utterance.
          if (session.suggestMode) continue
          if (tok.kind === 'gap') {
            const newText = formatGapDuration(end - start)
            if (newText !== tok.text) {
              tok.text = newText
              gapTextUpdates.push({ tok, newText })
            }
          }
          session.store.setTokenTime(nodeId, +start.toFixed(3), +end.toFixed(3))
          // A token of a tiled lane moved by its utterance's resize was
          // scaled with it (one of an included-in lane is clipped instead).
          const scaled = pmUpdates.length > 0
            && session.timelineData.bars.find(b => b.nodeId === nodeId)?.constraint !== 'included_in'
          updateChildAnnotations(nodeId, start, end, origStart, origEnd, session.store, scaled)
          continue
        }
        // Ghost bars for annotation:add suggestions
        if (nodeId.startsWith('suggestion:')) {
          const sugId = nodeId.slice('suggestion:'.length)
          const sug = session.store.getSuggestion(sugId)
          if (sug?.change.type === 'annotation:add') {
            const a = sug.change.annotation
            session.store.updateSuggestionChange(sugId, {
              ...sug.change,
              annotation: {
                ...a,
                anchors: a.anchors.map(x => x.type === 'time' ? timeAnchor(+start.toFixed(3), +end.toFixed(3)) : x),
              },
            })
          }
          continue
        }
        // Ghost bars for annotation:update (move) suggestions
        if (nodeId.startsWith('suggestion-move:')) {
          const sugId = nodeId.slice('suggestion-move:'.length)
          const sug = session.store.getSuggestion(sugId)
          if (sug?.change.type === 'annotation:update') {
            const existingAnchors = sug.change.patch.anchors ?? session.store.getAnnotation(sug.change.annotationId)?.anchors ?? []
            session.store.updateSuggestionChange(sugId, {
              ...sug.change,
              patch: {
                ...sug.change.patch,
                anchors: existingAnchors.map(x => x.type === 'time' ? timeAnchor(+start.toFixed(3), +end.toFixed(3)) : x),
              },
            })
          }
          continue
        }
        // Ghost bars for utt:set-time (move) suggestions
        if (nodeId.startsWith('suggestion-utt-move:')) {
          const sugId = nodeId.slice('suggestion-utt-move:'.length)
          const sug = session.store.getSuggestion(sugId)
          if (sug?.change.type === 'utt:set-time') {
            session.store.updateSuggestionChange(sugId, { ...sug.change, startTime: +start.toFixed(3), endTime: +end.toFixed(3) })
          }
          continue
        }
        const ann = session.store.getAnnotation(nodeId)
        if (!ann || follows(ann)) continue
        const prevAnchor = ann.anchors.find(a => a.type === 'time')
        const prevStart  = prevAnchor?.type === 'time' ? prevAnchor.start : origStart
        const prevEnd    = prevAnchor?.type === 'time' ? prevAnchor.end   : origEnd
        if (Math.abs(prevStart - start) < 0.0005 && Math.abs(prevEnd - end) < 0.0005) continue
        if (session.suggestMode) {
          annSuggestUpdates.push({ ann, start, end })
        } else {
          // The timeline keeps a drag within the rules; this holds them
          // whatever it sends.
          const settled = settleSpan(ann, start, end)
          if (settled) applySettled(settled)
        }
      }
    }, USER_ORIGIN)

    // One suggestion per change the user made. What follows from it — the
    // children carried along, the neighbour on the other side of a shared
    // boundary — happens when it is accepted, so is not suggested as well.
    const proposed: Annotation[] = []
    for (const { ann, start, end } of annSuggestUpdates) {
      const { parentAnnId, tokenNodeId, tierId } = ann.features
      if (tilesParent(ann) && proposed.some(other => other.features.tierId === tierId
        && other.features.parentAnnId === parentAnnId && other.features.tokenNodeId === tokenNodeId)) continue
      const settled = settleSpan(ann, start, end)
      if (!settled) continue
      proposeSpan(ann, settled.start, settled.end)
      proposed.push(ann)
    }

    for (const { nodeId, start, end } of uttSuggestUpdates) {
      // Check if there's already a pending utt:set-time suggestion for this utterance
      const existing = session.store.allSuggestions().find(s => s.change.type === 'utt:set-time' && s.change.uttId === nodeId)
      if (existing) {
        session.store.updateSuggestionChange(existing.id, { type: 'utt:set-time', uttId: nodeId, startTime: +start.toFixed(3), endTime: +end.toFixed(3) })
      } else {
        session.store.addSuggestion({ type: 'utt:set-time', uttId: nodeId, startTime: +start.toFixed(3), endTime: +end.toFixed(3) }, 'user:local')
      }
    }

    for (const { tok, newText } of gapTextUpdates) {
      session.editor?.updateGapText(tok, newText)
    }

    if (pmUpdates.length > 0 && !session.suggestMode) {
      session.editor?.reorderByTime(true)
      const doc = session.editor?.liveDoc()
      if (doc) {
        app.syncTimeKeeperFromDoc(doc)
        app.recomputeWarnings(doc)
        session.timelineDoc = doc
      }
    }

    session.isDragging = false
    app.pushTimelineData()
  }

  function handleNudgeEdge(barId: string, side: 'left' | 'right', direction: 1 | -1) {
    const fps = (app.videoTracks.focusedTrack ? session.trackStore.getTrackSet(app.videoTracks.focusedTrack.trackSetId)?.frameRate : null) ?? 30
    const delta = direction / fps

    const ann = session.store.getAnnotation(barId)
    if (!ann) return
    const ta = ann.anchors.find(a => a.type === 'time')
    if (!ta || ta.type !== 'time') return
    // While changes are tracked, a nudge moves the span already proposed.
    const from = (session.suggestMode ? proposedSpan(barId) : null) ?? ta
    const settled = settleSpan(ann,
      side === 'left'  ? +(from.start + delta).toFixed(3) : from.start,
      side === 'right' ? +(from.end   + delta).toFixed(3) : from.end)
    if (!settled || (settled.start === from.start && settled.end === from.end)) return
    // A step that would leave the neighbour with nothing is not taken.
    if (settled.neighbours.some(n => n.end - n.start <= MIN_SPAN + 1e-9)) return

    if (session.suggestMode) proposeSpan(ann, settled.start, settled.end)
    else applySettled(settled)
    app.pushTimelineData()
  }

  /** Where an annotation ends up when asked to take [start, end], and what
   *  its neighbours give up or take for it — the rules every change of an
   *  annotation's time follows, whether dragged, nudged or accepted:
   *   · a child stays inside its parent;
   *   · annotations on a tier never overlap;
   *   · time_subdivision is gapless: an edge is a boundary shared with the
   *     neighbour, and an edge with no neighbour is the parent's and stays;
   *   · a boundary never crosses the included-in children on either side.
   *  Null when the annotation has no time or no span is left for it. */
  function settleSpan(ann: Annotation, start: number, end: number): SettledSpan | null {
    const ta = ann.anchors.find(a => a.type === 'time')
    if (ta?.type !== 'time') return null
    const tierId = ann.features.tierId
    const bounds = parentSpan(ann.features)
    if (bounds) {
      start = Math.max(start, bounds.start)
      end   = Math.min(end, bounds.end)
    }
    const neighbours: SettledSpan['neighbours'] = []
    if (tilesParent(ann) && tierId) {
      const siblings = timeSubdivSiblings(tierId, ann.features.parentAnnId, ann.features.tokenNodeId)
      const index = siblings.findIndex(s => s.ann.id === ann.id)
      const left  = index > 0 ? siblings[index - 1] : undefined
      const right = index !== -1 ? siblings[index + 1] : undefined
      if (left) start = Math.max(start, left.start + MIN_SPAN, childrenHull(left.ann.id)?.end ?? -Infinity)
      else if (bounds) start = ta.start
      if (right) end = Math.min(end, right.end - MIN_SPAN, childrenHull(right.ann.id)?.start ?? Infinity)
      else if (bounds) end = ta.end
      const held = childrenHull(ann.id)
      if (held) {
        start = Math.min(start, held.start)
        end   = Math.max(end, held.end)
      }
      if (end - start < MIN_SPAN) return null
      if (left && left.end !== start) neighbours.push({ sibling: left, start: left.start, end: start })
      if (right && right.start !== end) neighbours.push({ sibling: right, start: end, end: right.end })
    } else if (tierId) {
      const others = timedOnTier(tierId, ann.id)
      const before = others.filter(o => o.end <= ta.start).pop()
      const after  = others.find(o => o.start >= ta.end)
      const length = ta.end - ta.start
      if (start !== ta.start && end !== ta.end && Math.abs((end - start) - length) < MIN_SPAN) {
        // Moved whole: it keeps its length, and goes only as far as there is room.
        const from = Math.max(bounds?.start ?? -Infinity, before?.end ?? -Infinity)
        const to   = Math.min(bounds?.end ?? Infinity, after?.start ?? Infinity)
        if (to - from < length - MIN_SPAN) return null
        start = Math.min(Math.max(start, from), to - length)
        end   = start + length
      }
      if (before) start = Math.max(start, before.end)
      if (after)  end   = Math.min(end, after.start)
      // Moved whole, an annotation carries its children; with one edge moved
      // it is resized, and cannot shrink past the children it includes.
      const held = start === ta.start || end === ta.end ? childrenHull(ann.id) : null
      if (held) {
        start = Math.min(start, held.start)
        end   = Math.max(end, held.end)
      }
      if (end < start || (bounds && end - start < MIN_SPAN)) return null
    }
    return { self: { ann, start: ta.start, end: ta.end }, start, end, neighbours }
  }

  function applySettled(settled: SettledSpan) {
    session.store.transact(() => {
      const { self, start, end } = settled
      if (start !== self.start || end !== self.end) setSpan(self, start, end)
      for (const n of settled.neighbours) setSpan(n.sibling, n.start, n.end)
    })
  }

  /** Give an annotation a new time, as an edit on the timeline would: the
   *  rules of settleSpan apply, and its children come along. */
  function moveAnnotation(id: ID, start: number, end: number): boolean {
    const ann = session.store.getAnnotation(id)
    const settled = ann ? settleSpan(ann, start, end) : null
    if (!settled) return false
    applySettled(settled)
    return true
  }

  /** The pending suggestion to move an annotation, if there is one. */
  function moveSuggestionFor(id: ID) {
    return session.store.allSuggestions().find(s =>
      s.change.type === 'annotation:update' && s.change.annotationId === id
      && !!s.change.patch.anchors?.some(a => a.type === 'time'))
  }

  function proposedSpan(id: ID): { start: number; end: number } | null {
    const change = moveSuggestionFor(id)?.change
    const ta = change?.type === 'annotation:update' ? change.patch.anchors?.find(a => a.type === 'time') : undefined
    return ta?.type === 'time' ? { start: ta.start, end: ta.end } : null
  }

  /** Suggest a new time for an annotation — one suggestion per annotation,
   *  so proposing again changes the one that is pending. */
  function proposeSpan(ann: Annotation, start: number, end: number) {
    const change = {
      type: 'annotation:update' as const,
      annotationId: ann.id,
      patch: { anchors: ann.anchors.map(a => a.type === 'time' ? timeAnchor(+start.toFixed(3), +end.toFixed(3)) : a) },
    }
    const pending = moveSuggestionFor(ann.id)
    if (pending) session.store.updateSuggestionChange(pending.id, change)
    else session.store.addSuggestion(change, 'user:local')
  }

  /** Whether an annotation is one of the pieces tiling a parent: on a
   *  time_subdivision tier, under an annotation or a token. (Such a tier with
   *  no parent has nothing to subdivide, and behaves as an ordinary one.) */
  function tilesParent(ann: Annotation): boolean {
    return session.store.resolveTierConstraint(ann.features.tierId) === 'time_subdivision'
      && !!(ann.features.parentAnnId || ann.features.tokenNodeId)
  }

  /** The timed annotations that share a parent (annotation or token) on a
   *  tier, in time order — the neighbours of a time_subdivision annotation. */
  function timeSubdivSiblings(tierId: ID, parentAnnId: ID | undefined, tokenNodeId: ID | undefined): TimedSibling[] {
    const out: TimedSibling[] = []
    for (const ann of session.store.getOrderedAnnotations(tierId, parentAnnId)) {
      if ((ann.features.tokenNodeId as ID | undefined) !== tokenNodeId) continue
      const ta = ann.anchors.find(a => a.type === 'time')
      if (ta?.type === 'time') out.push({ ann, start: ta.start, end: ta.end })
    }
    return out.sort((a, b) => a.start - b.start)
  }

  /** The span a child annotation must stay inside: its parent annotation's,
   *  or its parent token's as the timeline shows it. Null when it has no
   *  parent, or the parent has no time of its own to give. */
  function parentSpan(features: Annotation['features']): { start: number; end: number } | null {
    const parentAnnId = features.parentAnnId
    if (parentAnnId) {
      const ta = session.store.getAnnotation(parentAnnId)?.anchors.find(a => a.type === 'time')
      return ta?.type === 'time' ? { start: ta.start, end: ta.end } : null
    }
    const tokenNodeId = features.tokenNodeId
    if (tokenNodeId) {
      const bar = session.timelineData.bars.find(b => b.type === 'token' && b.nodeId === tokenNodeId)
      return bar ? { start: bar.start, end: bar.end } : null
    }
    return null
  }

  /** What an annotation on `tier` can belong to, with the span the timeline
   *  shows each at: the annotations or tokens of its parent tier, or — for a
   *  symbolic tier with no parent tier — its participant's utterances. Null
   *  when the tier's annotations belong to nothing. */
  function parentCandidates(tier: TierDef, symbolic: boolean): ParentCandidate[] | null {
    const bars = session.timelineData.bars.filter(b => !b.suggestionKind)
    const as = (kind: ParentCandidate['kind']) => (b: typeof bars[number]): ParentCandidate =>
      ({ kind, id: b.nodeId, start: b.start, end: b.end })
    if (tier.parentTierId) {
      const lane = `ann:${tier.parentTierId}`
      const ofTokens = isTokenLtId(session.store.getTier(tier.parentTierId)?.linguisticTypeId ?? '')
      return ofTokens
        ? bars.filter(b => b.laneId === lane && b.type === 'token').map(as('token'))
        : bars.filter(b => b.laneId === lane && b.type === 'annotation' && session.store.getAnnotation(b.nodeId)).map(as('annotation'))
    }
    if (!symbolic) return null
    const lanes = new SvelteSet(session.timelineData.lanes
      .filter(l => l.type === 'participant' && (!tier.participant || l.participant === tier.participant))
      .map(l => l.id))
    return bars.filter(b => b.type === 'utterance' && lanes.has(b.laneId)).map(as('utterance'))
  }

  /** The annotations of a symbolic tier that belong to `parent`, in list order. */
  function symbolicChildren(tierId: ID, parent: ParentCandidate): Annotation[] {
    if (parent.kind === 'annotation') return session.store.getOrderedAnnotations(tierId, parent.id)
    const key = parent.kind === 'token' ? 'tokenNodeId' : 'blockNodeId'
    return session.store.getOrderedAnnotations(tierId).filter(a => a.features[key] === parent.id)
  }

  /** The annotation before `id` in a top-level list, or null if it is first. */
  function previousInList(tierId: ID, id: ID): ID | null {
    const list = session.store.getOrderedAnnotations(tierId)
    const index = list.findIndex(a => a.id === id)
    return index > 0 ? list[index - 1]!.id : null
  }

  /** The timed annotations of a tier other than `exceptId`, in time order. */
  function timedOnTier(tierId: ID, exceptId?: ID): TimedSibling[] {
    const out: TimedSibling[] = []
    for (const ann of session.store.allAnnotations()) {
      if (ann.features.tierId !== tierId || ann.id === exceptId) continue
      const ta = ann.anchors.find(a => a.type === 'time')
      if (ta?.type === 'time') out.push({ ann, start: ta.start, end: ta.end })
    }
    return out.sort((a, b) => a.start - b.start)
  }

  /** The annotations suggested for a tier and not yet accepted, in time
   *  order. They hold their place: nothing new goes where one would land. */
  function suggestedOnTier(tierId: ID): TimedSibling[] {
    const out: TimedSibling[] = []
    for (const s of session.store.allSuggestions()) {
      if (s.change.type !== 'annotation:add') continue
      const ann = s.change.annotation
      const ta = ann.anchors.find(a => a.type === 'time')
      if (ann.features.tierId === tierId && ta?.type === 'time') out.push({ ann, start: ta.start, end: ta.end })
    }
    return out.sort((a, b) => a.start - b.start)
  }

  /** The part of [start, end] around its middle that no annotation on the
   *  tier occupies; null when the middle itself is taken or too little is
   *  left. Annotations only suggested count as there unless `suggested` is false. */
  function freeSpan(tierId: ID, start: number, end: number, least = 0.02, suggested = true): { start: number; end: number } | null {
    const mid = (start + end) / 2
    for (const taken of [...timedOnTier(tierId), ...(suggested ? suggestedOnTier(tierId) : [])]) {
      if (taken.start < mid && taken.end > mid) return null
      if (taken.end <= mid) start = Math.max(start, taken.end)
      else if (taken.start >= mid) end = Math.min(end, taken.start)
    }
    return end - start < least ? null : { start, end }
  }

  /** The span the included-in children of an annotation cover between them:
   *  what the annotation cannot be made smaller than. */
  function childrenHull(id: ID): { start: number; end: number } | null {
    let hull: { start: number; end: number } | null = null
    for (const child of session.store.childrenOf(id)) {
      if (session.store.resolveTierConstraint(child.features.tierId) !== 'included_in') continue
      const ta = child.anchors.find(a => a.type === 'time')
      if (ta?.type !== 'time') continue
      hull = hull ? { start: Math.min(hull.start, ta.start), end: Math.max(hull.end, ta.end) } : { start: ta.start, end: ta.end }
    }
    return hull
  }

  /** Set an annotation's time and carry its children along. Call inside a transaction. */
  function setSpan(sibling: TimedSibling, start: number, end: number) {
    session.store.updateAnnotation(sibling.ann.id, {
      anchors: sibling.ann.anchors.map(a => a.type === 'time' ? timeAnchor(start, end) : a),
    }, USER_ORIGIN, true)
    updateChildAnnotations(sibling.ann.id, start, end, sibling.start, sibling.end, session.store)
  }

  /** A drag across a time_subdivision tier. The tier is gapless — its
   *  annotations tile their parent — so the drag never adds one on top of
   *  another: it cuts the dragged range out of the annotation under it, or
   *  fills the hole it landed in. */
  function subdivideAt(tierId: ID, features: Record<string, unknown>, start: number, end: number) {
    const siblings = timeSubdivSiblings(tierId, features.parentAnnId as ID | undefined, features.tokenNodeId as ID | undefined)
    const bounds = parentSpan(features)
    const mid = (start + end) / 2
    const index = siblings.findIndex(s => s.start <= mid && s.end > mid)
    const add = (from: number, to: number, after: ID | null) =>
      session.store.addAnnotation('', [timeAnchor(from, to)], features, undefined, after).id

    if (index === -1) {
      // A hole: the new annotation fills it, edge to edge.
      const hole = holeAt(siblings, bounds, start, end)
      if (!hole) return
      const { from, to, left } = hole
      // One already suggested for this hole holds it.
      const sameParent = (other: TimedSibling) => other.ann.features.parentAnnId === features.parentAnnId
        && other.ann.features.tokenNodeId === features.tokenNodeId
      if (suggestedOnTier(tierId).some(other => sameParent(other) && other.start < to && other.end > from)) return
      if (session.suggestMode) {
        session.store.addSuggestion({
          type: 'annotation:add',
          annotation: { id: newId(), type: '', anchors: [timeAnchor(from, to)], features },
        }, 'user:local')
      } else {
        add(from, to, left ? left.ann.id : null)
      }
      return
    }

    // Cutting changes the annotation under the drag as well as adding to it;
    // a suggestion can only carry one of those, so nothing is proposed.
    if (session.suggestMode) return
    const under = siblings[index]!
    // An edge dragged to within a hair of the existing one is that edge.
    const from = start - under.start < MIN_SPAN ? under.start : start
    const to   = under.end - end < MIN_SPAN ? under.end : end
    if (from === under.start && to === under.end) return  // already exactly this
    if (to - from < MIN_SPAN) return
    // The original keeps the part before the cut — or, cut from its very
    // start, the part after. Its children are divided where it is.
    const id = under.ann.id
    session.store.transact(() => {
      if (from > under.start) {
        const rest = cutAnnotation(session.store, id, from, { label: 'empty' })
        if (rest && to < under.end) cutAnnotation(session.store, rest, to, { label: 'empty' })
      } else {
        cutAnnotation(session.store, id, to, { newSide: 'left', label: 'empty' })
      }
    })
  }

  /** The hole in a tiling that [start, end] lands in — from the piece before
   *  to the piece after, or the parent's edge — or null if there is none. */
  function holeAt(siblings: TimedSibling[], bounds: { start: number; end: number } | null, start: number, end: number) {
    const mid = (start + end) / 2
    if (siblings.some(s => s.start <= mid && s.end > mid)) return null
    const left  = siblings.filter(s => s.end <= mid).pop()
    const right = siblings.find(s => s.start >= mid)
    const from = left?.end ?? bounds?.start ?? start
    const to   = right?.start ?? bounds?.end ?? end
    return to - from < MIN_SPAN ? null : { from, to, left }
  }

  /** Where a suggested new annotation goes now that it is accepted: inside
   *  its parent, in the room left on its tier — which may not be what it was
   *  when suggested. Null when there is no longer a place for it. */
  function placeForAdded(annotation: Annotation): { start: number; end: number } | null {
    const ta = annotation.anchors.find(a => a.type === 'time')
    const tierId = annotation.features.tierId
    if (ta?.type !== 'time' || !tierId) return null
    let { start, end } = ta
    const { parentAnnId, tokenNodeId } = annotation.features
    if (parentAnnId && !session.store.getAnnotation(parentAnnId)) return null
    const bounds = parentSpan(annotation.features)
    if (bounds) {
      start = Math.max(start, bounds.start)
      end   = Math.min(end, bounds.end)
      if (end - start < MIN_SPAN) return null
    }
    if (session.store.resolveTierConstraint(tierId) === 'time_subdivision' && (parentAnnId || tokenNodeId)) {
      const hole = holeAt(timeSubdivSiblings(tierId, parentAnnId, tokenNodeId), bounds, start, end)
      return hole ? { start: hole.from, end: hole.to } : null
    }
    // Others still only suggested do not hold room against one being accepted.
    return freeSpan(tierId, start, end, MIN_SPAN, false)
  }

  /** Delete an annotation. On a time_subdivision tier a neighbour takes over
   *  its time, so the tier stays gapless. */
  function deleteAnnotation(id: ID) {
    const ann = session.store.getAnnotation(id)
    if (!ann) return
    if (session.suggestMode) {
      const pending = session.store.allSuggestions().some(s => s.change.type === 'annotation:delete' && s.change.annotationId === id)
      if (!pending) session.store.addSuggestion({ type: 'annotation:delete', annotationId: id }, 'user:local')
      return
    }
    removeKeepingTiling(ann)
  }

  /** Remove an annotation; on a time_subdivision tier a neighbour takes over
   *  its time. */
  function removeKeepingTiling(ann: Annotation) {
    const id = ann.id
    const tierId = ann.features.tierId
    if (!tierId || !tilesParent(ann)) {
      session.store.removeAnnotation(id)
      return
    }
    const siblings = timeSubdivSiblings(tierId, ann.features.parentAnnId, ann.features.tokenNodeId)
    const index = siblings.findIndex(s => s.ann.id === id)
    const gone = siblings[index]
    const left  = index > 0 ? siblings[index - 1] : undefined
    const right = index !== -1 ? siblings[index + 1] : undefined
    session.store.transact(() => {
      session.store.removeAnnotation(id)
      if (!gone) return
      if (left) setSpan(left, left.start, gone.end)
      else if (right) setSpan(right, gone.start, right.end)
    })
  }

  const PARENT_REFS = ['parentAnnId', 'tokenNodeId', 'blockNodeId'] as const

  /** Whether an association is already suggested for the parent `features` names. */
  function pendingAssociation(tierId: ID, features: Annotation['features'], exceptSuggestionId?: ID): boolean {
    return session.store.allSuggestions().some(s =>
      s.id !== exceptSuggestionId && s.change.type === 'annotation:add'
      && s.change.annotation.features.tierId === tierId
      && PARENT_REFS.every(ref => s.change.type === 'annotation:add' && s.change.annotation.features[ref] === features[ref]))
  }

  // An accepted suggestion follows the rules a live edit does. The store
  // would apply it as written — dropping a move that breaks a rule, leaving
  // a hole where a subdivision was deleted — so the change is made here,
  // just before, and the suggestion left saying what was done.
  session.store.on('suggestion:pre-accept', ({ id: suggestionId }) => {
    const change = session.store.getSuggestion(suggestionId)?.change
    if (!change) return
    if (change.type === 'annotation:update') {
      const want = change.patch.anchors?.find(a => a.type === 'time')
      if (!change.patch.anchors || want?.type !== 'time') return
      if (!moveAnnotation(change.annotationId, want.start, want.end)) return
      const now = session.store.getAnnotation(change.annotationId)?.anchors.find(a => a.type === 'time')
      if (now?.type !== 'time') return
      session.store.updateSuggestionChange(suggestionId, {
        ...change,
        patch: { ...change.patch, anchors: change.patch.anchors.map(a => a.type === 'time' ? { ...a, start: now.start, end: now.end } : a) },
      })
    }
    if (change.type === 'annotation:delete') {
      const ann = session.store.getAnnotation(change.annotationId)
      if (ann && tilesParent(ann)) removeKeepingTiling(ann)
    }
    if (change.type === 'annotation:add') {
      // Two people can each suggest an association for one parent; the
      // second to be accepted has nowhere to go.
      const { features } = change.annotation
      const tierId = features.tierId
      if (!tierId) return
      // A timed one takes the place there is for it now; an instant (a
      // marker) takes no room and goes where it was put.
      const ta = change.annotation.anchors.find(a => a.type === 'time')
      if (ta?.type === 'time' && ta.end > ta.start) {
        const place = placeForAdded(change.annotation)
        if (!place) { session.store.rejectSuggestion(suggestionId); return }
        session.store.updateSuggestionChange(suggestionId, {
          ...change,
          annotation: { ...change.annotation, anchors: change.annotation.anchors.map(a => a.type === 'time' ? { ...a, ...place } : a) },
        })
        return
      }
      if (session.store.resolveTierConstraint(tierId) !== 'symbolic_association') return
      const taken = session.store.allAnnotations().some(a => a.features.tierId === tierId
        && PARENT_REFS.some(ref => features[ref]) && PARENT_REFS.every(ref => a.features[ref] === features[ref]))
      if (taken) session.store.rejectSuggestion(suggestionId)
    }
  })

  /** Existing action/event annotations on a tier whose time anchor overlaps
   *  [start, end) — shared by the drag-to-cite commit (handleSelection) and
   *  the live staged-preview while the drag is still in progress
   *  (onSelectionChange below). */
  function actionIdsInTierRange(tierId: ID, start: number, end: number): ID[] {
    return session.annotations
      .filter(a => {
        const ta = a.anchors.find(x => x.type === 'time')
        return ta?.type === 'time' && a.features.tierId === tierId && ta.start < end && ta.end > start
      })
      .map(a => a.id)
  }

  function handleSelection(start: number, end: number, laneId: string | null) {
    if (!laneId) return

    {
      const uttLane = session.timelineData.lanes.find(l => l.id === laneId && l.type === 'participant')
      // An armed evidence/ground fill must never CREATE content — a drag
      // that lands one lane off (the speaker's utterance lane instead of
      // the action tier) is a miss: stay armed, insert nothing.
      if (uttLane && session.pluginPick) return
      if (uttLane) {
        const nextBar = session.timelineData.bars
          .filter(b => b.laneId === laneId && b.type === 'utterance' && b.start > start)
          .sort((a, b) => a.start - b.start)[0]
        const clippedEnd = nextBar ? Math.min(end, nextBar.start) : end
        if (clippedEnd - start < 0.05) return
        const _tierBase = app.tierEditing.laneBase(laneId, uttLane.participant ?? '')
        const _blockTier = session.tiers.find(t =>
          t.isUttTier &&
          t.participant === uttLane.participant &&
          t.name === (_tierBase || (uttLane.participant ?? ''))
        )
        session.editor?.insertBlockAtTime('utterance', {
          participant: uttLane.participant,
          tier: _tierBase,
          ...(_blockTier ? { tierId: _blockTier.id } : {}),
          startTimeSeconds: +start.toFixed(3),
          endTimeSeconds: +clippedEnd.toFixed(3),
        }, start)
        return
      }
    }

    // While a relation-fill or acknowledge fill is armed, a
    // drag-select across a tier lane (Enter to confirm, same idiom the
    // lane already uses for drag-to-create) cites every EXISTING action
    // in that time range at once — "press 7, 4, 2, 3" in one gesture
    // instead of one "+ add" per button. Never falls through to creating a
    // new blank annotation; if the drag found nothing, it just stays armed
    // so the user can try again.
    if (laneId.startsWith('ann:') && session.pluginPick) {
      const ids = actionIdsInTierRange(laneId.slice('ann:'.length), start, end)
      if (ids.length > 0) session.pluginHost.deliverPick({ kind: 'annotations', ids })
      return
    }

    if (laneId.startsWith('ann:')) {
      const tierId  = laneId.slice('ann:'.length)
      const tierDef = session.tiers.find(t => t.id === tierId)
      if (!tierDef) return
      // lt-word lanes are word-token lanes — not annotation tiers; skip drag-create
      if (isTokenLtId(tierDef.linguisticTypeId)) return
      if (end - start < 0.02) return

      const constraint = session.store.resolveTierConstraint(tierDef.id)
      const symbolic = constraint === 'symbolic_association' || constraint === 'symbolic_subdivision'
      const features: Record<string, unknown> = { tierId }

      // A dependent annotation belongs to the parent the drag overlaps most.
      const candidates = parentCandidates(tierDef, symbolic)
      let parent: ParentCandidate | undefined
      if (candidates) {
        const overlap = (c: ParentCandidate) => Math.min(end, c.end) - Math.max(start, c.start)
        parent = candidates.filter(c => overlap(c) > 0).sort((x, y) => overlap(y) - overlap(x))[0]
        if (!parent) return // not over anything it could belong to
        features[parent.kind === 'annotation' ? 'parentAnnId' : parent.kind === 'token' ? 'tokenNodeId' : 'blockNodeId'] = parent.id
      }

      if (symbolic) {
        if (!parent) return
        const siblings = symbolicChildren(tierId, parent)
        // One association per parent: a drag over a parent that has one selects it.
        if (constraint === 'symbolic_association' && siblings.length > 0) {
          handleSelectBar(siblings[0]!.id)
          return
        }
        // A subdivision is in list order: the new part goes after the one shown before the drag.
        let insertAfter: ID | null | undefined
        if (constraint === 'symbolic_subdivision' && siblings.length > 0) {
          const share = (parent.end - parent.start) / siblings.length
          const before = Math.min(siblings.length, Math.max(0, Math.round((start - parent.start) / share)))
          insertAfter = before === 0 ? null : siblings[before - 1]!.id
          // The list is shared by every parent that is not an annotation; keep to this parent's run.
          if (insertAfter === null && parent.kind !== 'annotation') insertAfter = previousInList(tierId, siblings[0]!.id)
        }
        if (session.suggestMode) {
          // One association per parent holds for suggested ones too.
          if (constraint === 'symbolic_association' && pendingAssociation(tierId, features)) return
          session.store.addSuggestion({
            type: 'annotation:add',
            annotation: { id: newId(), type: '', anchors: [], features },
          }, 'user:local')
          return
        }
        const added = session.store.addAnnotation('', [], features, undefined, insertAfter)
        handleSelectBar(added.id)
        return
      }

      // A child stays inside its parent.
      if (parent) {
        start = Math.max(start, parent.start)
        end   = Math.min(end, parent.end)
        if (end - start < 0.02) return
      }
      // With no parent there is nothing to tile: the tier is an ordinary one.
      if (constraint === 'time_subdivision' && parent) {
        subdivideAt(tierId, features, start, end)
        return
      }
      // Annotations on a tier never overlap: the new one takes the free time around the drag.
      const free = freeSpan(tierId, start, end)
      if (!free) return
      const anchors = [timeAnchor(free.start, free.end)]
      if (session.suggestMode) {
        session.store.addSuggestion({
          type: 'annotation:add',
          annotation: { id: newId(), type: '', anchors, features },
        }, 'user:local')
      } else {
        // Children on dependent tiers are created by autoPopulateChildTiers,
        // which runs on annotation:add.
        session.store.addAnnotation('', anchors, features)
      }
    }
  }

  return {
    get editAnnPopover() { return editAnnPopover },
    handleSeek,
    handleBarDblClick,
    commitEditAnn,
    closeEditAnn,
    handleSelectBar,
    handleCommitBars,
    handleNudgeEdge,
    moveAnnotation,
    deleteAnnotation,
    actionIdsInTierRange,
    handleSelection,
  }
}
