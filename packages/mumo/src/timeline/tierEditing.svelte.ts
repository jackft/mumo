// Tier editing: the lane context menu and the dialogs it leads to.
//
// Right-clicking a lane label in the timeline offers what can be done with
// that tier — add a child tier, rename or delete it, give it a vocabulary or
// a linguistic type, link it to a participant, segment it from the audio.
// Each of those is a dialog whose state is kept here with the function that
// applies its result. Participants (add, rename, remove) live here too: a
// participant is the root of a tier tree.

import { isTokenLtId, TOKEN_LT_II_ID, TOKEN_LT_ID, DEFAULT_LT_ID, USER_ORIGIN } from '@mumo/core'
import type { TierDef, ParticipantJSON, TierConstraint, ID, Annotation } from '@mumo/core'
import { computeEnergyVad } from '@mumo/media-player'
import type { WaveformBins, VadSegment } from '@mumo/media-player'
import { SvelteMap, SvelteSet } from 'svelte/reactivity'
import type { Node } from 'prosemirror-model'
import { uttLaneId } from './docToTimeline.js'
import { askConfirm, notify } from '../shell/ask.svelte.js'
import { tileTokens, timeAnchor, updateChildAnnotations } from '../document/docOps.js'
import { setGlossesVisible } from '@mumo/editor'
import type { Session } from '../session.svelte.js'

// Context menu state
export interface ContextMenu {
  open: boolean
  x: number
  y: number
  laneId: string    // full lane id, e.g. 'ann:xyz' or 'speaker:A'
  tierId: string    // only set when laneId starts with 'ann:'
  laneType: string  // lane.type from timelineData, e.g. 'participant', 'annotation'
}

export interface EditUttTierDialog {
  open: boolean
  tierName: string
  participant: string
}

export interface AddTierDialog {
  open: boolean
  participant: string
  parentLaneId: string
}

export interface AssignVocabDialog {
  open: boolean
  tierId: string
}

export interface AssignLingTypeDialog {
  open: boolean
  tierId: string
}

export interface SegmentTierDialog {
  open: boolean
  tiers: Array<{ id: string; name: string }>
  channels: Array<{ id: string; label: string; bins: WaveformBins }>
  mergedSegments: VadSegment[]
}

export interface TierEditingDeps {
  readonly pushTimelineData: () => void
  readonly checkGapWarnings: (doc: Node) => void
  readonly autoPopulateChildTiers: (ann: Annotation) => void
}

