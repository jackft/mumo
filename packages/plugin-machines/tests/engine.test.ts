import { describe, it, expect } from 'vitest'
import { AnnotationStore, argRelationType } from '@mumo/core'
import {
  runMachine, collectEvents, validatePredicates, eventInfoForAnnotation,
  machinesPlugin, MACHINES_PLUGIN_ID, type MachineConfig, type PredicateSchema,
} from '../src/index.js'

const door: MachineConfig = {
  name: 'door',
  init: { state: 'closed', lastActor: '' },
  rules: [
    { on: 'open',  when: { state: 'closed' }, set: { state: 'open', lastActor: { arg: 'who' } } },
    { on: 'close', when: { state: 'open' },   set: { state: 'closed', lastActor: { arg: 'who' } } },
  ],
}

describe('runMachine', () => {
  it('folds events into per-variable step segments with provenance', () => {
    const run = runMachine(door, [
      { name: 'open',  args: { who: 'A' }, t: 1, annId: 'e1' },
      { name: 'open',  args: { who: 'B' }, t: 2, annId: 'e2' },  // guard fails: already open
      { name: 'close', args: { who: 'B' }, t: 5, annId: 'e3' },
    ], 10)
    expect(run.segments.get('state')).toEqual([
      { start: 0, end: 1, label: 'closed' },
      { start: 1, end: 5, label: 'open',   causeAnnId: 'e1' },
      { start: 5, end: 10, label: 'closed', causeAnnId: 'e3' },
    ])
    expect(run.segments.get('lastActor')!.map(s => s.label)).toEqual(['', 'A', 'B'])
    expect(run.diagnostics).toEqual([])
  })

  it('is order-deterministic for same-time events (tiebreak by annId)', () => {
    const evs = [
      { name: 'open',  args: { who: 'A' }, t: 1, annId: 'b' },
      { name: 'close', args: { who: 'A' }, t: 1, annId: 'c' },
    ]
    const a = runMachine(door, evs, 2)
    const b = runMachine(door, [...evs].reverse(), 2)
    expect(a.segments).toEqual(b.segments)
    expect(a.segments.get('state')!.at(-1)!.label).toBe('closed')
  })

  it('reports unknown variables and unusable args as diagnostics, never throws', () => {
    const bad: MachineConfig = {
      name: 'm', init: { x: 0 },
      rules: [{ on: 'go', set: { y: 1, x: { arg: 'missing' } } }],
    }
    const run = runMachine(bad, [{ name: 'go', args: {}, t: 1, annId: 'e' }], 2)
    expect(run.diagnostics.map(d => d.severity).sort()).toEqual(['error', 'warning'])
    expect(run.segments.get('x')).toEqual([{ start: 0, end: 2, label: '0' }])
  })
})

