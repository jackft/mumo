// The core calculus: evaluates TermJSON (docs/design/symbolic-state.md §3/§4.2)
// against an EvalEnv (the document's entities) and a local variable scope.
// Pure, total for well-formed input — no recursion/loops beyond finite
// map/filter over lists, so evaluation always terminates.

import type { ID } from '@mumo/core'
import type { TermJSON } from '@mumo/core'
import { isTerm } from '@mumo/core'

/** The environment a term evaluates against — owned by the evaluator (this
 *  package), not the plugin contract: a plugin that never evaluates terms
 *  never sees this type. The two required fields are the document's entity
 *  environment (buildEvalEnv, env.ts); each optional field unlocks one
 *  capability and its absence disables exactly one builtin, documented per
 *  field. */
export interface EvalEnv {
  /** The document symbol table: entity name → entity id (constants). */
  entityIdByName: Map<string, ID>
  /** Per-expression durable links, decoded from the source cell's
   * `uses:<slot>` relations. When supplied, ref slots must resolve here. */
  entityRefBySlot?: ReadonlyMap<string, ID>
  /** Entity props by id (record fields in expressions, e.g. b.digit). */
  propsById: Map<ID, Record<string, unknown>>
  /** Entity ids grouped by their `type` tag — the "every entity of type X,
   *  automatically" collection (symbolic-state.md §5.4's `buttons : Set<Button>`).
   *  Optional: callers that don't need typed collections (e.g. a test's
   *  hand-built env) can omit it; `ofType` is simply unavailable there. */
  entityIdsByType?: Map<string, ID[]>
  /** The moment a term is being evaluated "as of" — what makes a
   *  time-indexed reference (`state "keypad.buf"`) denote the right thing at
   *  the right time (same term, evaluated against envs with different
   *  `atSeconds`, denotes differently — symbolic-state.md §5.4's "referring
   *  expressions are state-indexed descriptions"). Omit for a plain
   *  (time-independent) evaluation; `state` is unavailable without it. */
  atSeconds?: number
  /** Reads a named lane's value (its step-function label) as of a given
   *  time — e.g. `("keypad.buf", 12.4)`. The lane-id format and history are
   *  owned by whatever supplies this env (a plugin, over its own
   *  `StateLane[]`); the calculus only ever calls it with `atSeconds`. */
  stateAt?: (laneId: string, atSeconds: number) => unknown
  /** Resolves a document-wide notebook definition to its already-computed
   * value. The notebook owns dependency ordering; the evaluator remains a
   * pure term evaluator and does not recursively chase notebook terms. */
  resolveValue?: (name: string) => Value | undefined
}

export interface TaggedValue { tag: string; args: Value[] }
export interface ClosureValue { params: string[]; body: TermJSON; closure: Scope }
export type Value = string | number | boolean | Value[] | TaggedValue | ClosureValue
export type Scope = Map<string, Value>

export class SymbolicRuntimeError extends Error {}

// Built-in prelude. `if`/`&&`/`||` get raw (unevaluated) args so they can
// short-circuit instead of evaluating the untaken branch.
const BUILTINS = new Set([
  'if', '&&', '||', '!', 'neg',
  '+', '-', '*', '/', '==', '!=', '<', '>', '<=', '>=',
  'concat', 'cons', 'field', 'map', 'filter', 'nth', 'length', 'dropLast', 'str', 'member', 'iota',
  'ofType', 'last', 'state', 'at',
  'entity', 'symbol',
])

export function isBuiltin(name: string): boolean { return BUILTINS.has(name) }

export function isClosure(v: Value): v is ClosureValue {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- called on values from outside the type, e.g. plugin code
  return typeof v === 'object' && v !== null && !Array.isArray(v) && 'params' in v
}
export function isTagged(v: Value): v is TaggedValue {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- called on values from outside the type, e.g. plugin code
  return typeof v === 'object' && v !== null && !Array.isArray(v) && 'tag' in v
}

