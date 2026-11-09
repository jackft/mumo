// Event-argument editing: the store-side half of the multi-slot editor
// (EventArgsDlg). Pulled out of App.svelte so the exact logic the UI calls
// is directly testable, not just a lookalike in a test file.

import type { AnnotationStore, EntityJSON, ID } from '@mumo/core'
import { argRelationType, argNameOf } from '@mumo/core'

/** Set (or clear, with null) one argument role's entity link on an event
 *  annotation. Replaces any prior link for that role rather than
 *  accumulating relations, so a role always resolves to exactly one entity
 *  — safe to call repeatedly for the same role without side effects piling
 *  up, and safe to call for several different roles in one sitting (no
 *  dialog close/reopen between calls). */
export function setEventArg(store: AnnotationStore, annId: ID, role: string, entityId: ID | null): void {
  const type = argRelationType(role)
  const existing = store.relationsFor(annId).filter(r => r.source === annId && r.type === type)
  store.transact(() => {
    for (const r of existing) store.removeRelation(r.id)
    if (entityId) store.addRelation(type, annId, entityId)
  })
}

/** The entity currently linked to each argument role of an event
 *  annotation, keyed by role name. */
export function currentEventArgs(store: AnnotationStore, annId: ID): Record<string, EntityJSON | null> {
  const current: Record<string, EntityJSON | null> = {}
  for (const rel of store.relationsFor(annId)) {
    if (rel.source !== annId) continue
    const role = argNameOf(rel.type)
    if (role !== null) current[role] = store.getEntity(rel.target) ?? null
  }
  return current
}
