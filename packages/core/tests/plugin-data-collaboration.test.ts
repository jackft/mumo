import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { AnnotationStore } from '../src/store.js'

const sync = (from: Y.Doc, to: Y.Doc) => Y.applyUpdate(to, Y.encodeStateAsUpdate(from))

describe('opaque plugin data collaboration', () => {
  it('merges independent records inside one plugin config', () => {
    const base = new Y.Doc()
    const baseStore = new AnnotationStore(base)
    baseStore.setPluginData('state-machines', { version: 1, stateMachines: {} })

    const left = new Y.Doc()
    const right = new Y.Doc()
    sync(base, left)
    sync(base, right)
    const leftStore = new AnnotationStore(left)
    const rightStore = new AnnotationStore(right)

    leftStore.setPluginData('state-machines', {
      version: 1,
      stateMachines: { door: { initial: { state: 'closed' } } },
    })
    rightStore.setPluginData('state-machines', {
      version: 1,
      stateMachines: { light: { initial: { state: 'off' } } },
    })

    const changed = vi.fn()
    rightStore.on('plugin-data:changed', changed)
    sync(left, right)
    sync(right, left)

    const expected = {
      version: 1,
      stateMachines: {
        door: { initial: { state: 'closed' } },
        light: { initial: { state: 'off' } },
      },
    }
    expect(leftStore.getPluginData('state-machines')).toEqual(expected)
    expect(rightStore.getPluginData('state-machines')).toEqual(expected)
    expect(changed).toHaveBeenCalledWith('state-machines')
  })

  it('round-trips nested collaborative data as ordinary JSON', () => {
    const store = new AnnotationStore()
    const config = { version: 1, stateMachines: { door: { lanes: ['state'] } } }
    store.setPluginData('state-machines', config)
    expect(store.getPluginData('state-machines')).toEqual(config)
    expect(store.allPluginData()).toEqual({ 'state-machines': config })
    expect(store.toJSON().pluginData).toEqual({ 'state-machines': config })
  })
})
