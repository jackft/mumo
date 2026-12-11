// The Logic plugin's vocabulary: the annotation types, features and
// relations it stores in a document. Propositions, grounding acts, the
// analyst's provenance relations and the grounding policy are ordinary
// annotations / relations / plugin data; this module names them. Derived
// state (ratification, common ground) is never stored; only what is named
// here is.

import type { Annotation, AnnotationJSON, ID, StoreReader } from '@mumo/core'

export const INTERPRETATION_TYPE = 'interpretation'
export const REL_REALIZES = 'realizes'
/** Who performed an ACTION annotation (overrides its tier's participant). */
export const REL_PERFORMED_BY = 'performed-by'
export const REL_SUPPORTED_BY = 'supported-by'
export const REL_CHALLENGED_BY = 'challenged-by'

/** Grounding act — the ONE stored shape for common-ground evidence: an
 * ordinary event annotation recording that a participant, at a moment, did
 * one of Traum's grounding acts (Traum 1994, as renamed for analysts) about
 * a proposition (an interpretation cell):
 *
 *   introduce    puts the proposition forward (Traum: initiate)
 *   acknowledge  shows it was understood / taken up
 *   trouble      signals trouble with it (Traum: request repair) — it is
 *                not grounded for them until they acknowledge it later
 *   reject       understood it and does not accept it (disagreement — the
 *                layer above grounding in Traum's model)
 *
 * An introduction or acknowledgement may also REPLACE another proposition
 * (Traum's repair by the other party: a new unit superseding the old one,
 * which is then dropped for that participant) — `replaces` names it.
 *
 * An act is ONE self-contained annotation — everything about it lives in
 * its own features and anchors, never in side relations — so it is atomic
 * under collaboration, change tracking (one suggestion), and undo:
 *
 *   features.target       the proposition it is about (annotation id)
 *   features.participant  who (participant id)
 *   features.act          the act kind above (absent: an older document —
 *                         read from features.stance, see below)
 *   features.evidence     action annotation ids: what was DONE (optional)
 *   features.said         where it was SAID: the id of the textlet over the
 *                         words (see textlet.ts), or of a record of the
 *                         utterance or the word when it is said of one of
 *                         those as a whole
 *   features.replaces     on introduce/acknowledge: the proposition it supersedes
 *   anchors               a time of its own, if it has one (older documents:
 *                         also where it was said, as a mark / utterance)
 *
 * Ids in features may dangle after a deletion; readers ignore the dangling
 * ones. Everything else — said vs. done, who derived the proposition,
 * per-participant knowledge, common ground, latency — is DERIVED, never
 * stored. */
export const GROUNDING_ACT_TYPE = 'grounding-act'
export const FEATURE_TARGET = 'target'
export const FEATURE_PARTICIPANT = 'participant'
export const FEATURE_ACT = 'act'
/** Older documents' holds/disputes field; read (as acknowledge/reject), never written. */
export const FEATURE_STANCE = 'stance'
export const FEATURE_EVIDENCE = 'evidence'
export const FEATURE_SAID = 'said'
export const FEATURE_REPLACES = 'replaces'
export const GROUNDING_ACT_KINDS = ['introduce', 'acknowledge', 'trouble', 'reject'] as const
export type GroundingActKind = typeof GROUNDING_ACT_KINDS[number]
export function isGroundingActKind(x: unknown): x is GroundingActKind {
  return typeof x === 'string' && (GROUNDING_ACT_KINDS as readonly string[]).includes(x)
}
/** What an act says about its participant's position: holds it (introduce,
 * acknowledge), disputes it (reject), or is in trouble with it. */
export type GroundingStance = 'holds' | 'disputes' | 'trouble'
export function stanceOfAct(kind: GroundingActKind | null): GroundingStance {
  return kind === 'reject' ? 'disputes' : kind === 'trouble' ? 'trouble' : 'holds'
}

/** A grounding act's stored fields, decoded defensively (documents are
 * user data: wrong types read as absent). The ONE decoder every reader
 * shares. `act` null = a positive act whose kind (introduce vs.
 * acknowledge) is left to its order — older documents. */
