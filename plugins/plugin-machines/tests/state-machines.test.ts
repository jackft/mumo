import { describe, expect, it } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import {
  argumentRelationType,
  annotationDocumentPositions,
  collectStateMachineEvents,
  collectStateAssertions,
  runStateMachine,
  type StateMachineDefinition,
} from '../src/index.js'

const door: StateMachineDefinition = {
  name: 'door',
  input: { tierIds: ['events'], predicates: ['open', 'close'] },
  initial: { state: 'closed', actor: '' },
  transitions: [
    { on: 'open', when: { state: 'closed' }, set: { state: 'open', actor: { eventArg: 'who' } } },
    { on: 'close', when: { state: 'open' }, set: { state: 'closed', actor: { eventArg: 'who' } } },
  ],
}

describe('StateMachines', () => {
  it('folds one definition deterministically with event provenance', () => {
    const events = [
      { predicate: 'close', args: { who: 'B' }, time: 5, annotationId: 'e3' },
      { predicate: 'open', args: { who: 'A' }, time: 1, annotationId: 'e1' },
    ]
    const run = runStateMachine(door, events, 10)
    expect(run.segments.get('state')).toEqual([
      { start: 0, end: 1, label: 'closed', value: 'closed' },
      { start: 1, end: 5, label: 'open', value: 'open', causeAnnId: 'e1' },
      { start: 5, end: 10, label: 'closed', value: 'closed', causeAnnId: 'e3' },
    ])
    expect(run.diagnostics).toEqual([])
  })

  it('orders equal-time events by document position before stable id', () => {
    const events = [
      { predicate: 'close', args: { who: 'B' }, time: 1, documentPosition: 20, annotationId: 'a-close' },
      { predicate: 'open', args: { who: 'A' }, time: 1, documentPosition: 10, annotationId: 'z-open' },
    ]
    const run = runStateMachine(door, events, 3)
    expect(run.segments.get('state')?.at(-1)?.value).toBe('closed')
    expect(run.segments.get('actor')?.at(-1)?.value).toBe('B')
  })

  it('derives annotation order from transcript marks without persisting positions', () => {
    const textNode = (position: number, markId: string) => ({
      position,
      node: {
        isText: true, text: markId, textContent: markId, attrs: {}, forEach: () => {},
        marks: [{ type: { name: 'annotation' }, attrs: { id: markId } }],
      },
    })
    const nodes = [textNode(20, 'later-mark'), textNode(5, 'earlier-mark')]
    const doc = {
      isText: false, text: undefined, textContent: '', attrs: {}, forEach: () => {},
      descendants: (visit: (node: never, position: number) => void) => {
        for (const item of nodes) visit(item.node as never, item.position)
      },
    }
    const positions = annotationDocumentPositions(doc, [
      { id: 'later', type: 'event', anchors: [{ type: 'mark', markId: 'later-mark' }], features: {} },
      { id: 'earlier', type: 'event', anchors: [{ type: 'mark', markId: 'earlier-mark' }], features: {} },
    ])
    expect(positions).toEqual(new Map([['later', 20], ['earlier', 5]]))
  })

  it('collects only explicitly selected annotations and preserves entity IDs', () => {
    const store = new AnnotationStore()
    store.addEntity('person', 'Alice', {}, 'person-alice')
    store.addAnnotation('open', [{ type: 'time', start: 1, end: 1 }], { tierId: 'events' }, 'selected')
    store.addAnnotation('open', [{ type: 'time', start: 2, end: 2 }], { tierId: 'other' }, 'wrong-tier')
    store.addAnnotation('noise', [{ type: 'time', start: 3, end: 3 }], { tierId: 'events' }, 'wrong-predicate')
    store.addRelation(argumentRelationType('who'), 'selected', 'person-alice', 'arg-who')

    expect(collectStateMachineEvents(store.allAnnotations(), store.allRelations(), door.input)).toEqual([
      { predicate: 'open', args: { who: 'person-alice' }, time: 1, annotationId: 'selected' },
    ])
  })

  it('treats an empty input selector as consuming no events', () => {
    const store = new AnnotationStore()
    store.addAnnotation('open', [{ type: 'time', start: 1, end: 1 }], { tierId: 'events' }, 'event')
    expect(collectStateMachineEvents(store.allAnnotations(), [], {})).toEqual([])
  })

  it('points structural diagnostics at the corresponding config field', () => {
    const malformed: StateMachineDefinition = {
      name: 'bad', input: { predicates: ['open'] }, initial: { state: 'closed' },
      transitions: [{ on: 'open', when: { missing: true }, set: {} }],
    }
    const run = runStateMachine(malformed, [], 1, [], { configPath: ['stateMachines', 'bad'] })
    expect(run.diagnostics[0]?.configPath).toEqual([
      'stateMachines', 'bad', 'transitions', '0', 'when', 'missing',
    ])
  })

  it('applies typed state assertions in the same fold', () => {
    const definition: StateMachineDefinition = {
      name: 'counter', input: { predicates: ['increment'] }, initial: { value: 0 }, transitions: [],
    }
    const run = runStateMachine(definition, [], 5, [
      { time: 2, annotationId: 'assertion', values: { value: 4 } },
    ])
    expect(run.segments.get('value')?.map(segment => segment.value)).toEqual([0, 4])
  })

  it('reads assertions from plugin-owned feature names', () => {
    const store = new AnnotationStore()
    store.addAnnotation('state-assertion', [{ type: 'time', start: 2, end: 2 }], {
      stateMachineId: 'counter', values: { value: 4 },
    }, 'assertion')
    expect(collectStateAssertions(store.allAnnotations(), 'counter')).toEqual([
      { time: 2, annotationId: 'assertion', values: { value: 4 } },
    ])
  })
})
