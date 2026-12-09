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
import type { TokenRecord, Annotation, ID, TierDef, TierConstraint } from '@mumo/core'
import * as Y from 'yjs'
import { formatGapDuration, updateChildAnnotations, timeAnchor } from './docOps.js'
import type { MultiMediaPlayer } from '@mumo/media-player'
import type { createPatternTools } from './patternTools.svelte.js'
import type { PluginHost } from '@mumo/plugin-host'
import type { CollabManager } from './collab.js'
import type { createVideoTracks } from './videoTracks.svelte.js'
import type { createTierEditing } from './tierEditing.svelte.js'
import type { Session } from './session.svelte.js'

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
  /** The vocabulary an annotation on this tier must be chosen from, if any. */
  readonly resolveTierVocabulary: (tier: TierDef) => string | undefined
  readonly patternTools: ReturnType<typeof createPatternTools>
  readonly pluginHost: PluginHost
  readonly collab: CollabManager
  readonly videoTracks: ReturnType<typeof createVideoTracks>
  /** Re-read utterance times from the transcript. */
  readonly syncTimeKeeperFromDoc: (doc: Node) => void
  readonly recomputeWarnings: (doc?: Node) => void
  /** Rebuild the timeline's lanes and bars now. */
  readonly pushTimelineData: () => void
  readonly tierEditing: ReturnType<typeof createTierEditing>
  readonly resolveTierConstraint: (tier: TierDef) => TierConstraint | undefined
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
      const vocabId = tier ? (app.resolveTierVocabulary(tier) ?? '') : ''
      editAnnPopover = { open: true, annId: barId, x, y, value: a.type, vocabId }
      return
    }

    const ann = session.store.getAnnotation(barId)
    if (!ann) return
    const tier = session.store.getTier(ann.features.tierId as string)
    if (tier?.isUttTier) return
    const vocabId = tier ? (app.resolveTierVocabulary(tier) ?? '') : ''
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
      app.pluginHost.deliverPick({ kind: 'annotations', ids: [nodeId] })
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
      }
      for (const { nodeId, start, end, origStart, origEnd } of storeUpdates) {
        const tok = session.tokenStore.getToken(nodeId)
        if (tok) {
          if (tok.kind === 'gap') {
            const newText = formatGapDuration(end - start)
            if (newText !== tok.text) {
              tok.text = newText
              gapTextUpdates.push({ tok, newText })
            }
          }
          session.store.setTokenTime(nodeId, +start.toFixed(3), +end.toFixed(3))
          updateChildAnnotations(nodeId, start, end, origStart, origEnd, session.store)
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
        if (!ann) continue
        const prevAnchor = ann.anchors.find(a => a.type === 'time')
        const prevStart  = prevAnchor?.type === 'time' ? prevAnchor.start : origStart
        const prevEnd    = prevAnchor?.type === 'time' ? prevAnchor.end   : origEnd
        if (Math.abs(prevStart - start) < 0.0005 && Math.abs(prevEnd - end) < 0.0005) continue
        if (session.suggestMode) {
          annSuggestUpdates.push({ ann, start, end })
        } else {
          session.store.updateAnnotation(nodeId, {
            anchors: ann.anchors.map(a => a.type === 'time' ? timeAnchor(start, end) : a),
          }, USER_ORIGIN, true)
          updateChildAnnotations(nodeId, start, end, prevStart, prevEnd, session.store)
        }
      }
    }, USER_ORIGIN)

    for (const { ann, start, end } of annSuggestUpdates) {
      session.store.addSuggestion({
        type: 'annotation:update',
        annotationId: ann.id,
        patch: { anchors: ann.anchors.map(a => a.type === 'time' ? timeAnchor(+start.toFixed(3), +end.toFixed(3)) : a) },
      }, 'user:local')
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
    const newStart = side === 'left'  ? +(ta.start + delta).toFixed(3) : ta.start
    const newEnd   = side === 'right' ? +(ta.end   + delta).toFixed(3) : ta.end
    if (newStart >= newEnd) return
    const tierId     = ann.features.tierId     as string | undefined
    const parentAnnId = ann.features.parentAnnId as string | undefined
    const constraint = session.store.resolveTierConstraint(tierId)
    if (session.suggestMode) {
      session.store.addSuggestion({
        type: 'annotation:update',
        annotationId: barId,
        patch: { anchors: ann.anchors.map(a => a.type === 'time' ? timeAnchor(newStart, newEnd) : a) },
      }, 'user:local')
      app.pushTimelineData()
      return
    }
    session.store.transact(() => {
      session.store.updateAnnotation(barId, {
        anchors: ann.anchors.map(a => a.type === 'time' ? timeAnchor(newStart, newEnd) : a),
      }, USER_ORIGIN, true)
      updateChildAnnotations(barId, newStart, newEnd, ta.start, ta.end, session.store)
      if (constraint === 'time_subdivision' && tierId) {
        const tokenNodeId = ann.features.tokenNodeId as string | undefined
        let siblings = session.store.getOrderedAnnotations(tierId, parentAnnId)
        if (tokenNodeId) {
          siblings = siblings.filter(s => (s.features.tokenNodeId as string | undefined) === tokenNodeId)
        }
        const myIdx = siblings.findIndex(a => a.id === barId)
        const sibAnn = side === 'right'
          ? (myIdx !== -1 && myIdx < siblings.length - 1 ? siblings[myIdx + 1] : undefined)
          : (myIdx > 0 ? siblings[myIdx - 1] : undefined)
        if (sibAnn) {
          const sibTa = sibAnn.anchors.find(a => a.type === 'time')
          if (sibTa && sibTa.type === 'time') {
            const sibNewStart = side === 'right' ? newEnd       : sibTa.start
            const sibNewEnd   = side === 'left'  ? newStart     : sibTa.end
            session.store.updateAnnotation(sibAnn.id, {
              anchors: sibAnn.anchors.map(a => a.type === 'time' ? timeAnchor(sibNewStart, sibNewEnd) : a),
            }, USER_ORIGIN, true)
            updateChildAnnotations(sibAnn.id, sibNewStart, sibNewEnd, sibTa.start, sibTa.end, session.store)
          }
        }
      }
    })
    app.pushTimelineData()
  }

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
      if (ids.length > 0) app.pluginHost.deliverPick({ kind: 'annotations', ids })
      return
    }

    if (laneId.startsWith('ann:')) {
      const tierId  = laneId.slice('ann:'.length)
      const tierDef = session.tiers.find(t => t.id === tierId)
      if (!tierDef) return
      // lt-word lanes are word-token lanes — not annotation tiers; skip drag-create
      if (isTokenLtId(tierDef.linguisticTypeId)) return
      if (end - start < 0.02) return

      const features: Record<string, unknown> = { tierId }
      let insertAfterAnn: string | null | undefined = undefined

      // For child tiers, find the parent annotation (or token) that spans this range
      if (tierDef.parentTierId) {
        const parentTierDef = session.tiers.find(t => t.id === tierDef.parentTierId)
        const parentIsWord  = parentTierDef ? isTokenLtId(parentTierDef.linguisticTypeId) : false

        if (parentIsWord) {
          // Parent is a token lane — find the word bar at the drag midpoint
          const tokenLaneId = `ann:${parentTierDef!.id}`
          const mid = (start + end) / 2
          const tokenBar = session.timelineData.bars.find(b =>
            b.type === 'token' && b.laneId === tokenLaneId && b.start <= mid && b.end > mid)
          if (!tokenBar) return // not inside a token
          features.tokenNodeId = tokenBar.id
          start = Math.max(start, tokenBar.start)
          end   = Math.min(end,   tokenBar.end)
        } else {
          const parentAnns = session.annotations.filter(a => {
            const ta = a.anchors.find(x => x.type === 'time')
            if (!ta || ta.type !== 'time') return false
            if (a.features.tierId !== tierDef.parentTierId) return false
            return ta.start <= start && ta.end >= end
          })
          const parentAnn = parentAnns[0]
          if (!parentAnn) return // must be inside a parent annotation

          features.parentAnnId = parentAnn.id

          const effectiveConstraint = app.resolveTierConstraint(tierDef)
          if (effectiveConstraint === 'time_subdivision' || effectiveConstraint === 'included_in') {
            // Clamp to parent span
            const ta = parentAnn.anchors.find(x => x.type === 'time')!
            if (ta.type === 'time') {
              start = Math.max(start, ta.start)
              end   = Math.min(end,   ta.end)
            }
          }
          // symbolic_association: inherit parent time (no independent time stored)
          if (effectiveConstraint === 'symbolic_association') {
            const ta = parentAnn.anchors.find(x => x.type === 'time')!
            if (ta.type === 'time') {
              start = ta.start
              end   = ta.end
            }
          }
          // symbolic_subdivision: position is list-order; insert after leftmost sibling
          if (effectiveConstraint === 'symbolic_subdivision') {
            const siblingBars = session.timelineData.bars
              .filter(b => b.laneId === laneId && b.parentNodeId === parentAnn.id)
              .sort((a, b) => (a.listIndex ?? 0) - (b.listIndex ?? 0))
            const leftSibling = [...siblingBars].reverse().find(b => b.start <= start)
            insertAfterAnn = leftSibling ? leftSibling.id : null
          }
        }
      }

      const effectiveConstraint = app.resolveTierConstraint(tierDef)
      const annAnchors = (effectiveConstraint === 'symbolic_association' || effectiveConstraint === 'symbolic_subdivision')
        ? []
        : [timeAnchor(start, end)]

      if (session.suggestMode) {
        const annId = newId()
        session.store.addSuggestion({
          type: 'annotation:add',
          annotation: { id: annId, type: '', anchors: annAnchors, features },
        }, 'user:local')
      } else {
        const newAnn = session.store.addAnnotation('', annAnchors, features, undefined, insertAfterAnn)
        // Auto-create 1:1 children for symbolic_association child tiers.
        // symbolic_subdivision is handled by _autoPopulateChildTiers via annotation:add.
        if (!tierDef.parentTierId) {
          for (const childTier of session.tiers.filter(t => t.parentTierId === tierId && app.resolveTierConstraint(t) === 'symbolic_association')) {
            session.store.addAnnotation('', [], {
              tierId: childTier.id,
              parentAnnId: newAnn.id,
            })
          }
        }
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
    actionIdsInTierRange,
    handleSelection,
  }
}
