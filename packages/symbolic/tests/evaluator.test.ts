import { describe, it, expect } from 'vitest'
import type { EvalEnv } from '@mumo/plugin-api'
import type { Value } from '../src/evaluator.js'
import { evalTerm, isTagged } from '../src/evaluator.js'
import { parseExpr } from '../src/js-expr-parser.js'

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
    expect(evalTerm(parse('5 === 5 && 3 < 4'), env())).toBe(true)
    expect(evalTerm(parse('!(5 === 5)'), env())).toBe(false)
    expect(evalTerm(parse('-3 + 10'), env())).toBe(7)
  })

  it('evaluates ternaries lazily (does not touch the untaken branch)', () => {
    // nth on an out-of-range index would throw if eagerly evaluated.
    expect(evalTerm(parse('true ? 1 : nth(99, [])'), env())).toBe(1)
    expect(evalTerm(parse('false ? nth(99, []) : 2'), env())).toBe(2)
  })

  it('applies arrow functions, including curried multi-arg chains', () => {
    expect(evalTerm(parse('((d) => d + 1)(4)'), env())).toBe(5)
    expect(evalTerm(parse('((a) => (b) => a + b)(3, 4)'), env())).toBe(7)
  })

  it('maps and filters over lists', () => {
    expect(evalTerm(parse('map((d) => d + 1, [1, 2, 3])'), env())).toEqual([2, 3, 4])
    expect(evalTerm(parse('filter((d) => d > 2, [1, 2, 3, 4])'), env())).toEqual([3, 4])
    expect(evalTerm(parse('concat([1, 2], [3, 4])'), env())).toEqual([1, 2, 3, 4])
  })

  it('references entities explicitly by name and reads record fields', () => {
    const e = env({ button7: { id: 'ent-7', props: { digit: 7, broken: true } } })
    expect(evalTerm(parse('entity("button7").digit', e), e)).toBe(7)
    expect(evalTerm(parse('entity("button7").broken', e), e)).toBe(true)
  })

  it('treats an undeclared sym applied to args as a tagged proposition value', () => {
    const e = env({ button7: { id: 'ent-7' } })
    const v = evalTerm(parse('broken(entity("button7"))', e), e)
    expect(isTagged(v as never)).toBe(true)
    expect(v).toEqual({ tag: 'broken', args: ['ent-7'] })
  })

  it('a term-valued entity property must be accessed explicitly', () => {
    const lam = parse('(digit) => digit === 7 ? 8 : digit')
    const e = env({ swap7with8: { id: 'ent-rule', props: { term: lam } } })
    expect(evalTerm(parse('entity("swap7with8").term(7)', e), e)).toBe(8)
    expect(evalTerm(parse('map(entity("swap7with8").term, [7, 4, 2, 3])', e), e)).toEqual([8, 4, 2, 3])
    expect(() => evalTerm(parse('entity("swap7with8")(7)', e), e)).toThrow(/cannot apply/)
  })

  it('applying an entity WITHOUT a term prop is still an error, not silently a no-op', () => {
    const e = env({ button7: { id: 'ent-7', props: { digit: 7 } } })
    expect(() => evalTerm(parse('entity("button7")(3)', e), e)).toThrow(/cannot apply/)
  })

  it('concat, length, and dropLast are polymorphic over strings and lists (Haskell-style String = [Char])', () => {
    expect(evalTerm(parse('concat("ab", "cd")'), env())).toBe('abcd')
    expect(evalTerm(parse('concat([1, 2], [3, 4])'), env())).toEqual([1, 2, 3, 4])
    expect(evalTerm(parse('length("abcd")'), env())).toBe(4)
    expect(evalTerm(parse('length([1, 2, 3])'), env())).toBe(3)
    expect(evalTerm(parse('dropLast("abcd")'), env())).toBe('abc')
    expect(evalTerm(parse('dropLast([1, 2, 3])'), env())).toEqual([1, 2])
    expect(evalTerm(parse('dropLast("")'), env())).toBe('') // backspace on empty — a no-op, not an error
    expect(evalTerm(parse('dropLast([])'), env())).toEqual([])
  })

  it('str converts a non-string value to its string form', () => {
    expect(evalTerm(parse('str(7)'), env())).toBe('7')
    expect(evalTerm(parse('str(true)'), env())).toBe('true')
    expect(evalTerm(parse('concat("x", str(7))'), env())).toBe('x7')
  })

  it('member checks structural (not reference) equality, including for tagged propositions', () => {
    expect(evalTerm(parse('member(3, [1, 2, 3])'), env())).toBe(true)
    expect(evalTerm(parse('member(4, [1, 2, 3])'), env())).toBe(false)
    expect(evalTerm(parse('member("broken-7", ["a", "broken-7", "b"])'), env())).toBe(true)
  })

  it('structural equality for lists and tagged propositions', () => {
    expect(evalTerm(parse('[1, 2, 3] === [1, 2, 3]'), env())).toBe(true)
    expect(evalTerm(parse('[1, 2, 3] === [1, 2, 4]'), env())).toBe(false)
    const e = env({ button7: { id: 'ent-7' }, button4: { id: 'ent-4' } })
    expect(evalTerm(parse('broken(entity("button7")) === broken(entity("button7"))', e), e)).toBe(true)
    expect(evalTerm(parse('broken(entity("button7")) === broken(entity("button4"))', e), e)).toBe(false)
  })

  it('a term using `state` throws without a time context — closed terms need atSeconds supplied by the caller', () => {
    expect(() => evalTerm(parse('state("keypad.submitted")'), env())).toThrow(/no time context/)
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

  // Records are immutable values represented as lists of [key, value] pairs.
  const bindingEnv = (bindings: Record<string, Value>): EvalEnv =>
    ({ ...env(), resolveValue: (name: string) => bindings[name] })

  describe('records', () => {
    it('a record literal reads back key by key', () => {
      const e = bindingEnv({ broken: [[7, false], [8, true]] })
      expect(evalTerm(parse('broken[7]', env()), e)).toBe(false)
      expect(evalTerm(parse('broken[8]', env()), e)).toBe(true)
    })

    it('a key that was never set reads as the open "undefined" tag — same sentinel any unresolved name produces', () => {
      const e = bindingEnv({ broken: [[7, false]] })
      const v = evalTerm(parse('broken[9]', env()), e)
      expect(isTagged(v as never)).toBe(true)
      expect(v).toEqual({ tag: 'undefined', args: [] })
      // Expressible with zero new syntax: a bare `undefined` resolves to the identical tag.
      expect(evalTerm(parse('broken[9] === undefined', env()), e)).toBe(true)
    })

    it('a record that was never declared at all ALSO reads as undefined — not an error', () => {
      expect(evalTerm(parse('neverDeclared[7] === undefined'), env())).toBe(true)
    })

    it('record keys are matched by structural equality (valuesEqual), not reference', () => {
      const e = bindingEnv({ broken: [['seven', true]] })
      expect(evalTerm(parse('broken["seven"]', env()), e)).toBe(true)
    })
  })

  // ι (definite description) and ofType (typed collections) — migrated from
  // the design-phase prototype tests; this is the only evaluation coverage
  // of these two builtins.
  describe('iota and ofType', () => {
    const buttons = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [`button${i + 1}`, { id: `button${i + 1}`, props: { digit: i + 1, broken: i + 1 === 7 } }]),
    )
    // `ofType` needs the optional type index — same shape buildEvalEnv derives
    // from real entities (env.ts); the base env() helper deliberately omits it.
    const e: EvalEnv = { ...env(buttons), entityIdsByType: new Map([['button', Object.keys(buttons)]]) }
    const run = (src: string) => evalTerm(parse(src, e), e)

    it('"the seven key" / "the broken one" — two senses, one referent, resolved against entity props', () => {
      expect(run('iota((b) => b.digit === 7, ofType("button"))')).toBe('button7')
      expect(run('iota((b) => b.broken, ofType("button"))')).toBe('button7')
    })

    it('iota throws (prototype stand-in for a diagnostic) when zero or several match', () => {
      expect(() => run('iota((b) => b.digit === 99, ofType("button"))')).toThrow(/expected exactly one match, found 0/)
      expect(() => run('iota((b) => !b.broken, ofType("button"))')).toThrow(/expected exactly one match, found 8/)
    })

    it('ofType returns every entity of the type; an unknown type is empty, not an error', () => {
      expect(run('ofType("button")')).toHaveLength(9)
      expect(run('ofType("spaceship")')).toEqual([])
    })

    it('ofType throws in an environment with no type index at all (e.g. a bare hand-built env)', () => {
      expect(() => evalTerm(parse('ofType("button")'), env())).toThrow(/no type index/)
    })
  })
})
