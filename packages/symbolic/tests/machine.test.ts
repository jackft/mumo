import { describe, it, expect } from 'vitest'
import type { EvalEnv } from '@mumo/plugin-api'
import { T } from '@mumo/core'
import { compileMachine } from '../src/machine.js'
import { evalTerm } from '../src/evaluator.js'
import { parseExpr } from '../src/parser.js'

function env(entities: Record<string, { id: string; props?: Record<string, unknown> }> = {}): EvalEnv {
  const entityIdByName = new Map(Object.entries(entities).map(([name, e]) => [name, e.id]))
  const propsById = new Map(Object.values(entities).map(e => [e.id, e.props ?? {}]))
  return { entityIdByName, propsById }
}

function isDiagnostics(x: unknown): x is Array<{ severity: string }> {
  return Array.isArray(x)
}

describe('compileMachine (DSL-backed RuleEvaluator seam)', () => {
  it('folds a keypad buffer machine across press/clear events (§5.2 worked example)', () => {
    const buttons = Object.fromEntries(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => [`button${d}`, { id: `b${d}`, props: { digit: d } }]),
    )
    const e = env(buttons)
    const source = `
      init slots = []
      init status = "unlocked"

      on press(button) when status == "unlocked" => slots := slots ++ [button.digit]
      on clear => slots := []
    `
    const compiled = compileMachine(source, e)
    if (isDiagnostics(compiled)) throw new Error(`unexpected diagnostics: ${JSON.stringify(compiled)}`)

    expect(compiled.vars.sort()).toEqual(['slots', 'status'])
    expect(compiled.initial).toEqual({ slots: [], status: 'unlocked' })

    let state = compiled.initial
    for (const d of [7, 4, 2, 3]) {
      const r = compiled.step(state, { name: 'press', args: { button: `button${d}` }, t: d, annId: `a${d}` })
      expect(r.diagnostics).toEqual([])
      state = r.state
    }
    expect(state['slots']).toEqual([7, 4, 2, 3])

    const r2 = compiled.step(state, { name: 'clear', args: {}, t: 10, annId: 'aC' })
    expect(r2.diagnostics).toEqual([])
    expect(r2.state['slots']).toEqual([])
  })

  it('a guard correctly blocks a rule (status != unlocked) — matches the table engine semantics', () => {
    const e = env()
    const compiled = compileMachine(`
      init slots = []
      init status = "locked"
      on press(button) when status == "unlocked" => slots := slots ++ [button]
    `, e)
    if (isDiagnostics(compiled)) throw new Error('unexpected diagnostics')
    const r = compiled.step(compiled.initial, { name: 'press', args: { button: 'x' }, t: 1, annId: 'a1' })
    expect(r.state['slots']).toEqual([]) // guard failed, no-op — same as runMachine's "no rule found -> skip"
  })

  it('an event missing a declared param role does not match the rule (no-op, not a crash)', () => {
    const e = env()
    const compiled = compileMachine(`
      init n = 0
      on press(button) => n := n + 1
    `, e)
    if (isDiagnostics(compiled)) throw new Error('unexpected diagnostics')
    const r = compiled.step(compiled.initial, { name: 'press', args: {}, t: 1, annId: 'a1' })
    expect(r.state['n']).toBe(0)
  })

  it('assigning an undeclared variable is a per-step diagnostic, not a crash (parity with runMachine)', () => {
    const e = env()
    const compiled = compileMachine(`
      init n = 0
      on go => bogus := 1
    `, e)
    if (isDiagnostics(compiled)) throw new Error('unexpected diagnostics')
    const r = compiled.step(compiled.initial, { name: 'go', args: {}, t: 1, annId: 'a1' })
    expect(r.diagnostics).toHaveLength(1)
    expect(r.diagnostics[0]!.severity).toBe('error')
    expect(r.state['n']).toBe(0)
  })

  it('returns parse diagnostics instead of a CompiledMachine on malformed source', () => {
    const e = env()
    const compiled = compileMachine(`on press(button => n := 1`, e)
    expect(isDiagnostics(compiled)).toBe(true)
  })

  it('a rule body may wrap onto the next line after `=>` or `;` (common once a body has a guard-ed expression)', () => {
    const e = env()
    const compiled = compileMachine(`
      init buf = ""
      init n = 0
      on press(button) when button == "x" =>
        buf := "x"
      on press(button) =>
        buf := "a";
        n := n + 1
    `, e)
    if (isDiagnostics(compiled)) throw new Error(`unexpected diagnostics: ${JSON.stringify(compiled)}`)
    const r = compiled.step(compiled.initial, { name: 'press', args: { button: 'y' }, t: 1, annId: 'a1' })
    expect(r.diagnostics).toEqual([])
    expect(r.state).toEqual({ buf: 'a', n: 1 }) // second `on press` matched — first line's guard failed ("x" != "y")
  })

  it('first matching rule wins when two `on` blocks target the same event (deterministic fold)', () => {
    const e = env()
    const compiled = compileMachine(`
      init status = "a"
      on go when status == "a" => status := "b"
      on go => status := "c"
    `, e)
    if (isDiagnostics(compiled)) throw new Error('unexpected diagnostics')
    const r = compiled.step(compiled.initial, { name: 'go', args: {}, t: 1, annId: 'a1' })
    expect(r.state['status']).toBe('b')
  })

  it('a failed guard falls through to the NEXT candidate rule, it does not stop the search', () => {
    // Regression: step() originally picked the first rule matching on event
    // name + param shape, evaluated ONLY that rule's guard, and gave up if
    // it failed — so a later, actually-applicable `on` block for the same
    // event was never reached. The fix searches rules in order and keeps
    // going past a failed guard.
    const e = env()
    const compiled = compileMachine(`
      init status = "a"
      on go when status == "never" => status := "unreachable"
      on go when status == "a" => status := "b"
    `, e)
    if (isDiagnostics(compiled)) throw new Error('unexpected diagnostics')
    const r = compiled.step(compiled.initial, { name: 'go', args: {}, t: 1, annId: 'a1' })
    expect(r.diagnostics).toEqual([])
    expect(r.state['status']).toBe('b')
  })
})

