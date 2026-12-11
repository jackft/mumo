// The Logic plugin's view model: everything it SHOWS about propositions,
// grounding and entities, derived from the document with no UI attached.
// The panels that render it are in ./ui (a separate entry, '@mumo/plugin-logic/ui',
// so this one stays importable without a Svelte compiler).
//
//   core      stores annotations, relations and entities, of any type
//   vocabulary  names the ones that are Logic's (this package)
//   symbolic-parser  parses and evaluates terms
//   logic     reads a whole document into rows, acts, measures and graph
//             projections (this package), and writes grounding acts back
//
// Nothing here imports Svelte or the DOM; the panels are thin renderers
// over these values.

export * from './vocabulary.js'
export { logicFileSection } from './file-section.js'
export { buildLogicModel, describeGroundingPolicy, storedGroundingPolicy, commonGroundBetween } from './model.js'
export type { LogicAnchoring, LogicModel, LogicModelInput } from './model.js'
export { ratifierStatusAt, commonGroundStateAt, resolvedQuorum, groundingMeasures, presenterIds, introducingActs, isDerivedStatus, classifyGroundingActs } from './grounding.js'
export type { ActClassification, ClassifiableActLike, CommonGroundState, GroundingActLike, GroundingMeasures, MeasuredActLike, RatifierLike, RatifierStatus } from './grounding.js'
export type {
  CellFillMode, LogicAct, LogicActions, LogicDiagnostic, LogicGroundingMeasures, LogicRatifier, LogicRelationRef, LogicRelationTarget, LogicRow,
} from './types.js'
export { annAnchoringByAnnId, computationsByParticipant, multiContributorCredit } from './attribution.js'
export type { AnnAnchoring, ComputationAttribution, ContributorCredit } from './attribution.js'
export { envWithReferenceAliases, referenceBindings, syncEntityReferences } from './references.js'
export type { ReferenceBindings } from './references.js'
export { addGroundingAct, defaultActKind, placeGroundingAct, updateGroundingAct } from './grounding-writes.js'
export type { GroundingActSpec, LogicDocument } from './grounding-writes.js'
export { commitProposition } from './proposition-writes.js'
export { relationsWithPending, suggestRelationAdd } from '@mumo/core'
export { focusNeighborhood, isForwardTransformationEdge, layoutGraph, projectGraph, transformationLaneOrder } from './graph-projections.js'
export type {
  GraphLayout, GraphProjection, PositionedProjectedNode, ProjectedEdge, ProjectedLane, ProjectedNode,
} from './graph-projections.js'
export { buildEntityViews } from './appearances.js'
export type { EntityAppearance, EntityAppearanceKind, EntityView, EntityViewsInput } from './appearances.js'
export { formatLogicTime } from './time-format.js'
