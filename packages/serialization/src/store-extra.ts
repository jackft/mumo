// Bridge between an AnnotationStore and the .mumo store-extra sidecar.
// The MMEAF XML covers annotations/tiers/vocab/patterns/etc. (including, as
// of mm:ann_feature, extra per-annotation features); these helpers carry
// the one thing it still doesn't — pluginData, a whole-document config
// collection, not a property of any one annotation. (Entities/relations
// moved into MMEAF too, see mmeaf-emit.ts's mm:entities/mm:relations.)

import type { AnnotationStore } from '@mumo/core'
import type { MumoStoreExtra } from './mumo-types.js'

/** Collect pluginData from a store into a sidecar, or undefined when there
 *  is nothing to write. */
export function storeExtraFromStore(store: AnnotationStore): MumoStoreExtra | undefined {
  const pluginData = store.allPluginData()
  if (!Object.keys(pluginData).length) return undefined
  return { pluginData }
}

/** Load a sidecar into a store. A no-op when `extra` is null/undefined. */
export function applyStoreExtra(store: AnnotationStore, extra: MumoStoreExtra | null | undefined): void {
  if (!extra) return
  for (const [pluginId, blob] of Object.entries(extra.pluginData ?? {})) store.setPluginData(pluginId, blob)
}