describe('afterRules (delayed/timeout transitions — the debounce half `on` cannot express)', () => {
  it('compiles a declared `after` rule with its delay and a working guard+assign', () => {
    const e = env()
    const compiled = compileMachine(`
      init buf = "1234"
      after 1 when length buf == 4 => buf := ""
    `, e)
    if (isDiagnostics(compiled)) throw new Error(`unexpected diagnostics: ${JSON.stringify(compiled)}`)
    expect(compiled.afterRules).toHaveLength(1)
    const rule = compiled.afterRules![0]!
    expect(rule.delaySeconds).toBe(1)
    const result = rule.apply(compiled.initial)
    expect(result).toEqual({ fires: true, state: { buf: '' }, diagnostics: [] })
  })

  it('a guard that fails does not fire — state is returned unchanged', () => {
    const e = env()
    const compiled = compileMachine(`
      init buf = "12"
      after 1 when length buf == 4 => buf := ""
    `, e)
    if (isDiagnostics(compiled)) throw new Error('unexpected diagnostics')
    const result = compiled.afterRules![0]!.apply(compiled.initial)
    expect(result.fires).toBe(false)
    expect(result.state).toEqual(compiled.initial)
  })

  it('an unguarded `after` always fires once its delay is checked', () => {
    const e = env()
    const compiled = compileMachine(`
      init n = 0
      after 2 => n := n + 1
    `, e)
    if (isDiagnostics(compiled)) throw new Error('unexpected diagnostics')
    const result = compiled.afterRules![0]!.apply(compiled.initial)
    expect(result).toEqual({ fires: true, state: { n: 1 }, diagnostics: [] })
  })

  it('a machine with no `after` statements has an empty afterRules array, not undefined', () => {
    const e = env()
    const compiled = compileMachine('init n = 0', e)
    if (isDiagnostics(compiled)) throw new Error('unexpected diagnostics')
    expect(compiled.afterRules).toEqual([])
  })
})

describe('the §5.4 keypad transformation algebra (terms, not a machine)', () => {
  const e: EvalEnv = { entityIdByName: new Map(), propsById: new Map() }
  const parse = (src: string) => {
    const { term, diagnostics } = parseExpr(src, e)
    expect(diagnostics).toEqual([])
    return term
  }

  it('wrapinc wraps 9 back to 1, otherwise increments', () => {
    const wrapinc = parse('λd. if d == 9 then 1 else d + 1')
    expect(evalTerm(T.app(wrapinc, T.lit(7)), e)).toBe(8)
    expect(evalTerm(T.app(wrapinc, T.lit(9)), e)).toBe(1)
  })

  it('subst a b substitutes every occurrence of a with b in a code list', () => {
    const subst = parse('λa. λb. λc. map (λd. if d == a then b else d) c')
    const code = T.list(...[7, 4, 2, 3].map(n => T.lit(n)))
    expect(evalTerm(T.app(subst, T.lit(7), T.lit(8), code), e)).toEqual([8, 4, 2, 3])
  })

  it('composes rule1.transform (subst 7 8) with rule3.transform (incAll) exactly as the manual intends: 7423 -> 8423 -> 9534', () => {
    // rule3.transform (rule1.transform [7,4,2,3]) from §5.4's worked example —
    // written as one expression (subst/incAll inlined, no `let` needed here).
    const candidate = parse(`(
      (λc. map (λd. if d == 9 then 1 else d + 1) c)
      ((λa. λb. λc. map (λd. if d == a then b else d) c) 7 8 [7,4,2,3])
    )`)
    expect(evalTerm(candidate, e)).toEqual([9, 5, 3, 4])
  })
})
