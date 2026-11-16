// Event-argument editing: the store-side half of the multi-slot editor
// (EventArgsDlg). Pulled out of App.svelte so the exact logic the UI calls
// is directly testable, not just a lookalike in a test file.

import type { AnnotationStore, EntityJSON, ID } from '@mumo/core'
import { argumentRelationType, argumentNameOf } from '@mumo/plugin-state-machines'

/** Set (or clear, with null) one argument role's entity link on an event
 *  annotation. Replaces any prior link for that role rather than
 *  accumulating relations, so a role always resolves to exactly one entity
 *  — safe to call repeatedly for the same role without side effects piling
 *  up, and safe to call for several different roles in one sitting (no
 *  dialog close/reopen between calls). */
export function setEventArg(store: AnnotationStore, annId: ID, role: string, entityId: ID | null): void {
  const type = argumentRelationType(role)
  const existing = store.relationsFor(annId).filter(r => r.source === annId && r.type === type)
  store.transact(() => {
    for (const r of existing) store.removeRelation(r.id)
    if (entityId) store.addRelation(type, annId, entityId)
  })
}

/** The entity currently linked to each argument role of an event
 *  annotation, keyed by role name. Duplicates for one role (two
 *  collaborators setting the same role concurrently both survive the Yjs
 *  merge — setEventArg's remove-then-add only removes the relations each
 *  WRITER saw) resolve deterministically by max relation id, so every peer
 *  shows the same winner from the same converged document — not whichever
 *  relation their local index happened to integrate last. */
export function currentEventArgs(store: AnnotationStore, annId: ID): Record<string, EntityJSON | null> {
  const winnerByRole: Record<string, ID> = {}
  const current: Record<string, EntityJSON | null> = {}
  for (const rel of store.relationsFor(annId)) {
    if (rel.source !== annId) continue
    const role = argumentNameOf(rel.type)
    if (role === null) continue
    const prev = winnerByRole[role]
    if (prev !== undefined && prev >= rel.id) continue
    winnerByRole[role] = rel.id
    current[role] = store.getEntity(rel.target) ?? null
  }
  return current
}
