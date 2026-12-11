// Event-argument editing: the store-side half of the multi-slot editor
// (EventArgsDlg). Pulled out of App.svelte so the exact logic the UI calls
// is directly testable, not just a lookalike in a test file.

import type { AnnotationStore, EntityJSON, ID, WriteMode } from '@mumo/core'
import {
  argRelationType as argumentRelationType, argRelationName as argumentNameOf, RESERVED_EVENT_FEATURE_KEYS,
  entitiesWithPending, relationsWithPending, writeRelationAdd, writeRelationRemove,
} from '@mumo/core'

const LIVE: WriteMode = { suggest: false }

/** Set (or clear, with null) one argument role's entity link on an event
 *  annotation. Replaces any prior link for that role rather than
 *  accumulating relations, so a role always resolves to exactly one entity
 *  — safe to call repeatedly for the same role without side effects piling
 *  up, and safe to call for several different roles in one sitting (no
 *  dialog close/reopen between calls). In suggest mode nothing is linked:
 *  the change is recorded for review (the entity may itself be pending). */
export function setEventArg(store: AnnotationStore, annId: ID, role: string, entityId: ID | null, mode: WriteMode = LIVE): void {
  const type = argumentRelationType(role)
  const relations = mode.suggest ? relationsWithPending(store) : store.relationsFor(annId)
  const existing = relations.filter(r => r.source === annId && r.type === type)
  if (mode.suggest && existing.length === 1 && existing[0]!.target === entityId) return
  store.transact(() => {
    for (const r of existing) writeRelationRemove(store, mode, r.id)
    if (entityId) writeRelationAdd(store, mode, type, annId, entityId)
  })
}

/** The entity currently linked to each argument role of an event
 *  annotation, keyed by role name. Duplicates for one role (two
 *  collaborators setting the same role concurrently both survive the Yjs
 *  merge — setEventArg's remove-then-add only removes the relations each
 *  WRITER saw) resolve deterministically by max relation id, so every peer
 *  shows the same winner from the same converged document — not whichever
 *  relation their local index happened to integrate last. In suggest mode
 *  this is what a reviewer would see once pending changes land. */
export function currentEventArgs(store: AnnotationStore, annId: ID, mode: WriteMode = LIVE): Record<string, EntityJSON | null> {
  const relations = mode.suggest ? relationsWithPending(store) : store.relationsFor(annId)
  const entityById = mode.suggest ? new Map(entitiesWithPending(store).map(entity => [entity.id, entity])) : null
  const winnerByRole: Record<string, ID> = {}
  const current: Record<string, EntityJSON | null> = {}
  for (const rel of relations) {
    if (rel.source !== annId) continue
    const role = argumentNameOf(rel.type)
    if (role === null) continue
    const prev = winnerByRole[role]
    if (prev !== undefined && prev >= rel.id) continue
    winnerByRole[role] = rel.id
    current[role] = (entityById ? entityById.get(rel.target) : store.getEntity(rel.target)) ?? null
  }
  return current
}

/** Literal (non-entity) values an event carries — its scalar features minus
 *  the bookkeeping keys. These are what a StateMachine transition reads via
 *  `{ eventArg }` (e.g. press → button: "7"). */
export function currentEventValues(store: AnnotationStore, annId: ID): Record<string, EventValue> {
  const values: Record<string, EventValue> = {}
  for (const [key, value] of Object.entries(store.getAnnotation(annId)?.features ?? {})) {
    if (RESERVED_EVENT_FEATURE_KEYS.has(key)) continue
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') values[key] = value
  }
  return values
}

export type EventValue = string | number | boolean

/** Read typed text as the scalar a machine variable expects. `type` comes
 *  from the variable the value feeds (or the value it replaces); with no
 *  hint, text stays text — "7" on a keypad is a label, not a quantity.
 *  Returns undefined for empty text or text that isn't of that type. */
export function parseEventValue(text: string, type: 'string' | 'number' | 'boolean' = 'string'): EventValue | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  if (type === 'number') { const n = Number(trimmed); return Number.isFinite(n) ? n : undefined }
  if (type === 'boolean') return trimmed === 'true' ? true : trimmed === 'false' ? false : undefined
  return trimmed
}

/** Feature patch that sets (or, with undefined, clears) one literal value.
 *  Null when the key is a bookkeeping feature and must not be written. */
export function eventValuePatch(key: string, value: EventValue | undefined): { features: Record<string, unknown> } | null {
  const name = key.trim()
  if (name === '' || RESERVED_EVENT_FEATURE_KEYS.has(name)) return null
  return { features: { [name]: value } }
}
