// Annotation writes that respect the document's editing mode. In suggest
// mode (change tracking) a write does not touch the document: it becomes a
// pending suggestion a reviewer accepts or rejects. Everything that writes
// annotations on the user's behalf — the app's own panels and plugins alike
// — goes through here, so nothing bypasses review.
//
// Shape rule: an edit to a still-PENDING annotation folds into its pending
// add (one reviewable unit); an edit to a LIVE annotation becomes — or
// merges into — one annotation:update for it.
//
// Pending things stay pending whatever the mode. With change tracking OFF a
// reviewer can still see suggested annotations and work on them: editing
// one edits its suggestion, removing one withdraws it, and anything
// attached to one (a relation) is itself a suggestion — it cannot be live
// before the thing it hangs on is.

import type { Annotation, AnnotationStore } from './store.js'
import type { StoreReader } from './store-reader.js'
import type { AnchorJSON, AnnotationFeatures, EntityJSON, ID, RelationJSON } from './types.js'
import { newId } from './id.js'
import { markAnchorOf } from './utils.js'

/** Author recorded on suggestions made in this session. */
export const LOCAL_SUGGESTION_AUTHOR = 'user:local'

export interface WriteMode {
  /** True = record the change as a pending suggestion instead of applying it. */
  suggest: boolean
}

export interface AnnotationPatch {
  /** `undefined` feature values mean "clear". */
  features?: Record<string, unknown>
  anchors?: Annotation['anchors']
}

/** The pending add (annotation:add or textlet:add) carrying this id. */
export function pendingAddSuggestion(store: StoreReader, id: ID) {
  for (const s of store.allSuggestions()) {
    if ((s.change.type === 'annotation:add' || s.change.type === 'textlet:add') && s.change.annotation.id === id) return s
  }
  return undefined
}

/** Feature/anchor patch as a suggestion (see the shape rule above). */
export function suggestAnnotationPatch(store: AnnotationStore, id: ID, patch: AnnotationPatch): void {
  const pending = pendingAddSuggestion(store, id)
  if (pending && (pending.change.type === 'annotation:add' || pending.change.type === 'textlet:add')) {
    const ann = pending.change.annotation
    const features = Object.fromEntries(Object.entries({ ...ann.features, ...(patch.features ?? {}) })
      .filter(([, value]) => value !== undefined))
    store.updateSuggestionChange(pending.id, {
      type: pending.change.type,
      annotation: { ...ann, features, anchors: patch.anchors ?? ann.anchors },
    })
    return
  }
  const existing = store.allSuggestions().find(s => s.change.type === 'annotation:update' && s.change.annotationId === id)
  if (existing && existing.change.type === 'annotation:update') {
    const prev = existing.change.patch
    store.updateSuggestionChange(existing.id, {
      type: 'annotation:update', annotationId: id,
      patch: {
        ...(prev.features || patch.features ? { features: { ...prev.features, ...patch.features } } : {}),
        ...((patch.anchors ?? prev.anchors) ? { anchors: patch.anchors ?? prev.anchors } : {}),
      },
    })
    return
  }
  store.addSuggestion({ type: 'annotation:update', annotationId: id, patch }, LOCAL_SUGGESTION_AUTHOR)
}

/** Add an annotation — or, in suggest mode, suggest adding it. Returns its
 *  id either way, so follow-up writes can address it while it is pending. */
export function writeAnnotationAdd(
  store: AnnotationStore, mode: WriteMode, type: string, anchors: AnchorJSON[], features: AnnotationFeatures = {}, id: ID = newId(),
): ID {
  if (mode.suggest) {
    store.addSuggestion({ type: 'annotation:add', annotation: { id, type, anchors, features } }, LOCAL_SUGGESTION_AUTHOR)
    return id
  }
  return store.addAnnotation(type, anchors, features, id).id
}

/** Whether `id` exists only as a suggested addition (annotation or entity). */
function isPendingAdd(store: StoreReader, id: ID): boolean {
  if (store.getAnnotation(id) || store.getEntity(id)) return false
  return pendingAddSuggestion(store, id) !== undefined || pendingEntityAdd(store, id) !== undefined
}

/** The mode a write touching `ids` must use: suggesting if the document
 *  is, or if any of them is still only suggested (see the note above). */
