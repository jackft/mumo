// Plugin data used to travel beside the MMEAF, in a store-extra.json sidecar
// of the .mumo archive. It is now part of the MMEAF itself (mm:plugin_data),
// so it survives a plain .mmeaf and a template too. This reads the sidecar
// of archives written before that.

import type { AnnotationStore } from '@mumo/core'
import type { MumoStoreExtra } from './mumo-types.js'

/** Load an older archive's sidecar into a store. A no-op when there is none. */
export function applyStoreExtra(store: AnnotationStore, extra: MumoStoreExtra | null | undefined): void {
  if (!extra) return
  for (const [pluginId, blob] of Object.entries(extra.pluginData ?? {})) store.setPluginData(pluginId, blob)
}
