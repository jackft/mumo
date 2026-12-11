import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { AnnotationStore } from '@mumo/core'
import type { MumoPlugin } from '@mumo/plugin-api'
import { PluginHost, writeApiFor } from '@mumo/plugin-host'
import {
  codeStateMachineDefinition, codeStateMachinePlugin, recordStateMachineEvent,
  stateMachineActions, stateMachinesPlugin, type CodeStateMachine,
} from '@mumo/plugin-state-machines'

const keypad: CodeStateMachine = {
  name: 'Keypad',
  initial: { lastKey: '·', buf: '', entered: '' },
  transitions: [
    {
      on: 'press',
      args: { button: 'string' },
      apply(state, args) {
        const buf = String(state['buf']) + String(args['button'])
        return buf.length === 4 ? { lastKey: String(args['button']), buf: '', entered: buf } : { lastKey: String(args['button']), buf }
      },
    },
    { on: 'reset', apply: () => ({ buf: '' }) },
  ],
}

// The host batches store changes into one microtask.
const settle = () => new Promise<void>(resolve => { setTimeout(resolve, 0) })
const hostFor = (store: AnnotationStore) => {
  const host = new PluginHost(store, { now: () => 0, duration: () => 100, seek: () => {}, onTick: () => () => {} })
  host.use(stateMachinesPlugin())
  return host
}
/** Define a machine in code, the way a plugin does: through the service the
 *  state-machines plugin offers. Returns the definition and its removal. */
const define = (host: PluginHost, id: string, machine: CodeStateMachine) => {
  const plugin = codeStateMachinePlugin(id, machine)
  host.use(plugin)
  return { definition: codeStateMachineDefinition(machine), remove: () => { host.deactivate(plugin.id) } }
}
const live = (store: AnnotationStore) => ({ store, write: writeApiFor(store) })
const valueAt = (host: PluginHost, laneId: string, t: number) =>
  host.lanes().find(lane => lane.id === laneId)?.segments.filter(segment => segment.start <= t).at(-1)?.label

