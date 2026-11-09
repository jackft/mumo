// @mumo/symbolic — the first implementation of the @mumo/plugin-api
// RuleEvaluator seam (docs/design/symbolic-state.md §4.2/§5.4): a small,
// pure, total expression language over the document's entities, plus a
// line-oriented machine DSL that compiles to a CompiledMachine.

export { tokenize } from './lexer.js'
export type { Token, TokKind } from './lexer.js'

export { parseExpr, parseMachineSource } from './parser.js'
export type { MachineSource, OnRule, AfterRule, Assign } from './parser.js'

export {
  evalTerm, evalWithScope, applyValue, valuesEqual,
  isBuiltin, isClosure, isTagged, SymbolicRuntimeError,
} from './evaluator.js'
export type { Value, Scope, TaggedValue, ClosureValue } from './evaluator.js'

export { compileMachine, symbolicEvaluator } from './machine.js'
