import type { ID, Relation, StoreReader } from '@mumo/core'
import type { WriteApi } from '@mumo/plugin-api'
import type { EntityReference, EvalEnv } from '@mumo/symbolic-parser'
import { relationsWithPending, usesRelationSlot, usesRelationType } from '@mumo/core'

export interface ReferenceBindings {
  bySlot: Map<string, ID>
  duplicateSlots: Set<string>
}

/** Decode only the outgoing symbolic links owned by one notebook cell. */
export function referenceBindings(relations: readonly Relation[], cellId: ID): ReferenceBindings {
  const bySlot = new Map<string, ID>()
  const duplicateSlots = new Set<string>()
  for (const relation of relations) {
    if (relation.source !== cellId) continue
    const slot = usesRelationSlot(relation.type)
    if (slot === null) continue
    if (bySlot.has(slot)) duplicateSlots.add(slot)
    else bySlot.set(slot, relation.target)
  }
  return { bySlot, duplicateSlots }
}

/** Preserve a cell's authored slot across entity renames while editing it. */
export function envWithReferenceAliases(
  env: EvalEnv,
  relations: readonly Relation[],
  cellId: ID,
): EvalEnv {
  const entityIdByName = new Map(env.entityIdByName)
  for (const [slot, entityId] of referenceBindings(relations, cellId).bySlot) {
    entityIdByName.set(slot, entityId)
  }
  return { ...env, entityIdByName }
}

/** Reconcile a cell's `uses:<slot>` links with its newly parsed expression,
 *  against the links as a reviewer would see them (pending adds present,
 *  pending deletes gone). The write API turns each change into an edit or a
 *  suggestion: a stale live link is removed or gets a delete suggestion, a
 *  stale suggested link is withdrawn, a missing one is added or suggested. */
export function syncEntityReferences(
  { store, write }: { store: StoreReader; write: Pick<WriteApi, 'addRelation' | 'removeRelation'> },
  cellId: ID,
  references: readonly EntityReference[],
): void {
  const desired = new Map(references.map(reference => [reference.slot, reference.entityId]))
  const retained = new Set<string>()
  for (const relation of relationsWithPending(store)) {
    if (relation.source !== cellId) continue
    const slot = usesRelationSlot(relation.type)
    if (slot === null) continue
    if (desired.get(slot) === relation.target && !retained.has(slot)) retained.add(slot)
    else write.removeRelation(relation.id)
  }
  for (const [slot, entityId] of desired) {
    if (!retained.has(slot)) write.addRelation(usesRelationType(slot), cellId, entityId)
  }
}
