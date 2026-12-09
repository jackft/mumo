// The Logic plugin: propositions, grounding acts and common ground, as a
// plugin. Everything it does goes through the plugin contract — its tabs,
// asking the user to point at the transcript, the "Add proposition…" menu
// entry, what a removal takes with it, and how its annotations are named —
// so anything here is something another plugin could do too.
//
// The view model (../model.ts and friends) is pure; this file binds it to a
// document and to the panels.
import { mount, unmount } from 'svelte'
import type { Node as ProseMirrorNode } from 'prosemirror-model'
import type { Annotation, AnnotationJSON, AnnotationPatch, EpistemicStatus, GroundingActKind, ID, RelationJSON, SymbolicProvenanceRelation } from '@mumo/core'
import {
  FEATURE_EPISTEMIC_STATUS, FEATURE_LABEL, FEATURE_NAME, FEATURE_SOURCE, GROUNDING_ACT_TYPE, INTERPRETATION_TYPE,
  REL_PERFORMED_BY, REL_SUPPORTED_BY, DEFAULT_GROUNDING_POLICY,
  getMarkRawText, groundingActFields, markAnchorOf, pendingAddSuggestion, relationsWithPending,
} from '@mumo/core'
import type { MumoPlugin, PluginContext, TranscriptPick, Unsub } from '@mumo/plugin-api'
import { PLUGIN_API_VERSION, stateAtFromLanes } from '@mumo/plugin-api'
import { buildEvalEnv, isClosure, isTagged } from '@mumo/symbolic-parser'
import { annAnchoringByAnnId, computationsByParticipant, type AnnAnchoring } from '../attribution.js'
import { buildEntityViews, type EntityView } from '../appearances.js'
import { addGroundingAct, placeGroundingAct, updateGroundingAct } from '../grounding-writes.js'
import type { LogicDocument } from '../grounding-writes.js'
import { buildLogicModel, storedGroundingPolicy, type LogicModel } from '../model.js'
import { commitProposition } from '../proposition-writes.js'
import type { CellFillMode, LogicActions } from '../types.js'
import EntitiesTab from './EntitiesTab.svelte'
import LogicTab from './LogicTab.svelte'

export const LOGIC_PLUGIN_ID = 'mumo.logic'
const LOGIC_PANEL = 'logic'
const ENTITIES_PANEL = 'entities'

export interface LogicPluginOptions {
  /** Open the app's entity manager, at one entity or in general. */
  onManageEntities?: (entityId: ID | null) => void
}

const EMPTY_MODEL: LogicModel = {
  cells: [],
  resolution: { byCellId: new Map(), definitionByName: new Map(), dependenciesByCellId: new Map(), diagnostics: [] },
  rows: [],
  relationTargets: [],
  policy: DEFAULT_GROUNDING_POLICY,
  quorumRequired: 2,
  policyNote: { text: '', warning: null },
}

/** What the panels render: replaced wholesale on every rebuild. */
export class LogicState {
  model = $state.raw<LogicModel>(EMPTY_MODEL)
  entityViews = $state.raw<EntityView[]>([])
  /** Armed by "+ add" on a relation or an act's "place…": the next thing
   *  the user points at fulfils it. */
  fill = $state<CellFillMode | null>(null)
  /** A just-created proposition, which the panel focuses once. */
  autoFocusCellId = $state<ID | null>(null)
  playhead = $state(0)
  /** View ▸ Logic panel: offer the Logic tab even on a document with no
   *  propositions yet. Content always reveals it. */
  alwaysShow = $state(false)
}

// "Logic panel" is a preference of this machine, not of the document.
const ALWAYS_SHOW_KEY = 'mumolia:showLogic'
function readAlwaysShow(): boolean {
  try { return localStorage.getItem(ALWAYS_SHOW_KEY) === 'true' } catch { return false }
}
function writeAlwaysShow(on: boolean): void {
  try { localStorage.setItem(ALWAYS_SHOW_KEY, String(on)) } catch { /* no storage: the choice lasts for this session */ }
}

/** A term's evaluated value for the output cells: entity ids by name, a
 *  closure as "<function>" (not its internals). */
