// The inverse of parseExpr (js-expr-parser.ts): TermJSON -> readable JS
// source text, close enough to what a human would have typed that
// round-tripping through an editable text field (parse -> edit -> reparse)
// feels natural. Not guaranteed to reproduce the EXACT original source
// (whitespace, which of several equivalent spellings was used) — only that
// re-parsing the output produces an equivalent term.

import type { ID } from '@mumo/core'
import type { TermJSON } from '@mumo/core'
import { isTerm } from '@mumo/core'

// Internal op names (evaluator.ts's BUILTINS) rendered as infix — keyed by
// the INTERNAL name; DISPLAY_OP translates where the JS spelling differs
// (our '==' is strict equality, so it displays as JS's '===').
const BINARY_OPS = new Set(['&&', '||', '==', '!=', '<', '>', '<=', '>=', '+', '-', '*', '/'])
const DISPLAY_OP: Record<string, string> = { '==': '===', '!=': '!==' }

const JS_IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/
const JS_RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
  'else', 'export', 'extends', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof',
  'new', 'return', 'super', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'void', 'while',
  'with', 'yield', 'let', 'static', 'enum', 'await', 'implements', 'package', 'protected',
  'interface', 'private', 'public', 'null', 'true', 'false',
])
/** A name is only safe to print bare if it is a legal, non-reserved JS
 * identifier. Other open-vocabulary symbols use explicit `symbol("...")`.
 * Strings are never overloaded as references. */
function nameOrQuoted(name: string): string {
  return JS_IDENT_RE.test(name) && !JS_RESERVED.has(name) ? name : JSON.stringify(name)
}

function symbolSource(name: string): string {
  return JS_IDENT_RE.test(name) && !JS_RESERVED.has(name) ? name : `symbol(${JSON.stringify(name)})`
}

function refEntityId(
  ref: Extract<TermJSON, { kind: 'ref' }>,
  nameById?: Map<ID, string>,
  entityIdBySlot?: ReadonlyMap<string, ID>,
): ID | undefined {
  if ('entityId' in ref) return ref.entityId
  const linked = entityIdBySlot?.get(ref.slot)
  if (linked) return linked
  for (const [id, name] of nameById ?? []) if (name === ref.slot) return id
  return undefined
}

/** Resolves entity refs to names, and (optionally) lets a field access into
 *  a term-valued prop (a rule entity's own declared PROP_TERM transform)
 *  inline that prop's actual arrow-function body instead of printing the
 *  opaque `rule.term` reference — shows how a value is computed instead of
 *  hiding the computation behind a name. */
export interface UnparseContext {
  nameById?: Map<ID, string> | undefined
  propsById?: Map<ID, Record<string, unknown>> | undefined
  /** Resolves relation-backed local ref slots when rendering or inlining. */
  entityIdBySlot?: ReadonlyMap<string, ID> | undefined
  /** Inlining a reference to itself (a cyclic rule) would recurse forever —
   *  tracked internally, never set by a caller. */
  _inlining?: Set<ID> | undefined
}

/** One level of propsById inlining: if `term` is a field access on a ref
 *  whose prop is itself a term, returns that term — the same resolution
 *  `unparseTerm`'s own `field` case performs, factored out so the
 *  precedence probe below (effectiveTerm) can see what will actually end up
 *  rendering without duplicating the condition. `_inlining` is the real
 *  cycle guard when called from the render path; omit it (as the probe
 *  does) to check the shape only. */
function inlineFieldOnce(
  term: TermJSON,
  nameById: Map<ID, string> | undefined,
  propsById: Map<ID, Record<string, unknown>> | undefined,
  entityIdBySlot: ReadonlyMap<string, ID> | undefined,
  _inlining: Set<ID> | undefined,
): TermJSON | null {
  if (term.kind !== 'app') return null
  const { fn, args } = term
  if (!(fn.kind === 'sym' && fn.name === 'field' && args.length === 2 && args[1]!.kind === 'lit')) return null
  const obj = args[0]!
  if (!propsById || obj.kind !== 'ref') return null
  const entityId = refEntityId(obj, nameById, entityIdBySlot)
  if (!entityId || _inlining?.has(entityId)) return null
  const key = String((args[1] as { kind: 'lit'; value: unknown }).value)
  const propValue = propsById.get(entityId)?.[key]
  return isTerm(propValue) ? propValue : null
}

