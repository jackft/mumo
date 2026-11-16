import type { Annotation, ArtifactJSON, EntityJSON, ID, ParticipantJSON, Relation } from '@mumo/core'
import {
  buildExpressionGraph,
  emptyCellResolution,
  evalCells,
  FEATURE_EPISTEMIC_STATUS,
  FEATURE_COMPUTATION_TIME,
  FEATURE_NAME,
  FEATURE_SOURCE,
  FEATURE_TERM,
  INTERPRETATION_TYPE,
  hasLegacyEntityReferences,
  isEpistemicStatus,
  isComputationTime,
  isSymbolicProvenanceRelation,
  isTerm,
  parseCell,
  REL_AVAILABLE_TO,
  REL_CHALLENGED_BY,
  REL_EXPRESSED_BY,
  REL_PERFORMED_BY,
  REL_SUPPORTED_BY,
  REL_TRANSMITS_TO,
  termReferenceSlots,
  unparseTerm,
} from '@mumo/symbolic'
import type {
  Cell,
  CellEvaluationContext,
  CellResolution,
  EvalEnv,
  ExpressionGraph,
  SymbolicProvenanceRelation,
} from '@mumo/symbolic'
import type { LogicRelationRef, LogicRelationTarget, LogicRow } from './types.js'
import { envWithReferenceAliases, referenceBindings } from './references.js'
import { formatLogicTime } from './time-format.js'

export interface LogicGrounding {
  markId?: ID
  participant: string
  atSeconds: number
  text?: string
  transcriptOrder?: number
  utteranceId?: ID
  utteranceText?: string
}

export interface LogicModel {
  cells: Cell[]
  resolution: CellResolution
  graph: ExpressionGraph
  rows: LogicRow[]
  relationTargets: LogicRelationTarget[]
}

export interface LogicModelInput {
  annotations: Annotation[]
  relations: Relation[]
  participants: ParticipantJSON[]
  entities: EntityJSON[]
  artifacts?: ArtifactJSON[]
  groundingByAnnotationId: ReadonlyMap<ID, LogicGrounding>
  env: EvalEnv
  formatValue: (value: unknown, entityNameById: Map<ID, string>) => string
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
    [REL_PERFORMED_BY]: [],
    [REL_EXPRESSED_BY]: [],
    [REL_AVAILABLE_TO]: [],
    [REL_SUPPORTED_BY]: [],
    [REL_CHALLENGED_BY]: [],
  }
}

/** Build the complete, disposable Logic-panel projection from document data.
 * Nothing returned here is persisted. The notebook evaluates expressions;
 * relations carry the analyst's claims about provenance and availability. */
