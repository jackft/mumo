import { describe, it, expect } from 'vitest'
import { parseExpr } from '../src/js-expr-parser.js'
import { unparseTerm } from '../src/unparse.js'
import { evalTerm } from '../src/evaluator.js'
import type { EvalEnv } from '@mumo/plugin-api'

function env(entities: Record<string, string> = {}): EvalEnv {
  return {
    entityIdByName: new Map(Object.entries(entities)),
    propsById: new Map(),
  }
}

function roundTrip(src: string, e: EvalEnv = env()): string {
  const { term, diagnostics } = parseExpr(src, e)
  expect(diagnostics).toEqual([])
  return unparseTerm(term)
}

describe('unparseTerm: readable enough to re-parse to an equivalent term', () => {
  it('literals, symbols, applications', () => {
    expect(roundTrip('broken(button7)', env({ button7: 'button7' }))).toBe('broken(button7)')
    expect(roundTrip('5')).toBe('5')
    expect(roundTrip('"hi"')).toBe('"hi"')
    expect(roundTrip('true')).toBe('true')
  })

  it('binary operators render infix (JS spelling — === not ==), not as app(sym(...))', () => {
    expect(roundTrip('1 + 2')).toBe('1 + 2')
    expect(roundTrip('a === b')).toBe('a === b')
  })

  it('field access renders as dot notation', () => {
    expect(roundTrip('b.digit')).toBe('b.digit')
  })

  it('a ternary round-trips', () => {
    expect(roundTrip('true ? 1 : 2')).toBe('true ? 1 : 2')
  })

  it('arrow functions and lists round-trip', () => {
    expect(roundTrip('(d) => d + 1')).toBe('(d) => d + 1')
    expect(roundTrip('[1, 2, 3]')).toBe('[1, 2, 3]')
  })

  it('entity refs render by name, not raw id, given nameById', () => {
    const e = env({ button7: 'id-xyz' })
    const { term } = parseExpr('broken(entity("button7"))', e)
    const nameById = new Map([['id-xyz', 'button7']])
    expect(unparseTerm(term, nameById)).toBe('broken(entity("button7"))')
    expect(unparseTerm(term)).toBe('broken(entity("button7"))')
  })

  it('round-trips through a second parse to an equal term (the actual contract)', () => {
    const e = env({ button7: 'id-xyz' })
    const srcs = [
      'broken(entity("button7"))',
      'subst(7, 8, [7, 4, 2, 3])',
      'iota((b) => b.digit === 7, ofType("button"))',
      'a ? 1 : 2',
    ]
    for (const src of srcs) {
      const { term: t1 } = parseExpr(src, e)
      const unparsed = unparseTerm(t1, new Map([['id-xyz', 'button7']]))
      const { term: t2, diagnostics } = parseExpr(unparsed, e)
      expect(diagnostics).toEqual([])
      expect(t2).toEqual(t1)
    }
  })

  it('a term evaluates the same before and after the round-trip', () => {
    const e = env()
    const { term: t1 } = parseExpr('((a, b, c) => c === a ? b : c)(7, 8, 7)', e)
    const unparsed = unparseTerm(t1)
    const { term: t2 } = parseExpr(unparsed, e)
    expect(evalTerm(t2, e)).toEqual(evalTerm(t1, e))
  })
})

describe('unparseTerm: inlining a rule entity\'s own term through field access (propsById)', () => {
  it('shows the actual arrow-function body in place of "rule.term", given propsById', () => {
    const e = env({ 'rule-broken7': 'rule-id' })
    const { term: ruleTerm } = parseExpr('(a, b, c) => map((d) => d === a ? b : d, c)', e)
    const nameById = new Map([['rule-id', 'rule-broken7']])
    const propsById = new Map([['rule-id', { term: ruleTerm }]])

    const { term: appTerm } = parseExpr('entity("rule-broken7").term(7, 8, [7, 4, 2, 3])', e)
    expect(unparseTerm(appTerm, { nameById, propsById })).toBe(
      '((a, b, c) => map((d) => d === a ? b : d, c))(7, 8, [7, 4, 2, 3])',
    )
    // without propsById, falls back to the opaque field-access form
    expect(unparseTerm(appTerm, nameById)).toBe('entity("rule-broken7").term(7, 8, [7, 4, 2, 3])')
  })

  it('a self-referencing rule inlines once, not infinitely', () => {
    const e = env({ r: 'rule-id' })
    const propsById = new Map<string, Record<string, unknown>>()
    const { term: cyclic } = parseExpr('entity("r").term', e)  // r.term's own body references r.term
    propsById.set('rule-id', { term: cyclic })
    expect(() => unparseTerm(cyclic, { propsById })).not.toThrow()
  })

  it('inlining still round-trips to an equal (desugared) term', () => {
    const e = env({ 'rule-broken7': 'rule-id' })
    const { term: ruleTerm } = parseExpr('(a, b, c) => map((d) => d === a ? b : d, c)', e)
    const nameById = new Map([['rule-id', 'rule-broken7']])
    const propsById = new Map([['rule-id', { term: ruleTerm }]])
    const { term: appTerm } = parseExpr('entity("rule-broken7").term(7, 8, [7, 4, 2, 3])', e)

    const inlined = unparseTerm(appTerm, { nameById, propsById })
    const { term: reparsed, diagnostics } = parseExpr(inlined, e)
    expect(diagnostics).toEqual([])
    expect(evalTerm(reparsed, e)).toEqual([8, 4, 2, 3])
  })
})