export function createTierEditing(session: Session, app: TierEditingDeps) {
  /** Find an existing linguistic type with the given constraint, or create one. */
  function ensureLinguisticType(constraint: TierConstraint): string {
    const existing = session.lingTypes.find(lt => lt.constraint === constraint && !lt.vocabularyId)
    if (existing) return existing.id
    return session.store.addLinguisticType(constraint, { constraint }).id
  }

  /** The tier holding a participant's word tokens, made if there is none. */
  function ensureWordTier(participant: string, blockLaneId?: string): TierDef {
    if (blockLaneId) {
      const tierName = `tokens:${blockLaneId}`
      return session.tiers.find(t => isTokenLtId(t.linguisticTypeId) && t.name === tierName)
        ?? session.store.addTier(tierName, { linguisticTypeId: TOKEN_LT_ID, participant })
    }
    return session.store.allTiers().find(t => isTokenLtId(t.linguisticTypeId) && t.participant === participant)
      ?? session.store.addTier(`tokens:${participant}`, { linguisticTypeId: TOKEN_LT_ID, participant })
  }

  // Tiers saved with the legacy pseudo-tier parents (__tok__Speaker) get a
  // real word tier. Exits immediately if nothing needs migrating.
  function migrateLegacyTokenParents(): void {
    for (const tier of session.store.allTiers()) {
      if (!tier.parentTierId?.startsWith('__tok__')) continue
      const participant = tier.parentTierId.slice('__tok__'.length)
      session.store.updateTier(tier.id, { parentTierId: ensureWordTier(participant).id })
    }
  }

  let ctxMenu = $state<ContextMenu>({ open: false, x: 0, y: 0, laneId: '', tierId: '', laneType: '' })
  let editUttTierDlg = $state<EditUttTierDialog>({ open: false, tierName: '', participant: '' })
  // lt-word tier lanes are ann:-prefixed but are word lanes, not annotation tiers.
  const ctxIsAnnotationTier = $derived(
    ctxMenu.laneId.startsWith('ann:') &&
    !session.tiers.some(t => t.id === ctxMenu.tierId && isTokenLtId(t.linguisticTypeId))
  )
  let addTierDlg = $state<AddTierDialog>({ open: false, participant: '', parentLaneId: '' })
  /** The tier being added would hang under something with no times, so only
   *  the symbolic kinds can be chosen. */
  const addTierSymbolicOnly = $derived(addTierDlg.open && !!addTierDlg.parentLaneId && laneIsSymbolic(addTierDlg.parentLaneId))
  let addParticipantDlgOpen = $state(false)
  let participantsDlgOpen   = $state(false)
  let uttTiersDlgOpen       = $state(false)
  let assignVocabDlg = $state<AssignVocabDialog>({ open: false, tierId: '' })
  let assignLingTypeDlg = $state<AssignLingTypeDialog>({ open: false, tierId: '' })

  let linkParticipantDlg = $state<{ open: boolean; tierId: string }>({ open: false, tierId: '' })

  let editTierDlg = $state<{ open: boolean; tierId: string }>({ open: false, tierId: '' })
  let segmentTierDlg = $state<SegmentTierDialog>({ open: false, tiers: [], channels: [], mergedSegments: [] })

  function closeCtxMenu() { ctxMenu = { ...ctxMenu, open: false } }

  /** Close the tier dialogs that Escape dismisses. */
  function closeTierDialogs() {
    if (addTierDlg.open)      addTierDlg      = { ...addTierDlg,      open: false }
    if (editTierDlg.open)     editTierDlg     = { ...editTierDlg,     open: false }
    if (assignVocabDlg.open)  assignVocabDlg  = { ...assignVocabDlg,  open: false }
    if (assignLingTypeDlg.open) assignLingTypeDlg = { ...assignLingTypeDlg, open: false }
    if (linkParticipantDlg.open)   linkParticipantDlg   = { ...linkParticipantDlg,   open: false }
    if (segmentTierDlg.open)   segmentTierDlg   = { ...segmentTierDlg,   open: false }
  }
  function anyTierDialogOpen(): boolean {
    return addTierDlg.open || assignVocabDlg.open || editTierDlg.open ||
      assignLingTypeDlg.open || linkParticipantDlg.open || segmentTierDlg.open
  }

  function participantFromTierName(tierName: string): string {
    if (tierName.startsWith('utterance:')) return tierName.slice('utterance:'.length)
    return tierName
  }

  /** Base tier attr for an utterance lane ID ('' = default utterance:<participant> lane). */
  function laneBase(laneId: string, participant: string): string {
    if (laneId === `utterance:${participant}` || laneId === 'utterance:unknown') return ''
    return participant && laneId.endsWith(`:${participant}`)
      ? laneId.slice(0, -(participant.length + 1))
      : laneId
  }

  /** Normalize a user-typed lane label to a base tier attr. Accepts both 'turn' and
   *  'turn:<participant>' forms; 'utterance' / 'utterance:<participant>' resets to the
   *  default lane (''). Returns null when the label is reserved or collides. */
  function normalizeLaneLabel(label: string, participant: string): string | null {
    let base = label.trim()
    if (participant && base.endsWith(`:${participant}`)) base = base.slice(0, -(participant.length + 1))
    if (base === '' || base === 'utterance') return ''
    if (tierNameError(base, participant)) return null
    return base
  }

  function handleRenameLane(laneId: string, newLabel: string) {
    if (laneId.startsWith('ann:')) {
      if (tierNameError(newLabel, '')) return
      session.store.updateTier(laneId.slice('ann:'.length), { name: newLabel })
      return
    }

    // Utterance lanes: renaming only changes the tier display name, not the participant.
    const lane = session.timelineData.lanes.find(l => l.id === laneId)
    if (lane?.type === 'participant') {
      const p = lane.participant ?? ''
      const newBase = normalizeLaneLabel(newLabel, p)
      if (newBase === null) return
      session.editor?.updateUttTier(p, laneBase(laneId, p), newBase)
      app.pushTimelineData()
      return
    }
  }

  function handleLaneContextMenu(laneId: string, clientX: number, clientY: number) {
    const tierId = laneId.startsWith('ann:') ? laneId.slice('ann:'.length) : ''
    const laneType = session.timelineData.lanes.find(l => l.id === laneId)?.type ?? ''
    ctxMenu = { open: true, x: clientX, y: clientY, laneId, tierId, laneType }
  }

  function ctxAddChildTier() {
    const parentLane = session.timelineData.lanes.find(l => l.id === `ann:${ctxMenu.tierId}`)
    addTierDlg = { open: true, participant: parentLane?.participant ?? '', parentLaneId: `ann:${ctxMenu.tierId}` }
    closeCtxMenu()
  }

  function ctxAddParticipantSubTier() {
    const lane = session.timelineData.lanes.find(l => l.id === ctxMenu.laneId)
    const participant = lane?.participant ?? participantFromTierName(ctxMenu.laneId)
    addTierDlg = { open: true, participant, parentLaneId: '' }
    closeCtxMenu()
  }

function ctxEditUttTier() {
    const lane = session.timelineData.lanes.find(l => l.id === ctxMenu.laneId)
    const currentParticipant = lane?.participant ?? participantFromTierName(ctxMenu.laneId)
    editUttTierDlg = { open: true, tierName: ctxMenu.laneId, participant: currentParticipant }
    closeCtxMenu()
  }

  function confirmEditUttTier(tierName: string, participant: string) {
    const { tierName: oldLaneId, participant: oldParticipant } = editUttTierDlg
    editUttTierDlg = { ...editUttTierDlg, open: false }
    // The typed name may carry either the old or the new participant suffix — strip old first.
    const stripped = oldParticipant && tierName.endsWith(`:${oldParticipant}`)
      ? tierName.slice(0, -(oldParticipant.length + 1))
      : tierName
    const newBase = normalizeLaneLabel(stripped, participant)
    if (newBase === null) return
    session.editor?.updateUttTier(oldParticipant, laneBase(oldLaneId, oldParticipant), newBase,
      participant !== oldParticipant ? participant : undefined)
    if (oldParticipant !== participant) {
      for (const tier of session.store.allTiersOrdered()) {
        if (tier.participant === oldParticipant) session.store.updateTier(tier.id, { participant })
      }
    }
    app.pushTimelineData()
  }

  function getUttTiersForDialog() {
    const map = new SvelteMap<string, number>()
    ;(session.editor?.liveDoc() ?? session.currentDoc).forEach((node: Node) => {
      if (node.type.name !== 'utterance') return
      const lane = uttLaneId(node.attrs.tier as string | undefined, (node.attrs.participant as string | undefined) ?? '')
      map.set(lane, (map.get(lane) ?? 0) + 1)
    })
    return [...map.entries()].map(([tierName, count]) => ({ tierName, count }))
  }

  function handleUttTierUpdate(oldTierName: string, newTierName: string) {
    const lane = session.timelineData.lanes.find(l => l.id === oldTierName)
    const p = lane?.participant ?? participantFromTierName(oldTierName)
    const newBase = normalizeLaneLabel(newTierName, p)
    if (newBase === null) return
    session.editor?.updateUttTier(p, laneBase(oldTierName, p), newBase)
    app.pushTimelineData()
  }

  function ctxAddWordSubTier() {
    const lane = session.timelineData.lanes.find(l => l.id === ctxMenu.laneId)
    const participant = lane?.participant
      ?? session.tiers.find(t => t.id === ctxMenu.tierId && isTokenLtId(t.linguisticTypeId))?.participant
      ?? ''
    addTierDlg = { open: true, participant, parentLaneId: ctxMenu.laneId }
    closeCtxMenu()
  }

  /** Where the timeline shows each token of a lane. */
  function tokenSpans(laneId: string): Map<string, { start: number; end: number }> {
    const spans = new SvelteMap<string, { start: number; end: number }>()
    for (const bar of session.timelineData.bars) {
      if (bar.laneId === laneId && bar.type === 'token') spans.set(bar.nodeId, { start: bar.start, end: bar.end })
    }
    return spans
  }

  /** After a lane's tokens have been re-placed: the timed annotations under
   *  each token go where the token went, as they do when it is dragged. */
  function carryTokenChildren(before: Map<string, { start: number; end: number }>, laneId: string) {
    const after = tokenSpans(laneId)
    session.store.transact(() => {
      for (const [tokenId, was] of before) {
        const now = after.get(tokenId)
        if (!now || (Math.abs(now.start - was.start) < 0.0005 && Math.abs(now.end - was.end) < 0.0005)) continue
        updateChildAnnotations(tokenId, now.start, now.end, was.start, was.end, session.store)
      }
    })
  }

  /** Store, for the lane's tokens, the times the timeline shows them at, so
   *  each utterance is timed edge to edge — every utterance that has a time,
   *  or only those some of whose tokens are timed already. */
  function storeShownTokenTimes(laneId: string, everyUtterance: boolean) {
    const untimed = new SvelteSet<string>()
    for (const bar of session.timelineData.bars) {
      if (bar.type === 'utterance' && bar.placeholder) untimed.add(bar.nodeId)
    }
    session.store.transact(() => {
      for (const bar of session.timelineData.bars) {
        if (bar.laneId !== laneId || bar.type !== 'token') continue
        if (bar.parentNodeId && untimed.has(bar.parentNodeId)) continue
        if (!everyUtterance && bar.constraint !== 'time_subdivision') continue
        session.store.setTokenTime(bar.nodeId, +bar.start.toFixed(3), +bar.end.toFixed(3))
      }
    })
  }

  function ctxSetTokenTierIncludedIn(includedIn: boolean) {
    // Named token tier from EAF: tierId is already in ctxMenu.tierId (lane is ann:${id})
    // Unnamed token lane (tokens:…): resolve participant from the lane, then find/create tier
    // An included-in lane is a timed one: every token gets the time it is
    // shown at, as promoting does. (Before the lane's tier is made: the lane
    // is known by another id once it has one.)
    if (includedIn) { app.pushTimelineData(); storeShownTokenTimes(ctxMenu.laneId, true) }
    let tierId = ctxMenu.tierId
    if (!tierId) {
      const lane = session.timelineData.lanes.find(l => l.id === ctxMenu.laneId)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const participant: string = (lane as any)?.participant ?? ''
      if (!participant) { closeCtxMenu(); return }
      const blockLaneId = ctxMenu.laneId.startsWith('tokens:') ? ctxMenu.laneId.slice('tokens:'.length) : undefined
      tierId = ensureWordTier(participant, blockLaneId).id
    }
    const before = tokenSpans(ctxMenu.laneId)
    session.store.updateTier(tierId, { linguisticTypeId: includedIn ? TOKEN_LT_II_ID : TOKEN_LT_ID })
    app.pushTimelineData()
    if (!includedIn) {
      // Back to time subdivision: the tokens tile their utterance again, so
      // whatever gaps they had close, and the times say so.
      const laneId = `ann:${tierId}`
      storeShownTokenTimes(laneId, false)
      carryTokenChildren(before, laneId)
      app.pushTimelineData()
    }
    closeCtxMenu()
  }

  /** Give every token in the lane a time: where the timeline shows it now.
   *  Utterances with no time of their own are left symbolic. */
  function ctxPromoteTokenTimes() {
    app.pushTimelineData()
    storeShownTokenTimes(ctxMenu.laneId, true)
    app.pushTimelineData()
    closeCtxMenu()
  }

  /** Take the times off every token in the lane, leaving them in text order.
   *  An included-in lane becomes an ordinary one. Tokens with no times cannot
   *  carry time-based tiers, so those under the lane become symbolic too —
   *  asked first when they hold annotations. */
  function ctxDemoteTokenTimes() {
    const laneId = ctxMenu.laneId
    const tier = ctxMenu.tierId ? session.store.getTier(ctxMenu.tierId) : undefined
    closeCtxMenu()
    const dependents = tier ? timedDescendants(tier.id) : []
    const filled = dependents.filter(t => session.store.allAnnotations().some(a => a.features.tierId === t.id))
    const demote = () => {
      // One transaction, so one undo brings back the times and the tiers together.
      session.store.transact(() => {
        applyConstraintChange([], () => {}, dependents.map(t => t.id))
        for (const tokenId of tokenSpans(laneId).keys()) session.store.removeTokenTime(tokenId)
        if (tier?.linguisticTypeId === TOKEN_LT_II_ID) session.store.updateTier(tier.id, { linguisticTypeId: TOKEN_LT_ID })
      })
      app.pushTimelineData()
      app.checkGapWarnings(session.timelineDoc)
    }
    if (filled.length === 0) { demote(); return }
    const names = filled.map(t => `"${t.name}"`).join(', ')
    void askConfirm(
      `Tokens without times cannot carry time-based tiers. Demoting will also make ${names} symbolic: their annotations keep their order but lose their times.`,
      { confirmLabel: 'Demote' },
    ).then(ok => { if (ok) demote() })
  }

  // ── Changing what kind of tier a tier is ──────────────────────────────

  const isSymbolicConstraint = (c: TierConstraint | undefined) => c === 'symbolic_association' || c === 'symbolic_subdivision'

  /** Whether what a lane shows has no times of its own: a symbolic annotation
   *  tier, or a token lane none of whose tokens is timed. A time-based tier
   *  cannot hang under one. */
  function laneIsSymbolic(laneId: string): boolean {
    const tier = laneId.startsWith('ann:') ? session.store.getTier(laneId.slice('ann:'.length)) : undefined
    if (tier && !isTokenLtId(tier.linguisticTypeId)) return isSymbolicConstraint(session.store.resolveTierConstraint(tier.id))
    if (!tier && !laneId.startsWith('tokens:')) return false
    if (tier?.linguisticTypeId === TOKEN_LT_II_ID) return false
    return !session.timelineData.bars.some(b => b.laneId === laneId && b.type === 'token' && b.constraint !== 'symbolic_subdivision')
  }

  /** Whether a tier's parent has no times to hold a time-based tier under. */
  function parentIsSymbolic(tier: TierDef): boolean {
    return !!tier.parentTierId && laneIsSymbolic(`ann:${tier.parentTierId}`)
  }

  /** The time-based tiers below a tier, parents before children. */
  function timedDescendants(tierId: ID): TierDef[] {
    const out: TierDef[] = []
    for (const child of session.store.tierChildrenOf(tierId)) {
      if (!isSymbolicConstraint(session.store.resolveTierConstraint(child.id))) out.push(child)
      out.push(...timedDescendants(child.id))
    }
    return out
  }

  /** A symbolic-subdivision version of a tier's linguistic type, keeping its
   *  vocabulary — its own, so other tiers of the original type are left alone. */
  function symbolicTwin(tier: TierDef): ID {
    const lt = session.store.getLinguisticType(tier.linguisticTypeId)
    const name = `${lt && lt.id !== DEFAULT_LT_ID ? lt.name : tierBaseName(tier)} (symbolic)`
    const twin = session.store.allLinguisticTypes().find(t => t.name === name && t.constraint === 'symbolic_subdivision' && t.vocabularyId === lt?.vocabularyId)
    return twin?.id ?? session.store.addLinguisticType(name, {
      constraint: 'symbolic_subdivision',
      ...(lt?.vocabularyId ? { vocabularyId: lt.vocabularyId } : {}),
    }).id
  }

  /** Make a time-subdivision tier's annotations tile each parent: no gaps, no
   *  overlaps, the outer edges on the parent's. Each annotation's own children
   *  follow it. Call inside a transaction. */
  function tileTier(tierId: ID, tokenAt: Map<string, { start: number; end: number }>) {
    const { store } = session
    const groups = new SvelteMap<string, Array<{ ann: Annotation; start: number; end: number }>>()
    for (const ann of store.allAnnotations()) {
      if (ann.features.tierId !== tierId) continue
      const ta = ann.anchors.find(a => a.type === 'time')
      if (ta?.type !== 'time') continue
      const key = ann.features.parentAnnId ?? ann.features.tokenNodeId ?? ''
      groups.set(key, [...(groups.get(key) ?? []), { ann, start: ta.start, end: ta.end }])
    }
    for (const [key, group] of groups) {
      group.sort((a, b) => a.start - b.start)
      const parentTime = store.getAnnotation(key)?.anchors.find(a => a.type === 'time')
      const bounds = (parentTime?.type === 'time' ? parentTime : undefined) ?? tokenAt.get(key)
      // With no parent there is nothing to tile: only overlaps are settled,
      // each at the midpoint, and the gaps stay.
      const tiled = bounds ? tileTokens(group, bounds.start, bounds.end) : group.map(g => ({ start: g.start, end: g.end }))
      if (!bounds) {
        for (let i = 0; i + 1 < tiled.length; i++) {
          if (tiled[i]!.end <= tiled[i + 1]!.start) continue
          const mid = Math.max(tiled[i]!.start, Math.min(tiled[i + 1]!.end, (tiled[i]!.end + tiled[i + 1]!.start) / 2))
          tiled[i]!.end = mid
          tiled[i + 1]!.start = mid
        }
      }
      group.forEach((item, i) => {
        const at = tiled[i]!
        if (Math.abs(at.start - item.start) < 0.0005 && Math.abs(at.end - item.end) < 0.0005) return
        store.updateAnnotation(item.ann.id, {
          anchors: item.ann.anchors.map(a => a.type === 'time' ? timeAnchor(at.start, at.end) : a),
        }, USER_ORIGIN, true)
        updateChildAnnotations(item.ann.id, at.start, at.end, item.start, item.end, store)
      })
      store.setAnnotationOrder(tierId, group[0]!.ann.features.parentAnnId, group.map(g => g.ann.id))
    }
  }

  /** Run `change`, which alters the constraint of some of `changed`, and bring
   *  the annotations along:
   *   · a tier that becomes time-based gives each annotation the time it was
   *     shown at, and one that becomes a time subdivision is made to tile;
   *   · a tier that becomes symbolic drops the times, its annotations taking
   *     their place from their parent — and the time-based tiers below it
   *     (and those in `alsoSymbolic`) become symbolic subdivisions, since a
   *     symbolic tier cannot carry a time-based one. */
  function applyConstraintChange(changed: ID[], change: () => void, alsoSymbolic: ID[] = []) {
    const { store } = session
    app.pushTimelineData()
    const shown = new SvelteMap<string, { start: number; end: number }>()
    const tokenAt = new SvelteMap<string, { start: number; end: number }>()
    for (const bar of session.timelineData.bars) {
      if (bar.type === 'annotation') shown.set(bar.nodeId, { start: bar.start, end: bar.end })
      else if (bar.type === 'token') tokenAt.set(bar.nodeId, { start: bar.start, end: bar.end })
    }
    const before = new SvelteMap(store.allTiers().map(t => [t.id, store.resolveTierConstraint(t.id)] as const))
    const madeSubdivision: string[] = []
    store.transact(() => {
      change()
      const affected = new SvelteSet<ID>([...changed, ...alsoSymbolic])
      const follow = [...alsoSymbolic]
      for (const tierId of changed) {
        if (isSymbolicConstraint(store.resolveTierConstraint(tierId))) follow.push(...timedDescendants(tierId).map(t => t.id))
      }
      for (const tierId of follow) {
        const tier = store.getTier(tierId)
        if (!tier || isSymbolicConstraint(store.resolveTierConstraint(tierId))) continue
        store.updateTier(tierId, { linguisticTypeId: symbolicTwin(tier) })
        affected.add(tierId)
        for (const below of timedDescendants(tierId)) follow.push(below.id)
      }
      // An association is one per parent. A tier that would hold several
      // under one parent becomes a subdivision instead, which can.
      for (const tierId of [...affected]) {
        if (store.resolveTierConstraint(tierId) !== 'symbolic_association' || before.get(tierId) === 'symbolic_association') continue
        const perParent = new SvelteMap<string, number>()
        for (const ann of store.allAnnotations()) {
          if (ann.features.tierId !== tierId) continue
          const parentId = ann.features.parentAnnId ?? ann.features.tokenNodeId ?? ann.features.blockNodeId
          if (parentId) perParent.set(parentId, (perParent.get(parentId) ?? 0) + 1)
        }
        const tier = store.getTier(tierId)
        if (!tier || ![...perParent.values()].some(count => count > 1)) continue
        store.updateTier(tierId, { linguisticTypeId: symbolicTwin(tier) })
        madeSubdivision.push(tier.name)
      }
      // Parents first, so a child takes its time from a parent already settled.
      for (const { id: tierId } of store.allTiersOrdered()) {
        if (!affected.has(tierId)) continue
        const was = before.get(tierId)
        const now = store.resolveTierConstraint(tierId)
        if (was === now) continue
        const anns = store.allAnnotations().filter(a => a.features.tierId === tierId)
        if (!isSymbolicConstraint(now)) {
          for (const ann of anns) {
            const at = shown.get(ann.id)
            if (!at || ann.anchors.some(a => a.type === 'time')) continue
            store.updateAnnotation(ann.id, { anchors: [...ann.anchors, timeAnchor(at.start, at.end)] }, USER_ORIGIN, true)
          }
          if (now === 'time_subdivision') tileTier(tierId, tokenAt)
          continue
        }
        if (isSymbolicConstraint(was)) continue
        // A symbolic subdivision is shown in list order: make that the order in time.
        if (now === 'symbolic_subdivision') {
          const startOf = (ann: Annotation) => ann.anchors.find(a => a.type === 'time')?.start ?? Infinity
          for (const parentId of new SvelteSet(anns.map(a => a.features.parentAnnId))) {
            const ordered = store.getOrderedAnnotations(tierId, parentId)
            store.setAnnotationOrder(tierId, parentId, [...ordered].sort((a, b) => startOf(a) - startOf(b)).map(a => a.id))
          }
        }
        for (const ann of anns) {
          // With no parent to take a time from, the annotation keeps its own.
          const { parentAnnId, tokenNodeId, blockNodeId } = ann.features
          if (!parentAnnId && !tokenNodeId && !blockNodeId) continue
          if (!ann.anchors.some(a => a.type === 'time')) continue
          store.updateAnnotation(ann.id, { anchors: ann.anchors.filter(a => a.type !== 'time') }, USER_ORIGIN, true)
        }
      }
    })
    if (madeSubdivision.length > 0) {
      const names = madeSubdivision.map(name => `"${name}"`).join(', ')
      void notify(`${names} ${madeSubdivision.length === 1 ? 'has a parent' : 'have parents'} with more than one annotation, so ${madeSubdivision.length === 1 ? 'it was' : 'they were'} made a symbolic subdivision rather than an association, which allows only one per parent.`)
    }
    app.pushTimelineData()
  }

  /** Whether `tierIds` may take a constraint: a time-based one is refused,
   *  with a message, for a tier whose parent is symbolic. */
  function constraintAllowed(tierIds: ID[], constraint: TierConstraint | undefined): boolean {
    const tiers = tierIds.map(id => session.store.getTier(id)).filter((t): t is TierDef => !!t)
    const names = (list: TierDef[]) => `${list.map(t => `"${t.name}"`).join(', ')} ${list.length === 1 ? 'is' : 'are'}`
    // No constraint is for a tier that stands alone: under a parent it would
    // be neither held inside it nor carried with it.
    const dependent = tiers.filter(t => t.parentTierId)
    if (constraint === undefined && dependent.length > 0) {
      void notify(`${names(dependent)} under another tier, so needs a type that says how it sits within its parent (included in, a subdivision, or an association).`)
      return false
    }
    if (isSymbolicConstraint(constraint)) return true
    // A parent that is changing too is symbolic only if it was to stay so.
    const stuck = tiers.filter(t => !tierIds.includes(t.parentTierId ?? '') && parentIsSymbolic(t))
    if (stuck.length === 0) return true
    void notify(`${stuck.map(t => `"${t.name}"`).join(', ')} ${stuck.length === 1 ? 'is' : 'are'} under a symbolic tier, which has no times for a time-based tier to sit within. Make the parent time-based first.`)
    return false
  }

  /** Set (or clear) a linguistic type's constraint, converting the annotations
   *  of every tier of that type. */
  function setLinguisticTypeConstraint(ltId: ID, constraint: TierConstraint | undefined) {
    const tierIds = session.store.allTiers().filter(t => t.linguisticTypeId === ltId).map(t => t.id)
    if (!constraintAllowed(tierIds, constraint)) return
    applyConstraintChange(tierIds, () => {
      session.store.updateLinguisticType(ltId, { constraint } as { constraint: TierConstraint })
    })
  }

  function ctxAssignLingType() {
    assignLingTypeDlg = { open: true, tierId: ctxMenu.tierId }
    closeCtxMenu()
  }

  function ctxAssignVocab() {
    assignVocabDlg = { open: true, tierId: ctxMenu.tierId }
    closeCtxMenu()
  }

  function ctxLinkToParticipant() {
    linkParticipantDlg = { open: true, tierId: ctxMenu.tierId }
    closeCtxMenu()
  }

  function ctxToggleInlineGloss() {
    const tier = session.store.getTier(ctxMenu.tierId)
    if (!tier) { closeCtxMenu(); return }
    session.store.updateTier(tier.id, { inlineGloss: !tier.inlineGloss })
    closeCtxMenu()
  }

  function ctxEditTier() {
    editTierDlg = { open: true, tierId: ctxMenu.tierId }
    closeCtxMenu()
  }

  function confirmEditTier(vals: { name: string; participant: string }) {
    const tier = session.store.getTier(editTierDlg.tierId)
    editTierDlg = { ...editTierDlg, open: false }
    if (!tier) return
    const base = vals.name.trim()
    if (!base || tierNameError(base, vals.participant, tier.id)) return
    session.store.updateTier(tier.id, {
      name: composeTierName(base, vals.participant),
      participant: vals.participant || undefined,
    })
  }

  /** Base name of a tier (its name with the :participant suffix stripped). */
  function tierBaseName(tier: TierDef): string {
    return tier.participant && tier.name.endsWith(`:${tier.participant}`)
      ? tier.name.slice(0, -(tier.participant.length + 1))
      : tier.name
  }

  function ctxDeleteTier() {
    const tierId = ctxMenu.tierId
    const tier = session.store.getTier(tierId)
    closeCtxMenu()
    if (!tier) return
    void askConfirm(`Delete tier "${tier.name}"?`, { confirmLabel: 'Delete', danger: true }).then(ok => {
      if (ok) session.store.removeTierCascade(tierId)
    })
  }

  function ctxSegmentTier() {
    const tierId = ctxMenu.tierId
    const tier = session.store.getTier(tierId)
    if (!tier) { closeCtxMenu(); return }
    closeCtxMenu()
    const channels = session.mediaSignals.filter(s => s.kind === 'waveform' && s.waveformBins).map(s => ({ id: s.id, label: s.label, bins: s.waveformBins! }))
    segmentTierDlg = { open: true, tiers: [{ id: tierId, name: tier.name }], channels, mergedSegments: session.mergedVadSegments }
  }

  function openSegmentTierDlg() {
    const annTiers = session.tiers.filter(t => !t.parentTierId && !isTokenLtId(t.linguisticTypeId)).map(t => ({ id: t.id, name: t.name }))
    const channels = session.mediaSignals.filter(s => s.kind === 'waveform' && s.waveformBins).map(s => ({ id: s.id, label: s.label, bins: s.waveformBins! }))
    segmentTierDlg = { open: true, tiers: annTiers, channels, mergedSegments: session.mergedVadSegments }
  }

  function confirmSegmentTier(params: { tierId: string; channelId: string | null; minDuration: number; maxGap: number; replaceExisting: boolean }) {
    const { tierId, channelId, minDuration, maxGap, replaceExisting } = params
    const channels = segmentTierDlg.channels
    segmentTierDlg = { ...segmentTierDlg, open: false }

    let rawSegs: VadSegment[]
    if (channelId === null) {
      rawSegs = session.mergedVadSegments
    } else {
      const ch = channels.find(c => c.id === channelId)
      rawSegs = ch ? computeEnergyVad(ch.bins.rms, 1, ch.bins.binDuration) : []
    }

    // merge gaps and filter min duration
    const merged: VadSegment[] = []
    for (const s of rawSegs) {
      const last = merged[merged.length - 1]
      if (last && s.start - last.end <= maxGap) {
        last.end = Math.max(last.end, s.end)
      } else {
        merged.push({ start: s.start, end: s.end })
      }
    }
    const segs = merged.filter(s => s.end - s.start >= minDuration)
    if (segs.length === 0) return

    session.store.transact(() => {
      if (replaceExisting) {
        for (const ann of session.store.getOrderedAnnotations(tierId)) {
          session.store.removeAnnotation(ann.id)
        }
      } else {
        // remove only overlapping annotations
        const removed = new SvelteSet<string>()
        for (const seg of segs) {
          for (const ann of session.store.annotationsInRange(seg.start, seg.end)) {
            if (!removed.has(ann.id) && ann.features.tierId === tierId) {
              session.store.removeAnnotation(ann.id)
              removed.add(ann.id)
            }
          }
        }
      }
      for (const seg of segs) {
        // A segment takes the room there is; one with none is left out.
        const placed = session.store.placeAnnotation([timeAnchor(seg.start, seg.end)], { tierId })
        if (Array.isArray(placed)) session.store.addAnnotation('', placed, { tierId }, undefined, undefined, true)
      }
    })
  }

  function addTier() {
    addTierDlg = { open: true, participant: '', parentLaneId: '' }
  }

  function confirmAddParticipant(vals: { id: string; participant: string; annotator: string; defaultLocale: string }) {
    addParticipantDlgOpen = false
    const tierName = `utterance:${vals.id}`
    session.store.addTier(tierName, {
      participant: vals.participant || vals.id,
      ...(vals.annotator    ? { annotator:     vals.annotator }    : {}),
      ...(vals.defaultLocale ? { defaultLocale: vals.defaultLocale } : {}),
    })
  }

  function handleParticipantAdd(vals: Omit<ParticipantJSON, 'id'>): ParticipantJSON {
    const { label, ...rest } = vals
    return session.store.addParticipant(label, rest)
  }

  function handleCopyStructure(newLabel: string, source: { type: 'participant' | 'tier'; id: string }) {
    const allTiers = session.store.allTiersOrdered()
    const tiersToCopy = source.type === 'participant'
      ? allTiers.filter(t => t.participant === source.id)
      : allTiers.filter(t => t.id === source.id)
    for (const tier of tiersToCopy) {
      // Swap the participant suffix: gesture:Ann → gesture:Bob (names must stay unique)
      const base = tier.participant && tier.name.endsWith(`:${tier.participant}`)
        ? tier.name.slice(0, -(tier.participant.length + 1))
        : tier.name
      const newName = composeTierName(base, newLabel)
      if (session.store.allTiers().some(t => t.name === newName)) continue
      session.store.addTier(newName, {
        linguisticTypeId: tier.linguisticTypeId,
        participant: newLabel,
      })
    }
  }

  function handleParticipantUpdate(id: string, patch: Partial<Omit<ParticipantJSON, 'id'>>) {
    const old = session.store.getParticipant(id)
    const isRename = !!(old?.label && patch.label && old.label !== patch.label)
    if (isRename) {
      const oldLabel = old!.label
      const newLabel = patch.label!
      // Update the participant attr on all utterance nodes; tier attrs stay untouched,
      // so lane IDs re-derive as <base>:<newLabel> / utterance:<newLabel> automatically.
      session.editor?.renameParticipant(oldLabel, newLabel)
      // Store tiers scoped to this participant: swap the participant and the :suffix
      // in their names (gesture:Ann → gesture:Bob) so names stay unique and consistent.
      for (const tier of session.store.allTiers()) {
        if (tier.participant !== oldLabel) continue
        const name = tier.name.endsWith(`:${oldLabel}`)
          ? `${tier.name.slice(0, -(oldLabel.length + 1))}:${newLabel}`
          : tier.name
        session.store.updateTier(tier.id, { name, participant: newLabel })
      }
    }
    session.store.updateParticipant(id, patch)
    if (isRename) {
      // The PM doc and tiers update synchronously, but _pushTimelineData only fires via
      // syncStore microtask. Call it immediately so the timeline updates.
      app.pushTimelineData()
    }
  }

  function handleParticipantRemove(id: string) {
    session.store.removeParticipant(id)
  }

  /** Tier naming convention: participant-scoped tiers are named base:participant so
   *  names stay unique (ELAN TIER_IDs must be unique) and tiers sharing a base name
   *  across participants share a linguistic type — which is what the table merges on.
   *  A suffix equal to the base is redundant and skipped (FA1, not FA1:FA1). */
  function composeTierName(base: string, participant: string): string {
    const b = base.trim()
    return participant && participant !== b ? `${b}:${participant}` : b
  }

  /** Error message if the tier name can't be used, else null.
   *  Pass excludeTierId when editing an existing tier so its own name doesn't collide. */
  function tierNameError(base: string, participant: string, excludeTierId?: string): string | null {
    const b = base.trim()
    if (!b) return null
    if (/^(utterance|tokens)(:|$)/i.test(b)) return '"utterance" and "tokens" are reserved names'
    const full = composeTierName(b, participant)
    if (session.store.allTiers().some(t => t.name === full && t.id !== excludeTierId)) return `A tier named "${full}" already exists`
    return null
  }

  /** Find or create the LT named by the tier's base name with the given constraint.
   *  Same-base tiers across participants share this LT so table merge groups them. */
  function ensureNamedLt(base: string, constraint: TierConstraint): string {
    const existing = session.lingTypes.find(lt => lt.name === base && lt.constraint === constraint)
    if (existing) return existing.id
    return session.store.addLinguisticType(base, { constraint }).id
  }

  function confirmAddTier(vals: { name: string; participant: string; linguisticTypeId: string; constraint: TierConstraint | ''; inlineGloss: boolean; isBlockTier: boolean }) {
    if (vals.isBlockTier) {
      const base = vals.name.trim()
      if (!base || !vals.participant) return
      session.store.addTier(base, { isUttTier: true, participant: vals.participant })
      addTierDlg = { ...addTierDlg, open: false }
      app.pushTimelineData()
      return
    }
    const base = vals.name.trim()
    if (!base || tierNameError(base, vals.participant)) return
    const chosen = vals.linguisticTypeId ? session.store.getLinguisticType(vals.linguisticTypeId)?.constraint : (vals.constraint || undefined)
    if (addTierSymbolicOnly && !isSymbolicConstraint(chosen)) return
    // Under a parent, a tier needs a type that says how it sits within it.
    const underParent = addTierDlg.parentLaneId.startsWith('ann:') || addTierDlg.parentLaneId.startsWith('tokens:')
    if (underParent && chosen === undefined) {
      void notify('A tier under another needs a type that says how it sits within its parent: included in, a subdivision, or an association.')
      return
    }
    const fullName = composeTierName(base, vals.participant)
    const ltId = vals.linguisticTypeId
      || (vals.constraint ? ensureNamedLt(base, vals.constraint as TierConstraint) : undefined)
    const parentLaneId = addTierDlg.parentLaneId

    // Resolve the lt-word parent tier (if any) so we can set parentTierId correctly.
    // Named word lanes are ann:${ltWordTier.id}; generic word lanes are tokens:${blockLaneId}.
    // Generic lanes always have a real lt-word tier created on demand via ensureWordTier.
    let ltTokenParentTier: TierDef | undefined
    let annParentId: string | undefined
    if (parentLaneId.startsWith('ann:')) {
      const id = parentLaneId.slice('ann:'.length)
      ltTokenParentTier = session.tiers.find(t => t.id === id && isTokenLtId(t.linguisticTypeId))
      if (!ltTokenParentTier) annParentId = id
    } else if (parentLaneId.startsWith('tokens:')) {
      const participant = session.timelineData.lanes.find(l => l.id === parentLaneId)?.participant ?? ''
      const blockLaneId = parentLaneId.slice('tokens:'.length)
      if (participant) ltTokenParentTier = ensureWordTier(participant, blockLaneId)
    }
    const tokenParticipant = ltTokenParentTier?.participant ?? null

    const newTier = session.store.addTier(fullName, {
      ...(vals.participant  ? { participant:      vals.participant } : {}),
      ...(ltId              ? { linguisticTypeId: ltId }            : {}),
      ...(ltTokenParentTier ? { parentTierId: ltTokenParentTier.id } : {}),
      ...(annParentId       ? { parentTierId: annParentId }         : {}),
      ...(vals.inlineGloss  ? { inlineGloss: true }                 : {}),
    })
    const resolvedConstraint = session.store.resolveTierConstraint(newTier.id)
    const isSymbolic = resolvedConstraint === 'symbolic_association' || resolvedConstraint === 'symbolic_subdivision'
    const _addDoc = session.editor?.liveDoc() ?? session.currentDoc
    session.store.transact(() => {
      const isWordLane = !!(ltTokenParentTier || parentLaneId.startsWith('tokens:'))
      if (isSymbolic && !annParentId && !isWordLane && (vals.participant || vals.inlineGloss)) {
        const filterParticipant = vals.participant || null
        _addDoc.forEach((node: Node) => {
          if (node.type.name === 'utterance' && (!filterParticipant || node.attrs.participant === filterParticipant))
            session.store.addAnnotation('', [], { tierId: newTier.id, blockNodeId: node.attrs.id as ID })
        })
      }
      // Word-child annotations: named lt-word lanes (ann:ltWordId) or generic token lanes (tokens:${participant})
      if (tokenParticipant !== null && isSymbolic) {
        _addDoc.forEach((block: Node) => {
          if (block.type.name !== 'utterance' || block.attrs.participant !== tokenParticipant) return
          for (const tok of session.tokenStore.getUttTokens(block.attrs.id as ID)) {
            if (tok.kind !== 'ws')
              session.store.addAnnotation('', [], { tierId: newTier.id, tokenNodeId: tok.id })
          }
        })
      }
    })
    // Back-fill children for already-existing annotations in the parent tier
    if (annParentId && (resolvedConstraint === 'time_subdivision' || resolvedConstraint === 'symbolic_subdivision')) {
      for (const parentAnn of session.store.allAnnotations().filter(a => a.features.tierId === annParentId)) {
        app.autoPopulateChildTiers(parentAnn)
      }
    }
    if (tokenParticipant !== null && isSymbolic && !session.view.showGlosses) {
      session.view.showGlosses = true
      setGlossesVisible(true)
    }
    addTierDlg = { ...addTierDlg, open: false }
  }

  // Assign-dialog callbacks

  function confirmAssignVocab(vals: { tierId: string; vocabularyId: string }) {
    const tier = session.store.getTier(vals.tierId)
    if (tier) {
      const ltId = tier.linguisticTypeId
      const vocabPatch = vals.vocabularyId ? { vocabularyId: vals.vocabularyId } : {}
      if (ltId === DEFAULT_LT_ID) {
        const lt = session.store.addLinguisticType(tier.name, vocabPatch)
        session.store.updateTier(vals.tierId, { linguisticTypeId: lt.id })
      } else {
        session.store.updateLinguisticType(ltId, vocabPatch)
      }
    }
    assignVocabDlg = { ...assignVocabDlg, open: false }
  }

  function confirmAssignLingType(vals: { tierId: string; linguisticTypeId: string }) {
    const linguisticTypeId = vals.linguisticTypeId || DEFAULT_LT_ID
    assignLingTypeDlg = { ...assignLingTypeDlg, open: false }
    if (!constraintAllowed([vals.tierId], session.store.getLinguisticType(linguisticTypeId)?.constraint)) return
    applyConstraintChange([vals.tierId], () => {
      session.store.updateTier(vals.tierId, { linguisticTypeId })
    })
  }

  function confirmLinkParticipant(participant: string) {
    const tierId = linkParticipantDlg.tierId
    linkParticipantDlg = { ...linkParticipantDlg, open: false }
    const tier = session.store.getTier(tierId)
    if (!tier) return

    // Build utterance time index for this participant
    const doc = session.editor?.liveDoc() ?? session.currentDoc
    const utterances: Array<{ id: string; start: number; end: number }> = []
    doc.forEach((node: Node) => {
      if (node.type.name !== 'utterance' || node.attrs.participant !== participant) return
      const s: number | null = node.attrs.startTimeSeconds
      const e: number | null = node.attrs.endTimeSeconds
      if (s !== null && e !== null) utterances.push({ id: node.attrs.id as string, start: s, end: e })
    })

    // One association per utterance: each goes to the annotation that overlaps
    // it most, and an annotation to the utterance it overlaps most. Annotations
    // left without an utterance keep their own time.
    const pairs: Array<{ annId: ID; uttId: string; overlap: number }> = []
    for (const ann of session.store.allAnnotations()) {
      if (ann.features.tierId !== tierId) continue
      const ta = ann.anchors.find(a => a.type === 'time')
      if (ta?.type !== 'time') continue
      for (const utt of utterances) {
        const overlap = Math.min(utt.end, ta.end) - Math.max(utt.start, ta.start)
        if (overlap > 0) pairs.push({ annId: ann.id, uttId: utt.id, overlap })
      }
    }
    pairs.sort((a, b) => b.overlap - a.overlap)
    const linked = new SvelteMap<ID, string>()
    const taken = new SvelteSet<string>()
    for (const { annId, uttId } of pairs) {
      if (linked.has(annId) || taken.has(uttId)) continue
      linked.set(annId, uttId)
      taken.add(uttId)
    }

    // The tier becomes symbolic: the linked annotations drop their times, and
    // any time-based tiers below it become symbolic with it.
    applyConstraintChange([tierId], () => {
      session.store.updateTier(tierId, { participant, linguisticTypeId: ensureLinguisticType('symbolic_association') })
      for (const [annId, uttId] of linked) {
        session.store.updateAnnotation(annId, { features: { blockNodeId: uttId } }, USER_ORIGIN, true)
      }
    })
  }

  return {
    migrateLegacyTokenParents,
    get ctxMenu() { return ctxMenu },
    get editUttTierDlg() { return editUttTierDlg },
    set editUttTierDlg(value) { editUttTierDlg = value },
    get ctxIsAnnotationTier() { return ctxIsAnnotationTier },
    get addTierDlg() { return addTierDlg },
    get addTierSymbolicOnly() { return addTierSymbolicOnly },
    set addTierDlg(value) { addTierDlg = value },
    get addParticipantDlgOpen() { return addParticipantDlgOpen },
    set addParticipantDlgOpen(value) { addParticipantDlgOpen = value },
    get participantsDlgOpen() { return participantsDlgOpen },
    set participantsDlgOpen(value) { participantsDlgOpen = value },
    get uttTiersDlgOpen() { return uttTiersDlgOpen },
    set uttTiersDlgOpen(value) { uttTiersDlgOpen = value },
    get assignVocabDlg() { return assignVocabDlg },
    set assignVocabDlg(value) { assignVocabDlg = value },
    get assignLingTypeDlg() { return assignLingTypeDlg },
    set assignLingTypeDlg(value) { assignLingTypeDlg = value },
    get linkParticipantDlg() { return linkParticipantDlg },
    set linkParticipantDlg(value) { linkParticipantDlg = value },
    get editTierDlg() { return editTierDlg },
    set editTierDlg(value) { editTierDlg = value },
    get segmentTierDlg() { return segmentTierDlg },
    set segmentTierDlg(value) { segmentTierDlg = value },
    closeCtxMenu,
    closeTierDialogs,
    anyTierDialogOpen,
    laneBase,
    handleRenameLane,
    handleLaneContextMenu,
    ctxAddChildTier,
    ctxAddParticipantSubTier,
    ctxEditUttTier,
    confirmEditUttTier,
    getUttTiersForDialog,
    handleUttTierUpdate,
    ctxAddWordSubTier,
    ctxSetTokenTierIncludedIn,
    ctxPromoteTokenTimes,
    ctxDemoteTokenTimes,
    ctxAssignLingType,
    ctxAssignVocab,
    ctxLinkToParticipant,
    ctxToggleInlineGloss,
    ctxEditTier,
    confirmEditTier,
    tierBaseName,
    ctxDeleteTier,
    ctxSegmentTier,
    openSegmentTierDlg,
    confirmSegmentTier,
    addTier,
    confirmAddParticipant,
    handleParticipantAdd,
    handleCopyStructure,
    handleParticipantUpdate,
    handleParticipantRemove,
    tierNameError,
    confirmAddTier,
    confirmAssignVocab,
    confirmAssignLingType,
    setLinguisticTypeConstraint,
    confirmLinkParticipant,
  }
}
