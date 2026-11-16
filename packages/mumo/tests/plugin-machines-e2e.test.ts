// End-to-end: game-13 button presses imported as a tier, a machine config in
// pluginData (as a loaded document would carry it), the machines plugin
// deriving lanes through the PluginHost, and the adapter emitting ordinary
// locked timeline bars. No UI — this is exactly the chain App.svelte renders.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { AnnotationStore } from '@mumo/core'
import {
  stateMachinesPlugin,
  STATE_MACHINES_PLUGIN_ID,
  type StateMachinesConfig,
} from '@mumo/plugin-state-machines'
import { PluginHost } from '@mumo/plugin-host'
import { pluginLanesToTimeline } from '@mumo/plugin-host'

const fakeTime = { now: () => 0, seek: () => {}, onTick: () => () => {} }
const flush = () => new Promise<void>(r => queueMicrotask(() => r()))

const game13 = (): { presses: { start: number; value: string }[] } =>
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function(`${readFileSync(process.cwd() + '/packages/mumo/public/symbol/data/game13.js', 'utf8')}; return GAME;`)()

describe('machines plugin end-to-end on game 13', () => {
  it('derives a lane from imported presses — type stays the raw digit (bar label), predicate names the event', async () => {
    const store = new AnnotationStore()
    const tier = store.addTier('button_press')
    for (const [i, p] of game13().presses.entries())
      store.addAnnotation(p.value, [{ type: 'time', start: p.start, end: p.start }],
        { tierId: tier.id, predicate: 'press', button: p.value }, `press-${i}`)

    // the config a document (or template bundle) would carry — no binding:
    // event resolution is a pure function of each annotation's own features.
    const config: StateMachinesConfig = {
      version: 1,
      stateMachines: {
        keypad: {
          name: 'keypad',
          input: { tierIds: [tier.id], predicates: ['press'] },
          initial: { lastKey: '' },
          transitions: [{ on: 'press', set: { lastKey: { eventArg: 'button' } } }],
        },
      },
    }

    const host = new PluginHost(store, fakeTime)
    host.use(stateMachinesPlugin())
    expect(host.lanes()).toHaveLength(0)          // inert without config

    store.setPluginData(STATE_MACHINES_PLUGIN_ID, config)
    await flush()

    const lanes = host.lanes()
    expect(lanes.map(l => l.id)).toEqual(['keypad.lastKey'])
    const segs = lanes[0]!.segments
    expect(segs[0]).toMatchObject({ label: '' })                 // initial state
    expect(segs[1]).toMatchObject({ label: '7', causeAnnId: 'press-0' })
    expect(segs.length).toBeGreaterThan(20)

    // adapter: ordinary locked annotation bars, provenance as nodeId
    const { lanes: tLanes, bars } = pluginLanesToTimeline(lanes)
    expect(tLanes[0]).toMatchObject({ id: 'plugin:keypad.lastKey', type: 'annotation' })
    expect(bars[1]).toMatchObject({ nodeId: 'press-0', locked: true, type: 'annotation' })

    // editing an event recomputes: delete the first press, lane updates
    store.removeAnnotation('press-0')
    await flush()
    expect(host.lanes()[0]!.segments[1]!.causeAnnId).not.toBe('press-0')
  })
})
