import type { Annotation, ArtifactJSON, EntityJSON, GroundingPolicy, ID, ParticipantJSON, Relation } from '@mumo/core'
import { DEFAULT_GROUNDING_POLICY, GROUNDING_POLICY_KEY, isGroundingPolicy } from '@mumo/core'
import { emptyCellResolution, evalCells, isBuiltin, parseCell, unparseTerm } from '@mumo/symbolic-parser'
import { FEATURE_EPISTEMIC_STATUS, FEATURE_LABEL, FEATURE_NAME, FEATURE_SOURCE, FEATURE_TERM, GROUNDING_ACT_TYPE, groundingActFields, INTERPRETATION_TYPE, hasLegacyEntityReferences, isEpistemicStatus, isSymbolicProvenanceRelation, isTerm, REL_CHALLENGED_BY, REL_PERFORMED_BY, REL_SUPPORTED_BY, termFreeNames, termReferenceSlots } from '@mumo/core'
import { commonGroundStateAt, groundingMeasures, isDerivedStatus, classifyGroundingActs, ratifierStatusAt, resolvedQuorum } from './grounding.js'
import type { Cell, CellEvaluationContext, CellResolution, EvalEnv } from '@mumo/symbolic-parser'
import type { SymbolicProvenanceRelation } from '@mumo/core'
import type { LogicAct, LogicRatifier, LogicRelationRef, LogicRelationTarget, LogicRow } from './types.js'
import { envWithReferenceAliases, referenceBindings } from './references.js'
import { formatLogicTime } from './time-format.js'

/** The measure in words, for whoever reads the readings: what "in common
 *  ground" means under this policy, and a warning when the policy cannot be
 *  met by the participants there are. */
export function describeGroundingPolicy(policy: GroundingPolicy, participantCount: number): { text: string; warning: string | null } {
  const quorum = resolvedQuorum(policy, participantCount)
  const who = policy.quorum === 'all'
    ? `all ${participantCount} participants`
    : `at least ${quorum} of ${participantCount} participant${participantCount === 1 ? '' : 's'}`
  return {
    text: `In common ground: held by ${who}, with no one in trouble and no one rejecting it.`,
    warning: quorum > participantCount
      ? `This needs ${quorum} participants and the document has ${participantCount}: nothing can reach common ground.`
      : null,
  }
}

/** The document's common-ground measure (stored as plugin data under
 *  GROUNDING_POLICY_KEY); the default when absent or malformed. */
export function storedGroundingPolicy(store: { getPluginData(key: string): unknown }): GroundingPolicy {
  const raw = store.getPluginData(GROUNDING_POLICY_KEY)
  return isGroundingPolicy(raw) ? raw : DEFAULT_GROUNDING_POLICY
}

/** A cell's transcript ANCHORING — where its mark sits, who spoke there,
 * when. Deliberately not called "grounding": grounding is the common-ground
 * vocabulary (grounding acts, ratification), anchoring is mere attachment. */
export interface LogicAnchoring {
  markId?: ID
  participant: string
  atSeconds: number | null
  text?: string
  transcriptOrder?: number
  utteranceId?: ID
  utteranceText?: string
}

export interface LogicModel {
  cells: Cell[]
  resolution: CellResolution
  rows: LogicRow[]
  relationTargets: LogicRelationTarget[]
  /** The measure in force (document policy or default), resolved once. */
  policy: GroundingPolicy
  /** Concrete participant count the quorum resolves to ('all' → every
   *  document participant, floor 2). The ONE number both the model's
   *  inCommonGround uses. */
  quorumRequired: number
  /** The measure in words (see describeGroundingPolicy). */
  policyNote: { text: string; warning: string | null }
}

