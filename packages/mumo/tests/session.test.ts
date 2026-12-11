import { describe, it, expect, vi } from 'vitest'
import { PluginClock } from '../src/plugins/pluginHost.svelte.js'
import { makeSession } from './helpers/session.js'

describe('Session', () => {
  it('starts with an empty document and an empty mirror', () => {
    const session = makeSession()
    expect(session.currentDoc).toBe(session.initialDoc)
    expect(session.timelineDoc).toBe(session.initialDoc)
    expect(session.tiers).toEqual([])
    expect(session.annotations).toEqual([])
    expect(session.pluginPick).toBeNull()
  })

  it('syncFromStore re-reads the whole mirror', () => {
    const session = makeSession()
    session.store.addVocabulary('Gestures', [])
    expect(session.vocabs).toEqual([])
    session.syncFromStore()
    expect(session.vocabs.map(v => v.name)).toEqual(['Gestures'])
  })

  it('mirrorStore keeps the mirror in step and reports each change after it shows', () => {
    const session = makeSession()
    const seen: number[] = []
    session.mirrorStore(() => { seen.push(session.vocabs.length) })
    session.store.addVocabulary('Gestures', [])
    expect(session.vocabs.map(v => v.name)).toEqual(['Gestures'])
    expect(seen.at(-1)).toBe(1)
  })

  it('coalesces a burst of annotation changes into one update', async () => {
    const session = makeSession()
    const changed = vi.fn()
    session.mirrorStore(changed)
    session.store.transact(() => {
      session.store.addAnnotation('a', [])
      session.store.addAnnotation('b', [])
      session.store.addAnnotation('c', [])
    })
    expect(session.annotations).toEqual([])
    await Promise.resolve()
    expect(session.annotations).toHaveLength(3)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('seedDocument puts the starting transcript into the shared document', () => {
    const session = makeSession()
    expect(session.yXmlFragment.length).toBe(0)
    session.seedDocument()
    expect(session.yXmlFragment.length).toBeGreaterThan(0)
  })
})

describe('PluginClock', () => {
  it('tells listeners about ticks and the duration', () => {
    const clock = new PluginClock()
    const ticks: number[] = []; const durations: number[] = []
    clock.tickListeners.add(t => ticks.push(t))
    clock.durationListeners.add(d => durations.push(d))
    clock.tick(1.5); clock.setDuration(60)
    expect(ticks).toEqual([1.5])
    expect(durations).toEqual([60])
    expect(clock.duration).toBe(60)
  })
})
