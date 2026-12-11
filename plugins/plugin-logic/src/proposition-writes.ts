// The write path for propositions (notebook cells) and their relations —
// pure functions over what a plugin is given, like grounding-writes.ts, so
// live mode and change tracking (suggest mode) are unit-testable without
// the app.
//
// A proposition's source is an optional name plus exactly one expression.
// Committing it stores the compiled term and reconciles its `uses:<slot>`
// relations with the entities the expression references.

import type { ID } from '@mumo/core'
import { pendingAddSuggestion, relationsWithPending } from '@mumo/core'
import { buildEvalEnv, parseCell } from '@mumo/symbolic-parser'
import { FEATURE_TERM } from '@mumo/core'
import { FEATURE_NAME, FEATURE_SOURCE } from './vocabulary.js'
import type { LogicDocument } from './grounding-writes.js'
import { envWithReferenceAliases, syncEntityReferences } from './references.js'

const CLEARED = { [FEATURE_TERM]: undefined, [FEATURE_NAME]: undefined, [FEATURE_SOURCE]: '' }

/** Commit a proposition's source text. Returns the first parse error (the
 *  text is then NOT stored, so half-typed input stays in the editor), else
 *  null. Blank input persists as a term-less proposition — the analyst may
 *  anchor and attribute first and write the logic last; a proposition is
 *  only ever deleted explicitly.
 *
 *  The source is preserved exactly (comments, formatting); the compiled term
 *  is the authoritative meaning. Unchanged text is not a change at all
 *  (editors commit on every blur), compared against what a reviewer
 *  currently sees: the live proposition with its pending changes applied. */
export function commitProposition(doc: LogicDocument, id: ID, source: string): string | null {
  const { store, write } = doc
  const blank = source.trim() === ''
  const pendingAdd = pendingAddSuggestion(store, id)
  const pendingUpdate = store.allSuggestions().find(suggestion =>
    suggestion.change.type === 'annotation:update' && suggestion.change.annotationId === id)
  const live = store.getAnnotation(id)
  // Nothing to commit to: propositions are created with their row.
  if (!live && !pendingAdd) return null
  const effective: Record<string, unknown> = {
    ...(live?.features ?? {}),
    ...(pendingAdd && (pendingAdd.change.type === 'annotation:add' || pendingAdd.change.type === 'textlet:add') ? pendingAdd.change.annotation.features : {}),
    ...(pendingUpdate?.change.type === 'annotation:update' ? pendingUpdate.change.patch.features ?? {} : {}),
  }
  const effectiveSource = typeof effective[FEATURE_SOURCE] === 'string' ? effective[FEATURE_SOURCE] : null
  if (effectiveSource === source && (blank || effective[FEATURE_TERM] !== undefined)) return null
  if (effectiveSource === null && blank) return null

  let features: Record<string, unknown> = CLEARED
  let references: Parameters<typeof syncEntityReferences>[2] = []
  if (!blank) {
    const parsed = parseCell(source, envWithReferenceAliases(buildEvalEnv(store), relationsWithPending(store), id))
    if (parsed.diagnostics.length > 0) return parsed.diagnostics[0]!.message
    if (!parsed.term) return 'symbolic: a cell needs one expression'
    features = { [FEATURE_TERM]: parsed.term, [FEATURE_NAME]: parsed.name ?? undefined, [FEATURE_SOURCE]: source }
    references = parsed.references
  }
  write.transact(() => {
    write.update(id, { features })
    syncEntityReferences(doc, id, references)
  })
  return null
}
