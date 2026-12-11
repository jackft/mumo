import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { AnnotationStore } from '@mumo/core'
import { writeApiFor } from '@mumo/plugin-host'
import { eventValueSlots, pinState, collectStateAssertions, STATE_ASSERTION_TYPE, type StateMachinesConfig } from '@mumo/plugin-state-machines'
import { currentEventValues, eventValuePatch, parseEventValue } from '../src/annotation/eventArgs.js'

const config: StateMachinesConfig = {
  version: 1,
  stateMachines: {
    keypad: {
      name: 'Keypad',
      input: { predicates: ['press', 'display'] },
      initial: { lastKey: '·', buf: '', count: 0 },
      transitions: [
        { on: 'press', set: { lastKey: { eventArg: 'button' }, count: { eventArg: 'n' } } },
        { on: 'display', set: { buf: { eventArg: 'value' } } },
      ],
    },
  },
}

describe('literal event values', () => {
  it('reads the values a predicate is expected to carry, typed by the variable they feed', () => {
    expect(eventValueSlots(config, 'press')).toEqual([{ name: 'button', type: 'string' }, { name: 'n', type: 'number' }])
    expect(eventValueSlots(config, 'unknown')).toEqual([])
    expect(eventValueSlots(undefined, 'press')).toEqual([])
  })

  it('parses typed text by the expected type; digits stay text unless a number is expected', () => {
    expect(parseEventValue('7')).toBe('7')
    expect(parseEventValue('7', 'number')).toBe(7)
    expect(parseEventValue('seven', 'number')).toBeUndefined()
    expect(parseEventValue('true', 'boolean')).toBe(true)
    expect(parseEventValue('  ')).toBeUndefined()
  })

  it('sets, lists and clears a value without touching bookkeeping features', () => {
    const store = new AnnotationStore(new Y.Doc())
    const event = store.addAnnotation('press', [{ type: 'time', start: 3, end: 3 }], { tierId: 'tier-1' })
    store.updateAnnotation(event.id, eventValuePatch('button', '7')!)
    expect(currentEventValues(store, event.id)).toEqual({ button: '7' })
    expect(eventValuePatch('tierId', 'x')).toBeNull()
    store.updateAnnotation(event.id, eventValuePatch('button', undefined)!)
    expect(currentEventValues(store, event.id)).toEqual({})
    expect(store.getAnnotation(event.id)?.features['tierId']).toBe('tier-1')
  })
})

describe('state pins', () => {
  it('writes one assertion per machine per instant, merging variables', () => {
    const store = new AnnotationStore(new Y.Doc())
    const live = { store, write: writeApiFor(store) }
    const first = pinState(live, 'keypad', 'buf', '9534', 72)
    const second = pinState(live, 'keypad', 'lastKey', '4', 72)
    const other = pinState(live, 'keypad', 'buf', '', 80)
    expect(second).toBe(first)
    expect(other).not.toBe(first)
    expect(store.getAnnotation(first)?.type).toBe(STATE_ASSERTION_TYPE)
    expect(collectStateAssertions(store.allAnnotations(), 'keypad').map(a => [a.time, a.values])).toEqual([
      [72, { buf: '9534', lastKey: '4' }],
      [80, { buf: '' }],
    ])
  })
})

describe('pins and the fold', () => {
  it('a pin at the same instant as an event has the last word; a pin at 0 overrides the initial value', async () => {
    const { runStateMachine } = await import('@mumo/plugin-state-machines')
    const definition = config.stateMachines['keypad']!
    const run = runStateMachine(
      definition,
      [{ predicate: 'display', args: { value: '4' }, time: 10, annotationId: 'zz-event' }],
      60,
      [
        { time: 10, annotationId: 'aa-pin', values: { buf: '2222' } },
        { time: 0, annotationId: 'pin-0', values: { lastKey: '9' } },
      ],
    )
    const at = (variable: string, t: number) => run.segments.get(variable)!.filter(s => s.start <= t).at(-1)!.label
    expect(at('buf', 10)).toBe('2222')
    expect(at('lastKey', 0)).toBe('9')
  })
})