/** What term will ACTUALLY render here once inlining is applied — wrapping
 *  decisions (isAtomic below) need this, not the pre-inlining shape, or an
 *  inlined low-precedence body (e.g. an arrow function swapped in for an
 *  opaque `rule.term`) could print without parens it actually needs. A
 *  bounded loop, not the real `_inlining` cycle guard — this is a read-only
 *  probe of the eventual shape, not a render, so a simple cap is enough. */
function effectiveTerm(term: TermJSON, ctx?: Map<ID, string> | UnparseContext): TermJSON {
  const { nameById, propsById, entityIdBySlot } = ctx instanceof Map ? { nameById: ctx } : (ctx ?? {})
  let current = term
  for (let i = 0; i < 50; i++) {
    const next = inlineFieldOnce(current, nameById, propsById, entityIdBySlot, undefined)
    if (!next) return current
    current = next
  }
  return current
}

/** An application that renders as a JS member/call expression (`.field`, or
 *  a plain call `f(a, b)`) — high JS precedence, safe unparenthesized
 *  anywhere a sub-expression is needed. Ternary (`if`), unary, and binary/
 *  logical-op applications render as low-precedence JS forms and need
 *  wrapping whenever nested inside another expression. */
function isHighPrecApp(term: Extract<TermJSON, { kind: 'app' }>): boolean {
  const { fn, args } = term
  if (fn.kind !== 'sym') return true // applying a non-symbol (e.g. a lambda result) is still a plain call
  if (fn.name === 'if' && args.length === 3) return false
  if ((fn.name === 'neg' || fn.name === '!') && args.length === 1) return false
  if (BINARY_OPS.has(fn.name) && args.length === 2) return false
  return true
}

function isAtomic(term: TermJSON, ctx?: Map<ID, string> | UnparseContext): boolean {
  const effective = effectiveTerm(term, ctx)
  switch (effective.kind) {
    case 'lit': case 'sym': case 'ref': case 'var': case 'list': return true
    case 'app': return isHighPrecApp(effective)
    case 'lam': return false
  }
}

// JS operator-precedence tiers, loosely matching the real grammar, used ONLY
// for ternary/binary/logical operand positions (field-object/unary-operand/
// callee positions are strict — isAtomic/wrap above — since almost nothing
// but a true atom/call/field is safe bare there). Lower binds looser.
const OP_TIER: Record<string, number> = {
  '||': 2, '&&': 3, '==': 4, '!=': 4, '<': 5, '>': 5, '<=': 5, '>=': 5, '+': 6, '-': 6, '*': 7, '/': 7,
}
function tier(term: TermJSON, ctx?: Map<ID, string> | UnparseContext): number {
  const t = effectiveTerm(term, ctx)
  if (t.kind === 'lam') return 0
  if (t.kind === 'app') {
    const { fn, args } = t
    if (fn.kind === 'sym') {
      if (fn.name === 'if' && args.length === 3) return 1
      if (args.length === 2 && fn.name in OP_TIER) return OP_TIER[fn.name]!
    }
  }
  return 9 // atom, or a member/call application — tight, never needs wrapping here
}
/** Wraps only when `term`'s own tier is looser than `minTier` requires —
 *  e.g. a bare `||` (tier 2) as a `&&` operand (needs >= 3) gets parens;
 *  as another `||`'s LEFT operand (needs >= 2) it doesn't. */
function wrapAtTier(term: TermJSON, minTier: number, ctx?: Map<ID, string> | UnparseContext): string {
  const s = unparseTerm(term, ctx)
  return tier(term, ctx) >= minTier ? s : `(${s})`
}

/** Renders a term as JS source text. Accepts either a bare `nameById` map
 *  (resolves entity refs to names, same as before) or a fuller
 *  `UnparseContext` that also inlines term-valued prop field-accesses. */
