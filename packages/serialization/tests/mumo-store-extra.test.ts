/**
 * Plugin data used to sit beside the MMEAF in a store-extra.json sidecar of
 * the .mumo archive. It is part of the MMEAF now (mm:plugin_data — see
 * third-party-plugin-data.test.ts); archives written before that must still
 * open with their plugin data intact.
 */

import { describe, it, expect } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { packMumo, unpackMumo, applyStoreExtra } from '../src/index.js'
import { AnnotationStore } from '@mumo/core'

const MMEAF = '<?xml version="1.0"?><ANNOTATION_DOCUMENT/>'

/** An archive as older versions wrote it: plugin data in a sidecar. */
function olderArchive(pluginData: Record<string, unknown>): Uint8Array {
  return zipSync({
    'manifest.json': strToU8(JSON.stringify({ version: 1, mmeaf: 'project.mmeaf', images: [], spectrograms: [], storeExtra: 'store-extra.json' })),
    'project.mmeaf': strToU8(MMEAF),
    'store-extra.json': strToU8(JSON.stringify({ pluginData })),
  })
}

describe('.mumo store-extra sidecar (older archives)', () => {
  it('reads an older archive\'s plugin data into a store', () => {
    const unpacked = unpackMumo(olderArchive({ machines: { keypad: { source: 'machine keypad' } } }))
    const store = new AnnotationStore()
    applyStoreExtra(store, unpacked.storeExtra)
    expect(store.getPluginData('machines')).toEqual({ keypad: { source: 'machine keypad' } })
  })

  it('is no longer written', () => {
    const unpacked = unpackMumo(packMumo({ mmeaf: MMEAF }))
    expect(unpacked.manifest.storeExtra).toBeUndefined()
    expect(unpacked.storeExtra).toBeNull()
  })

  it('applyStoreExtra is a no-op when there is no sidecar', () => {
    const store = new AnnotationStore()
    applyStoreExtra(store, null)
    applyStoreExtra(store, undefined)
    expect(store.allPluginData()).toEqual({})
  })
})
