// The exact store-side logic EventArgsDlg drives (extracted to
// plugins/eventArgs.ts so this tests the real implementation, not a
// lookalike). Simulates one continuous editing session — several argument
// roles filled, replaced, and cleared without ever "closing and reopening"
// anything, since there is nothing to close: these are just sequential
// calls against the same open dialog's callbacks.
import { describe, it, expect } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import { setEventArg, currentEventArgs } from '../src/annotation/eventArgs.js'

describe('setEventArg / currentEventArgs — the multi-slot editing session', () => {
  it('fills several argument roles of an n-ary event in one session, no reopen between them', () => {
    const store = new AnnotationStore()
    const buttonA = store.addEntity('button', 'button-3')
    const buttonB = store.addEntity('button', 'button-8')
    store.addAnnotation('swap', [{ type: 'time', start: 10, end: 10 }], {}, 'ev1')

    // the whole point: both calls happen against the SAME open dialog state,
    // with no dialog close/annotation re-select between them
    setEventArg(store, 'ev1', 'a', buttonA.id)
    setEventArg(store, 'ev1', 'b', buttonB.id)

    const current = currentEventArgs(store, 'ev1')
    expect(current['a']?.name).toBe('button-3')
    expect(current['b']?.name).toBe('button-8')
    expect(store.relationsFor('ev1')).toHaveLength(2)
  })

  it('setting a role again REPLACES the link rather than accumulating relations', () => {
    const store = new AnnotationStore()
    const first = store.addEntity('observation', 'broken-7')
    const second = store.addEntity('observation', 'round-buttons')
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }], {}, 'ev1')

    setEventArg(store, 'ev1', 'obs', first.id)
    setEventArg(store, 'ev1', 'obs', second.id)   // same role, different entity — a correction

    expect(currentEventArgs(store, 'ev1')).toEqual({ obs: second })
    expect(store.relationsFor('ev1')).toHaveLength(1)   // not 2 — no stale relation left behind
  })

  it('clearing a role (entityId = null) unlinks it, and it can be refilled afterward', () => {
    const store = new AnnotationStore()
    const ent = store.addEntity('rule', 'rule-round')
    store.addAnnotation('instruct', [{ type: 'time', start: 5, end: 5 }], {}, 'ev1')

    setEventArg(store, 'ev1', 'rule', ent.id)
    expect(currentEventArgs(store, 'ev1')['rule']).toEqual(ent)

    setEventArg(store, 'ev1', 'rule', null)
    expect(currentEventArgs(store, 'ev1')).toEqual({})
    expect(store.relationsFor('ev1')).toHaveLength(0)

    setEventArg(store, 'ev1', 'rule', ent.id)   // refill, same session
    expect(currentEventArgs(store, 'ev1')['rule']).toEqual(ent)
  })

  it('a three-argument predicate fills all three roles in one uninterrupted sequence', () => {
    const store = new AnnotationStore()
    const giver = store.addEntity('participant', 'DIR')
    const recipient = store.addEntity('participant', 'ACT')
    const object = store.addEntity('proposition', 'code-9534')
    store.addAnnotation('give', [{ type: 'time', start: 20, end: 20 }], {}, 'ev1')

    for (const [role, ent] of [['giver', giver], ['recipient', recipient], ['object', object]] as const)
      setEventArg(store, 'ev1', role, ent.id)

    const current = currentEventArgs(store, 'ev1')
    expect(Object.keys(current).sort()).toEqual(['giver', 'object', 'recipient'])
    expect(current['giver']).toEqual(giver)
    expect(current['recipient']).toEqual(recipient)
    expect(current['object']).toEqual(object)
  })

  it('arguments on different event annotations never cross-contaminate', () => {
    const store = new AnnotationStore()
    const a = store.addEntity('observation', 'a')
    const b = store.addEntity('observation', 'b')
    store.addAnnotation('report', [{ type: 'time', start: 1, end: 1 }], {}, 'ev1')
    store.addAnnotation('report', [{ type: 'time', start: 2, end: 2 }], {}, 'ev2')

    setEventArg(store, 'ev1', 'obs', a.id)
    setEventArg(store, 'ev2', 'obs', b.id)

    expect(currentEventArgs(store, 'ev1')).toEqual({ obs: a })
    expect(currentEventArgs(store, 'ev2')).toEqual({ obs: b })
  })

  it('in Track changes, setting and correcting an argument only suggests it', () => {
    const SUGGEST = { suggest: true }
    const store = new AnnotationStore()
    store.addAnnotation('press', [], {}, 'ev1')
    const seven = store.addEntity('button', '7')
    const eight = store.addEntity('button', '8')
    setEventArg(store, 'ev1', 'button', seven.id)            // live, before tracking

    setEventArg(store, 'ev1', 'button', eight.id, SUGGEST)
    expect(currentEventArgs(store, 'ev1')).toEqual({ button: seven })           // document untouched
    expect(currentEventArgs(store, 'ev1', SUGGEST)).toEqual({ button: eight })  // what review would give
    expect(store.allSuggestions().map(s => s.change.type).sort()).toEqual(['relation:add', 'relation:delete'])

    setEventArg(store, 'ev1', 'button', seven.id, SUGGEST)   // changed their mind: back to the live link
    expect(currentEventArgs(store, 'ev1', SUGGEST)).toEqual({ button: seven })
    expect(store.allSuggestions()).toEqual([])                // nothing left to review

    setEventArg(store, 'ev1', 'button', eight.id, SUGGEST)
    for (const s of store.allSuggestions()) store.acceptSuggestion(s.id)
    expect(currentEventArgs(store, 'ev1')).toEqual({ button: eight })
  })
})