const asNum = (v: Value): number => { if (typeof v !== 'number') throw new SymbolicRuntimeError(`expected a number, got ${describe(v)}`); return v }
const asStr = (v: Value): string => { if (typeof v !== 'string') throw new SymbolicRuntimeError(`expected a string, got ${describe(v)}`); return v }
const asBool = (v: Value): boolean => { if (typeof v !== 'boolean') throw new SymbolicRuntimeError(`expected a boolean, got ${describe(v)}`); return v }
const asList = (v: Value): Value[] => { if (!Array.isArray(v)) throw new SymbolicRuntimeError(`expected a list, got ${describe(v)}`); return v }
const describe = (v: Value): string => (isClosure(v) ? '<function>' : JSON.stringify(v))

export function valuesEqual(a: Value, b: Value): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((x, i) => valuesEqual(x, b[i]!))
  }
  if (isTagged(a) || isTagged(b)) {
    if (!isTagged(a) || !isTagged(b) || a.tag !== b.tag || a.args.length !== b.args.length) return false
    return a.args.every((x, i) => valuesEqual(x, b.args[i]!))
  }
  if (isClosure(a) || isClosure(b)) return a === b
  return a === b
}

/** Reads an entity field. A prop value that's itself a TermJSON (for
 *  example an explicitly-authored rule entity's `term` property) evaluates in the SAME
 *  env before being returned, so `rule1.term [7,4,2,3]` just works as one
 *  application: `rule1.term` reads as a real closure, not an inert AST.
 *  This is the separation between STATING a rule (declaratively, once, on
 *  its entity) and APPLYING it (wherever an interpretation attests that
 *  application) — the rule itself needs no special "apply" builtin, plain
 *  field access plus ordinary application already composes. */
function fieldOf(env: EvalEnv, v: Value, key: string): Value {
  const id = typeof v === 'string' ? v : undefined
  const props = id !== undefined ? env.propsById.get(id) : undefined
  if (props && key in props) {
    const raw = props[key]
    return isTerm(raw) ? evalWithScope(raw, env, new Map()) : (raw as Value)
  }
  throw new SymbolicRuntimeError(`cannot read field '${key}' of ${describe(v)}`)
}

/** Reads a record value (a plain list of `[key, value]` pairs — the
 *  runtime shape a `{...}` literal produces; records
 *  get no dedicated Value variant, just this convention) at `key`.
 *  Returns the open-tag `undefined` sentinel — the SAME sentinel any
 *  unresolved bare name already evaluates to (`case 'sym'` below) — when
 *  the key isn't present, so `broken[9] === undefined` needs no new
 *  syntax to test. */
export function recordGet(record: Value, key: Value): Value {
  if (!Array.isArray(record)) return { tag: 'undefined', args: [] }
  const pair = record.find(p => Array.isArray(p) && p.length === 2 && valuesEqual(p[0]!, key))
  return pair ? (pair as Value[])[1]! : { tag: 'undefined', args: [] }
}

/** Applies a function value to arguments. A closure takes exactly its own
 *  param count per step; surplus arguments auto-curry (re-applied to
 *  whatever the first application returns) so `subst 7 8 code` works whether
 *  `subst` is one 3-param lambda or three chained 1-param lambdas — the
 *  source's curried style (`λa. λb. λc. ...`) is a style choice, not a
 *  different calling convention. */
export function applyValue(fnVal: Value, argVals: Value[], env: EvalEnv): Value {
  if (isClosure(fnVal)) {
    const take = fnVal.params.length
    if (argVals.length < take) {
      throw new SymbolicRuntimeError(`arity mismatch: expected at least ${take} argument(s), got ${argVals.length}`)
    }
    const scope = new Map(fnVal.closure)
    fnVal.params.forEach((p, i) => scope.set(p, argVals[i]!))
    const result = evalWithScope(fnVal.body, env, scope)
    const rest = argVals.slice(take)
    return rest.length > 0 ? applyValue(result, rest, env) : result
  }
  if (isTagged(fnVal)) return { tag: fnVal.tag, args: [...fnVal.args, ...argVals] }
  throw new SymbolicRuntimeError(`cannot apply a non-function value (${describe(fnVal)})`)
}

