import { describe, it, expect } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import type { StateLane, Diagnostic, PluginContext, EvalEnv } from '@mumo/plugin-api'
import {
  machinesPlugin, MACHINES_PLUGIN_ID, buildEvalEnv, runDslMachine, isDslMachine,
  type MachinesConfig,
} from '../src/index.js'

function fakeCtx(store: AnnotationStore) {
  let laneProvider: (() => StateLane[]) | null = null
  let diagnostics: Diagnostic[] = []
  let configCb = () => {}
  let storeCb = () => {}
  const ctx: PluginContext = {
    store,
    onStoreChange: (cb) => { storeCb = cb; return () => {} },
    time: { now: () => 0, seek: () => {}, onTick: () => () => {} },
    config: {
      get: <T,>() => store.getPluginData(MACHINES_PLUGIN_ID) as T | undefined,
      set: <T,>(v: T) => store.setPluginData(MACHINES_PLUGIN_ID, v),
      onChange: (cb: () => void) => { configCb = cb; return () => {} },
    },
    ui: {
      registerLaneProvider: (p) => { laneProvider = p; return () => {} },
      registerGlossProvider: () => () => {},
      registerGutterProvider: () => () => {},
      registerInspectorPanel: () => () => {},
      registerTermRenderer: () => () => {},
    },
    diagnostics: { set: (d) => { diagnostics = d } },
    commands: { register: () => () => {} },
  }
  return {
    ctx, fireConfig: () => configCb(), fireStoreChange: () => storeCb(),
    lanes: () => laneProvider?.() ?? [], diagnostics: () => diagnostics,
  }
}

describe('DSL-sourced machines run through machinesPlugin exactly like table machines', () => {
  it('folds a real keypad buffer machine over coded-events, rendering the same StateLane shape a table machine would', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('coded-events')
    const button7 = store.addEntity('button', 'button-7')
    const button4 = store.addEntity('button', 'button-4')

    store.addAnnotation('press', [{ type: 'time', start: 1, end: 1 }], { tierId: tier.id }, 'p1')
    store.addRelation('arg:button', 'p1', button7.id)
    store.addAnnotation('press', [{ type: 'time', start: 2, end: 2 }], { tierId: tier.id }, 'p2')
    store.addRelation('arg:button', 'p2', button4.id)

    const config: MachinesConfig = {
      version: 1,
      machines: {
        keypad: {
          name: 'keypad',
          source: `
            init slots = []
            on press(button) => slots := slots ++ [button]
          `,
        },
      },
    }
    store.setPluginData(MACHINES_PLUGIN_ID, config)

    const h = fakeCtx(store)
    machinesPlugin().activate(h.ctx)

    const lanes = h.lanes()
    expect(lanes).toHaveLength(1)
    expect(lanes[0]!.id).toBe('keypad.slots')
    expect(lanes[0]!.segments.map(s => s.label)).toEqual(['', 'button-7', 'button-7,button-4'])
    expect(h.diagnostics()).toEqual([])
  })

  it('recomputes on a store change exactly like a table machine (ctx.onStoreChange parity)', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('coded-events')
    const config: MachinesConfig = {
      version: 1,
      machines: { counter: { name: 'counter', source: 'init n = 0\non tick => n := n + 1' } },
    }
    store.setPluginData(MACHINES_PLUGIN_ID, config)

    const h = fakeCtx(store)
    machinesPlugin().activate(h.ctx)
    expect(h.lanes()[0]!.segments).toHaveLength(1) // just the initial value, no events yet

    store.addAnnotation('tick', [{ type: 'time', start: 1, end: 1 }], { tierId: tier.id })
    h.fireStoreChange()
    expect(h.lanes()[0]!.segments.map(s => s.label)).toEqual(['0', '1'])
  })

  it('a DSL compile error surfaces as a diagnostic instead of crashing recompute', () => {
    const store = new AnnotationStore()
    store.addTier('coded-events')
    const config: MachinesConfig = {
      version: 1,
      machines: { broken: { name: 'broken', source: 'this is not valid machine syntax' } },
    }
    store.setPluginData(MACHINES_PLUGIN_ID, config)

    const h = fakeCtx(store)
    machinesPlugin().activate(h.ctx)
    expect(h.lanes()).toEqual([])
    expect(h.diagnostics().length).toBeGreaterThan(0)
  })

  it('isDslMachine / buildEvalEnv / runDslMachine are usable standalone (the pieces machinesPlugin composes)', () => {
    const store = new AnnotationStore()
    const seven = store.addEntity('button', 'seven')
    const dsl = { name: 'm', source: 'init n = 0\non press(x) => n := n + 1' }
    expect(isDslMachine(dsl)).toBe(true)
    expect(isDslMachine({ name: 'm', init: {}, rules: [] })).toBe(false)
    const env = buildEvalEnv(store)
    expect(env.entityIdByName.get('seven')).toBe(seven.id)
    const run = runDslMachine(dsl, [{ name: 'press', args: { x: 'seven' }, t: 1, annId: 'a1' }], 2, env)
    expect(run.segments.get('n')!.map(s => s.label)).toEqual(['0', '1'])
  })
})