describe('code-defined StateMachines', () => {
  it('runs with no document config; the display follows from recorded presses', async () => {
    const store = new AnnotationStore(new Y.Doc())
    const host = hostFor(store)
    expect(host.lanes()).toEqual([])

    const { definition, remove } = define(host, 'keypad', keypad)
    expect(definition.input).toEqual({ predicates: ['press', 'reset'] })
    expect(stateMachineActions(definition)).toEqual([
      { predicate: 'press', args: [{ name: 'button', type: 'string' }] },
      { predicate: 'reset', args: [] },
    ])
    // the machine IS the event vocabulary: the host can say what a press carries
    const press = store.addAnnotation('press', [{ type: 'time', start: 1, end: 1 }], { button: '1' })
    expect(host.eventSchemaFor(press)).toEqual({ name: 'press', slots: [], values: [{ name: 'button', type: 'string' }] })
    store.removeAnnotation(press.id)

    for (const [index, key] of ['9', '5', '3', '4'].entries()) {
      recordStateMachineEvent(live(store), definition, 'press', { button: key }, 10 + index)
    }
    await settle()
    expect(host.lanes().map(lane => lane.id)).toEqual(['keypad.lastKey', 'keypad.buf', 'keypad.entered'])
    expect(valueAt(host, 'keypad.buf', 12)).toBe('953')
    expect(valueAt(host, 'keypad.buf', 13)).toBe('')
    expect(valueAt(host, 'keypad.entered', 13)).toBe('9534')
    expect(host.toolPanels().map(panel => panel.key)).toContain('state-machines:state')

    remove()
    expect(host.lanes()).toEqual([])
    host.destroy()
  })

  it('reports a transition that throws or returns the wrong shape, and keeps folding', async () => {
    const store = new AnnotationStore(new Y.Doc())
    const host = hostFor(store)
    const { definition, remove } = define(host, 'm', {
      name: 'M',
      initial: { n: 0 },
      transitions: [
        { on: 'boom', apply: () => { throw new Error('nope') } },
        { on: 'bad', apply: () => ({ n: 'text' as unknown as number, other: 1 }) },
        { on: 'inc', apply: state => ({ n: Number(state['n']) + 1 }) },
      ],
    })
    recordStateMachineEvent(live(store), definition, 'boom', {}, 1)
    recordStateMachineEvent(live(store), definition, 'bad', {}, 2)
    recordStateMachineEvent(live(store), definition, 'inc', {}, 3)
    await settle()
    expect(valueAt(host, 'm.n', 5)).toBe('1')
    const messages = host.allDiagnostics().flatMap(entry => entry.items.map(diagnostic => diagnostic.message))
    expect(messages).toEqual(expect.arrayContaining([
      expect.stringContaining("'boom' failed — nope"),
      expect.stringContaining("wrong value type for 'n'"),
      expect.stringContaining("unknown variable 'other'"),
    ]))
    remove()
    host.destroy()
  })

  it('records onto the machine\'s input tier when it selects by tier', () => {
    const store = new AnnotationStore(new Y.Doc())
    const definition = codeStateMachineDefinition({
      name: 'T', input: { tierIds: ['tier-9'] }, initial: { on: false },
      transitions: [{ on: 'toggle', apply: state => ({ on: !state['on'] }) }],
    })
    const id = recordStateMachineEvent(live(store), definition, 'toggle', { tierId: 'hijack' }, 4)
    expect(store.getAnnotation(id)).toMatchObject({ type: 'toggle', features: { tierId: 'tier-9' }, anchors: [{ type: 'time', start: 4, end: 4 }] })
  })

  it('machines belong to one document: a second host does not see them', () => {
    const first = hostFor(new AnnotationStore(new Y.Doc()))
    const second = hostFor(new AnnotationStore(new Y.Doc()))
    define(first, 'keypad', keypad)
    expect(first.lanes().length).toBeGreaterThan(0)
    expect(second.lanes()).toEqual([])
    first.destroy()
    second.destroy()
  })

  it('in suggest mode, recording and pinning become suggestions instead of edits', () => {
    const store = new AnnotationStore(new Y.Doc())
    const suggesting = { store, write: writeApiFor(store, () => ({ suggest: true })) }
    const id = recordStateMachineEvent(suggesting, codeStateMachineDefinition(keypad), 'press', { button: '9' }, 3)
    expect(store.getAnnotation(id)).toBeUndefined()
    expect(store.allSuggestions().map(suggestion => suggestion.change)).toEqual([
      { type: 'annotation:add', annotation: { id, type: 'press', anchors: [{ type: 'time', start: 3, end: 3 }], features: { button: '9' } } },
    ])
    // withdrawing a pending event withdraws its suggestion
    suggesting.write.remove(id)
    expect(store.allSuggestions()).toEqual([])
  })
})

describe('the example keypad plugin file', () => {
  it('loads with the plugin runtime and matches the game 13 machine step for step', async () => {
    const { game13KeypadMachine } = await import('../src/demo/game13-keypad-machine.js')
    // @ts-expect-error — a plain-JS user plugin, deliberately untyped
    const factory = (await import('../../../plugins/examples/example-keypad-machine.js')).default as () => MumoPlugin
    // Loaded into a real host next to the StateMachines plugin: it finds the
    // service and its machine runs.
    const store = new AnnotationStore(new Y.Doc())
    const host = new PluginHost(store, { now: () => 0, duration: () => 100, seek: () => {}, onTick: () => () => {} })
    let fromFile: CodeStateMachine | undefined
    host.use({ id: 'spy', apiVersion: 3, activate: context => { context.services.provide('state-machines', {
      register: (_id: string, machine: CodeStateMachine) => { fromFile = machine; return () => {} },
    }) } })
    host.use(factory())
    host.destroy()
    expect(fromFile).toBeDefined()
    expect({ ...fromFile, transitions: undefined }).toEqual({ ...game13KeypadMachine, transitions: undefined })

    const step = (machine: CodeStateMachine, keys: string[]) => {
      let state = { ...machine.initial }
      const trace: unknown[] = []
      for (const key of keys) {
        state = { ...state, ...machine.transitions[0]!.apply!(state, { button: key }) }
        trace.push({ ...state })
      }
      return trace
    }
    const keys = ['7', '4', '⌫', '⌫', '7', '8', '4', '2', '3', '⌫', '9', '5', '3', '4', '1', '7', '2', '3', '4']
    expect(step(fromFile!, keys)).toEqual(step(game13KeypadMachine, keys))
    expect(step(game13KeypadMachine, keys).at(-1)).toMatchObject({ entered: '1234', attempts: 3, buf: '1234' })
  })
})
