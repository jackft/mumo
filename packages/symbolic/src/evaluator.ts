// The core calculus: evaluates TermJSON (docs/design/symbolic-state.md §3/§4.2)
// against an EvalEnv (the document's entities) and a local variable scope.
// Pure, total for well-formed input — no recursion/loops beyond finite
// map/filter over lists, so evaluation always terminates.

import type { TermJSON, ID } from '@mumo/core'
import type { EvalEnv } from '@mumo/plugin-api'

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
  '++', 'cons', 'field', 'map', 'filter', 'nth', 'length', 'dropLast', 'str', 'member',
])

export function isBuiltin(name: string): boolean { return BUILTINS.has(name) }

export function isClosure(v: Value): v is ClosureValue {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && 'params' in v
}
export function isTagged(v: Value): v is TaggedValue {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && 'tag' in v
}

const asNum = (v: Value): number => { if (typeof v !== 'number') throw new SymbolicRuntimeError(`expected a number, got ${describe(v)}`); return v }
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

function fieldOf(env: EvalEnv, v: Value, key: string): Value {
  const id = typeof v === 'string' ? v : undefined
  const props = id !== undefined ? env.propsById.get(id as ID) : undefined
  if (props && key in props) return props[key] as Value
  throw new SymbolicRuntimeError(`cannot read field '${key}' of ${describe(v)}`)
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
    case 'ref': return term.entityId
    case 'var': {
      if (scope.has(term.name)) return scope.get(term.name)!
      throw new SymbolicRuntimeError(`unbound variable '${term.name}'`)
    }
    case 'sym': {
      const id = env.entityIdByName.get(term.name)
      return id !== undefined ? id : { tag: term.name, args: [] }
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
    case '++': { // polymorphic over strings and lists, same as Haskell's ++ (String = [Char])
      const a = ev(arg(0)), b = ev(arg(1))
      return typeof a === 'string' && typeof b === 'string' ? a + b : [...asList(a), ...asList(b)]
    }
    case 'cons': return [ev(arg(0)), ...asList(ev(arg(1)))]
    case 'str': { const v = ev(arg(0)); return typeof v === 'string' ? v : String(v) }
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
    default: throw new SymbolicRuntimeError(`unknown builtin '${name}'`)
  }
}

/** Evaluate a closed term (no free variables outside its own `lam` bindings)
 *  against the document environment. This is the `RuleEvaluator.evalTerm`
 *  implementation — stored terms (sense terms, interpretation terms, rule
 *  transforms) are always closed, so an empty initial scope is correct. */
export function evalTerm(term: TermJSON, env: EvalEnv): unknown {
  return evalWithScope(term, env, new Map())
}