// collectEvents: an event IS an ordinary tier annotation, named by
// features.predicate ?? ann.type — no tier binding, no document-level
// config connecting a tier to event semantics. Arguments come from two
// merged sources: entity-linked arg:<name> relations (same mechanism
// mentions use), and any other feature as a literal value.
describe('collectEvents', () => {
  it('names the event from ann.type when no predicate override is present — the common case', () => {
    const store = new AnnotationStore()
    // a "coded-events" tier whose controlled vocabulary is the act inventory —
    // needs no binding or override at all, the type already IS the event name.
    store.addAnnotation('report', [{ type: 'time', start: 3, end: 3 }], { tierId: 'tier-events' }, 'ann1')
    store.addAnnotation('ack',    [{ type: 'time', start: 5, end: 5 }], { tierId: 'tier-events' }, 'ann2')

    const events = collectEvents(store.allAnnotations())
    expect(events.map(e => ({ name: e.name, t: e.t }))).toEqual([
      { name: 'report', t: 3 }, { name: 'ack', t: 5 },
    ])
  })

  it('features.predicate overrides the event name while leaving ann.type (the bar label) untouched', () => {
    const store = new AnnotationStore()
    // imported log row: type stays the raw, readable digit; predicate names the event
    store.addAnnotation('7', [{ type: 'time', start: 1, end: 1 }], { tierId: 'tier-presses', predicate: 'press' }, 'log1')
    // an annotation with no time anchor at all is never a candidate event
    store.addAnnotation('hello', [{ type: 'mark', markId: 'm1' }], {}, 'w1')

    const events = collectEvents(store.allAnnotations())
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ name: 'press', t: 1 })
  })

  it('any non-reserved feature becomes a literal argument under its own key', () => {
    const store = new AnnotationStore()
    store.addAnnotation('7', [{ type: 'time', start: 1, end: 1 }], { tierId: 'tier-presses', predicate: 'press', button: '7' }, 'log1')
    const events = collectEvents(store.allAnnotations())
    expect(events[0]!.args).toEqual({ button: '7' })
  })

  it('resolves entity-linked arguments via arg:<name> relations, same mechanism as mentions', () => {
    const store = new AnnotationStore()
    const brokenSeven = store.addEntity('observation', 'broken-7')
    store.addAnnotation('report', [{ type: 'time', start: 3, end: 3 }], { tierId: 'tier-events' }, 'ann1')
    store.addRelation(argRelationType('obs'), 'ann1', brokenSeven.id)

    const entityNames = new Map([[brokenSeven.id, brokenSeven.name]])
    const events = collectEvents(store.allAnnotations(), store.allRelations(), entityNames)
    expect(events[0]).toMatchObject({ name: 'report', args: { obs: 'broken-7' } })
  })

  it('merges a literal feature arg with an additional entity-linked arg on the same annotation', () => {
    const store = new AnnotationStore()
    const button7 = store.addEntity('button', 'button-7')
    store.addAnnotation('7', [{ type: 'time', start: 1, end: 1 }], { tierId: 'tier-presses', predicate: 'press', button: '7' }, 'log1')
    store.addRelation(argRelationType('which'), 'log1', button7.id)

    const entityNames = new Map([[button7.id, button7.name]])
    const events = collectEvents(store.allAnnotations(), store.allRelations(), entityNames)
    expect(events[0]!.args).toEqual({ button: '7', which: 'button-7' })
  })

  it('an entity-linked arg wins over a same-named literal feature', () => {
    const store = new AnnotationStore()
    const button7 = store.addEntity('button', 'button-7')
    store.addAnnotation('7', [{ type: 'time', start: 1, end: 1 }], { tierId: 'tier-presses', predicate: 'press', button: '7' }, 'log1')
    store.addRelation(argRelationType('button'), 'log1', button7.id)

    const entityNames = new Map([[button7.id, button7.name]])
    const events = collectEvents(store.allAnnotations(), store.allRelations(), entityNames)
    expect(events[0]!.args['button']).toBe('button-7')
  })

  it('exposes who coded an event (features.participant) as an ordinary resolved arg, "speaker"', () => {
    const store = new AnnotationStore()
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }], { tierId: 'tier-events', participant: 'ACT' }, 'ann1')
    const events = collectEvents(store.allAnnotations())
    expect(events[0]!.args['speaker']).toBe('ACT')
  })

  it('omits speaker entirely when the annotation carries no participant feature', () => {
    const store = new AnnotationStore()
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }], { tierId: 'tier-events' }, 'ann1')
    const events = collectEvents(store.allAnnotations())
    expect('speaker' in events[0]!.args).toBe(false)
  })

  it('reserved structural features (tierId, participant, predicate, …) never leak into args', () => {
    const store = new AnnotationStore()
    store.addAnnotation('7', [{ type: 'time', start: 1, end: 1 }],
      { tierId: 'tier-presses', predicate: 'press', participant: 'ACT', button: '7' }, 'log1')
    const events = collectEvents(store.allAnnotations())
    expect(events[0]!.args).toEqual({ button: '7', speaker: 'ACT' })
  })
})

describe('predicate schemas (named, typed, optionally required slots)', () => {
  const schemas: Record<string, PredicateSchema> = {
    report: { slots: [{ name: 'obs', entityType: 'observation', required: true }] },
    instruct: { slots: [{ name: 'rule', entityType: 'rule', required: true }, { name: 'note' }] },
  }

  it('flags a missing required slot', () => {
    const diags = validatePredicates([{ name: 'instruct', args: {}, t: 10, annId: 'e1' }], schemas)
    expect(diags).toEqual([
      { severity: 'warning', annId: 'e1', atSeconds: 10, message: "instruct: missing required argument 'rule'" },
    ])
  })

  it('flags an argument outside the declared slot set — declaring a predicate closes it', () => {
    const diags = validatePredicates([
      { name: 'report', args: { obs: 'broken-7', typo: 'x' }, t: 1, annId: 'e1' },
      { name: 'instruct', args: { rule: 'r1', note: 'x' }, t: 2, annId: 'e2' },   // 'note' is declared, just not required
    ], schemas)
    expect(diags).toEqual([
      { severity: 'warning', annId: 'e1', atSeconds: 1, message: "report: unexpected argument 'typo' — not declared for this predicate" },
    ])
  })

  it('never flags a predicate with no declared schema', () => {
    const diags = validatePredicates([{ name: 'anything', args: { whatever: 1 }, t: 1, annId: 'e1' }], schemas)
    expect(diags).toEqual([])
  })

  it('passes a well-formed event with no diagnostics', () => {
    const diags = validatePredicates([{ name: 'report', args: { obs: 'broken-7' }, t: 1, annId: 'e1' }], schemas)
    expect(diags).toEqual([])
  })
})

