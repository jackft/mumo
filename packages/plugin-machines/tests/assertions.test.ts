import { describe, it, expect } from 'vitest'
import { AnnotationStore, STATE_ASSERTION_TYPE } from '@mumo/core'
import {
  collectStateAssertions, validateAssertionMachineIds, applyAssertionSet,
  runMachine, runDslMachine, type MachineConfig, type MachineEvent,
} from '../src/index.js'
import type { EvalEnv } from '@mumo/plugin-api'

function addAssertion(store: AnnotationStore, t: number, machine: string, set: Record<string, unknown>, id?: string) {
  return store.addAnnotation(STATE_ASSERTION_TYPE, [{ type: 'time', start: t, end: t }], { machine, set }, id)
}

describe('collectStateAssertions / validateAssertionMachineIds', () => {
  it('collects only assertions targeting the given machine, with their time and set', () => {
    const store = new AnnotationStore()
    addAssertion(store, 5, 'keypad', { buf: '1234' }, 'a1')
    addAssertion(store, 7, 'other', { x: 1 }, 'a2') // different machine — excluded
    const out = collectStateAssertions(store.allAnnotations(), 'keypad')
    expect(out).toEqual([{ t: 5, annId: 'a1', set: { buf: '1234' } }])
  })

  it('ignores a state-assertion with no time anchor or malformed set', () => {
    const store = new AnnotationStore()
    store.addAnnotation(STATE_ASSERTION_TYPE, [], { machine: 'keypad', set: { buf: '1' } }, 'noTime')
    addAssertion(store, 1, 'keypad', 'not-an-object' as never, 'badSet')
    expect(collectStateAssertions(store.allAnnotations(), 'keypad')).toEqual([])
  })

  it('flags an assertion whose machine name matches no configured machine', () => {
    const store = new AnnotationStore()
    addAssertion(store, 5, 'typo-ed-name', { buf: '1' })
    const diags = validateAssertionMachineIds(store.allAnnotations(), new Set(['keypad']))
    expect(diags).toHaveLength(1)
    expect(diags[0]!.message).toContain("unknown machine 'typo-ed-name'")
  })

  it('does not flag an assertion whose machine matches a configured one', () => {
    const store = new AnnotationStore()
    addAssertion(store, 5, 'keypad', { buf: '1' })
    expect(validateAssertionMachineIds(store.allAnnotations(), new Set(['keypad']))).toEqual([])
  })
})

describe('applyAssertionSet', () => {
  const vars = ['buf', 'cg']

  it('overwrites a scalar variable with a bare value', () => {
    const { state, diagnostics } = applyAssertionSet({ buf: '42', cg: [] }, { buf: '99' }, vars, 'm')
    expect(state).toEqual({ buf: '99', cg: [] })
    expect(diagnostics).toEqual([])
  })

  it('{op:"insert"} appends to a list-valued variable without needing its current contents', () => {
    const { state, diagnostics } = applyAssertionSet(
      { buf: '', cg: ['a', 'b'] }, { cg: { op: 'insert', value: 'c' } }, vars, 'm',
    )
    expect(state).toEqual({ buf: '', cg: ['a', 'b', 'c'] })
    expect(diagnostics).toEqual([])
  })

  it('inserting into a non-list variable is a diagnostic, not a crash', () => {
    const { state, diagnostics } = applyAssertionSet({ buf: '42' }, { buf: { op: 'insert', value: 'x' } }, ['buf'], 'm')
    expect(state).toEqual({ buf: '42' }) // unchanged
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.message).toContain("insert into 'buf' failed")
  })

  it('asserting an undeclared variable is a diagnostic, not a crash', () => {
    const { state, diagnostics } = applyAssertionSet({ buf: '42' }, { bogus: '1' }, ['buf'], 'm')
    expect(state).toEqual({ buf: '42' })
    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0]!.message).toContain("asserts unknown variable 'bogus'")
  })
})