export interface GroundingActFields {
  target: ID | null
  participant: ID | null
  act: GroundingActKind | null
  stance: GroundingStance
  evidence: ID[]
  /** What it was said at: a textlet, or a record of an utterance or a word. */
  said: ID | null
  replaces: ID | null
}
export function groundingActFields(features: Record<string, unknown>): GroundingActFields {
  const id = (value: unknown): ID | null => typeof value === 'string' && value !== '' ? value : null
  const rawEvidence = features[FEATURE_EVIDENCE]
  const target = id(features[FEATURE_TARGET])
  const replaces = id(features[FEATURE_REPLACES])
  const stored = features[FEATURE_ACT]
  const act: GroundingActKind | null = isGroundingActKind(stored) ? stored
    : features[FEATURE_STANCE] === 'disputes' ? 'reject' : null
  return {
    target,
    participant: id(features[FEATURE_PARTICIPANT]),
    act,
    stance: stanceOfAct(act),
    said: id(features[FEATURE_SAID]),
    evidence: Array.isArray(rawEvidence) ? [...new Set(rawEvidence.filter((x): x is ID => typeof x === 'string' && x !== ''))] : [],
    // Only a positive act supersedes anything, and never the very
    // proposition it is about.
    replaces: replaces !== null && replaces !== target && stanceOfAct(act) === 'holds' ? replaces : null,
  }
}

/** The ANALYST's evidence for/against a proposition (artifact excerpts,
 * transcript quotes, observed actions). Not participant stances — those are
 * grounding acts. */
export const SYMBOLIC_PROVENANCE_RELATIONS = [
  REL_SUPPORTED_BY,
  REL_CHALLENGED_BY,
] as const
export const FEATURE_SOURCE = 'source'
export const FEATURE_NAME = 'name'
/** Plain-language name for a proposition (optional; the notebook `name` is
 * an identifier, this is prose). */
export const FEATURE_LABEL = 'label'
export const FEATURE_EPISTEMIC_STATUS = 'epistemicStatus'
export type SymbolicProvenanceRelation = typeof SYMBOLIC_PROVENANCE_RELATIONS[number]
export type EpistemicStatus = 'unspecified' | 'observed' | 'inferred'

export function isEpistemicStatus(x: unknown): x is EpistemicStatus {
  return x === 'unspecified' || x === 'observed' || x === 'inferred'
}

export function isSymbolicProvenanceRelation(x: unknown): x is SymbolicProvenanceRelation {
  return typeof x === 'string' && (SYMBOLIC_PROVENANCE_RELATIONS as readonly string[]).includes(x)
}

/** Document-stored common-ground MEASURE parameters (v1: quorum only).
 * Stored under GROUNDING_POLICY_KEY in pluginData (round-trips via the
 * .mumo store-extra sidecar) because it changes derived readings — it
 * belongs with the data, citable in a methods section. The evidence
 * TAXONOMY is not configurable; only the aggregation lens is. */
export interface GroundingPolicy {
  /** Participants with standing positive evidence required for an
   *  interpretation to count as common ground. 'all' = every document
   *  participant (never fewer than 2 — solo common ground is meaningless). */
  quorum: number | 'all'
}

export const GROUNDING_POLICY_KEY = 'mumo:groundingPolicy'
export const DEFAULT_GROUNDING_POLICY: GroundingPolicy = { quorum: 2 }

export function isGroundingPolicy(x: unknown): x is GroundingPolicy {
  if (typeof x !== 'object' || x === null) return false
  const quorum = (x as Record<string, unknown>)['quorum']
  return quorum === 'all' || (typeof quorum === 'number' && Number.isInteger(quorum) && quorum >= 2)
}

/** A grounding act belongs to the proposition it is about: it goes when the
 *  proposition goes (the plugin registers this with `write.registerOwner`). */
export const groundingActOwner = (annotation: AnnotationJSON): ID | null =>
  (annotation.type === GROUNDING_ACT_TYPE ? groundingActFields(annotation.features).target : null)

/** A grounding act refers to what it was said at, without owning it (the
 *  plugin registers this with `write.registerReference`). */
export const groundingActReferences = (annotation: AnnotationJSON): ID[] => {
  if (annotation.type !== GROUNDING_ACT_TYPE) return []
  const { said } = groundingActFields(annotation.features)
  return said === null ? [] : [said]
}

/** Live grounding acts whose target is one of `targetIds`. */
export function groundingActsAbout(store: Pick<StoreReader, 'allAnnotations'>, targetIds: ReadonlySet<ID>): Annotation[] {
  return store.allAnnotations().filter(ann => {
    if (ann.type !== GROUNDING_ACT_TYPE || targetIds.has(ann.id)) return false
    const { target } = groundingActFields(ann.features)
    return target !== null && targetIds.has(target)
  })
}
