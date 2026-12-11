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
  /** If set, the tier is tied to one video (a video-region mediaKey): its boxes are drawn there only. */
  videoKey?: string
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
  /** Optional picture for the value (`data:image/…`): where this value is
   *  shown over transcript text, it is drawn as this picture. */
  symbol?: string
}

/** How the stretch of text something is shown over is marked: a faint brace
 *  over (or under) it, or not at all. */
export type LinkMarking = 'brace' | 'none'

/** How a vocabulary's values are drawn where they are shown over transcript text. */
export interface LinkDisplay {
  /** Which side of the text. */
  placement: 'above' | 'below'
  marking: LinkMarking
}

export interface VocabularyJSON {
  id: ID
  name: string
  entries: VocabEntryJSON[]
  display?: LinkDisplay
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

/** Minimal reusable shape for a named slot that may be required. */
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
  /** Inspectable source materials (images, PDFs, …). File bytes are stored
   *  outside the collaborative document, e.g. in the surrounding .mumo archive. */
  artifacts?: ArtifactJSON[]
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

/** An entry in the document's entity registry. Domain-specific properties are
 * opaque JSON interpreted by plugins; core does not inspect them. */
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

export type ArtifactSourceJSON =
  | { type: 'embedded' }
  | { type: 'linked'; uri: string; hash?: string }

/** A source material shown in the Media pane. Core owns its stable identity
 *  and location metadata, but never stores the underlying binary bytes. */
export interface ArtifactJSON {
  id: ID
  name: string
  mimeType: string
  source: ArtifactSourceJSON
}

/** Artifact coordinates are normalized to the rendered page/image (0–1), so
 *  anchors are independent of display size, zoom, and pixel density. */
export interface ArtifactRectangleJSON {
  x: number
  y: number
  width: number
  height: number
}

export type ArtifactGeometryJSON =
  | ({ type: 'rectangle' } & ArtifactRectangleJSON)
  | { type: 'polygon'; points: [number, number][] }

export type ArtifactSelectorJSON =
  | { type: 'region'; geometry: ArtifactGeometryJSON }
  | {
      type: 'text'
      /** Exact selected text, retained as a human-readable and recovery quote. */
      exact: string
      /** Offsets into PDF.js's normalized page text. */
      start: number
      end: number
      /** Selection boxes in normalized page coordinates. */
      regions: ArtifactRectangleJSON[]
    }

export type AnchorJSON =
  | { type: 'mark'; markId: ID }
  | { type: 'word-range'; fromWordId: ID; toWordId: ID }
  | { type: 'time'; start: number; end: number }
  | { type: 'utterance'; uttId: ID }
  | { type: 'token'; tokenId: ID; startOffset?: number; endOffset?: number }
  | { type: 'block'; blockId: ID }
  | {
      type: 'artifact'
      artifactId: ID
      /** Zero-based PDF page index; absent for ordinary images. */
      pageIndex?: number
      /** Absent means the whole artifact, or the whole page when pageIndex is set. */
      selector?: ArtifactSelectorJSON
    }
  | {
      type: 'track-segment'
      trackSetId: ID
      trackId: ID
      frameStart: number
      frameEnd: number
      /** Optional keypoint IDs when the annotation refers to specific body parts. */
      keypointIds?: string[]
    }
  | {
      /** A hand-drawn box on a video, keyframed over time. Paired with a `time`
       *  anchor (the annotation's span on its tier); at most one per video
       *  (mediaKey) per annotation. See video-region.ts. */
      type: 'video-region'
      /** Which video: the media file's path, else its filename. */
      mediaKey: string
      /** Sorted by `t`, at least one. */
      keyframes: VideoBoxKeyframeJSON[]
    }

/** A box at a moment: `t` in document seconds, rectangle normalized to the
 *  video frame (0–1). Between keyframes the box is linearly interpolated;
 *  before the first / after the last it holds that keyframe. */
export interface VideoBoxKeyframeJSON extends ArtifactRectangleJSON {
  t: number
}

/** A typed, directed edge between two document records. */
export interface RelationJSON {
  id: ID
  type: string
  source: ID
  target: ID
}