export function evalWithScope(term: TermJSON, env: EvalEnv, scope: Scope): Value {
  switch (term.kind) {
    case 'lit': return term.value
    case 'ref': {
      if ('entityId' in term) return term.entityId
      const id = env.entityRefBySlot?.get(term.slot) ??
        (env.entityRefBySlot === undefined ? env.entityIdByName.get(term.slot) : undefined)
      if (id === undefined) throw new SymbolicRuntimeError(`unbound entity reference '${term.slot}'`)
      return id
    }
    case 'var': {
      if (scope.has(term.name)) return scope.get(term.name)!
      throw new SymbolicRuntimeError(`unbound variable '${term.name}'`)
    }
    case 'sym': {
      // One entity-reference mechanism: entities are reached only through
      // explicit entity("x") refs (durable uses: relations). A bare name is
      // a notebook binding, a builtin, or an open tag — never a silent
      // entity lookup, so renaming an entity can't silently re-denote cells
      // and a definition can't shadow an entity of the same name.
      const resolved = env.resolveValue?.(term.name)
      if (resolved !== undefined) return resolved
      return { tag: term.name, args: [] }
    }
    case 'lam':
      return { params: term.params, body: term.body, closure: scope }
    case 'list':
      return term.items.map(t => evalWithScope(t, env, scope))
    case 'app': {
      const { fn, args } = term
      if (fn.kind === 'sym' && isBuiltin(fn.name)) return evalBuiltin(fn.name, args, env, scope)
      const fnVal = evalWithScope(fn, env, scope)
      return applyValue(fnVal, args.map(a => evalWithScope(a, env, scope)), env)
    }
  }
}

