export type ID = string

export interface NoteEntry {
  text: string
  createdAt: number
}

import type { TrackSetJSON, CoordinateFrameJSON } from './track-types.js'
export type { TrackSetJSON, CoordinateFrameJSON }

export interface UtteranceAttrs {
  id: ID
  participant: string
  startTimeSeconds: number | null
  endTimeSeconds: number | null
}

export interface TokenRecord {
  id: ID
  uttId: ID
  kind: 'word' | 'ws' | 'punct' | 'action' | 'gap'
  text: string
  startOffset: number
  endOffset: number
}

export interface AnnotationMarkAttrs {
  id: ID
}

export interface ParticipantJSON {
  id: ID
  label: string
  attrs?: Record<string, string>
  /** Default audio channel index for this speaker (e.g. intonation contour source). */
  channel?: number
}

export interface TierDefJSON {
  id: ID
  name: string
  parentTierId?: ID
  linguisticTypeId?: ID
  participant?: string
  annotator?: string
  defaultLocale?: string
  /** If true, utterance-level SA annotations on this tier are shown inline in the transcript editor. */
  inlineGloss?: boolean
  /** If set, tier lane renders as a track visualization backed by this track. */
  trackRef?: { trackSetId: ID; trackId: ID }
  /** If true, this tier mirrors PM utterance/block nodes for one participant. */
  isUttTier?: boolean
}

export interface LinguisticTypeJSON {
  id: ID
  name: string
  constraint?: 'time_subdivision' | 'included_in' | 'symbolic_association' | 'symbolic_subdivision'
  vocabularyId?: ID
}

export interface VocabEntryJSON {
  id: ID
  value: string
  description?: string
  langRef?: string
  /** Optional short glyph (1–2 chars) shown in the gutter next to pattern members
   *  whose slot carries a categorical metric set to this entry (e.g. fpp → "F"). */
  abbrev?: string
}

export interface VocabularyJSON {
  id: ID
  name: string
  entries: VocabEntryJSON[]
  extRefUrl?: string  // EAF EXTERNAL_REF value (URL to external .ecv file)
}

export interface SymbolDef {
  unicode: string
  shortcut?: string
  description?: string
}

export type MetricType = 'categorical' | 'text' | 'boolean' | 'participant'

export interface MetricSchemaJSON {
  id: ID
  name: string
  type: MetricType
  vocabularyId?: ID
  required?: boolean
}

export interface SlotTextStyle {
  textColor?: string
  backgroundColor?: string
  borderColor?: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strikethrough?: boolean
}

/** The two fields genuinely shared by every "named slot that may be
 *  required" concept in mumo — a Pattern's `SlotSchemaJSON` (filled by an
 *  annotation) and a machine predicate's `PredicateSlot` (filled by an
 *  entity, @mumo/plugin-machines). Deliberately minimal: `SlotSchemaJSON`'s
 *  other fields (`anchorKind`, `metrics`, pattern-editor rendering concerns)
 *  don't apply to a predicate slot, and `PredicateSlot`'s `entityType`
 *  doesn't apply to a pattern slot — extending further than this would
 *  force one concept to carry fields it has no use for. */
export interface NamedRequiredSlot {
  name: string
  required?: boolean
}

export interface SlotSchemaJSON extends NamedRequiredSlot {
  id: ID
  label?: string
  anchorKind: 'textlet' | 'utterance' | 'tier' | 'pattern' | 'any'
  tierId?: ID
  variadic?: boolean
  style?: SlotTextStyle
  metrics: MetricSchemaJSON[]
}

export interface PatternSchemaJSON {
  id: ID
  name: string
  description?: string
  color?: number
  slots: SlotSchemaJSON[]
  hotkey?: string
}

export interface MetricValueJSON {
  schemaId: ID
  value: string | boolean | number | null
}

export interface SlotInstanceJSON {
  id: ID
  schemaSlotId: ID
  annotationId: ID
  metrics: MetricValueJSON[]
}

export interface PatternJSON {
  id: ID
  schemaId: ID
  slots: SlotInstanceJSON[]
  notes?: Record<string, NoteEntry[]>
}

export type PatternGroupType = 'set' | 'tree'

export interface PatternGroupNodeJSON {
  patternId: ID
  children?: PatternGroupNodeJSON[]
}

export interface PatternGroupJSON {
  id: ID
  type: PatternGroupType
  label?: string
  patternIds?: ID[]
  root?: PatternGroupNodeJSON
}

export interface BookmarkJSON {
  id: ID
  label: string
  startSeconds: number
  endSeconds: number
  note?: string
  code?: string
  createdAt?: number
}

export interface DocumentJSON {
  version: 1
  doc: unknown // ProseMirror JSON
  annotations: AnnotationJSON[]
  /** Cross-annotation / entity relations (e.g. 'mentions'). */
  relations?: RelationJSON[]
  tiers: TierDefJSON[]
  vocabularies: VocabularyJSON[]
  linguisticTypes: LinguisticTypeJSON[]
  patternSchemas: PatternSchemaJSON[]
  patterns: PatternJSON[]
  bookmarks?: BookmarkJSON[]
  participants?: ParticipantJSON[]
  trackSets?: TrackSetJSON[]
  coordinateFrames?: CoordinateFrameJSON[]
  /** First-class referents (people, objects, propositions, rules, …). */
  entities?: EntityJSON[]
  /** Opaque, namespaced config blobs owned by plugins (pluginId → JSON).
   *  Core stores/syncs/serializes these without interpreting them. */
  pluginData?: Record<string, unknown>
}