export function writeModeFor(store: StoreReader, mode: WriteMode, ...ids: ID[]): WriteMode {
  return mode.suggest || !ids.some(id => isPendingAdd(store, id)) ? mode : { suggest: true }
}

/** Patch an annotation — or suggest the patch. */
export function writeAnnotationUpdate(store: AnnotationStore, mode: WriteMode, id: ID, patch: AnnotationPatch): void {
  if (writeModeFor(store, mode, id).suggest) suggestAnnotationPatch(store, id, patch)
  else store.updateAnnotation(id, patch)
}

/** Remove an annotation. In suggest mode a still-pending one is withdrawn
 *  (its add is rejected) and a live one gets a delete suggestion, once. */
export function writeAnnotationRemove(store: AnnotationStore, mode: WriteMode, id: ID): void {
  if (!writeModeFor(store, mode, id).suggest) { store.removeAnnotation(id); return }
  const pending = pendingAddSuggestion(store, id)
  if (pending) { store.rejectSuggestion(pending.id); return }
  if (!store.getAnnotation(id)) return
  if (store.allSuggestions().some(s => s.change.type === 'annotation:delete' && s.change.annotationId === id)) return
  store.addSuggestion({ type: 'annotation:delete', annotationId: id }, LOCAL_SUGGESTION_AUTHOR)
}

// ── Entities ─────────────────────────────────────────────────────────────────
// Same rules as annotations: an edit to a still-pending entity folds into
// its pending add; edits to a live one merge into one entity:update.

export type EntityPatch = Partial<Omit<EntityJSON, 'id'>>

/** The pending entity:add carrying this id. */
export function pendingEntityAdd(store: StoreReader, id: ID) {
  for (const s of store.allSuggestions()) {
    if (s.change.type === 'entity:add' && s.change.entity.id === id) return s
  }
  return undefined
}

/** Entities as a reviewer would see them AFTER pending suggestions land:
 *  pending adds included, pending updates applied, pending deletes gone.
 *  Read-side only. */
export function entitiesWithPending(store: StoreReader): EntityJSON[] {
  const byId = new Map(store.allEntities().map(entity => [entity.id, entity]))
  for (const s of store.allSuggestions()) {
    if (s.change.type === 'entity:add' && !byId.has(s.change.entity.id)) byId.set(s.change.entity.id, s.change.entity)
  }
  for (const s of store.allSuggestions()) {
    if (s.change.type === 'entity:update') {
      const entity = byId.get(s.change.entityId)
      if (entity) byId.set(entity.id, { ...entity, ...s.change.patch })
    } else if (s.change.type === 'entity:delete') {
      byId.delete(s.change.entityId)
    }
  }
  return [...byId.values()]
}

/** Add an entity — or, in suggest mode, suggest adding it. The entity is
 *  returned either way, so follow-up writes can address it while pending. */
export function writeEntityAdd(
  store: AnnotationStore, mode: WriteMode, type: string, name: string,
  opts: Partial<Omit<EntityJSON, 'id' | 'type' | 'name'>> = {}, id: ID = newId(),
): EntityJSON {
  if (!mode.suggest) return store.addEntity(type, name, opts, id)
  const entity: EntityJSON = { id, type, name, props: {}, ...opts }
  store.addSuggestion({ type: 'entity:add', entity }, LOCAL_SUGGESTION_AUTHOR)
  return entity
}

/** Patch an entity (whole fields, like updateEntity) — or suggest the patch. */
export function writeEntityUpdate(store: AnnotationStore, mode: WriteMode, id: ID, patch: EntityPatch): void {
  if (!mode.suggest) { store.updateEntity(id, patch); return }
  const pending = pendingEntityAdd(store, id)
  if (pending && pending.change.type === 'entity:add') {
    store.updateSuggestionChange(pending.id, { type: 'entity:add', entity: { ...pending.change.entity, ...patch } })
    return
  }
  if (!store.getEntity(id)) return
  const existing = store.allSuggestions().find(s => s.change.type === 'entity:update' && s.change.entityId === id)
  if (existing && existing.change.type === 'entity:update') {
    store.updateSuggestionChange(existing.id, { type: 'entity:update', entityId: id, patch: { ...existing.change.patch, ...patch } })
    return
  }
  store.addSuggestion({ type: 'entity:update', entityId: id, patch }, LOCAL_SUGGESTION_AUTHOR)
}

