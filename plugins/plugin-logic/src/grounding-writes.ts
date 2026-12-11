// The write path for grounding acts — pure functions over what a plugin is
// given (the read-only store and the write API), so live mode, change
// tracking (suggest mode) and undo are all unit-testable without the app.
// The plugin only adds what needs the editor: creating transcript marks
// before a write and removing freed ones after.
//
// The write API decides whether a write is an edit or a suggestion. The
// shape it gives suggestions: an edit to a still-PENDING annotation folds
// into its annotation:add (one reviewable unit); an edit to a LIVE
// annotation becomes — or merges into — one annotation:update for it.

import type { Annotation, ID, StoreReader } from '@mumo/core'
import { pendingAddSuggestion } from '@mumo/core'
import { FEATURE_ACT, FEATURE_EVIDENCE, FEATURE_PARTICIPANT, FEATURE_REPLACES, FEATURE_SAID, FEATURE_STANCE, FEATURE_TARGET, GROUNDING_ACT_TYPE, groundingActFields, groundingActsAbout } from './vocabulary.js'
import type { GroundingActKind } from './vocabulary.js'
import type { WriteApi } from '@mumo/plugin-api'

/** What a Logic writer works on: the document to read and the way to change it. */
export interface LogicDocument {
  store: StoreReader
  write: WriteApi
}

/** The annotation `id` as a reviewer would see it: live, or still only suggested. */
function liveOrSuggested(store: StoreReader, id: ID): Pick<Annotation, 'type' | 'anchors' | 'features'> | undefined {
  const live = store.getAnnotation(id)
  if (live) return live
  const pending = pendingAddSuggestion(store, id)
  return pending && (pending.change.type === 'annotation:add' || pending.change.type === 'textlet:add') ? pending.change.annotation : undefined
}

export interface GroundingActSpec {
  participantId: ID | null
  /** Default: introduce when nothing about the proposition introduces it
   *  yet, else acknowledge. */
  act?: GroundingActKind
  /** Where it was SAID: the textlet over the words
   *  (`transcript.linkTextlet` gives it), or a record of an utterance or a
   *  word. */
  saidId?: ID
  /** A time of its own, when it has one. */
  anchors?: Annotation['anchors']
  /** Action annotations it consisted of — what was DONE. */
  evidenceIds?: ID[]
  /** Replacement repair: a proposition this act abandons. */
  replaces?: ID
}

/** What a new act about `cellId` is unless said otherwise: its
 *  introduction if nothing introduces it yet — counting acts that are
 *  still only suggested — else an acknowledgement. */
export function defaultActKind(store: StoreReader, cellId: ID): GroundingActKind {
  const suggested = store.allSuggestions().flatMap(({ change }) =>
    change.type === 'annotation:add' && change.annotation.type === GROUNDING_ACT_TYPE ? [change.annotation] : [])
  const introduced = [...groundingActsAbout(store, new Set([cellId])), ...suggested].some(act => {
    const fields = groundingActFields(act.features)
    if (fields.target !== cellId) return false
    return fields.act === 'introduce' || (fields.act === null && fields.stance === 'holds')
  })
  return introduced ? 'acknowledge' : 'introduce'
}

/** Create ONE grounding act about `cellId`. Always a new act — there is no
 *  keyed upsert — and always a single annotation, so it is one suggestion
 *  in suggest mode and one undo step live. Returns the act's id. */
export function addGroundingAct({ store, write }: LogicDocument, cellId: ID, spec: GroundingActSpec): ID {
  const evidence = [...new Set(spec.evidenceIds ?? [])]
  const features: Record<string, unknown> = {
    [FEATURE_TARGET]: cellId,
    ...(spec.participantId ? { [FEATURE_PARTICIPANT]: spec.participantId } : {}),
    [FEATURE_ACT]: spec.act ?? defaultActKind(store, cellId),
    ...(evidence.length > 0 ? { [FEATURE_EVIDENCE]: evidence } : {}),
    ...(spec.saidId ? { [FEATURE_SAID]: spec.saidId } : {}),
    ...(spec.replaces && spec.replaces !== cellId && spec.act !== 'trouble' && spec.act !== 'reject' ? { [FEATURE_REPLACES]: spec.replaces } : {}),
  }
  return write.add(GROUNDING_ACT_TYPE, spec.anchors ?? [], features)
}

/** Change an act's participant, kind, or the proposition it replaces
 *  (`replaces: null` clears the link; a self-reference is ignored). Any kind
 *  that does not hold it (trouble, reject) clears the link. Writing a kind also clears an older
 *  document's `stance` field. */
export function updateGroundingAct(
  { store, write }: LogicDocument, actId: ID,
  patch: { participantId?: ID; act?: GroundingActKind; replaces?: ID | null },
): void {
  const current = liveOrSuggested(store, actId)
  if (!current || current.type !== GROUNDING_ACT_TYPE) return
  const target = groundingActFields(current.features).target
  const features: Record<string, unknown> = {
    ...(patch.participantId !== undefined ? { [FEATURE_PARTICIPANT]: patch.participantId } : {}),
    ...(patch.act !== undefined ? { [FEATURE_ACT]: patch.act, [FEATURE_STANCE]: undefined } : {}),
    ...((patch.act === 'trouble' || patch.act === 'reject') ? { [FEATURE_REPLACES]: undefined }
      : patch.replaces !== undefined && patch.replaces !== target ? { [FEATURE_REPLACES]: patch.replaces ?? undefined } : {}),
  }
  if (Object.keys(features).length === 0) return
  write.update(actId, { features })
}

/** Say WHEN an existing act happened: where it was said (`saidId`: a
 *  textlet) or what was done (`evidenceIds`) — or neither, which makes it untimed. Replaces
 *  whatever moment it had. `participantId` is who that moment says did it
 *  (the speaker / the actions' actor) and becomes the act's participant;
 *  when the moment cannot say (null), the current one stays for the analyst
 *  to choose. What it was said at before is let go by whoever watches the
 *  document's links (a textlet made only for it goes with it). */
export function placeGroundingAct(
  { store, write }: LogicDocument, actId: ID,
  where: { saidId?: ID | null; anchors?: Annotation['anchors']; evidenceIds?: ID[]; participantId?: ID | null },
): void {
  const current = liveOrSuggested(store, actId)
  if (!current || current.type !== GROUNDING_ACT_TYPE) return
  const evidence = [...new Set(where.evidenceIds ?? [])]
  const features: Record<string, unknown> = {
    [FEATURE_EVIDENCE]: evidence.length > 0 ? evidence : undefined,
    [FEATURE_SAID]: where.saidId ?? undefined,
    ...(where.participantId ? { [FEATURE_PARTICIPANT]: where.participantId } : {}),
  }
  write.update(actId, { features, anchors: where.anchors ?? [] })
}
