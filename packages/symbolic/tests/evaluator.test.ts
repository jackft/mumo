import { describe, it, expect } from 'vitest'
import { T } from '@mumo/core'
import type { EvalEnv } from '@mumo/plugin-api'
import { evalTerm, isTagged } from '../src/evaluator.js'
import { parseExpr } from '../src/parser.js'

function env(entities: Record<string, { id: string; props?: Record<string, unknown> }> = {}): EvalEnv {
  const entityIdByName = new Map(Object.entries(entities).map(([name, e]) => [name, e.id]))
  const propsById = new Map(Object.values(entities).map(e => [e.id, e.props ?? {}]))
  return { entityIdByName, propsById }
}

const parse = (src: string, e: EvalEnv = env()) => {
  const { term, diagnostics } = parseExpr(src, e)
  expect(diagnostics).toEqual([])
  return term
}

describe('expression evaluation (closed terms)', () => {
  it('evaluates arithmetic, comparisons, and booleans', () => {
    expect(evalTerm(parse('1 + 2 * 3'), env())).toBe(7)
    expect(evalTerm(parse('(1 + 2) * 3'), env())).toBe(9)
    expect(evalTerm(parse('5 == 5 && 3 < 4'), env())).toBe(true)
    expect(evalTerm(parse('!(5 == 5)'), env())).toBe(false)
    expect(evalTerm(parse('-3 + 10'), env())).toBe(7)
  })

  it('evaluates if/then/else lazily (does not touch the untaken branch)', () => {
    // nth on an out-of-range index would throw if eagerly evaluated.
    expect(evalTerm(parse('if true then 1 else nth 99 []'), env())).toBe(1)
    expect(evalTerm(parse('if false then nth 99 [] else 2'), env())).toBe(2)
  })

  it('applies lambdas, including curried multi-arg chains', () => {
    expect(evalTerm(parse('(λd. d + 1) 4'), env())).toBe(5)
    expect(evalTerm(parse('(λa. λb. a + b) 3 4'), env())).toBe(7)
  })

  it('maps and filters over lists', () => {
    expect(evalTerm(parse('map (λd. d + 1) [1,2,3]'), env())).toEqual([2, 3, 4])
    expect(evalTerm(parse('filter (λd. d > 2) [1,2,3,4]'), env())).toEqual([3, 4])
    expect(evalTerm(parse('[1,2] ++ [3,4]'), env())).toEqual([1, 2, 3, 4])
  })

  it('resolves entity names to refs and reads record fields', () => {
    const e = env({ button7: { id: 'ent-7', props: { digit: 7, broken: true } } })
    expect(evalTerm(parse('button7.digit', e), e)).toBe(7)
    expect(evalTerm(parse('button7.broken', e), e)).toBe(true)
  })

  it('treats an undeclared sym applied to args as a tagged proposition value', () => {
    const e = env({ button7: { id: 'ent-7' } })
    const v = evalTerm(parse('broken button7', e), e)
    expect(isTagged(v as never)).toBe(true)
    expect(v).toEqual({ tag: 'broken', args: ['ent-7'] })
  })

  it('++, length, and dropLast are polymorphic over strings and lists (Haskell-style String = [Char])', () => {
    expect(evalTerm(parse('"ab" ++ "cd"'), env())).toBe('abcd')
    expect(evalTerm(parse('[1,2] ++ [3,4]'), env())).toEqual([1, 2, 3, 4])
    expect(evalTerm(parse('length "abcd"'), env())).toBe(4)
    expect(evalTerm(parse('length [1,2,3]'), env())).toBe(3)
    expect(evalTerm(parse('dropLast "abcd"'), env())).toBe('abc')
    expect(evalTerm(parse('dropLast [1,2,3]'), env())).toEqual([1, 2])
    expect(evalTerm(parse('dropLast ""'), env())).toBe('') // backspace on empty — a no-op, not an error
    expect(evalTerm(parse('dropLast []'), env())).toEqual([])
  })

  it('str converts a non-string value to its string form', () => {
    expect(evalTerm(parse('str 7'), env())).toBe('7')
    expect(evalTerm(parse('str true'), env())).toBe('true')
    expect(evalTerm(parse('"x" ++ str 7'), env())).toBe('x7')
  })

  it('member checks structural (not reference) equality, including for tagged propositions', () => {
    expect(evalTerm(parse('member 3 [1,2,3]'), env())).toBe(true)
    expect(evalTerm(parse('member 4 [1,2,3]'), env())).toBe(false)
    expect(evalTerm(parse('member "broken-7" ["a", "broken-7", "b"]'), env())).toBe(true)
  })

  it('structural equality for lists and tagged propositions', () => {
    expect(evalTerm(parse('[1,2,3] == [1,2,3]'), env())).toBe(true)
    expect(evalTerm(parse('[1,2,3] == [1,2,4]'), env())).toBe(false)
  })

  it('open vocabulary: an unresolved name is a symbol, not a parse error — but using it where a number is expected is a runtime error', () => {
    const { diagnostics } = parseExpr('totally_unknown_name', env())
    expect(diagnostics).toEqual([])
    expect(() => evalTerm(parse('totally_unknown_name + 1'), env())).toThrow(/expected a number/)
  })

  it('reports a genuine syntax error as a diagnostic', () => {
    const { diagnostics } = parseExpr('1 +', env())
    expect(diagnostics.length).toBeGreaterThan(0)
    expect(diagnostics[0]!.severity).toBe('error')
  })
})