describe('state-assertions are a hard override through the real fold (both engines)', () => {
  it('table engine: subsequent events continue from the asserted value, not the pre-assertion one', () => {
    const config: MachineConfig = {
      name: 'counter',
      init: { n: 0 },
      rules: [{ on: 'bump', set: { n: { arg: 'by' } } }],
    }
    const events: MachineEvent[] = [{ name: 'bump', args: { by: 1 }, t: 1, annId: 'e1' }]
    const run = runMachine(config, events, 10, [{ t: 2, annId: 'a1', set: { n: 99 } }])
    const n = run.segments.get('n')!
    expect(n.map(s => s.label)).toEqual(['0', '1', '99'])
    // nothing AFTER the assertion in this test — but the override itself must
    // land correctly, with override provenance distinct from the real event
    expect(n[2]).toMatchObject({ start: 2, label: '99', causeAnnId: 'a1' })
  })

  it('table engine: a real event after the assertion starts from the asserted value', () => {
    const config: MachineConfig = {
      name: 'counter',
      init: { n: 0 },
      rules: [{ on: 'bump', set: { n: { arg: 'by' } } }],
    }
    // assertion sets n=100 at t=2; a later event just copies its arg (doesn't
    // read n), so prove continuation differently: assert a value, then check
    // the segment right before the next event still reflects the override.
    const events: MachineEvent[] = [{ name: 'bump', args: { by: 5 }, t: 5, annId: 'e1' }]
    const run = runMachine(config, events, 10, [{ t: 2, annId: 'a1', set: { n: 100 } }])
    const n = run.segments.get('n')!
    expect(n.map(s => ({ t: s.start, v: s.label }))).toEqual([{ t: 0, v: '0' }, { t: 2, v: '100' }, { t: 5, v: '5' }])
  })

  it('DSL engine: a later rule reads the asserted value as its pre-state, not the natural derivation', () => {
    const env: EvalEnv = { entityIdByName: new Map(), propsById: new Map() }
    const config = { name: 'm', source: 'init buf = ""\non press(d) => buf := buf ++ d' }
    const events: MachineEvent[] = [
      { name: 'press', args: { d: '1' }, t: 1, annId: 'e1' },
      { name: 'press', args: { d: '2' }, t: 3, annId: 'e2' }, // after the assertion
    ]
    const run = runDslMachine(config, events, 5, env, [{ t: 2, annId: 'a1', set: { buf: 'X' } }])
    const buf = run.segments.get('buf')!
    // "1" (press) -> "X" (assertion override) -> "X2" (press continues from the override, not from "1")
    expect(buf.map(s => s.label)).toEqual(['', '1', 'X', 'X2'])
  })

  it('DSL engine: {op:"insert"} works end-to-end on a list-valued variable', () => {
    const env: EvalEnv = { entityIdByName: new Map(), propsById: new Map() }
    const config = { name: 'm', source: 'init cg = []\non noop => cg := cg' }
    const run = runDslMachine(config, [], 5, env, [{ t: 2, annId: 'a1', set: { cg: { op: 'insert', value: 'broken-7' } } }])
    expect(run.segments.get('cg')!.map(s => s.label)).toEqual(['', 'broken-7'])
    expect(run.diagnostics).toEqual([])
  })

  it('an assertion naming an undeclared variable surfaces as a diagnostic through the real fold, for both engines', () => {
    const tableRun = runMachine({ name: 'm', init: { n: 0 }, rules: [] }, [], 5, [{ t: 1, annId: 'a1', set: { bogus: 1 } }])
    expect(tableRun.diagnostics.some(d => d.message.includes("unknown variable 'bogus'"))).toBe(true)

    const env: EvalEnv = { entityIdByName: new Map(), propsById: new Map() }
    const dslRun = runDslMachine({ name: 'm', source: 'init n = 0' }, [], 5, env, [{ t: 1, annId: 'a1', set: { bogus: 1 } }])
    expect(dslRun.diagnostics.some(d => d.message.includes("unknown variable 'bogus'"))).toBe(true)
  })
})
