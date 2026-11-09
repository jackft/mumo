// Reserved conventions for the symbolic-state layer (entities, events, state
// machines). Core stores these as ordinary annotations/relations and assigns
// them NO semantics — the meaning lives in plugins (see docs/design/symbolic-state.md).
// These constants exist so core, plugins, and serialization agree on the strings.

import type { ID } from './types.js'

/** Annotation type for a span/time/track reference to an entity. */
export const MENTION_TYPE = 'mention'

/** Annotation type for a manual state override that pins a machine variable. */
export const STATE_ASSERTION_TYPE = 'state-assertion'

/** Relation type linking a mention annotation to its entity. */
export const REL_MENTIONS = 'mentions'

/** Relation type linking an interpretation to the rule/transform it realizes. */
export const REL_REALIZES = 'realizes'

// ── Events ──────────────────────────────────────────────────────────────────
// There is no "event" annotation type. An event IS a tier annotation — the
// same kind of thing a transcript annotation is — created with the ordinary
// timeline tools. Its predicate is its value (or a fixed name from a tier
// binding); its arguments, when they refer to something in the document's
// symbol table, are entity references via typed relations — the same
// mechanism as a mention, just parameterized by argument name:
//   arg:obs(pressAnnId, brokenSevenEntityId)   — "obs" argument = that entity
// This is a binary predication like any relation; only the type string names
// the argument slot.

const ARG_REL_PREFIX = 'arg:'

/** The relation type for an event's named argument, e.g. argRelationType('obs') → "arg:obs". */
export const argRelationType = (argName: string): string => `${ARG_REL_PREFIX}${argName}`

/** The argument name for a relation type, or null if it isn't an arg relation. */
export const argNameOf = (relationType: string): string | null =>
  relationType.startsWith(ARG_REL_PREFIX) ? relationType.slice(ARG_REL_PREFIX.length) : null

// ── Terms ───────────────────────────────────────────────────────────────────
// Reserved feature/props keys that carry a TermJSON. Core stores these trees
// verbatim; parsing DSL text into them and evaluating them is plugin work.

import type { TermJSON } from './types.js'

/** AnnotationFeatures key: the term an interpretation ascribes (e.g. a transformation). */
export const FEATURE_TERM = 'term'
/** AnnotationFeatures key: a mention's sense — a description whose denotation
 *  at the anchor time should equal the linked entity. */
export const FEATURE_SENSE = 'sense'
/** EntityJSON.props key: the content of a proposition/rule entity. */
export const PROP_TERM = 'term'

// Term constructors — ergonomic builders for the TermJSON tagged union.
export const T = {
  sym:  (name: string): TermJSON => ({ kind: 'sym', name }),
  ref:  (entityId: ID): TermJSON => ({ kind: 'ref', entityId }),
  lit:  (value: string | number | boolean): TermJSON => ({ kind: 'lit', value }),
  vari: (name: string): TermJSON => ({ kind: 'var', name }),
  app:  (fn: TermJSON, ...args: TermJSON[]): TermJSON => ({ kind: 'app', fn, args }),
  lam:  (params: string[], body: TermJSON): TermJSON => ({ kind: 'lam', params, body }),
  list: (...items: TermJSON[]): TermJSON => ({ kind: 'list', items }),
}

/** Structural validity check for unknown JSON claiming to be a term. */
export function isTerm(x: unknown): x is TermJSON {
  if (typeof x !== 'object' || x === null) return false
  const t = x as Record<string, unknown>
  switch (t['kind']) {
    case 'sym':  return typeof t['name'] === 'string'
    case 'ref':  return typeof t['entityId'] === 'string'
    case 'lit':  return ['string', 'number', 'boolean'].includes(typeof t['value'])
    case 'var':  return typeof t['name'] === 'string'
    case 'app':  return isTerm(t['fn']) && Array.isArray(t['args']) && (t['args'] as unknown[]).every(isTerm)
    case 'lam':  return Array.isArray(t['params']) && (t['params'] as unknown[]).every(p => typeof p === 'string') && isTerm(t['body'])
    case 'list': return Array.isArray(t['items']) && (t['items'] as unknown[]).every(isTerm)
    default: return false
  }
}

/** Entity ids referenced anywhere in a term (for integrity checks / flow views). */
export function termEntityRefs(term: TermJSON, out: Set<ID> = new Set()): Set<ID> {
  switch (term.kind) {
    case 'ref': out.add(term.entityId); break
    case 'app': termEntityRefs(term.fn, out); for (const a of term.args) termEntityRefs(a, out); break
    case 'lam': termEntityRefs(term.body, out); break
    case 'list': for (const i of term.items) termEntityRefs(i, out); break
    default: break
  }
  return out
}

export type { ID, TermJSON }