export interface LogicModelInput {
  annotations: Annotation[]
  relations: Relation[]
  participants: ParticipantJSON[]
  entities: EntityJSON[]
  artifacts?: ArtifactJSON[]
  anchoringByAnnotationId: ReadonlyMap<ID, LogicAnchoring>
  env: EvalEnv
  formatValue: (value: unknown, entityNameById: Map<ID, string>) => string
  /** Document-stored common-ground measure; DEFAULT_GROUNDING_POLICY when
   *  absent/invalid. */
  policy?: GroundingPolicy
  /** Tier names, so action/event evidence can be labeled and grouped by
   *  which lane it came from (see relationTarget's tierId/tierName) — and
   *  tier participants, the default actor for annotations on that tier
   *  (the standard EAF PARTICIPANT attribute, set via the tier dialogs):
   *  a button-press on ACT's tier is ACT's conduct unless an explicit
   *  performed-by relation on the press says otherwise. */
  tiers?: Array<{ id: ID; name: string; participant?: string }>
  /** Annotations that exist only as pending suggestions (suggest mode) —
   *  their rows render as ghosts; everything else about them is computed
   *  exactly as if the suggestion were accepted. */
  pendingAnnotationIds?: ReadonlySet<ID>
}

interface DecodedCell {
  source: string
  name: string | null
  term: Cell['term'] | null
  sourceParse: ReturnType<typeof parseCell> | null
}

function relationTargets(
  annotations: Annotation[],
  participants: ParticipantJSON[],
  entities: EntityJSON[],
  artifacts: ArtifactJSON[] = [],
): LogicRelationTarget[] {
  const artifactById = new Map(artifacts.map(artifact => [artifact.id, artifact]))
  const annotationLabel = (annotation: Annotation): string => {
    const name = annotation.features[FEATURE_NAME]
    if (typeof name === 'string' && name.length > 0) return name
    const predicate = annotation.features['predicate']
    const value = annotation.features['value']
    if (typeof predicate === 'string' && (typeof value === 'string' || typeof value === 'number')) {
      return `${predicate} · ${String(value)}`
    }
    const anchor = annotation.anchors.find(candidate => candidate.type === 'artifact')
    if (anchor?.type === 'artifact') {
      const artifact = artifactById.get(anchor.artifactId)
      const page = anchor.pageIndex === undefined ? '' : ` · page ${anchor.pageIndex + 1}`
      const selection = anchor.selector?.type === 'text'
        ? ` · “${anchor.selector.exact.length > 36 ? `${anchor.selector.exact.slice(0, 35)}…` : anchor.selector.exact}”`
        : anchor.selector?.type === 'region' ? ' · region' : ''
      return `${artifact?.name ?? 'Artifact'}${page}${selection}`
    }
    return `${annotation.type} · ${annotation.id}`
  }
  return [
    ...participants.map(participant => ({
      id: participant.id, label: participant.label, kind: 'participant' as const,
      ...(participant.attrs?.['role'] ? { role: participant.attrs['role'] } : {}),
    })),
    ...entities.map(entity => ({ id: entity.id, label: entity.name, kind: 'entity' as const })),
    ...artifacts.map(artifact => ({ id: artifact.id, label: artifact.name, kind: 'artifact' as const })),
    ...annotations.map(annotation => {
      return {
        id: annotation.id,
        label: annotationLabel(annotation),
        kind: annotation.type === INTERPRETATION_TYPE ? 'cell' as const : 'annotation' as const,
      }
    }),
  ]
}

function emptyRelations(): Record<SymbolicProvenanceRelation, LogicRelationRef[]> {
  return {
    [REL_SUPPORTED_BY]: [],
    [REL_CHALLENGED_BY]: [],
  }
}

/** Build the complete, disposable Logic-panel projection from document data.
 * Nothing returned here is persisted. The notebook evaluates expressions;
 * relations carry the analyst's claims about provenance. */
