import type { ID, NamedRequiredSlot } from './types.js'

// Terms and events — the general symbolic vocabulary. A term is a symbolic
// expression stored as JSON in an annotation feature or an entity property;
// the evaluator is @mumo/symbolic-parser. An event is an annotation with
// named arguments. What a plugin builds from these (the Logic plugin's
// propositions and grounding acts, the state machines' events) is named in
// that plugin, not here.

/** Symbolic expressions are plain JSON terms stored as annotation features. */
export type TermJSON =
  | { kind: 'sym'; name: string }
  | { kind: 'ref'; slot: string }
  /** @deprecated Read-only compatibility for documents written before
   * entity references moved into `uses:<slot>` relations. */
  | { kind: 'ref'; entityId: ID }
  | { kind: 'lit'; value: string | number | boolean }
  | { kind: 'var'; name: string }
  | { kind: 'app'; fn: TermJSON; args: TermJSON[] }
  | { kind: 'lam'; params: string[]; body: TermJSON }
  | { kind: 'list'; items: TermJSON[] }

export const REL_USES_PREFIX = 'uses:'

/** `arg:` relations attach named arguments to an event annotation — one wire
 * convention used by the state-machines plugin (event args like
 * `arg:button`). */
export const ARG_RELATION_PREFIX = 'arg:'
export const argRelationType = (name: string): string => `${ARG_RELATION_PREFIX}${name}`
export const argRelationName = (relationType: string): string | null =>
  relationType.startsWith(ARG_RELATION_PREFIX)
    ? relationType.slice(ARG_RELATION_PREFIX.length)
    : null

/** An EVENT is a time-anchored annotation read as "this happened": its
 * predicate is its type (or a `predicate` feature), its literal values are
 * its other features, and its entity arguments are `arg:<name>` relations.
 * These features are bookkeeping, never event values. */
export const RESERVED_EVENT_FEATURE_KEYS: ReadonlySet<string> = new Set([
  'tierId', 'parentAnnId', 'tokenNodeId', 'utteranceId', 'blockNodeId',
  'eafAnnotationId', 'cveRef', 'previousAnnId', 'predicate', 'participant',
])

/** One named entity argument an event of some predicate is expected to
 * carry (`arg:<name>`), optionally restricted to an entity type. */
export interface EventArgumentSlot extends NamedRequiredSlot {
  entityType?: string
}

/** What an event of one predicate is expected to carry — offered by
 * whatever knows (a state machine IS an event vocabulary), used by the
 * event dialog. */
export interface EventSchema {
  /** The predicate's name. */
  name: string
  /** Entity arguments. */
  slots: EventArgumentSlot[]
  /** Literal values, with the type each is read as. */
  values: Array<{ name: string; type: 'string' | 'number' | 'boolean' }>
}

export const FEATURE_TERM = 'term'
export const PROP_TERM = 'term'

export const T = {
  sym: (name: string): TermJSON => ({ kind: 'sym', name }),
  ref: (slot: string): TermJSON => ({ kind: 'ref', slot }),
  /** @deprecated Only for importing old embedded-id terms. */
  legacyRef: (entityId: ID): TermJSON => ({ kind: 'ref', entityId }),
  lit: (value: string | number | boolean): TermJSON => ({ kind: 'lit', value }),
  vari: (name: string): TermJSON => ({ kind: 'var', name }),
  app: (fn: TermJSON, ...args: TermJSON[]): TermJSON => ({ kind: 'app', fn, args }),
  lam: (params: string[], body: TermJSON): TermJSON => ({ kind: 'lam', params, body }),
  list: (...items: TermJSON[]): TermJSON => ({ kind: 'list', items }),
}

export function isTerm(x: unknown): x is TermJSON {
  if (typeof x !== 'object' || x === null) return false
  const t = x as Record<string, unknown>
  switch (t['kind']) {
    case 'sym': return typeof t['name'] === 'string'
    case 'ref': return typeof t['slot'] === 'string' || typeof t['entityId'] === 'string'
    case 'lit': return ['string', 'number', 'boolean'].includes(typeof t['value'])
    case 'var': return typeof t['name'] === 'string'
    case 'app': return isTerm(t['fn']) && Array.isArray(t['args']) && t['args'].every(isTerm)
    case 'lam': return Array.isArray(t['params']) && t['params'].every(p => typeof p === 'string') && isTerm(t['body'])
    case 'list': return Array.isArray(t['items']) && t['items'].every(isTerm)
    default: return false
  }
}

/** The relation is the durable pointer; the term only names its local slot. */
export function usesRelationType(slot: string): string { return `${REL_USES_PREFIX}${slot}` }

export function usesRelationSlot(type: string): string | null {
  return type.startsWith(REL_USES_PREFIX) ? type.slice(REL_USES_PREFIX.length) : null
}

export function termReferenceSlots(term: TermJSON, out: Set<string> = new Set()): Set<string> {
  switch (term.kind) {
    case 'ref': if ('slot' in term) out.add(term.slot); break
    case 'app': termReferenceSlots(term.fn, out); for (const arg of term.args) termReferenceSlots(arg, out); break
    case 'lam': termReferenceSlots(term.body, out); break
    case 'list': for (const item of term.items) termReferenceSlots(item, out); break
    default: break
  }
  return out
}

export function hasLegacyEntityReferences(term: TermJSON): boolean {
  switch (term.kind) {
    case 'ref': return 'entityId' in term
    case 'app': return hasLegacyEntityReferences(term.fn) || term.args.some(hasLegacyEntityReferences)
    case 'lam': return hasLegacyEntityReferences(term.body)
    case 'list': return term.items.some(hasLegacyEntityReferences)
    default: return false
  }
}

export function termFreeNames(term: TermJSON, out: Set<string> = new Set()): Set<string> {
  switch (term.kind) {
    case 'sym': out.add(term.name); break
    case 'app': termFreeNames(term.fn, out); for (const arg of term.args) termFreeNames(arg, out); break
    case 'lam': termFreeNames(term.body, out); break
    case 'list': for (const item of term.items) termFreeNames(item, out); break
    default: break
  }
  return out
}