describe('eventInfoForAnnotation (drives the multi-slot argument editor)', () => {
  it('returns the predicate name and its declared slots', () => {
    const store = new AnnotationStore()
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }], { tierId: 'tier-events' }, 'ann1')
    const info = eventInfoForAnnotation('ann1', store.allAnnotations(),
      { report: { slots: [{ name: 'obs', entityType: 'observation', required: true }] } })
    expect(info).toEqual({ name: 'report', slots: [{ name: 'obs', entityType: 'observation', required: true }] })
  })

  it('resolves with empty slots when the predicate has no declared schema', () => {
    const store = new AnnotationStore()
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }], { tierId: 'tier-events' }, 'ann1')
    expect(eventInfoForAnnotation('ann1', store.allAnnotations(), {})).toEqual({ name: 'report', slots: [] })
  })

  it('resolves via features.predicate when present, same as collectEvents', () => {
    const store = new AnnotationStore()
    store.addAnnotation('7', [{ type: 'time', start: 1, end: 1 }], { predicate: 'press' }, 'log1')
    expect(eventInfoForAnnotation('log1', store.allAnnotations(), {})).toEqual({ name: 'press', slots: [] })
  })

  it('returns null for an unknown annotation id', () => {
    const store = new AnnotationStore()
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }], {}, 'ann1')
    expect(eventInfoForAnnotation('missing', store.allAnnotations(), {})).toBeNull()
  })

  it('returns null for an annotation with no time anchor — a mention span, say', () => {
    const store = new AnnotationStore()
    store.addAnnotation('report', [{ type: 'mark', markId: 'm1' }], {}, 'ann1')
    expect(eventInfoForAnnotation('ann1', store.allAnnotations(), {})).toBeNull()
  })
})

describe('machines plugin panel visibility', () => {
  // minimal host stand-in capturing registrations
  function fakeCtx(store: AnnotationStore) {
    const panels: unknown[] = []
    let configCb = () => {}
    return {
      panels,
      fireConfig: () => configCb(),
      ctx: {
        store,
        onStoreChange: () => () => {},
        time: { now: () => 0, seek: () => {}, onTick: () => () => {} },
        config: {
          get: <T,>() => store.getPluginData(MACHINES_PLUGIN_ID) as T | undefined,
          set: <T,>(v: T) => store.setPluginData(MACHINES_PLUGIN_ID, v),
          onChange: (cb: () => void) => { configCb = cb; return () => {} },
        },
        ui: {
          registerLaneProvider: () => () => {},
          registerGlossProvider: () => () => {},
          registerGutterProvider: () => () => {},
          registerInspectorPanel: (p: unknown) => { panels.push(p); return () => { panels.splice(panels.indexOf(p), 1) } },
          registerTermRenderer: () => () => {},
        },
        diagnostics: { set: () => {} },
        commands: { register: () => () => {} },
      },
    }
  }

  it('registers the state panel only while machines are configured', () => {
    const store = new AnnotationStore()
    const h = fakeCtx(store)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    machinesPlugin().activate(h.ctx as any)
    expect(h.panels).toHaveLength(0)                     // no config → no panel

    store.setPluginData(MACHINES_PLUGIN_ID, { version: 1, machines: { m: { name: 'm', init: { x: 0 }, rules: [] } } })
    h.fireConfig()
    expect(h.panels).toHaveLength(1)                     // config → panel appears

    store.setPluginData(MACHINES_PLUGIN_ID, { version: 1, machines: {} })
    h.fireConfig()
    expect(h.panels).toHaveLength(0)                     // config cleared → panel gone
  })
})
