import type { ID } from '@mumo/core'

/** Symbolic expressions are plugin-owned JSON stored opaquely by core. */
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

export const INTERPRETATION_TYPE = 'interpretation'
export const REL_REALIZES = 'realizes'
export const REL_PERFORMED_BY = 'performed-by'
export const REL_EXPRESSED_BY = 'expressed-by'
export const REL_SUPPORTED_BY = 'supported-by'
export const REL_CHALLENGED_BY = 'challenged-by'
export const REL_AVAILABLE_TO = 'available-to'
export const REL_TRANSMITS_TO = 'transmits-to'
export const REL_USES_PREFIX = 'uses:'
export const SYMBOLIC_PROVENANCE_RELATIONS = [
  REL_PERFORMED_BY,
  REL_EXPRESSED_BY,
  REL_SUPPORTED_BY,
  REL_CHALLENGED_BY,
  REL_AVAILABLE_TO,
] as const
export const FEATURE_TERM = 'term'
export const FEATURE_SOURCE = 'source'
export const FEATURE_NAME = 'name'
export const FEATURE_EPISTEMIC_STATUS = 'epistemicStatus'
export const FEATURE_COMPUTATION_TIME = 'computationTime'
export const PROP_TERM = 'term'

export type SymbolicProvenanceRelation = typeof SYMBOLIC_PROVENANCE_RELATIONS[number]
export type EpistemicStatus = 'unspecified' | 'observed' | 'inferred' | 'hypothesis'
export interface ComputationTime { start: number; end: number }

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

export function isEpistemicStatus(x: unknown): x is EpistemicStatus {
  return x === 'unspecified' || x === 'observed' || x === 'inferred' || x === 'hypothesis'
}

export function isComputationTime(x: unknown): x is ComputationTime {
  if (typeof x !== 'object' || x === null) return false
  const value = x as Record<string, unknown>
  return typeof value['start'] === 'number' && Number.isFinite(value['start']) &&
    typeof value['end'] === 'number' && Number.isFinite(value['end']) && value['start'] <= value['end']
}

export function isSymbolicProvenanceRelation(x: unknown): x is SymbolicProvenanceRelation {
  return typeof x === 'string' && (SYMBOLIC_PROVENANCE_RELATIONS as readonly string[]).includes(x)
}