// Free-form feature bag. Named keys are structural (store indexes them); arbitrary keys also allowed.
export interface AnnotationFeatures {
  /** Tier this annotation belongs to (drives ordered lists + tier index). */
  tierId?: ID
  /** Parent annotation for ELAN-style child tiers (drives children index). */
  parentAnnId?: ID
  /** Parent token for token-subtier annotations (drives token-children index). */
  tokenNodeId?: ID
  /** Utterance reference used by symbolic utterance-level annotations. */
  utteranceId?: ID
  /** Legacy spelling of utteranceId (written by EAF import); prefer utteranceId. */
  blockNodeId?: ID
  [key: string]: unknown
}

export interface AnnotationJSON {
  id: ID
  type: string
  anchors: AnchorJSON[]
  features: AnnotationFeatures
}

// ── The symbolic layer ──────────────────────────────────────────────────────
// Ontology (see docs/design/symbolic-state.md):
//   · ENTITIES are the document's symbol table — named constants, usually
//     referents (a person, a button, a chart). An entity's name is the symbol;
//     the entity records what it stands for.
//   · TERMS are symbolic expressions — structured, compositional content
//     (propositions, rules, transformations, senses). Core stores terms as
//     data and assigns them no semantics; evaluation belongs to plugins.
//   · PREDICATIONS are terms applied to arguments and asserted. Two ground
//     cases are materialized for ergonomics/indexing rather than stored as
//     terms: RELATIONS (binary, timeless — e.g. mentions(ann, entity), or
//     an event's named argument via arg:<name>(eventAnn, entity)) and
//     EVENTS (temporal — an ORDINARY tier annotation; its predicate is its
//     own value or a fixed name from a tier binding — see symbolic.ts and
//     @mumo/plugin-machines, there is no "event" annotation type).

/** A symbolic expression as a plain JSON tree. The core calculus: constants
 *  (symbols, entity references, literals), variables, application, and
 *  abstraction, plus a list convenience. Plugins parse DSL text to this shape,
 *  evaluate it, pretty-print it; core only stores and round-trips it. */
export type TermJSON =
  /** A named constant from a prelude/vocabulary (e.g. "subst", "broken", "claim"). */
  | { kind: 'sym'; name: string }
  /** A reference to an entity in the document's symbol table. */
  | { kind: 'ref'; entityId: ID }
  /** A literal value. */
  | { kind: 'lit'; value: string | number | boolean }
  /** A bound variable (meaningful only under an enclosing 'lam'). */
  | { kind: 'var'; name: string }
  /** Application: fn applied to args (n-ary for ergonomics). */
  | { kind: 'app'; fn: TermJSON; args: TermJSON[] }
  /** Abstraction: λ params . body. */
  | { kind: 'lam'; params: string[]; body: TermJSON }
  /** A finite list of terms (e.g. a code [7,4,2,3]). */
  | { kind: 'list'; items: TermJSON[] }

/** An entry in the document's symbol table: a named constant, usually a
 *  referent (person, object, artifact) but also propositions/rules whose
 *  content lives in `props` as a TermJSON. General-purpose — serves NLP-style
 *  entity/coreference annotation as well as task referents. Mentions are
 *  ordinary annotations linked to an entity by a 'mentions' relation; core
 *  indexes nothing inside `props` (plugins read it). */
export interface EntityJSON {
  id: ID
  /** Free kind tag (e.g. "person", "button", "rule", "proposition"); may be
   *  constrained to a vocabulary in the UI, but core does not enforce it. */
  type: string
  name: string
  /** Free-form typed properties; opaque to core. */
  props: Record<string, unknown>
  /** Optional material anchor: bind the entity to a CV track (a video region). */
  trackRef?: { trackSetId: ID; trackId: ID }
  color?: number
}

export type AnchorJSON =
  | { type: 'mark'; markId: ID }
  | { type: 'word-range'; fromWordId: ID; toWordId: ID }
  | { type: 'time'; start: number; end: number }
  | { type: 'utterance'; uttId: ID }
  | { type: 'token'; tokenId: ID; startOffset?: number; endOffset?: number }
  | { type: 'block'; blockId: ID }
  | {
      type: 'track-segment'
      trackSetId: ID
      trackId: ID
      frameStart: number
      frameEnd: number
      /** Optional keypoint IDs when the annotation refers to specific body parts. */
      keypointIds?: string[]
    }

/** A ground binary predication: `type(source, target)` asserted of two
 *  already-named things (annotations or entities) — e.g. mentions(ann, entity),
 *  realizes(interpretation, rule). Ontologically this is the binary special
 *  case of an applied term, materialized as its own collection so the common
 *  cases (coreference, links) are indexable without a term evaluator. */
export interface RelationJSON {
  id: ID
  type: string
  source: ID
  target: ID
}