export function buildLogicModel(input: LogicModelInput): LogicModel {
  const policy = input.policy ?? DEFAULT_GROUNDING_POLICY
  const quorumRequired = resolvedQuorum(policy, input.participants.length)
  const interpretations = input.annotations.filter(annotation => annotation.type === INTERPRETATION_TYPE)
  if (interpretations.length === 0) {
    return {
      cells: [],
      resolution: emptyCellResolution(),
      rows: [],
      relationTargets: relationTargets(input.annotations, input.participants, input.entities, input.artifacts),
      policy, quorumRequired, policyNote: describeGroundingPolicy(policy, input.participants.length),
    }
  }

  const entityNameById = new Map(input.entities.map(entity => [entity.id, entity.name]))
  const entityNames = new Set(input.entities.map(entity => entity.name))
  const tierNameById = new Map((input.tiers ?? []).map(tier => [tier.id, tier.name]))
  const tierParticipantByTierId = new Map((input.tiers ?? []).flatMap(tier =>
    tier.participant ? [[tier.id, tier.participant] as const] : []))
  const artifactById = new Map((input.artifacts ?? []).map(artifact => [artifact.id, artifact]))
  const participantById = new Map(input.participants.map(participant => [participant.id, participant]))
  // Label→participant resolution (tier participants and challenge speakers
  // are labels, not ids); attribute only on an unambiguous match — same
  // rule as suggestedParticipantId.
  const participantsByLabel = new Map<string, ParticipantJSON[]>()
  for (const participant of input.participants) {
    const list = participantsByLabel.get(participant.label)
    if (list) list.push(participant)
    else participantsByLabel.set(participant.label, [participant])
  }
  const soleParticipantByLabel = (label: string | undefined): ParticipantJSON | undefined => {
    const matches = label === undefined ? [] : participantsByLabel.get(label) ?? []
    return matches.length === 1 ? matches[0] : undefined
  }
  const annotationById = new Map(input.annotations.map(annotation => [annotation.id, annotation]))
  const allRelationTargets = relationTargets(input.annotations, input.participants, input.entities, input.artifacts)
  const relationTargetLabelById = new Map(allRelationTargets.map(target => [target.id, target.label]))
  // One source-keyed index built once — per-cell reference bindings and
  // action-actor lookups read from it instead of rescanning the full
  // relation list (which made this O(relations²)).
  const relationsBySourceId = new Map<ID, Relation[]>()
  for (const relation of input.relations) {
    const list = relationsBySourceId.get(relation.source)
    if (list) list.push(relation)
    else relationsBySourceId.set(relation.source, [relation])
  }
  const decodedById = new Map<ID, DecodedCell>()
  const bindingsByCellId = new Map<ID, ReturnType<typeof referenceBindings>>()
  for (const annotation of interpretations) {
    const storedSource = annotation.features[FEATURE_SOURCE]
    const source = typeof storedSource === 'string' ? storedSource : ''
    // Only this cell's own outgoing relations matter for its env aliases and
    // reference bindings — the prebuilt index avoids a full scan per cell.
    const ownRelations = relationsBySourceId.get(annotation.id) ?? []
    bindingsByCellId.set(annotation.id, referenceBindings(ownRelations, annotation.id))
    const sourceEnv = envWithReferenceAliases(input.env, ownRelations, annotation.id)
    const sourceParse = source.trim() === '' ? null : parseCell(source, sourceEnv)
    const storedName = annotation.features[FEATURE_NAME]
    const storedTerm = annotation.features[FEATURE_TERM]
    // Source can recover missing metadata from early notebook documents. If
    // both representations exist, the stored compiled term remains
    // authoritative and disagreement is diagnosed below.
    decodedById.set(annotation.id, {
      source,
      name: typeof storedName === 'string' && storedName.length > 0
        ? storedName
        : sourceParse?.diagnostics.length === 0 ? sourceParse.name : null,
      term: isTerm(storedTerm)
        ? storedTerm
        : sourceParse?.diagnostics.length === 0 ? sourceParse.term : null,
      sourceParse,
    })
  }
  const cellLabelById = new Map(interpretations.map(annotation => {
    const name = decodedById.get(annotation.id)?.name
    return [annotation.id, name ?? annotation.id] as const
  }))
  /** How a proposition is named to a reader: prose label, else its notebook
   *  name, else its id. */
  const propositionLabelById = new Map(interpretations.map(annotation => {
    const label = annotation.features[FEATURE_LABEL]
    return [annotation.id, typeof label === 'string' && label !== '' ? label : cellLabelById.get(annotation.id)!] as const
  }))

  const cells: Cell[] = []
  const contextByCellId = new Map<ID, CellEvaluationContext>()
  const entityIds = new Set(input.entities.map(entity => entity.id))
  for (const annotation of interpretations) {
    const decoded = decodedById.get(annotation.id)!
    if (!decoded.term) continue
    cells.push({
      id: annotation.id,
      name: decoded.name,
      term: decoded.term,
    })
    const atSeconds = input.anchoringByAnnotationId.get(annotation.id)?.atSeconds ?? undefined
    const bindings = bindingsByCellId.get(annotation.id)!
    const entityRefBySlot = new Map([...bindings.bySlot].filter(([slot, target]) =>
      !bindings.duplicateSlots.has(slot) && entityIds.has(target)))
    contextByCellId.set(annotation.id, {
      ...(atSeconds === undefined ? {} : { atSeconds }),
      entityRefBySlot,
    })
  }

  const resolution = evalCells(cells, input.env, contextByCellId)

  const relationTarget = (relation: Relation): LogicRelationRef => {
    const participant = participantById.get(relation.target)
    if (participant) return {
      id: relation.id, targetId: relation.target, label: participant.label, kind: 'participant',
      ...(participant.attrs?.['role'] ? { role: participant.attrs['role'] } : {}),
    }
    const entity = entityNameById.get(relation.target)
    if (entity) return { id: relation.id, targetId: relation.target, label: entity, kind: 'entity' }
    const artifact = artifactById.get(relation.target)
    if (artifact) return { id: relation.id, targetId: relation.target, label: artifact.name, kind: 'artifact' }
    const targetAnnotation = annotationById.get(relation.target)
    const artifactAnchor = targetAnnotation?.anchors.find(anchor => anchor.type === 'artifact')
    const anchoredArtifact = artifactAnchor?.type === 'artifact' ? artifactById.get(artifactAnchor.artifactId) : undefined
    const timeAnchor = targetAnnotation?.anchors.find(anchor => anchor.type === 'time')
    const rawTierId = targetAnnotation?.features['tierId']
    const tierId = typeof rawTierId === 'string' ? rawTierId : undefined
    // A plain transcript textlet (mark-anchored, not an artifact/action) —
    // anchoringByAnnotationId already resolves ANY mark-anchored
    // annotation's speaker + exact quoted span (annAnchoringByAnnId walks
    // every annotation, not just cells), so reuse it rather than falling
    // through to the generic "textlet · <id>" label.
    const textletAnchoring = targetAnnotation && !artifactAnchor && !timeAnchor
      ? input.anchoringByAnnotationId.get(targetAnnotation.id)
      : undefined
    const explicitActors = targetAnnotation ? (relationsBySourceId.get(targetAnnotation.id) ?? [])
      .filter(candidate => candidate.type === REL_PERFORMED_BY)
      .flatMap(candidate => {
        const actor = participantById.get(candidate.target)
        return actor ? [{
          id: actor.id, label: actor.label,
          ...(actor.attrs?.['role'] ? { role: actor.attrs['role'] } : {}),
        }] : []
      }) : []
    // Default actor: the tier's PARTICIPANT attribute (set in the tier
    // dialogs) — a press on ACT's button_press tier is ACT's conduct unless
    // an explicit performed-by on the press says otherwise. This is still
    // analyst-asserted attribution (they configured the tier), not an
    // inference, so it ratifies the same way.
    const tierActor = explicitActors.length === 0
      ? soleParticipantByLabel(tierId === undefined ? undefined : tierParticipantByTierId.get(tierId))
      : undefined
    const actionActors = explicitActors.length > 0 ? explicitActors : tierActor ? [{
      id: tierActor.id, label: tierActor.label,
      ...(tierActor.attrs?.['role'] ? { role: tierActor.attrs['role'] } : {}),
    }] : []
    return {
      id: relation.id,
      targetId: relation.target,
      label: cellLabelById.get(relation.target) ?? relationTargetLabelById.get(relation.target) ?? relation.target,
      kind: targetAnnotation?.type === INTERPRETATION_TYPE ? 'cell' : 'annotation',
      ...(artifactAnchor?.type === 'artifact' ? { artifactAnchor } : {}),
      ...(anchoredArtifact ? { artifactLane: { id: anchoredArtifact.id, label: anchoredArtifact.name } } : {}),
      ...(timeAnchor ? { atSeconds: timeAnchor.start, endSeconds: timeAnchor.end, isAction: true } : {}),
      ...(actionActors.length > 0 ? { actionActors } : {}),
      ...(timeAnchor && tierId ? { tierId, tierName: tierNameById.get(tierId) ?? tierId } : {}),
      // Quoted-evidence refs also carry their transcript time (no isAction
      // flag — graph projections key action lanes off isAction, not time).
      ...(textletAnchoring && textletAnchoring.atSeconds !== null ? { atSeconds: textletAnchoring.atSeconds } : {}),
      // Exact marked span when there is one; whole-utterance text for
      // utterance/token-anchored evidence (the user cited the utterance).
      // NEVER for a cited interpretation cell: cells are mark-anchored too,
      // and showing a cell's anchor quote would render a cited CLAIM as if
      // it were a cited utterance — and mis-attribute challenges to the
      // anchor's speaker (attribution from mere anchoring).
      ...((() => {
        if (targetAnnotation?.type === INTERPRETATION_TYPE) return {}
        const quote = textletAnchoring?.text ?? textletAnchoring?.utteranceText
        return quote ? { quotedText: quote, speakerLabel: textletAnchoring!.participant } : {}
      })()),
    }
  }

  const relationsBySource = new Map<ID, Record<SymbolicProvenanceRelation, LogicRelationRef[]>>()
  for (const relation of input.relations) {
    if (!isSymbolicProvenanceRelation(relation.type)) continue
    const grouped = relationsBySource.get(relation.source) ?? emptyRelations()
    grouped[relation.type].push(relationTarget(relation))
    relationsBySource.set(relation.source, grouped)
  }

  const relationsFor = (source: ID): Record<SymbolicProvenanceRelation, LogicRelationRef[]> =>
    relationsBySource.get(source) ?? emptyRelations()
  // Grounding acts, indexed by the proposition they are about and by the
  // proposition they abandon (replacement repair). An act is one
  // self-contained annotation; ids that no longer resolve are ignored.
  const interpretationIds = new Set(interpretations.map(annotation => annotation.id))
  const actFieldsById = new Map<ID, ReturnType<typeof groundingActFields>>()
  const actAnnotationsByCellId = new Map<ID, Annotation[]>()
  const replacingActsByCellId = new Map<ID, Annotation[]>()
  for (const act of input.annotations) {
    if (act.type !== GROUNDING_ACT_TYPE) continue
    const fields = groundingActFields(act.features)
    if (fields.target === null || !interpretationIds.has(fields.target)) continue
    actFieldsById.set(act.id, fields)
    const own = actAnnotationsByCellId.get(fields.target)
    if (own) own.push(act)
    else actAnnotationsByCellId.set(fields.target, [act])
    if (fields.replaces !== null && interpretationIds.has(fields.replaces)) {
      const list = replacingActsByCellId.get(fields.replaces)
      if (list) list.push(act)
      else replacingActsByCellId.set(fields.replaces, [act])
    }
  }
  /** Cited actions resolve exactly like analyst evidence (relationTarget
   *  only reads id/target), under a stable synthetic id. */
  const evidenceRefs = (actId: ID, evidence: readonly ID[]): LogicRelationRef[] => evidence
    .filter(targetId => annotationById.has(targetId))
    .map(targetId => relationTarget({ id: `${actId}:evidence:${targetId}`, type: 'evidence', source: actId, target: targetId }))

  const rows: LogicRow[] = []
  for (const annotation of interpretations) {
    const anchoring = input.anchoringByAnnotationId.get(annotation.id)
    const decoded = decodedById.get(annotation.id)!
    const { name, term } = decoded
    const bindings = bindingsByCellId.get(annotation.id) ?? referenceBindings([], annotation.id)
    const source = decoded.source || (term ? `${name ? `${name} = ` : ''}${unparseTerm(term, {
      nameById: entityNameById,
      propsById: input.env.propsById,
      entityIdBySlot: bindings.bySlot,
    })}` : '')
    const result = resolution.byCellId.get(annotation.id)
    const rawStatus = annotation.features[FEATURE_EPISTEMIC_STATUS]
    const epistemicStatus = isEpistemicStatus(rawStatus) ? rawStatus : 'unspecified'
    const relations = relationsFor(annotation.id)
    // ---- Grounding acts → everything else. Each act carries its own
    // participant and its own moment; nothing is inferred from where the
    // proposition is anchored (the anchor's speaker is only a suggestion —
    // see suggestedParticipantId).
    const toAct = (act: Annotation, abandoning: boolean): LogicAct => {
      const fields = actFieldsById.get(act.id)!
      const actor = fields.participant === null ? undefined : participantById.get(fields.participant)
      const actAnchoring = input.anchoringByAnnotationId.get(act.id)
      const evidenceActions = evidenceRefs(act.id, fields.evidence)
      const evidenceTimes = evidenceActions.flatMap(action => action.atSeconds === undefined ? [] : [action.atSeconds])
      const atSeconds = actAnchoring?.atSeconds ?? (evidenceTimes.length > 0 ? Math.min(...evidenceTimes) : null)
      // Seen from a proposition it REPLACES, the act is a rejection of it.
      const stance = abandoning ? 'disputes' as const : fields.stance
      // Who the anchor itself says did it: the one actor shared by every
      // cited action, else the speaker of where it was said. Null when the
      // anchor cannot say (untimed, unowned or mixed actions, ambiguous label).
      const actionActorIds = evidenceActions.map(action => action.actionActors?.length === 1 ? action.actionActors[0]!.id : null)
      const anchorParticipantId = evidenceActions.length > 0
        ? (actionActorIds.every(id => id !== null && id === actionActorIds[0]) ? actionActorIds[0]! : null)
        : soleParticipantByLabel(actAnchoring?.participant)?.id ?? null
      const replacesId = !abandoning && fields.replaces !== null && interpretationIds.has(fields.replaces) ? fields.replaces : null
      return {
        annId: act.id,
        participantId: actor?.id ?? null,
        participantLabel: actor?.label ?? null,
        ...(actor?.attrs?.['role'] ? { role: actor.attrs['role'] } : {}),
        participantFromAnchor: anchorParticipantId !== null && anchorParticipantId === (actor?.id ?? null),
        act: abandoning ? 'reject' as const : fields.act ?? 'acknowledge', // an unkinded act is refined below
        stance,
        computed: false, // refined below
        mode: evidenceActions.length > 0 ? 'done' as const : actAnchoring ? 'said' as const : 'untimed' as const,
        phase: stance === 'disputes' ? 'disputes' as const : stance === 'trouble' ? 'trouble' as const : 'presents' as const, // refined below
        atSeconds,
        ...(actAnchoring?.transcriptOrder === undefined ? {} : { transcriptOrder: actAnchoring.transcriptOrder }),
        ...(actAnchoring?.utteranceId ? { utteranceId: actAnchoring.utteranceId } : {}),
        ...(actAnchoring?.utteranceText ? { utteranceText: actAnchoring.utteranceText } : {}),
        ...(actAnchoring?.text ? { quotedText: actAnchoring.text } : {}),
        ...(actAnchoring?.markId ? { markId: actAnchoring.markId } : {}),
        evidenceActions,
        ...(input.pendingAnnotationIds?.has(act.id) ? { pending: true } : {}),
        ...(replacesId ? { replaces: { cellId: replacesId, label: propositionLabelById.get(replacesId) ?? replacesId } } : {}),
        ...(abandoning ? { replacedBy: { cellId: fields.target!, label: propositionLabelById.get(fields.target!) ?? fields.target! } } : {}),
      }
    }
    const acts: LogicAct[] = [
      ...(actAnnotationsByCellId.get(annotation.id) ?? []).map(act => toAct(act, false)),
      ...(replacingActsByCellId.get(annotation.id) ?? []).map(act => toAct(act, true)),
    ].sort((a, b) => (a.atSeconds ?? -Infinity) - (b.atSeconds ?? -Infinity) || (a.annId < b.annId ? -1 : a.annId > b.annId ? 1 : 0))
    // Who introduced it, who accepted, who worked it out: none of it is
    // stored — the shared rule reads it off the acts' kinds and order.
    const classified = classifyGroundingActs(
      acts.map(act => ({ ...act, act: act.replacedBy ? null : actFieldsById.get(act.annId)?.act ?? null })),
      isDerivedStatus(epistemicStatus),
    )
    acts.forEach((act, index) => Object.assign(act, classified[index]))
    const actsByParticipant = new Map<ID, LogicAct[]>()
    for (const act of acts) {
      if (act.participantId === null) continue
      const list = actsByParticipant.get(act.participantId)
      if (list) list.push(act)
      else actsByParticipant.set(act.participantId, [act])
    }
    const ratifiers: LogicRatifier[] = [...actsByParticipant.values()].map(own => ({
      participantId: own[0]!.participantId!,
      participantLabel: own[0]!.participantLabel!,
      status: ratifierStatusAt(own, Infinity) ?? 'challenged',
      evidence: own,
    })).sort((a, b) => a.participantLabel.localeCompare(b.participantLabel))
    const endState = commonGroundStateAt(ratifiers, quorumRequired, Infinity)
    const hasStandingChallenge = endState === 'contested'
    const inCommonGround = endState === 'cg'
    const diagnostics: LogicRow['diagnostics'] = resolution.diagnostics
      .filter(diagnostic => diagnostic.cellId === annotation.id)
      .map(diagnostic => ({ severity: diagnostic.severity, code: diagnostic.code, message: diagnostic.message }))

    if (decoded.sourceParse && term) {
      const parsed = decoded.sourceParse
      if (parsed.diagnostics.length > 0) {
        diagnostics.push({
          severity: 'warning',
          code: 'source-mismatch',
          message: 'stored source no longer parses; edit and save this cell to reconcile it with the compiled expression',
        })
      } else if (parsed.name !== name || JSON.stringify(parsed.term) !== JSON.stringify(term)) {
        diagnostics.push({
          severity: 'warning',
          code: 'source-mismatch',
          message: 'stored source and compiled expression disagree; edit and save this cell to reconcile them',
        })
      }
    }

    if (term) {
      for (const slot of termReferenceSlots(term)) {
        const target = bindings.bySlot.get(slot)
        if (!target || !entityIds.has(target)) diagnostics.push({
          severity: 'error', code: 'unbound-reference',
          message: `entity reference '${slot}' has no valid uses:${slot} relation`,
        })
      }
      for (const slot of bindings.duplicateSlots) diagnostics.push({
        severity: 'error', code: 'ambiguous-reference',
        message: `entity reference '${slot}' has more than one uses:${slot} relation`,
      })
      if (hasLegacyEntityReferences(term)) diagnostics.push({
        severity: 'warning', code: 'legacy-reference',
        message: 'this cell contains a legacy embedded entity ID; edit and save it to create an inspectable uses relation',
      })
      // Bare names no longer resolve to entities (see evaluator.ts's 'sym'
      // case) — only explicit entity("x") refs do. Surface the one case
      // where that silently changes a value: a free name that is neither a
      // notebook definition nor a builtin but DOES match an entity.
      for (const freeName of termFreeNames(term)) {
        if (resolution.definitionByName.has(freeName) || isBuiltin(freeName) || !entityNames.has(freeName)) continue
        diagnostics.push({
          severity: 'warning', code: 'legacy-reference',
          message: `'${freeName}' matches an entity but bare names do not resolve to entities — write entity('${freeName}')`,
        })
      }
    }

    for (const dependencyId of resolution.dependenciesByCellId.get(annotation.id) ?? []) {
      const dependencyAnchor = input.anchoringByAnnotationId.get(dependencyId)
      const dependencyAt = dependencyAnchor?.atSeconds ?? null
      const ownAt = anchoring?.atSeconds ?? null
      if (dependencyAt !== null && ownAt !== null && dependencyAt > ownAt) {
        diagnostics.push({
          severity: 'warning',
          code: 'later-anchor',
          message: `uses '${cellLabelById.get(dependencyId) ?? dependencyId}', whose evidence is anchored later (${formatLogicTime(dependencyAt)} vs ${formatLogicTime(ownAt)})`,
        })
      } else if (!dependencyAnchor || !anchoring) {
        // Name the dependency: the message doubles as the panel's each-key
        // (LogicPanel keys diagnostics on code:message), so two unanchored
        // dependencies must not produce byte-identical entries.
        diagnostics.push({
          severity: 'info',
          code: 'uncertain-time',
          message: anchoring
            ? `timing against '${cellLabelById.get(dependencyId) ?? dependencyId}' cannot be checked because it is unanchored`
            : `timing against '${cellLabelById.get(dependencyId) ?? dependencyId}' cannot be checked because this cell is unanchored`,
        })
      }
    }

    if (epistemicStatus === 'inferred' && relations[REL_SUPPORTED_BY].length === 0) {
      diagnostics.push({
        severity: 'warning',
        code: 'unsupported-inference',
        message: `${epistemicStatus} cell has no supporting evidence`,
      })
    }

    const matchingParticipants = anchoring
      ? input.participants.filter(participant => participant.label === anchoring.participant)
      : []
    rows.push({
      id: annotation.id,
      ...(anchoring?.markId ? { markId: anchoring.markId } : {}),
      participant: anchoring?.participant ?? '',
      atSeconds: anchoring?.atSeconds ?? null,
      transcriptOrder: anchoring?.transcriptOrder ?? null,
      ...(anchoring?.utteranceId ? { utteranceId: anchoring.utteranceId } : {}),
      ...(anchoring?.utteranceText ? { utteranceText: anchoring.utteranceText } : {}),
      source,
      name,
      ...(term ? {
        output: result?.error !== undefined
          ? { error: result.error }
          : { value: input.formatValue(result?.value, entityNameById) },
      } : {}),
      ...(anchoring?.text ? { anchoredText: anchoring.text } : {}),
      epistemicStatus,
      ...(matchingParticipants.length === 1 ? { suggestedParticipantId: matchingParticipants[0]!.id } : {}),
      label: ((raw: unknown) => typeof raw === 'string' && raw !== '' ? raw : null)(annotation.features[FEATURE_LABEL]),
      acts,
      ratifiers,
      groundingState: endState,
      hasStandingChallenge,
      inCommonGround,
      grounding: groundingMeasures(acts, ratifiers, quorumRequired),
      relations,
      diagnostics,
      ...(input.pendingAnnotationIds?.has(annotation.id) ? { pending: true } : {}),
    })
  }

  rows.sort((a, b) => {
    if (a.atSeconds === null && b.atSeconds !== null) return 1
    if (a.atSeconds !== null && b.atSeconds === null) return -1
    if (a.atSeconds !== null && b.atSeconds !== null && a.atSeconds !== b.atSeconds) return a.atSeconds - b.atSeconds
    if (a.transcriptOrder !== null && b.transcriptOrder !== null && a.transcriptOrder !== b.transcriptOrder) return a.transcriptOrder - b.transcriptOrder
    return a.id.localeCompare(b.id)
  })

  return {
    cells,
    resolution,
    rows,
    relationTargets: allRelationTargets,
    policy, quorumRequired, policyNote: describeGroundingPolicy(policy, input.participants.length),
  }
}

/** DYADIC common ground — grounding is relational: X is in A–B common
 *  ground iff both have standing positive evidence for it, regardless of
 *  the document's global quorum. One of many posthoc lenses over the same
 *  per-participant evidence (see also pymumo's ratification export). */
export function commonGroundBetween(row: LogicRow, participantA: ID, participantB: ID): boolean {
  const status = (id: ID) => row.ratifiers.find(r => r.participantId === id)?.status
  return status(participantA) === 'known' && status(participantB) === 'known'
}