function prettyValue(v: unknown, nameById: Map<string, string>): string {
  if (isClosure(v as Parameters<typeof isClosure>[0])) return '<function>'
  if (isTagged(v as Parameters<typeof isTagged>[0])) {
    const tagged = v as { tag: string; args: unknown[] }
    return tagged.args.length === 0 ? tagged.tag : `${tagged.tag}(${tagged.args.map(a => prettyValue(a, nameById)).join(',')})`
  }
  if (typeof v === 'string') return nameById.get(v) ?? JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(x => prettyValue(x, nameById)).join(', ')}]`
  return JSON.stringify(v)
}

const truncate = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const ACT_VERB = { introduce: 'introduces', acknowledge: 'acknowledges', trouble: 'signals trouble with', reject: 'rejects' } as const

export function logicPlugin(options: LogicPluginOptions = {}): MumoPlugin {
  return {
    id: LOGIC_PLUGIN_ID,
    apiVersion: PLUGIN_API_VERSION,
    name: 'Logic',
    version: '1.0.0',
    activate(ctx) { activate(ctx, options) },
  }
}

function activate(ctx: PluginContext, options: LogicPluginOptions): void {
  const { store, transcript } = ctx
  const logic = new LogicState()
  logic.alwaysShow = readAlwaysShow()
  const mode = () => ({ suggest: ctx.write.suggesting() })
  /** What the Logic writers work on. */
  const logicDoc: LogicDocument = { store, write: ctx.write }

  // ── the model ────────────────────────────────────────────────────────────

  let shown = { logic: false, entities: false }

  function refresh(): void {
    // A document that uses none of this costs nothing: no propositions or
    // acts (live or suggested) and no entities means nothing to model.
    if (!hasContent()) {
      if (logic.model !== EMPTY_MODEL) logic.model = EMPTY_MODEL
      if (logic.entityViews.length > 0) logic.entityViews = []
      announceTabs()
      return
    }
    const doc = transcript.doc()
    const { annotations, relations, pendingAnnotationIds } = withPendingSuggestions()
    // The app's transcript is a real ProseMirror document; the contract
    // types it structurally.
    const anchoring = doc
      ? annAnchoringByAnnId(doc as unknown as ProseMirrorNode, store, { annotations, textAt: anchor => transcript.textAt(anchor) })
      : new Map<ID, AnnAnchoring>()
    const anchoringWithText = new Map([...anchoring].map(([annotationId, value]) => [annotationId, {
      ...value,
      ...(doc && value.markId ? { text: getMarkRawText(doc, value.markId) } : {}),
    }]))
    const tiers = store.allTiersOrdered()
    logic.model = buildLogicModel({
      annotations,
      relations,
      participants: store.allParticipants(),
      entities: store.allEntities(),
      artifacts: store.allArtifacts(),
      anchoringByAnnotationId: anchoringWithText,
      env: { ...buildEvalEnv(store), stateAt: stateAtFromLanes(ctx.ui.lanes()) },
      formatValue: prettyValue,
      policy: storedGroundingPolicy(store),
      tiers: tiers.map(t => ({ id: t.id, name: t.name, ...(t.participant ? { participant: t.participant } : {}) })),
      pendingAnnotationIds,
    })
    logic.entityViews = store.allEntities().length === 0 ? [] : buildEntityViews({
      entities: store.allEntities(), annotations, relations,
      artifacts: store.allArtifacts(),
      anchoringByAnnotationId: anchoringWithText,
      propositionLabelById: new Map(logic.model.rows.map(row => [row.id, row.label ?? row.name ?? 'proposition'])),
      tiers: tiers.map(t => ({ id: t.id, ...(t.participant ? { participant: t.participant } : {}) })),
    })
    announceTabs()
  }

  /** The document AS IF every pending suggestion were accepted: suggested
   *  additions are there (flagged, so the panels draw them as ghosts),
   *  suggested edits are applied, suggested removals are gone — a
   *  proposition taking its acts with it. Accepting a suggestion therefore
   *  changes nothing in the panels; it only makes it real. */
  function withPendingSuggestions(): { annotations: AnnotationJSON[]; relations: RelationJSON[]; pendingAnnotationIds: Set<ID> } {
    const pendingAnnotationIds = new Set<ID>()
    const suggestions = store.allSuggestions()
    if (suggestions.length === 0) return { annotations: store.allAnnotations(), relations: store.allRelations(), pendingAnnotationIds }
    const patchById = new Map<ID, AnnotationPatch>()
    const added: AnnotationJSON[] = []
    const removed = new Set<ID>()
    for (const { change } of suggestions) {
      if (change.type === 'annotation:add' || change.type === 'textlet:add') {
        added.push(change.annotation)
        pendingAnnotationIds.add(change.annotation.id)
      } else if (change.type === 'annotation:update') {
        patchById.set(change.annotationId, change.patch)
      } else if (change.type === 'annotation:delete') {
        for (const id of store.removedWith(change.annotationId)) removed.add(id)
      } else if (change.type === 'textlet:delete') {
        removed.add(change.textletId)
      }
    }
    const annotations = [...store.allAnnotations().filter(annotation => !removed.has(annotation.id)).map(annotation => {
      const patch = patchById.get(annotation.id)
      if (!patch) return annotation
      const features = Object.fromEntries(Object.entries({ ...annotation.features, ...(patch.features ?? {}) })
        .filter(([, value]) => value !== undefined))
      return { ...annotation, features, anchors: patch.anchors ?? annotation.anchors }
    }), ...added]
    const relations = relationsWithPending(store).filter(relation => !removed.has(relation.source) && !removed.has(relation.target))
    return { annotations, relations, pendingAnnotationIds }
  }

  const OWN_TYPES = new Set([INTERPRETATION_TYPE, GROUNDING_ACT_TYPE])
  function hasContent(): boolean {
    if (store.allEntities().length > 0) return true
    if (store.allAnnotations().some(annotation => OWN_TYPES.has(annotation.type))) return true
    return store.allSuggestions().some(s =>
      (s.change.type === 'annotation:add' || s.change.type === 'textlet:add') && OWN_TYPES.has(s.change.annotation.type))
  }

  /** Tabs come and go with content; tell the app only when that flips. */
  function announceTabs(): void {
    const now = { logic: showLogic(), entities: logic.entityViews.length > 0 }
    if (now.logic !== shown.logic || now.entities !== shown.entities) { shown = now; ctx.ui.refresh() }
  }

  const showLogic = (): boolean =>
    logic.model.rows.length > 0 || logic.fill !== null || logic.autoFocusCellId !== null || logic.alwaysShow

  // One rebuild per batch of changes — to the store, the transcript, or
  // other plugins' lanes (a cell's state("machine.var") reads those).
  ctx.onChange(refresh)
  ctx.time.onTick(seconds => { logic.playhead = seconds })
  refresh()

  // ── pointing at things ───────────────────────────────────────────────────

  let disarm: Unsub | null = null

  function arm(fill: CellFillMode, prompt: string): void {
    disarm?.()
    logic.fill = fill
    disarm = transcript.requestPick({
      prompt,
      // An act happens in the talk or in the action; it is not a region of
      // an artifact.
      ...(fill.kind === 'act' ? { accepts: ['text', 'mark', 'token', 'utterance', 'annotations'] as const } : {}),
      onPick: pick => { fulfil(fill, pick, prompt) },
      onCancel: () => { if (logic.fill === fill) { logic.fill = null; disarm = null } },
    })
    ctx.ui.refresh()
  }

  function cancelFill(): void {
    disarm?.()
    disarm = null
    logic.fill = null
  }

  function fulfil(fill: CellFillMode, pick: TranscriptPick, prompt: string): void {
    logic.fill = null
    disarm = null
    if (fill.kind === 'relation') fulfilRelation(fill, pick)
    // A miss (an action with no time cannot evidence an act) stays armed.
    else if (!fulfilAct(fill.actId, pick)) arm(fill, prompt)
  }

  const uniqueParticipant = (label: string | null): ID | null => {
    const matches = label ? store.allParticipants().filter(participant => participant.label === label) : []
    return matches.length === 1 ? matches[0]!.id : null
  }

  /** New evidence for an armed relation: an annotation of `type` at
   *  `anchors`, and the relation from the proposition to it. */
  function addRelationEvidence(fill: CellFillMode & { kind: 'relation' }, type: string, anchors: Annotation['anchors'], features: Record<string, unknown>): void {
    ctx.write.transact(() => {
      ctx.write.addRelation(fill.relationType, fill.cellId, ctx.write.add(type, anchors, features))
    })
  }

  function fulfilRelation(fill: CellFillMode & { kind: 'relation' }, pick: TranscriptPick): void {
    if (pick.kind === 'annotations') {
      const ids = pick.ids.filter(id => id !== fill.cellId)
      ctx.write.transact(() => { for (const id of ids) ctx.write.addRelation(fill.relationType, fill.cellId, id) })
      return
    }
    if (pick.kind === 'artifact') {
      ctx.write.addRelation(fill.relationType, fill.cellId, pick.annotationId)
      return
    }
    if (pick.kind === 'utterance') {
      addRelationEvidence(fill, 'utterance', [{ type: 'utterance', uttId: pick.utteranceId }], { utteranceId: pick.utteranceId })
      return
    }
    if (pick.kind === 'token') {
      addRelationEvidence(fill, 'token',
        [{ type: 'token', tokenId: pick.tokenId }, { type: 'utterance', uttId: pick.utteranceId }],
        { tokenId: pick.tokenId, utteranceId: pick.utteranceId })
      return
    }
    const where = pick.utteranceId ? { utteranceId: pick.utteranceId } : {}
    if (pick.kind === 'mark') {
      // A click on an existing span: cite what is already there, if anything
      // other than our own propositions and acts is.
      const existing = store.byMarkId(pick.markId).find(ann => !OWN_TYPES.has(ann.type))
      if (existing) ctx.write.addRelation(fill.relationType, fill.cellId, existing.id)
      else addRelationEvidence(fill, 'textlet', [{ type: 'mark', markId: pick.markId }], where)
      return
    }
    const anchor = transcript.anchorText(pick.from, pick.to)
    if (anchor) addRelationEvidence(fill, 'textlet', [anchor], where)
  }

  /** Who did an action: its explicit performer, else the one participant
   *  its tier belongs to. */
  function actorOfAction(annotationId: ID): ID | null {
    const explicit = store.relationsFrom(annotationId).filter(r => r.type === REL_PERFORMED_BY)
    if (explicit.length === 1) return explicit[0]!.target
    const tierId = store.getAnnotation(annotationId)?.features['tierId']
    return uniqueParticipant(store.allTiersOrdered().find(tier => tier.id === tierId)?.participant ?? null)
  }

  function fulfilAct(actId: ID, pick: TranscriptPick): boolean {
    if (pick.kind === 'artifact') return false
    if (pick.kind === 'annotations') {
      // DONE: the cited actions are the act's evidence, their actor its participant.
      const ids = pick.ids.filter(id => store.getAnnotation(id)?.anchors.some(anchor => anchor.type === 'time'))
      if (ids.length === 0) return false
      const actors = new Set(ids.map(actorOfAction))
      placeAct(actId, { participantId: actors.size === 1 ? [...actors][0]! : null, evidenceIds: ids })
      return true
    }
    // SAID: anchored right there, by whoever was speaking.
    const participantId = uniqueParticipant(pick.utteranceId ? transcript.speakerOf(pick.utteranceId) : null)
    if (pick.kind === 'mark') placeAct(actId, { markId: pick.markId, participantId })
    else placeAct(actId, { range: { from: pick.from, to: pick.to }, participantId })
    return true
  }

  function placeAct(actId: ID, where: { range?: { from: number; to: number }; markId?: ID; evidenceIds?: ID[]; participantId: ID | null }): void {
    const pending = pendingAddSuggestion(store, actId)
    const current = store.getAnnotation(actId)
      ?? (pending && (pending.change.type === 'annotation:add' || pending.change.type === 'textlet:add') ? pending.change.annotation : undefined)
    if (!current) return
    const person = { participantId: where.participantId }
    const oldMark = markAnchorOf(current.anchors)
    // Asked BEFORE the write: inside the transaction the store's indexes
    // still show the act on its old span.
    const oldMarkOnlyOurs = oldMark !== undefined && store.byMarkId(oldMark.markId).every(user => user.id === actId)
    ctx.write.transact(() => {
      // Where it is said: an existing span, or the picked text (a new mark
      // when live, a word range while suggesting).
      const anchor: Annotation['anchors'][number] | null = where.markId ? { type: 'mark', markId: where.markId }
        : where.range ? transcript.anchorText(where.range.from, where.range.to) : null
      if (where.range && !anchor) return
      placeGroundingAct(logicDoc, actId, { anchors: anchor ? [anchor] : [], evidenceIds: where.evidenceIds ?? [], ...person })
      // The act has left its old span: take the mark with it if nothing
      // else is on it. (While suggesting, nothing leaves until accepted.)
      if (mode().suggest || !oldMark || !oldMarkOnlyOurs) return
      const moved = anchor?.type !== 'mark' || anchor.markId !== oldMark.markId
      if (moved) transcript.removeMark(oldMark.markId)
    })
  }

  // ── writes ───────────────────────────────────────────────────────────────

  function setFeature(id: ID, feature: string, value: unknown): void {
    ctx.write.update(id, { features: { [feature]: value } })
  }

  /** A new proposition; `firstAct` is where it was said, if it came from a
   *  transcript selection. The panel opens on it. */
  function addProposition(firstAct?: { participantId: ID | null; anchors: Annotation['anchors'] }): void {
    let id!: ID
    ctx.write.transact(() => {
      id = ctx.write.add(INTERPRETATION_TYPE, [], {})
      if (firstAct) addGroundingAct(logicDoc, id, firstAct)
    })
    logic.autoFocusCellId = id
    ctx.ui.showToolPanel(LOGIC_PANEL)
  }

  const rowName = (cellId: ID): string => logic.model.rows.find(row => row.id === cellId)?.name ?? 'the proposition'

  const actions: LogicActions = {
    commit: (id, source) => commitProposition(logicDoc, id, source),
    addCell: () => { addProposition() },
    armRelationFill: (id, relationType) => {
      arm({ kind: 'relation', cellId: id, relationType },
        `${relationType === REL_SUPPORTED_BY ? 'supporting' : 'challenging'} evidence for ${rowName(id)}`)
    },
    addAct: (id) => { addGroundingAct(logicDoc, id, { participantId: null }) },
    armAct: (id, actId) => { arm({ kind: 'act', cellId: id, actId }, `where this act about ${rowName(id)} happened`) },
    updateAct: (actId, patch: { participantId?: ID; act?: GroundingActKind; replaces?: ID | null }) => {
      updateGroundingAct(logicDoc, actId, patch)
    },
    removeAct: (actId) => {
      if (logic.fill?.kind === 'act' && logic.fill.actId === actId) cancelFill()
      ctx.write.remove(actId)
    },
    setLabel: (id, label) => { setFeature(id, FEATURE_LABEL, label.trim() === '' ? undefined : label.trim()) },
    cancelFill,
    deleteCell: (id) => {
      if (logic.fill?.cellId === id) cancelFill()
      ctx.write.remove(id)
    },
    scrollToAnchor: (markId, atSeconds) => { transcript.reveal({ markId, atSeconds }) },
    seek: (atSeconds) => { ctx.time.seek(atSeconds) },
    navigateAnnotation: (id, atSeconds) => { transcript.reveal({ annotationId: id, ...(atSeconds !== undefined ? { atSeconds } : {}) }) },
    hoverMark: (markId) => { transcript.highlightMark(markId) },
    setEpistemicStatus: (id, status: EpistemicStatus) => { setFeature(id, FEATURE_EPISTEMIC_STATUS, status) },
    addRelation: (source, type: SymbolicProvenanceRelation, target) => { ctx.write.addRelation(type, source, target) },
    removeRelation: (relationId) => { ctx.write.removeRelation(relationId) },
    setRelationType: (relationId, type) => {
      const pending = store.allSuggestions().find(s => s.change.type === 'relation:add' && s.change.relation.id === relationId)
      const relation = store.allRelations().find(r => r.id === relationId)
        ?? (pending?.change.type === 'relation:add' ? pending.change.relation : undefined)
      if (!relation || relation.type === type) return
      ctx.write.transact(() => {
        ctx.write.removeRelation(relationId)
        ctx.write.addRelation(type, relation.source, relation.target)
      })
    },
    fillRelationWithCell: (targetCellId) => {
      const fill = logic.fill
      if (fill?.kind !== 'relation' || targetCellId === fill.cellId) return
      cancelFill()
      ctx.write.addRelation(fill.relationType, fill.cellId, targetCellId)
    },
  }

  // ── what the plugin adds to the app ──────────────────────────────────────

  ctx.commands.register({
    id: 'toggle-panel',
    title: 'Logic panel',
    menu: 'view',
    checked: () => logic.alwaysShow,
    run() {
      logic.alwaysShow = !logic.alwaysShow
      writeAlwaysShow(logic.alwaysShow)
      announceTabs()
    },
  })

  // Where does computation happen, and by whom? A derived tally, printed to
  // the console: an inspection aid, not a report view.
  ctx.commands.register({
    id: 'log-attribution',
    title: 'Log computation attribution',
    menu: 'debug',
    run() {
      const doc = transcript.doc()
      if (!doc) return
      const rows = computationsByParticipant(doc as unknown as ProseMirrorNode, store)
      if (rows.length === 0) { console.log('[attribution] no interpretation annotations in this document'); return }
      console.table(rows)
    },
  })

  ctx.ui.registerToolPanel({
    id: LOGIC_PANEL,
    title: 'Logic',
    order: 60,
    when: showLogic,
    mount(el) {
      const component = mount(LogicTab, { target: el, props: { state: logic, actions } })
      // Leaving the tab abandons a half-made pick.
      return () => { cancelFill(); void unmount(component) }
    },
  })

  ctx.ui.registerToolPanel({
    id: ENTITIES_PANEL,
    title: 'Entities',
    order: 70,
    when: () => logic.entityViews.length > 0,
    mount(el) {
      const component = mount(EntitiesTab, {
        target: el,
        props: {
          state: logic,
          onNavigateAnnotation: actions.navigateAnnotation,
          onManage: options.onManageEntities ?? (() => {}),
        },
      })
      return () => { void unmount(component) }
    },
  })

  // "Add proposition…" on a selection: a proposition has no anchor of its
  // own — it sits where its first act is, so the selection becomes that
  // act, by its speaker.
  ctx.ui.registerSelectionMenuItem({
    id: 'add-proposition',
    title: 'Add proposition…',
    run: ({ from, to, utteranceId }) => {
      const anchor = transcript.anchorText(from, to)
      if (!anchor) return
      const speaker = utteranceId ? transcript.speakerOf(utteranceId) : null
      addProposition({ participantId: uniqueParticipant(speaker), anchors: [anchor] })
    },
  })

  ctx.ui.registerAnnotationLabel(describe)

  function pendingAnnotation(id: ID): AnnotationJSON | undefined {
    for (const s of store.allSuggestions()) {
      if ((s.change.type === 'annotation:add' || s.change.type === 'textlet:add') && s.change.annotation.id === id) return s.change.annotation
    }
    return undefined
  }

  function describe(annotation: AnnotationJSON): string | null {
    if (annotation.type === INTERPRETATION_TYPE) {
      const label = annotation.features[FEATURE_LABEL]
      if (typeof label === 'string' && label) return `proposition "${truncate(label, 28)}"`
      const name = annotation.features[FEATURE_NAME]
      if (typeof name === 'string' && name) return `proposition ${name}`
      const source = annotation.features[FEATURE_SOURCE]
      if (typeof source === 'string' && source.trim()) return `proposition "${truncate(source.trim(), 28)}"`
      return 'proposition'
    }
    if (annotation.type === GROUNDING_ACT_TYPE) {
      const fields = groundingActFields(annotation.features)
      const participant = fields.participant ? store.getParticipant(fields.participant) : undefined
      const about = fields.target ? store.getAnnotation(fields.target) ?? pendingAnnotation(fields.target) : undefined
      const aboutLabel = about ? describe(about) : null
      const verb = fields.act === null ? (fields.stance === 'holds' ? 'holds' : 'rejects') : ACT_VERB[fields.act]
      return `${participant?.label ?? 'someone'} ${verb}${aboutLabel ? ` ${aboutLabel.replace(/^proposition /, '')}` : ''}`
    }
    return null
  }
}