export function buildLogicModel(input: LogicModelInput): LogicModel {
  const interpretations = input.annotations.filter(annotation => annotation.type === INTERPRETATION_TYPE)
  if (interpretations.length === 0) {
    return {
      cells: [],
      resolution: emptyCellResolution(),
      graph: { nodes: [], edges: [] },
      rows: [],
      relationTargets: relationTargets(input.annotations, input.participants, input.entities, input.artifacts),
    }
  }

  const entityNameById = new Map(input.entities.map(entity => [entity.id, entity.name]))
  const artifactById = new Map((input.artifacts ?? []).map(artifact => [artifact.id, artifact]))
  const participantById = new Map(input.participants.map(participant => [participant.id, participant]))
  const annotationById = new Map(input.annotations.map(annotation => [annotation.id, annotation]))
  const allRelationTargets = relationTargets(input.annotations, input.participants, input.entities, input.artifacts)
  const relationTargetLabelById = new Map(allRelationTargets.map(target => [target.id, target.label]))
  const relationTargetById = new Map(allRelationTargets.map(target => [target.id, target]))
  const availabilityFor = (sourceId: ID): { reachable: Set<ID>; edges: LogicRow['availabilityEdges'] } => {
    const reachable = new Set<ID>([sourceId])
    const edges: LogicRow['availabilityEdges'] = []
    const queue = [sourceId]
    while (queue.length > 0) {
      const source = queue.shift()!
      for (const relation of input.relations) {
        if (relation.source !== source || (relation.type !== REL_TRANSMITS_TO && relation.type !== REL_AVAILABLE_TO)) continue
        edges.push({
          id: relation.id, type: relation.type, sourceId: source, targetId: relation.target,
          sourceLabel: relationTargetLabelById.get(source) ?? source,
          targetLabel: relationTargetLabelById.get(relation.target) ?? relation.target,
        })
        if (relation.type === REL_TRANSMITS_TO && !reachable.has(relation.target)) {
          reachable.add(relation.target); queue.push(relation.target)
        }
      }
    }
    return { reachable, edges }
  }
  const decodedById = new Map<ID, DecodedCell>()
  for (const annotation of interpretations) {
    const storedSource = annotation.features[FEATURE_SOURCE]
    const source = typeof storedSource === 'string' ? storedSource : ''
    const sourceEnv = envWithReferenceAliases(input.env, input.relations, annotation.id)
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

  const cells: Cell[] = []
  const contextByCellId = new Map<ID, CellEvaluationContext>()
  const bindingsByCellId = new Map<ID, ReturnType<typeof referenceBindings>>()
  const entityIds = new Set(input.entities.map(entity => entity.id))
  const computationTimeByCellId = new Map(interpretations.flatMap(annotation => {
    const value = annotation.features[FEATURE_COMPUTATION_TIME]
    return isComputationTime(value) ? [[annotation.id, value] as const] : []
  }))
  for (const annotation of interpretations) {
    const decoded = decodedById.get(annotation.id)!
    if (!decoded.term) continue
    cells.push({
      id: annotation.id,
      name: decoded.name,
      term: decoded.term,
    })
    const atSeconds = input.groundingByAnnotationId.get(annotation.id)?.atSeconds
    const bindings = referenceBindings(input.relations, annotation.id)
    bindingsByCellId.set(annotation.id, bindings)
    const entityRefBySlot = new Map([...bindings.bySlot].filter(([slot, target]) =>
      !bindings.duplicateSlots.has(slot) && entityIds.has(target)))
    contextByCellId.set(annotation.id, {
      ...(atSeconds === undefined ? {} : { atSeconds }),
      entityRefBySlot,
    })
  }

  const resolution = evalCells(cells, input.env, contextByCellId)
  const graph = buildExpressionGraph(cells, resolution)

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
    const actionActors = targetAnnotation ? input.relations
      .filter(candidate => candidate.source === targetAnnotation.id && candidate.type === REL_PERFORMED_BY)
      .flatMap(candidate => {
        const actor = participantById.get(candidate.target)
        return actor ? [{
          id: actor.id, label: actor.label,
          ...(actor.attrs?.['role'] ? { role: actor.attrs['role'] } : {}),
        }] : []
      }) : []
    return {
      id: relation.id,
      targetId: relation.target,
      label: cellLabelById.get(relation.target) ?? relationTargetLabelById.get(relation.target) ?? relation.target,
      kind: targetAnnotation?.type === INTERPRETATION_TYPE ? 'cell' : 'annotation',
      ...(artifactAnchor?.type === 'artifact' ? { artifactAnchor } : {}),
      ...(anchoredArtifact ? { artifactLane: { id: anchoredArtifact.id, label: anchoredArtifact.name } } : {}),
      ...(timeAnchor ? { atSeconds: timeAnchor.start, endSeconds: timeAnchor.end, isAction: true } : {}),
      ...(actionActors.length > 0 ? { actionActors } : {}),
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

  const rows: LogicRow[] = []
  for (const annotation of interpretations) {
    const grounding = input.groundingByAnnotationId.get(annotation.id)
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
    const computationTime = computationTimeByCellId.get(annotation.id) ?? null
    const relations = relationsFor(annotation.id)
    const availability = availabilityFor(annotation.id)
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
    }

    for (const dependencyId of resolution.dependenciesByCellId.get(annotation.id) ?? []) {
      const dependencyComputation = computationTimeByCellId.get(dependencyId)
      if (dependencyComputation && computationTime && dependencyComputation.end > computationTime.start) {
        diagnostics.push({
          severity: 'warning', code: 'later-computation',
          message: `uses '${cellLabelById.get(dependencyId) ?? dependencyId}', whose claimed computation ends later (${formatLogicTime(dependencyComputation.end)} vs ${formatLogicTime(computationTime.start)})`,
        })
      }
      const dependencyAnchor = input.groundingByAnnotationId.get(dependencyId)
      if (dependencyAnchor && grounding && dependencyAnchor.atSeconds > grounding.atSeconds) {
        diagnostics.push({
          severity: 'warning',
          code: 'later-anchor',
          message: `uses '${cellLabelById.get(dependencyId) ?? dependencyId}', whose evidence is anchored later (${formatLogicTime(dependencyAnchor.atSeconds)} vs ${formatLogicTime(grounding.atSeconds)})`,
        })
      } else if (!dependencyAnchor || !grounding) {
        diagnostics.push({
          severity: 'info',
          code: 'uncertain-time',
          message: 'dependency timing cannot be checked because one cell is unanchored',
        })
      }

    }

    if ((epistemicStatus === 'inferred' || epistemicStatus === 'hypothesis') && relations[REL_SUPPORTED_BY].length === 0) {
      diagnostics.push({
        severity: 'warning',
        code: 'unsupported-inference',
        message: `${epistemicStatus} cell has no supporting evidence`,
      })
    }

    const matchingParticipants = grounding
      ? input.participants.filter(participant => participant.label === grounding.participant)
      : []
    rows.push({
      id: annotation.id,
      ...(grounding?.markId ? { markId: grounding.markId } : {}),
      participant: grounding?.participant ?? '',
      atSeconds: grounding?.atSeconds ?? null,
      transcriptOrder: grounding?.transcriptOrder ?? null,
      ...(grounding?.utteranceId ? { utteranceId: grounding.utteranceId } : {}),
      ...(grounding?.utteranceText ? { utteranceText: grounding.utteranceText } : {}),
      source,
      name,
      ...(term ? {
        output: result?.error !== undefined
          ? { error: result.error }
          : { value: input.formatValue(result?.value, entityNameById) },
      } : {}),
      ...(grounding?.text ? { anchoredText: grounding.text } : {}),
      epistemicStatus,
      computationTime,
      ...(matchingParticipants.length === 1 ? { suggestedParticipantId: matchingParticipants[0]!.id } : {}),
      relations,
      availabilityEdges: availability.edges,
      availabilitySources: [...availability.reachable].flatMap(id => {
        const target = relationTargetById.get(id)
        return target ? [target] : id === annotation.id ? [{ id, label: name ?? id, kind: 'cell' as const }] : []
      }),
      diagnostics,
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
    graph,
    rows,
    relationTargets: allRelationTargets,
  }
}
