import type { AnnotationStore, ID, Relation } from '@mumo/core'
import type { EntityReference, EvalEnv } from '@mumo/symbolic'
import { usesRelationSlot, usesRelationType } from '@mumo/symbolic'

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

/** Reconcile a cell's inspectable links with its newly parsed expression. */
export function syncEntityReferences(
  store: AnnotationStore,
  cellId: ID,
  references: readonly EntityReference[],
): void {
  const desired = new Map(references.map(reference => [reference.slot, reference.entityId]))
  const existing = store.relationsFrom(cellId).filter(relation => usesRelationSlot(relation.type) !== null)
  const retained = new Set<string>()

  for (const relation of existing) {
    const slot = usesRelationSlot(relation.type)!
    if (desired.get(slot) === relation.target && !retained.has(slot)) retained.add(slot)
    else store.removeRelation(relation.id)
  }
  for (const [slot, entityId] of desired) {
    if (!retained.has(slot)) store.addRelation(usesRelationType(slot), cellId, entityId)
  }
}
