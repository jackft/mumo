// EvalEnv construction — the standard way to build the environment terms
// evaluate against, from a document's entities alone. Lane-coupled helpers
// (stateAtFromLanes) lives in @mumo/plugin-host: they bridge PLUGIN
// surfaces (StateLane) into the engine, and the engine itself depends only
// on @mumo/core.

import type { StoreReader, ID } from '@mumo/core'
import type { EvalEnv } from './evaluator.js'

/** The document's entities as the calculus's constant environment (§3.1/§5.4):
 *  every entity is nameable by `entityIdByName`, its `props` readable via
 *  `propsById` — renaming an entity in the manager re-resolves everywhere,
 *  no separate sync step. */
export function buildEvalEnv(store: StoreReader): EvalEnv {
  const entities = store.allEntities()
  const entityIdsByType = new Map<string, ID[]>()
  for (const e of entities) {
    const bucket = entityIdsByType.get(e.type) ?? entityIdsByType.set(e.type, []).get(e.type)!
    bucket.push(e.id)
  }
  return {
    entityIdByName: new Map(entities.map(e => [e.name, e.id])),
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- entities come from stored JSON and may lack props
    propsById: new Map(entities.map(e => [e.id, e.props ?? {}])),
    entityIdsByType,
  }
}
