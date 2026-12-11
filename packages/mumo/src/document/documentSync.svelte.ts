// Keeping the rest of the document in step with the transcript as it is
// edited: the times of tokens around an insertion, the annotations that
// symbolic tiers hold for every utterance, child tiers' annotations, the
// clock's idea of when each utterance is spoken — and, a moment later, the
// timeline.

import type { Node } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import { controllerKey, TOKEN_LT_II_ID } from '@mumo/core'
import type { Annotation, ControllerMeta } from '@mumo/core'
import { healPromotedBlock, placeNewTokens, tileTokens, timeAnchor, updateChildAnnotations } from './docOps.js'
import { tokenTiersByBlockLane, uttLaneId } from '../timeline/docToTimeline.js'
import type { createDocumentFile } from './documentFile.svelte.js'
import type { Session } from '../session.svelte.js'

export interface DocumentSyncDeps {
  /** An undo or redo is being applied right now. */
  readonly isUndoRedo: () => boolean
  readonly checkGapWarnings: (doc: Node) => void
  /** Rebuild the timeline's lanes and bars now. */
  readonly pushTimelineData: () => void
  readonly docFile: ReturnType<typeof createDocumentFile>
}

export function createDocumentSync(session: Session, app: DocumentSyncDeps) {
  const { store, tokenStore, timeKeeper } = session

  /** Re-read utterance times from the transcript. */
  function syncTimeKeeperFromDoc(doc: Node) {
    timeKeeper.clearRegistrations()
    doc.forEach((node: Node) => {
      const s: number | null = node.attrs?.startTimeSeconds
      const e: number | null = node.attrs?.endTimeSeconds
      const id: string | null = node.attrs?.id
      if (s != null && e != null && id) timeKeeper.register(id, s, e)
    })
    timeKeeper.seek(timeKeeper.getTime())
  }

  /** Resolve an annotation's effective time span, walking up the parent chain.
   *  Mirrors the resolution order in docToTimeline. */
  function resolveAnnTime(annId: string, depth = 0): { start: number; end: number } | null {
    if (depth > 10) return null  // guard against cycles
    const ann = store.getAnnotation(annId)
    if (!ann) return null
    // Stored time anchor — authoritative for time_subdivision / included_in
    const ta = ann.anchors.find(a => a.type === 'time')
    if (ta && ta.type === 'time') return { start: ta.start, end: ta.end }
    // Walk parentAnnId chain (symbolic_association / symbolic_subdivision)
    const parentAnnId = ann.features.parentAnnId as string | undefined
    if (parentAnnId) return resolveAnnTime(parentAnnId, depth + 1)
    // Utterance node
    const blockNodeId = ann.features.blockNodeId as string | undefined
    if (blockNodeId) {
      let found: { start: number; end: number } | null = null
      session.currentDoc.forEach((node: Node) => {
        if (node.attrs.id === blockNodeId && node.attrs.startTimeSeconds != null)
          found = { start: node.attrs.startTimeSeconds as number, end: node.attrs.endTimeSeconds as number }
      })
      if (found) return found
    }
    // Word/token node
    const tokenNodeId = ann.features.tokenNodeId as string | undefined
    if (tokenNodeId) {
      const tt = store.getTokenTime(tokenNodeId)
      if (tt && tt.start != null && tt.end != null) return { start: tt.start, end: tt.end }
    }
    return null
  }

  // ── Child tiers: one annotation under each of the parent's ───────────

  store.on('tier:add', (tier) => {
    _symbolicCoverage = null
    // Another client's tier comes with the annotations that client gave it.
    if (store.applyingRemote) return
    const tierConstraint = store.resolveTierConstraint(tier.id)
    if (tier.parentTierId && (tierConstraint === 'time_subdivision' || tierConstraint === 'symbolic_subdivision' || tierConstraint === 'symbolic_association')) {
      // Get ALL annotations in the parent tier regardless of their own parentAnnId level.
      // getOrderedAnnotations(tierId, undefined) only returns root-level anns and misses
      // annotations that are themselves children (parentAnnId set).
      const parentAnns = store.allAnnotations().filter(a => a.features.tierId === tier.parentTierId)
      if (parentAnns.length > 0) {
        store.transact(() => {
          for (const parentAnn of parentAnns) {
            if (store.getOrderedAnnotations(tier.id, parentAnn.id).length > 0) continue
            if (tierConstraint === 'symbolic_subdivision' || tierConstraint === 'symbolic_association') {
              store.addAnnotation('', [], { tierId: tier.id, parentAnnId: parentAnn.id }, undefined, undefined, true)
            } else {
              const pt = resolveAnnTime(parentAnn.id)
              if (!pt) continue
              store.addAnnotation('', [timeAnchor(pt.start, pt.end)], { tierId: tier.id, parentAnnId: parentAnn.id }, undefined, undefined, true)
            }
          }
        })
      }
    }
  })

  /** Auto-populate direct time_subdivision/symbolic_subdivision child tiers
   *  when a parent annotation is added. Safe to call recursively (each level
   *  checks for existing children before adding). */
  function autoPopulateChildTiers(ann: Annotation): void {
    // annotation:add also fires when undo/redo restores an annotation. The stack item
    // restores whatever children existed; writing here would be captured onto the
    // wrong undo/redo stack mid-operation.
    // Nor for another client's annotation: its children come with it.
    if (app.isUndoRedo() || store.applyingRemote) return
    const tierId = ann.features.tierId as string | undefined
    if (!tierId) return
    const childTiers = store.allTiers().filter(t => {
      if (t.parentTierId !== tierId) return false
      const c = store.resolveTierConstraint(t.id)
      return c === 'time_subdivision' || c === 'symbolic_subdivision' || c === 'symbolic_association'
    })
    if (childTiers.length === 0) return
    store.transact(() => {
      for (const ct of childTiers) {
        if (store.getOrderedAnnotations(ct.id, ann.id).length > 0) continue
        const c = store.resolveTierConstraint(ct.id)
        if (c === 'symbolic_subdivision' || c === 'symbolic_association') {
          store.addAnnotation('', [], { tierId: ct.id, parentAnnId: ann.id }, undefined, undefined, true)
        } else {
          const pt = resolveAnnTime(ann.id)
          if (!pt) continue
          store.addAnnotation('', [timeAnchor(pt.start, pt.end)], { tierId: ct.id, parentAnnId: ann.id }, undefined, undefined, true)
        }
      }
    })
  }

  // ── Symbolic tiers: one annotation per utterance ──────────────────────

  // Incremental coverage cache: tierId → Set of tokenIds that already have an annotation.
  // null = dirty, will be rebuilt on next access.
  let _symbolicCoverage: Map<string, Set<string>> | null = null

  function _getSymbolicCoverage(): Map<string, Set<string>> {
    if (_symbolicCoverage !== null) return _symbolicCoverage
    _symbolicCoverage = new SvelteMap()
    for (const ann of store.allAnnotations()) {
      const tierId  = ann.features.tierId as string | undefined
      const tokenId = (ann.features.tokenNodeId ?? ann.features.blockNodeId) as string | undefined
      if (!tierId || !tokenId) continue
      if (!_symbolicCoverage.has(tierId)) _symbolicCoverage.set(tierId, new Set())
      _symbolicCoverage.get(tierId)!.add(tokenId)
    }
    return _symbolicCoverage
  }

  store.on('tier:update', () => { _symbolicCoverage = null })
  store.on('tier:remove', () => { _symbolicCoverage = null })
  store.on('annotation:add', (ann) => {
    if (_symbolicCoverage !== null) {
      const tierId  = ann.features.tierId as string | undefined
      const tokenId = (ann.features.tokenNodeId ?? ann.features.blockNodeId) as string | undefined
      if (tierId && tokenId) {
        if (!_symbolicCoverage.has(tierId)) _symbolicCoverage.set(tierId, new Set())
        _symbolicCoverage.get(tierId)!.add(tokenId)
      }
    }
    autoPopulateChildTiers(ann)
  })
  // Any remove invalidates the cache (removes are rare — undo, tier delete).
  store.on('annotation:remove', () => { _symbolicCoverage = null })

  function _syncSymbolicAnnotations(doc: Node): void {
    if (app.isUndoRedo() || store.applyingRemote) return
    const symbolicTiers = store.allTiers().filter(tier =>
      !tier.parentTierId && store.resolveTierConstraint(tier.id) === 'symbolic_association' &&
      !!tier.participant
    )
    if (symbolicTiers.length === 0) return

    const coverage = _getSymbolicCoverage()

    store.transact(() => {
      for (const tier of symbolicTiers) {
        let covered = coverage.get(tier.id)
        if (!covered) { covered = new SvelteSet(); coverage.set(tier.id, covered) }

        const tierParticipant = tier.participant  // undefined for no-participant gloss tiers
        doc.forEach((block: Node) => {
          if (block.type.name !== 'utterance') return
          if (tierParticipant && block.attrs.participant !== tierParticipant) return
          const uttId = block.attrs.id as string
          if (!covered!.has(uttId)) {
            store.addAnnotation('', [], { tierId: tier.id, blockNodeId: uttId }, undefined, undefined, true)
            covered!.add(uttId)
          }
        })
      }
    })
  }

  // ── Token times around an edit ────────────────────────────────────────

  function _applyInsertionHeuristics(doc: Node, meta: ControllerMeta) {
    const { newIds, shrunkBlocks, removedIds } = meta
    const removedBlocks = meta.removedBlocks ?? new Set<string>()
    if (newIds.size === 0 && shrunkBlocks.size === 0 && removedIds.size === 0 && removedBlocks.size === 0) return
    const getTime = (id: string) => {
      const t = store.getTokenTime(id)
      if (t?.start == null || t?.end == null) return undefined
      return { start: t.start, end: t.end }
    }
    const setTime = (id: string, s: number, e: number) => store.setTokenTime(id, s, e)
    const tokenTiers = tokenTiersByBlockLane(store.allTiers())
    // An utterance's tokens are its own and its continuations', in order.
    const continuations = new SvelteMap<string, Node[]>()
    doc.forEach((block: Node) => {
      const headId = block.type.name === 'utterance' ? block.attrs.continuationOfId as string | null : null
      if (!headId) return
      continuations.set(headId, [...(continuations.get(headId) ?? []), block])
    })
    store.transact(() => {
      doc.forEach((head: Node) => {
        if (head.type.name !== 'utterance' || head.attrs.continuationOfId) return
        const blocks = [head, ...(continuations.get(head.attrs.id as string) ?? [])]
        const blockTokens = blocks.map(block => tokenStore.getUttTokens(block.attrs.id as string))
        const touched = blocks.some((block, i) =>
          shrunkBlocks.has(block.attrs.id as string) || blockTokens[i]!.some(t => newIds.has(t.id)))
        if (!touched) return
        const laneId = uttLaneId(head.attrs.tier as string | undefined, (head.attrs.participant as string | null) ?? '')
        const start: number | null = head.attrs.startTimeSeconds
        const end:   number | null = head.attrs.endTimeSeconds

        if (tokenTiers.get(laneId)?.linguisticTypeId !== TOKEN_LT_II_ID) {
          // Time subdivision: once any token is timed they all are, tiling the utterance.
          if (start === null || end === null) return
          const tokens = blockTokens.flat().filter(t => t.kind !== 'ws')
          const stored = tokens.map(t => store.getTokenTime(t.id))
          if (!stored.some(t => t && (t.start !== null || t.end !== null))) return
          tileTokens(stored, start, end).forEach((at, i) => {
            const was = stored[i]
            if (was?.start != null && was.end != null && Math.abs(was.start - at.start) < 0.0005 && Math.abs(was.end - at.end) < 0.0005) return
            store.setTokenTime(tokens[i]!.id, at.start, at.end)
            // The timed annotations under a token go where it goes.
            if (was?.start != null && was.end != null) updateChildAnnotations(tokens[i]!.id, at.start, at.end, was.start, was.end, store)
          })
          return
        }

        // Included-in: tokens keep their own times and may leave gaps.
        blocks.forEach((block, i) => {
          const tokens = blockTokens[i]!
          if (tokens.some(t => newIds.has(t.id))) {
            const timed = tokens.filter(t => t.kind !== 'ws')
            const stored = timed.map(t => newIds.has(t.id) ? undefined : store.getTokenTime(t.id))
            placeNewTokens(stored, block.attrs.startTimeSeconds as number | null, block.attrs.endTimeSeconds as number | null).forEach((at, k) => {
              if (!at) return
              const was = stored[k]
              store.setTokenTime(timed[k]!.id, at.start, at.end)
              // A neighbour that made room takes what is under it along, whole.
              if (was?.start != null && was.end != null) updateChildAnnotations(timed[k]!.id, at.start, at.end, was.start, was.end, store, true)
            })
          }
          if (shrunkBlocks.has(block.attrs.id as string)) {
            const parentStart: number | null = block.attrs.startTimeSeconds
            const parentEnd:   number | null = block.attrs.endTimeSeconds
            if (parentStart !== null && parentEnd !== null) healPromotedBlock(tokens, parentStart, parentEnd, getTime, setTime)
          }
        })
      })
      // Remove annotations whose parent token was deleted
      for (const tokenId of removedIds) {
        for (const ann of store.childrenOf(tokenId)) {
          store.removeAnnotation(ann.id)
        }
      }
      // ...and the tier annotations of an utterance that was deleted.
      if (removedBlocks.size > 0) {
        for (const ann of store.allAnnotations()) {
          const utteranceId = ann.features.blockNodeId
          if (ann.features.tierId && utteranceId && removedBlocks.has(utteranceId)) store.removeAnnotation(ann.id)
        }
      }
    })
  }

  // ── Token times when an utterance's own time changes ──────────────────

  // Each utterance's time as of the last change seen.
  let _utteranceTimes = new SvelteMap<string, { start: number; end: number }>()

  /** An utterance whose time was changed away from the timeline (typed into
   *  the transcript, a suggestion accepted) takes its timed tokens along, the
   *  way a drag does: moved if it kept its length, rescaled if not — and the
   *  timed annotations under each token with them. `apply` false only notes
   *  the new times (a drag and an undo bring their own token times). */
  function _followUtteranceTimes(doc: Node, apply: boolean) {
    const seen = new SvelteMap<string, { start: number; end: number }>()
    const moved: Array<{ head: Node; was: { start: number; end: number }; now: { start: number; end: number } }> = []
    doc.forEach((head: Node) => {
      if (head.type.name !== 'utterance' || head.attrs.continuationOfId) return
      const start: number | null = head.attrs.startTimeSeconds
      const end:   number | null = head.attrs.endTimeSeconds
      if (start === null || end === null) return
      const id = head.attrs.id as string
      const now = { start, end }
      seen.set(id, now)
      const was = _utteranceTimes.get(id)
      if (was && (Math.abs(was.start - start) > 0.0005 || Math.abs(was.end - end) > 0.0005)) moved.push({ head, was, now })
    })
    _utteranceTimes = seen
    if (!apply || moved.length === 0) return

    store.transact(() => {
      for (const { head, was, now } of moved) {
        const blockIds = [head.attrs.id as string]
        doc.forEach((block: Node) => { if (block.attrs.continuationOfId === head.attrs.id) blockIds.push(block.attrs.id as string) })
        const tokens = blockIds.flatMap(id => tokenStore.getUttTokens(id)).filter(t => t.kind !== 'ws')
        const stored = tokens.map(t => store.getTokenTime(t.id))
        // Every time a token has goes with the utterance, whatever the lane
        // and however many of its tokens are timed: a token stays inside it.
        // Unless they already tile the new time — whatever moved the
        // utterance brought them itself.
        const first = stored[0]?.start
        const last = stored[stored.length - 1]?.end
        if (first != null && last != null && Math.abs(first - now.start) < 0.0005 && Math.abs(last - now.end) < 0.0005) continue
        const scale = was.end > was.start ? (now.end - now.start) / (was.end - was.start) : 1
        const map = (t: number) => +(now.start + (t - was.start) * scale).toFixed(3)
        tokens.forEach((tok, i) => {
          const at = stored[i]
          if (!at) return
          const start = at.start === null ? null : map(at.start)
          const end   = at.end === null ? null : map(at.end)
          store.setTokenTime(tok.id, start, end)
          if (at.start !== null && at.end !== null && start !== null && end !== null) {
            updateChildAnnotations(tok.id, start, end, at.start, at.end, store, true)
          }
        })
      }
    })
  }

  // ── The editor changed the transcript ─────────────────────────────────

  let _timelineTimer: ReturnType<typeof setTimeout> | null = null

  function handleDocChange(doc: Node, editorState: EditorState) {
    session.currentDoc = doc  // plain assignment — no Svelte reactivity
    // Update synchronously so the timeline rebuild queued by a store change sees
    // the correct doc when it fires after all Yjs observers complete (e.g. after undo).
    session.timelineDoc = doc
    session.gutter?.refresh(doc)
    // Symbolic annotation sync must be synchronous: runs in the same JS task as the
    // PM→Yjs transaction so the UndoManager groups them into one undo entry.
    _syncSymbolicAnnotations(doc)
    // What follows from an edit is written by the client that made it.
    const derive = !app.isUndoRedo() && !store.applyingRemote
    _followUtteranceTimes(doc, !session.isDragging && derive)
    if (session.isDragging) {
      if (_timelineTimer !== null) { clearTimeout(_timelineTimer); _timelineTimer = null }
      return
    }
    // Run time heuristics synchronously so they group with the PM change in the same undo step.
    // Skip during undo/redo: the restored state is already correct; healing would overwrite it.
    if (derive) {
      const meta = controllerKey.getState(editorState) ?? { newIds: new Set(), shrunkBlocks: new Set(), removedIds: new Set() }
      _applyInsertionHeuristics(doc, meta)
    }
    // Debounce the heavier visual ops.
    const structuralChange = doc.childCount !== app.docFile.lastDocNodeCount
    if (_timelineTimer !== null) clearTimeout(_timelineTimer)
    _timelineTimer = setTimeout(() => {
      app.docFile.lastDocNodeCount = doc.childCount
      if (structuralChange) syncTimeKeeperFromDoc(doc)
      app.checkGapWarnings(doc)
      app.pushTimelineData()
    }, 150)
  }

  return {
    handleDocChange,
    syncTimeKeeperFromDoc,
    autoPopulateChildTiers,
  }
}
