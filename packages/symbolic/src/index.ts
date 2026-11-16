// @mumo/symbolic — plugin-owned symbolic data and behavior. Core stores these
// JSON payloads opaquely and has no dependency on this package.
// a small, pure, total expression language over the document's entities
// (evaluator), its JS surface syntax (js-expr-parser/unparse), the
// reactive notebook layer and expression graph, plus standard EvalEnv builders
// (env). StateMachines are a separate plugin and consume no private symbolic
// execution path.

export { parseExpr, parseCell } from './js-expr-parser.js'
export type { ParsedCell, EntityReference } from './js-expr-parser.js'

export {
  T, isTerm, termFreeNames, termReferenceSlots, hasLegacyEntityReferences,
  usesRelationType, usesRelationSlot, isEpistemicStatus, isComputationTime, isSymbolicProvenanceRelation,
  INTERPRETATION_TYPE, REL_REALIZES, REL_PERFORMED_BY, REL_EXPRESSED_BY,
  REL_SUPPORTED_BY, REL_CHALLENGED_BY, REL_AVAILABLE_TO, REL_TRANSMITS_TO,
  REL_USES_PREFIX,
  SYMBOLIC_PROVENANCE_RELATIONS,
  FEATURE_TERM, FEATURE_SOURCE, FEATURE_NAME, FEATURE_EPISTEMIC_STATUS, FEATURE_COMPUTATION_TIME,
  PROP_TERM,
} from './term.js'
export type { TermJSON, EpistemicStatus, ComputationTime, SymbolicProvenanceRelation } from './term.js'

export { unparseTerm } from './unparse.js'

export {
  evalTerm, evalWithScope, applyValue, valuesEqual,
  isBuiltin, isClosure, isTagged, SymbolicRuntimeError, recordGet,
} from './evaluator.js'
export type { EvalEnv, Value, Scope, TaggedValue, ClosureValue } from './evaluator.js'

export { buildEvalEnv, stateAtFromLanes, envAt } from './env.js'

export { evalCells, emptyCellResolution } from './notebook.js'
export type { Cell, CellEvaluationContext, CellDiagnostic, CellDiagnosticCode, CellEvalResult, CellResolution } from './notebook.js'

export { buildExpressionGraph } from './computation-graph.js'
export type { ExpressionGraph, ExpressionNode, ExpressionNodeKind, ExpressionEdge } from './computation-graph.js'
