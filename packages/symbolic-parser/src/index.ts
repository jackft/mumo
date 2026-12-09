// @mumo/symbolic-parser — the term language: a small, pure, total expression
// language over the document's entities. Its JS surface syntax
// (js-expr-parser / unparse), the evaluator, the reactive notebook layer
// (cells that reference each other), and the standard EvalEnv builder (env).
//
// The vocabulary it works on (TermJSON, relation and feature names) lives in
// @mumo/core (core/src/symbolic.ts) — import it from there. What the app
// makes of terms across a whole document (rows, grounding, graphs) is
// @mumo/plugin-logic. Depends on @mumo/core alone, and is one of the modules
// offered to plugins.

export { parseExpr, parseCell } from './js-expr-parser.js'
export type { ParsedCell, EntityReference } from './js-expr-parser.js'

export { unparseTerm } from './unparse.js'

export {
  evalTerm, evalWithScope, applyValue, valuesEqual,
  isBuiltin, isClosure, isTagged, SymbolicRuntimeError, recordGet,
} from './evaluator.js'
export type { EvalEnv, Value, Scope, TaggedValue, ClosureValue } from './evaluator.js'

export { buildEvalEnv } from './env.js'

export { evalCells, emptyCellResolution } from './notebook.js'
export type { Cell, CellEvaluationContext, CellDiagnostic, CellDiagnosticCode, CellEvalResult, CellResolution } from './notebook.js'