function evalBuiltin(name: string, rawArgs: TermJSON[], env: EvalEnv, scope: Scope): Value {
  const ev = (t: TermJSON) => evalWithScope(t, env, scope)
  const arg = (i: number): TermJSON => {
    const t = rawArgs[i]
    if (!t) throw new SymbolicRuntimeError(`'${name}' expects an argument at position ${i}`)
    return t
  }
  switch (name) {
    case 'if': return asBool(ev(arg(0))) ? ev(arg(1)) : ev(arg(2))
    case '&&': return asBool(ev(arg(0))) ? asBool(ev(arg(1))) : false
    case '||': return asBool(ev(arg(0))) ? true : asBool(ev(arg(1)))
    case '!': return !asBool(ev(arg(0)))
    case 'neg': return -asNum(ev(arg(0)))
    case '+': return asNum(ev(arg(0))) + asNum(ev(arg(1)))
    case '-': return asNum(ev(arg(0))) - asNum(ev(arg(1)))
    case '*': return asNum(ev(arg(0))) * asNum(ev(arg(1)))
    case '/': return asNum(ev(arg(0))) / asNum(ev(arg(1)))
    case '==': return valuesEqual(ev(arg(0)), ev(arg(1)))
    case '!=': return !valuesEqual(ev(arg(0)), ev(arg(1)))
    case '<': return asNum(ev(arg(0))) < asNum(ev(arg(1)))
    case '>': return asNum(ev(arg(0))) > asNum(ev(arg(1)))
    case '<=': return asNum(ev(arg(0))) <= asNum(ev(arg(1)))
    case '>=': return asNum(ev(arg(0))) >= asNum(ev(arg(1)))
    case 'concat': { // polymorphic over strings and lists, same as Haskell's ++ (String = [Char])
      const a = ev(arg(0)), b = ev(arg(1))
      return typeof a === 'string' && typeof b === 'string' ? a + b : [...asList(a), ...asList(b)]
    }
    case 'cons': return [ev(arg(0)), ...asList(ev(arg(1)))]
    case 'str': {
      const v = ev(arg(0))
      return typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : describe(v)
    }
    case 'dropLast': {
      const v = ev(arg(0))
      if (typeof v === 'string') return v.slice(0, -1)
      const l = asList(v)
      return l.slice(0, Math.max(0, l.length - 1))
    }
    case 'field': {
      const keyTerm = arg(1)
      const key = keyTerm.kind === 'lit' ? String(keyTerm.value) : ''
      return fieldOf(env, ev(arg(0)), key)
    }
    // `record[key]` (js-expr-parser.ts's computed-member desugar) — see
    // recordGet's own doc comment for the record representation and the
    // default-undefined convention.
    case 'at': return recordGet(ev(arg(0)), ev(arg(1)))
    case 'map': {
      const fnVal = ev(arg(0))
      return asList(ev(arg(1))).map(x => applyValue(fnVal, [x], env))
    }
    case 'filter': {
      const fnVal = ev(arg(0))
      return asList(ev(arg(1))).filter(x => asBool(applyValue(fnVal, [x], env)))
    }
    case 'nth': {
      const idx = asNum(ev(arg(0)))
      const list = asList(ev(arg(1)))
      const v = list[idx]
      if (v === undefined) throw new SymbolicRuntimeError(`nth: index ${idx} out of range (length ${list.length})`)
      return v
    }
    case 'length': { const v = ev(arg(0)); return typeof v === 'string' ? v.length : asList(v).length }
    case 'member': { const x = ev(arg(0)); return asList(ev(arg(1))).some(y => valuesEqual(x, y)) }
    // ι (definite description): "the X such that P(X)" — the unique element
    // of a (finite, explicit) domain list satisfying a predicate. Prototype
    // behavior throws on zero/several matches; the design (symbolic-state.md
    // §5.4) calls for this to surface as a diagnostic instead of a crash —
    // deferred until ι is wired into a caller that can collect diagnostics
    // (sense-term validation, §5.3) rather than just evaluate-to-a-value.
    case 'iota': {
      const fnVal = ev(arg(0))
      const matches = asList(ev(arg(1))).filter(x => asBool(applyValue(fnVal, [x], env)))
      if (matches.length !== 1) {
        throw new SymbolicRuntimeError(`iota: expected exactly one match, found ${matches.length}`)
      }
      return matches[0]!
    }
    // The "every entity of type X, automatically" collection (§5.4's
    // `buttons : Set<Button>`) — `ofType "button"` is its explicit, callable
    // form; `env.entityIdsByType` is optional, so this is only available
    // when the caller actually built that index (buildEvalEnv does).
    case 'ofType': {
      const typeName = asStr(ev(arg(0)))
      if (!env.entityIdsByType) throw new SymbolicRuntimeError(`ofType: this environment has no type index`)
      return env.entityIdsByType.get(typeName) ?? []
    }
    case 'entity': {
      const entityName = asStr(ev(arg(0)))
      const id = env.entityIdByName.get(entityName)
      if (id === undefined) throw new SymbolicRuntimeError(`entity: no entity named '${entityName}'`)
      return id
    }
    case 'symbol': return { tag: asStr(ev(arg(0))), args: [] }
    case 'last': {
      const l = asList(ev(arg(0)))
      if (l.length === 0) throw new SymbolicRuntimeError('last: empty list')
      return l[l.length - 1]!
    }
    // Reads a named lane's value "as of" this evaluation's `env.atSeconds` —
    // the mechanism behind "referring expressions are state-indexed
    // descriptions" (§5.4): the same term, evaluated against envs with
    // different `atSeconds`, denotes differently.
    case 'state': {
      const laneId = asStr(ev(arg(0)))
      if (env.atSeconds === undefined || !env.stateAt) {
        throw new SymbolicRuntimeError(`state: no time context — this term needs an env with atSeconds/stateAt`)
      }
      return env.stateAt(laneId, env.atSeconds) as Value
    }
    default: throw new SymbolicRuntimeError(`unknown builtin '${name}'`)
  }
}

/** Evaluate a closed term (no free variables outside its own `lam` bindings)
 *  against the document environment — stored terms (sense terms,
 *  interpretation terms, rule transforms) are always closed, so an empty
 *  initial scope is correct. */
export function evalTerm(term: TermJSON, env: EvalEnv): unknown {
  return evalWithScope(term, env, new Map())
}