describe('after-rules (delayed/timeout transitions) through the real fold loop', () => {
  const env: EvalEnv = { entityIdByName: new Map(), propsById: new Map() }
  const source = `
    init buf = ""
    on press(d) => buf := if length buf >= 4 then d else buf ++ d
    after 1 when length buf == 4 => buf := ""
  `
  const press = (d: string, t: number) => ({ name: 'press', args: { d }, t, annId: `p${t}` })

  it('fires exactly `delaySeconds` after the event that completed the guard condition, given a long enough gap', () => {
    const run = runDslMachine({ name: 'm', source }, [press('1', 1), press('2', 2), press('3', 3), press('4', 4), press('9', 10)], 11, env)
    const buf = run.segments.get('buf')!
    expect(buf.map(s => ({ t: s.start, v: s.label }))).toEqual([
      { t: 0, v: '' }, { t: 1, v: '1' }, { t: 2, v: '12' }, { t: 3, v: '123' }, { t: 4, v: '1234' },
      { t: 5, v: '' },   // after-rule: fires 1s after the 4th press, well before the next real event at t=10
      { t: 10, v: '9' }, // the far-later press starts a fresh buffer, as if the clear never needed a press
    ])
    expect(run.diagnostics).toEqual([])
  })

  it('a real event inside the delay window pre-empts the timeout — no firing, no stale transition', () => {
    // 4th press at t=4, but the next real event (another press) lands at t=4.5,
    // before 4+1=5 — the after-rule's gap check at t=4.5 correctly sees it
    // doesn't fit, so the buffer isn't cleared out from under the new press.
    const run = runDslMachine(
      { name: 'm', source },
      [press('1', 1), press('2', 2), press('3', 3), press('4', 4), press('5', 4.5)],
      6, env,
    )
    const buf = run.segments.get('buf')!
    expect(buf.map(s => s.label)).toEqual(['', '1', '12', '123', '1234', '5'])
    expect(buf.some(s => s.label === '')).toBe(true) // only the initial '', never a mid-sequence clear
  })

  it('a guard that never holds means the after-rule never fires, however long the gap', () => {
    const run = runDslMachine({ name: 'm', source }, [press('1', 1), press('2', 2)], 1000, env)
    const buf = run.segments.get('buf')!
    expect(buf.map(s => s.label)).toEqual(['', '1', '12']) // stays '12' — guard (length==4) never true
  })

  it('checks the final gap up to endTime, not just gaps between real events', () => {
    const run = runDslMachine({ name: 'm', source }, [press('1', 1), press('2', 2), press('3', 3), press('4', 4)], 5, env)
    const buf = run.segments.get('buf')!
    expect(buf.at(-1)).toMatchObject({ start: 5, label: '' }) // endTime=5 is exactly 4(last press)+1(delay)
  })
})
