// What follows from a change to the document's stores: the session's
// mirror of them, the timeline, the warnings, the glosses under
// utterances, the participants implied by the transcript.
//
// Store events arrive in bursts (one per annotation when a document
// loads), so the heavier rebuilds are coalesced to one per microtask.

import type { Node } from 'prosemirror-model'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { ParticipantJSON } from '@mumo/core'
import { setAllGlosses, setUttTiersVisible } from '@mumo/editor'
import type { GlossEntry } from '@mumo/editor'
import type { createPatternTools } from './annotation/patternTools.svelte.js'
import type { Session } from './session.svelte.js'
import type { createTimelineData } from './timeline/timelineData.svelte.js'
import type { createVideoTracks } from './media/videoTracks.svelte.js'

export interface DerivedStateDeps {
  /** Marks changes the app derives by itself: they are not the user's edits. */
  readonly derivedOrigin: symbol
  readonly recomputeWarnings: () => void
  readonly timelineData: ReturnType<typeof createTimelineData>
  readonly patternTools: ReturnType<typeof createPatternTools>
  readonly videoTracks: ReturnType<typeof createVideoTracks>
}

export function createDerivedState(session: Session, app: DerivedStateDeps) {
  const { store, trackStore, ydoc, yXmlFragment, view } = session
  const { timelineData, patternTools } = app

  /** Labels of the participants that have utterances or tiers. */
  let participantInUse = $state<Set<string>>(new Set())

  let _timelinePushPending = false

  function afterStoreChange() {
    app.recomputeWarnings()
    if (!_timelinePushPending) {
      _timelinePushPending = true
      queueMicrotask(() => {
        _timelinePushPending = false
        timelineData.push()
        timelineData.resolveOverlayTiers()
        _promoteImpliedParticipants()
      })
    }
    patternTools.updateSlotStyles()
    session.gutter?.refresh(session.editor?.liveDoc() ?? session.currentDoc)
    _pushGlosses()
    if (session.loaded) session.embedConfig?.onChange?.(session.documentJSON())
  }

  /** Re-read everything from the stores (after a document loads). */
  function syncStore() {
    session.syncFromStore()
    session.symbolDefs = store.getSymbolDefs()
    afterStoreChange()
  }

  // ── Participants the transcript and the tiers imply ───────────────────

  function _promoteImpliedParticipants() {
    const stored = new SvelteSet(store.allParticipants().map(p => p.label))
    const inUse  = new SvelteSet<string>()
    const toAdd: Array<[string, Partial<Omit<ParticipantJSON, 'id' | 'label'>>]> = []

    const _doc = session.editor?.liveDoc() ?? session.currentDoc
    _doc.forEach((node: Node) => {
      const label = node.attrs.participant as string | undefined
      if (!label) return
      inUse.add(label)
      if (!stored.has(label)) {
        stored.add(label)
        toAdd.push([label, {}])
      }
    })

    for (const tier of session.tiers) {
      if (tier.participant) {
        inUse.add(tier.participant)
        if (!stored.has(tier.participant)) {
          stored.add(tier.participant)
          toAdd.push([tier.participant, {}])
        }
      }
    }

    participantInUse = inUse
    // Untracked origin: promotion is derived state. With USER_ORIGIN it becomes its own
    // undo step, and worse — after undoing a participant's creation this microtask
    // immediately re-adds it, clearing the redo stack and trapping undo in a loop.
    if (toAdd.length > 0) {
      ydoc.transact(() => {
        for (const [label, meta] of toAdd) store.addParticipant(label, meta)
      }, app.derivedOrigin)
    }
  }

  // ── The tier-name column appears once a participant has two tiers ─────

  let _tierColAutoShown = false
  function _tryAutoShowTierCol() {
    if (_tierColAutoShown) return
    const participantBlockCount = new Map<string, number>()
    for (const t of session.tiers) {
      if (!t.isUttTier || !t.participant) continue
      participantBlockCount.set(t.participant, (participantBlockCount.get(t.participant) ?? 0) + 1)
    }
    if ([...participantBlockCount.values()].some(n => n > 1)) {
      _tierColAutoShown = true
      view.showUttTierNames = true
      setUttTiersVisible(true)
    }
  }

  // ── Glosses shown under utterances ────────────────────────────────────

  // Rebuilding the gloss map and touching every registered NodeView per event is
  // O(events × utterances); coalesce to one rebuild per microtask.
  let _glossPushPending = false
  function _pushGlosses(): void {
    if (_glossPushPending) return
    _glossPushPending = true
    queueMicrotask(() => { _glossPushPending = false; _pushGlossesNow() })
  }

  function _pushGlossesNow(): void {
    const glossTierIds = new SvelteSet<string>()
    for (const tier of store.allTiers()) {
      if (tier.inlineGloss && store.resolveTierConstraint(tier.id) === 'symbolic_association') glossTierIds.add(tier.id)
    }
    if (glossTierIds.size === 0) { setAllGlosses(new Map()); return }
    const map = new SvelteMap<string, GlossEntry>()
    for (const ann of store.allAnnotations()) {
      if (!glossTierIds.has(ann.features.tierId as string)) continue
      let uttId = ann.features.blockNodeId as string | undefined
      if (!uttId) {
        // New path: parentAnnId pointing directly to an isUttTier annotation (id = PM node id)
        const pid = ann.features.parentAnnId as string | undefined
        if (pid) {
          const parent = store.getAnnotation(pid)
          const parentTier = parent ? store.getTier(parent.features.tierId as string) : undefined
          if (parentTier?.isUttTier) uttId = pid
        }
      }
      if (!uttId) continue
      const annId = ann.id
      map.set(uttId, { text: ann.type ?? '', onSave: (t) => store.updateAnnotation(annId, { type: t }) })
    }
    setAllGlosses(map)
  }

  // ── Listening ─────────────────────────────────────────────────────────

  session.mirrorStore(afterStoreChange)
  store.on('tiers:changed', _tryAutoShowTierCol)
  store.on('suggestions:changed', afterStoreChange)
  store.on('tier:update', _pushGlosses)
  store.on('annotation:add', _pushGlosses)
  store.on('pattern:update', () => { if (patternTools.selectedPatternId) patternTools.updateSlotRefStyles(patternTools.selectedPatternId) })
  store.on('reset', syncStore)

  // Promote any new participant labels that appear in the transcript via editing
  yXmlFragment.observe(() => queueMicrotask(_promoteImpliedParticipants))

  // Track data loaded from sidecar → re-render presence bars without full store sync.
  trackStore.on('track-set:add',         syncStore)
  trackStore.on('track-set:update',      syncStore)
  trackStore.on('track-set:remove',      () => { syncStore(); app.videoTracks.syncTrackOverlay() })
  trackStore.on('track-set:data-loaded', () => { queueMicrotask(() => timelineData.push()) })
  trackStore.on('reset',                 () => { syncStore(); app.videoTracks.syncTrackOverlay() })

  return {
    get participantInUse() { return participantInUse },
    syncStore,
  }
}