/** Remove an entity. In suggest mode a still-pending one is withdrawn and a
 *  live one gets a delete suggestion, once. */
export function writeEntityRemove(store: AnnotationStore, mode: WriteMode, id: ID): void {
  if (!mode.suggest) { store.removeEntity(id); return }
  const pending = pendingEntityAdd(store, id)
  if (pending) { store.rejectSuggestion(pending.id); return }
  if (!store.getEntity(id)) return
  if (store.allSuggestions().some(s => s.change.type === 'entity:delete' && s.change.entityId === id)) return
  store.addSuggestion({ type: 'entity:delete', entityId: id }, LOCAL_SUGGESTION_AUTHOR)
}

// ── Relations ────────────────────────────────────────────────────────────────

/** Relations as a reviewer would see them AFTER pending suggestions land —
 *  pending deletes hidden, pending adds visible. Read-side only. */
export function relationsWithPending(store: StoreReader): RelationJSON[] {
  const adds: RelationJSON[] = []
  const deleted = new Set<ID>()
  for (const suggestion of store.allSuggestions()) {
    if (suggestion.change.type === 'relation:add') adds.push(suggestion.change.relation)
    else if (suggestion.change.type === 'relation:delete') deleted.add(suggestion.change.relationId)
  }
  return [...store.allRelations().filter(relation => !deleted.has(relation.id)), ...adds]
}

/** One relation edge as a suggestion — deduplicated against live edges and
 *  pending adds alike; re-adding an edge whose deletion is pending just
 *  withdraws the deletion. */
export function suggestRelationAdd(store: AnnotationStore, type: string, source: ID, target: ID): void {
  const same = (relation: RelationJSON) => relation.type === type && relation.source === source && relation.target === target
  if (relationsWithPending(store).some(same)) return
  // The same live edge is only pending deletion: withdraw that instead.
  const live = store.allRelations().find(same)
  const pendingDelete = live && store.allSuggestions().find(s => s.change.type === 'relation:delete' && s.change.relationId === live.id)
  if (pendingDelete) { store.rejectSuggestion(pendingDelete.id); return }
  store.addSuggestion({ type: 'relation:add', relation: { id: newId(), type, source, target } }, LOCAL_SUGGESTION_AUTHOR)
}

/** Add a relation — or suggest it. Either endpoint may itself be pending.
 *  An edge that is already there is not added again. */
export function writeRelationAdd(store: AnnotationStore, mode: WriteMode, type: string, source: ID, target: ID): void {
  if (writeModeFor(store, mode, source, target).suggest) { suggestRelationAdd(store, type, source, target); return }
  if (store.allRelations().some(r => r.type === type && r.source === source && r.target === target)) return
  store.addRelation(type, source, target)
}

/** Remove a relation. In suggest mode a still-pending one is withdrawn and
 *  a live one gets a delete suggestion, once. */
export function writeRelationRemove(store: AnnotationStore, mode: WriteMode, relationId: ID): void {
  const pending = store.allSuggestions().find(s => s.change.type === 'relation:add' && s.change.relation.id === relationId)
  // A suggested edge is withdrawn, in either mode.
  if (pending) { store.rejectSuggestion(pending.id); return }
  if (!mode.suggest) { store.removeRelation(relationId); return }
  if (!store.allRelations().some(relation => relation.id === relationId)) return
  if (store.allSuggestions().some(s => s.change.type === 'relation:delete' && s.change.relationId === relationId)) return
  store.addSuggestion({ type: 'relation:delete', relationId }, LOCAL_SUGGESTION_AUTHOR)
}

/** Transcript marks that would be left with NO user once `ids` are removed
 *  — the marks the caller must take out of the transcript. Marks are shared
 *  (an act said "right here" shares its proposition's mark), so a mark is
 *  freed only when every annotation on it is going. */
export function marksFreedByRemoving(store: StoreReader, ids: readonly ID[]): ID[] {
  const going = new Set(ids)
  const freed = new Set<ID>()
  for (const id of ids) {
    const mark = markAnchorOf(store.getAnnotation(id)?.anchors ?? [])
    if (mark && store.byMarkId(mark.markId).every(user => going.has(user.id))) freed.add(mark.markId)
  }
  return [...freed]
}
