/**
 * The store-extra sidecar in the .mumo archive: pluginData, the one store
 * collection the MMEAF XML doesn't represent (an opaque, plugin-owned
 * config blob, not a property of any annotation). Entities, relations, and
 * per-annotation extra features all moved into the .mmeaf itself — see
 * mmeaf-ann-feature.test.ts for their round-trip coverage.
 * packMumo writes store-extra.json; unpackMumo returns it; the
 * store<->sidecar bridge (storeExtraFromStore / applyStoreExtra) round-trips
 * a live store's pluginData. Files predating the sidecar must still unpack
 * with storeExtra === null.
 */

import { describe, it, expect } from 'vitest'
import { packMumo, unpackMumo, storeExtraFromStore, applyStoreExtra } from '../src/index.js'
import { AnnotationStore } from '@mumo/core'

const MMEAF = '<?xml version="1.0"?><ANNOTATION_DOCUMENT/>'

describe('.mumo store-extra sidecar (pluginData)', () => {
  it('round-trips pluginData through pack + unpack', () => {
    const packed = packMumo({
      mmeaf: MMEAF,
      storeExtra: { pluginData: { machines: { keypad: { source: 'machine keypad' } } } },
    })
    const unpacked = unpackMumo(packed)
    expect(unpacked.manifest.storeExtra).toBe('store-extra.json')
    expect(unpacked.storeExtra?.pluginData).toEqual({ machines: { keypad: { source: 'machine keypad' } } })
  })

  it('omits the sidecar when there is nothing to write', () => {
    const unpacked = unpackMumo(packMumo({ mmeaf: MMEAF }))
    expect(unpacked.manifest.storeExtra).toBeUndefined()
    expect(unpacked.storeExtra).toBeNull()

    const empty = unpackMumo(packMumo({ mmeaf: MMEAF, storeExtra: { pluginData: {} } }))
    expect(empty.manifest.storeExtra).toBeUndefined()
    expect(empty.storeExtra).toBeNull()
  })

  it('bridges a live store\'s pluginData through the archive', () => {
    const store = new AnnotationStore()
    store.setPluginData('machines', { k: 1 })

    const packed = packMumo({ mmeaf: MMEAF, storeExtra: storeExtraFromStore(store) })
    const unpacked = unpackMumo(packed)

    const store2 = new AnnotationStore()
    applyStoreExtra(store2, unpacked.storeExtra)
    expect(store2.getPluginData('machines')).toEqual({ k: 1 })
  })

  it('applyStoreExtra is a no-op when extra is null/undefined', () => {
    const store = new AnnotationStore()
    applyStoreExtra(store, null)
    applyStoreExtra(store, undefined)
    expect(store.allPluginData()).toEqual({})
  })
})
