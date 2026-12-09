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
import { askConfirm } from './ask.svelte.js'
import { timeAnchor } from './docOps.js'
import { setGlossesVisible } from '@mumo/editor'
import type { Session } from './session.svelte.js'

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
  readonly ensureWordTier: (participant: string, blockLaneId?: string) => TierDef
  readonly checkGapWarnings: (doc: Node) => void
  readonly resolveTierConstraint: (tier: TierDef) => TierConstraint | undefined
  readonly autoPopulateChildTiers: (ann: Annotation) => void
  showGlosses: boolean
  readonly ensureLinguisticType: (constraint: TierConstraint) => string
}

export function createTierEditing(session: Session, app: TierEditingDeps) {
  let ctxMenu = $state<ContextMenu>({ open: false, x: 0, y: 0, laneId: '', tierId: '', laneType: '' })
  let editUttTierDlg = $state<EditUttTierDialog>({ open: false, tierName: '', participant: '' })
  // lt-word tier lanes are ann:-prefixed but are word lanes, not annotation tiers.
  const ctxIsAnnotationTier = $derived(
    ctxMenu.laneId.startsWith('ann:') &&
    !session.tiers.some(t => t.id === ctxMenu.tierId && isTokenLtId(t.linguisticTypeId))
  )
  let addTierDlg = $state<AddTierDialog>({ open: false, participant: '', parentLaneId: '' })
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

  function ctxSetTokenTierIncludedIn(includedIn: boolean) {
    // Named token tier from EAF: tierId is already in ctxMenu.tierId (lane is ann:${id})
    // Unnamed token lane (tokens:…): resolve participant from the lane, then find/create tier
    let tierId = ctxMenu.tierId
    if (!tierId) {
      const lane = session.timelineData.lanes.find(l => l.id === ctxMenu.laneId)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const participant: string = (lane as any)?.participant ?? ''
      if (!participant) { closeCtxMenu(); return }
      const blockLaneId = ctxMenu.laneId.startsWith('tokens:') ? ctxMenu.laneId.slice('tokens:'.length) : undefined
      tierId = app.ensureWordTier(participant, blockLaneId).id
    }
    session.store.updateTier(tierId, { linguisticTypeId: includedIn ? TOKEN_LT_II_ID : TOKEN_LT_ID })
    app.pushTimelineData()
    closeCtxMenu()
  }

  function ctxPromoteTokenTimes() {
    const laneId = ctxMenu.laneId

    // Collect utterance IDs from bars (for membership only — order comes from the token store)
    const uttIds = new SvelteSet<string>()
    for (const bar of session.timelineData.bars) {
      if (bar.laneId === laneId && bar.type === 'token' && bar.parentNodeId)
        uttIds.add(bar.parentNodeId)
    }

    session.store.transact(() => {
      for (const uttId of uttIds) {
        // Tokens in utterance (textual) order — closer to the truth than sorting by bar time
        // Use the same filter as docToTimeline (kind !== 'ws') so sentinels align with
        // the actual first/last displayed bars. Filtering to word/gap only would misplace
        // the anchor when the utterance ends (or starts) with a punct token.
        const tokens = session.tokenStore.getUttTokens(uttId).filter(t => t.kind !== 'ws')
        const parentBar = session.timelineData.bars.find(b => b.nodeId === uttId)
        if (!tokens.length || !parentBar) continue
        const parentStart = +parentBar.start.toFixed(3)
        const parentEnd   = +parentBar.end.toFixed(3)
        const first = tokens[0]!
        const last = tokens[tokens.length - 1]!
        if (tokens.length == 1) {
          session.store.setTokenTime(first.id, parentStart, parentEnd)
        } else {
          // Sentinel pattern: null on one side means "inherits the utterance boundary".
          // first gets { start: parentStart, end: null } — its right edge is open,
          // docToTimeline uses the next timed token's start as this token's end.
          // last gets { start: null, end: parentEnd } — symmetrically open on the left.
          session.store.setTokenTime(first.id, parentStart, null)
          session.store.setTokenTime(last.id, null, parentEnd)
        }
      }
    })

    app.pushTimelineData()
    closeCtxMenu()
  }

  function ctxDemoteTokenTimes() {
    const laneId = ctxMenu.laneId
    for (const bar of session.timelineData.bars) {
      if (bar.laneId === laneId && bar.type === 'token')
        session.store.removeTokenTime(bar.nodeId)
    }
    app.pushTimelineData()
    app.checkGapWarnings(session.timelineDoc)
    closeCtxMenu()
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
        session.store.addAnnotation('', [timeAnchor(seg.start, seg.end)], { tierId })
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
      if (participant) ltTokenParentTier = app.ensureWordTier(participant, blockLaneId)
    }
    const tokenParticipant = ltTokenParentTier?.participant ?? null

    const newTier = session.store.addTier(fullName, {
      ...(vals.participant  ? { participant:      vals.participant } : {}),
      ...(ltId              ? { linguisticTypeId: ltId }            : {}),
      ...(ltTokenParentTier ? { parentTierId: ltTokenParentTier.id } : {}),
      ...(annParentId       ? { parentTierId: annParentId }         : {}),
      ...(vals.inlineGloss  ? { inlineGloss: true }                 : {}),
    })
    const resolvedConstraint = app.resolveTierConstraint(newTier)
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
    if (tokenParticipant !== null && isSymbolic && !app.showGlosses) {
      app.showGlosses = true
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
    session.store.updateTier(vals.tierId, { linguisticTypeId: vals.linguisticTypeId || DEFAULT_LT_ID })
    assignLingTypeDlg = { ...assignLingTypeDlg, open: false }
  }

  function confirmLinkParticipant(participant: string) {
    const tierId = linkParticipantDlg.tierId
    linkParticipantDlg = { ...linkParticipantDlg, open: false }
    const tier = session.store.getTier(tierId)
    if (!tier) return

    const ltId = app.ensureLinguisticType('symbolic_association')
    session.store.updateTier(tierId, { participant, linguisticTypeId: ltId })

    // Build utterance time index for this participant
    const doc = session.editor?.liveDoc() ?? session.currentDoc
    const uttByTime: Array<{ id: string; start: number; end: number }> = []
    doc.forEach((node: Node) => {
      if (node.type.name !== 'utterance' || node.attrs.participant !== participant) return
      const s: number | null = node.attrs.startTimeSeconds
      const e: number | null = node.attrs.endTimeSeconds
      if (s !== null && e !== null) uttByTime.push({ id: node.attrs.id as string, start: s, end: e })
    })

    // Match existing time-anchored annotations to utterances by containment, then overlap
    session.store.transact(() => {
      for (const ann of session.store.allAnnotations().filter(a => a.features.tierId === tierId)) {
        const ta = ann.anchors.find(a => a.type === 'time')
        if (!ta || ta.type !== 'time') continue
        const utt = uttByTime.find(u => u.start <= ta.start + 0.05 && u.end >= ta.end - 0.05)
          ?? uttByTime.find(u => Math.max(u.start, ta.start) < Math.min(u.end, ta.end))
        if (!utt) continue
        session.store.updateAnnotation(ann.id, {
          anchors: ann.anchors.filter(a => a.type !== 'time'),
          features: { blockNodeId: utt.id },
        }, USER_ORIGIN, true)
      }
    })
  }

  return {
    get ctxMenu() { return ctxMenu },
    get editUttTierDlg() { return editUttTierDlg },
    set editUttTierDlg(value) { editUttTierDlg = value },
    get ctxIsAnnotationTier() { return ctxIsAnnotationTier },
    get addTierDlg() { return addTierDlg },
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
    confirmLinkParticipant,
  }
}