export function unparseTerm(term: TermJSON, ctx?: Map<ID, string> | UnparseContext): string {
  const { nameById, propsById, entityIdBySlot, _inlining } = ctx instanceof Map ? { nameById: ctx } : (ctx ?? {})
  switch (term.kind) {
    case 'lit':
      return typeof term.value === 'string' ? JSON.stringify(term.value) : String(term.value)
    case 'sym':
      return symbolSource(term.name)
    case 'var':
      return nameOrQuoted(term.name)
    case 'ref':
      if ('entityId' in term) return `entity(${JSON.stringify(nameById?.get(term.entityId) ?? term.entityId)})`
      return `entity(${JSON.stringify(nameById?.get(entityIdBySlot?.get(term.slot) ?? '') ?? term.slot)})`
    case 'list':
      return `[${term.items.map(t => unparseTerm(t, ctx)).join(', ')}]`
    case 'lam':
      return `(${term.params.join(', ')}) => ${unparseTerm(term.body, ctx)}`
    case 'app': {
      const { fn, args } = term
      if (fn.kind === 'sym' && fn.name === 'if' && args.length === 3) {
        // Test must be at least '||'-tier (JS's grammar excludes a bare
        // ternary there); consequent/alternate allow anything but a bare
        // arrow function (tier 0) — nesting another ternary needs no parens.
        return `${wrapAtTier(args[0]!, 2, ctx)} ? ${wrapAtTier(args[1]!, 1, ctx)} : ${wrapAtTier(args[2]!, 1, ctx)}`
      }
      if (fn.kind === 'sym' && fn.name === 'field' && args.length === 2 && args[1]!.kind === 'lit') {
        const obj = args[0]!, key = String((args[1] as { kind: 'lit'; value: unknown }).value)
        const propValue = inlineFieldOnce(term, nameById, propsById, entityIdBySlot, _inlining)
        if (propValue) {
          const ref = obj as Extract<TermJSON, { kind: 'ref' }>
          const entityId = refEntityId(ref, nameById, entityIdBySlot)
          const inlining = new Set(_inlining)
          if (entityId) inlining.add(entityId)
          // unparseTerm, not wrap — the caller's own wrap() (see `app`'s
          // generic case below) already adds exactly one paren layer around
          // this field-access term if needed (precedence-aware via
          // effectiveTerm/inlineFieldOnce); wrapping here too would double it.
          return unparseTerm(propValue, { nameById, propsById, entityIdBySlot, _inlining: inlining })
        }
        return `${wrap(obj, ctx)}.${key}`
      }
      if (fn.kind === 'sym' && fn.name === 'at' && args.length === 2) {
        return `${wrap(args[0]!, ctx)}[${unparseTerm(args[1]!, ctx)}]`
      }
      if (fn.kind === 'sym' && fn.name === 'neg' && args.length === 1) return `-${wrap(args[0]!, ctx)}`
      if (fn.kind === 'sym' && fn.name === '!' && args.length === 1) return `!${wrap(args[0]!, ctx)}`
      if (fn.kind === 'sym' && BINARY_OPS.has(fn.name) && args.length === 2) {
        const op = DISPLAY_OP[fn.name] ?? fn.name
        const t = OP_TIER[fn.name]!
        // Left operand at the same tier is fine bare (left-associative, same
        // as the parser's own left-folding); right needs the next tier up,
        // or e.g. `a - b - c` would round-trip as `a - (b - c)` on reparse.
        return `${wrapAtTier(args[0]!, t, ctx)} ${op} ${wrapAtTier(args[1]!, t + 1, ctx)}`
      }
      // Plain application — a JS call expression. Args are comma-delimited
      // inside their own parens, so (unlike a wrapped operand) they never
      // need their own disambiguating parens.
      return `${wrap(fn, ctx)}(${args.map(a => unparseTerm(a, ctx)).join(', ')})`
    }
  }
}

/** Parenthesizes a sub-term only when it isn't already unambiguous on its
 *  own as a JS expression (an atom, a list, or a member/call application —
 *  checked against the EFFECTIVE term, so an inlined replacement is judged
 *  by what it actually is, not the field access it replaced). */
function wrap(term: TermJSON, ctx?: Map<ID, string> | UnparseContext): string {
  const s = unparseTerm(term, ctx)
  return isAtomic(term, ctx) ? s : `(${s})`
}
