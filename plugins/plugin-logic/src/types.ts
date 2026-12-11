import type { AnchorJSON, ID } from '@mumo/core'
import type { CellDiagnosticCode } from '@mumo/symbolic-parser'
import type { EpistemicStatus, GroundingActKind, GroundingStance, SymbolicProvenanceRelation } from './vocabulary.js'
import type { GroundingMeasures } from './grounding.js'

export interface LogicDiagnostic {
  severity: 'error' | 'warning' | 'info'
  code: CellDiagnosticCode | 'source-mismatch' | 'later-anchor' | 'uncertain-time' | 'unsupported-inference'
    | 'unbound-reference' | 'ambiguous-reference' | 'legacy-reference'
  message: string
}

export interface LogicRow {
  id: ID
  markId?: string
  participant: string
  /** Transcript anchor time for navigation only; null means unanchored. */
  atSeconds: number | null
  /** Containing utterance's order in the live transcript, when anchored there. */
  transcriptOrder: number | null
  utteranceId?: ID
  utteranceText?: string
  /** Exact authored text, including comments and formatting. */
  source: string
  name: string | null
  output?: { value?: string; error?: string }
  anchoredText?: string
  epistemicStatus: EpistemicStatus
  suggestedParticipantId?: ID
  /** True when this cell exists only as a pending suggestion (suggest
   *  mode) — rendered as a ghost until a reviewer accepts it. */
  pending?: boolean
  /** Plain-language name (FEATURE_LABEL), when the analyst gave one. */
  label: string | null
  /** Every grounding act about this proposition, time-ordered (untimed
   *  first). The ONE source for everything below. */
  acts: LogicAct[]
  /** Per-participant view of `acts`: who evidently holds (or disputes) it. */
  ratifiers: LogicRatifier[]
  /** End state under the policy: none | partial | cg | trouble (someone has
   *  signalled trouble, not yet resolved) | contested (someone holds it,
   *  someone rejects it) | dropped (nobody holds it any more). */
  groundingState: 'none' | 'partial' | 'cg' | 'trouble' | 'contested' | 'dropped'
  /** Participants currently disagree about it. */
  hasStandingChallenge: boolean
  /** The common-ground MEASURE over `ratifiers`: evidently held by the
   *  policy's quorum, with no standing dispute. Never asserted — always
   *  recomputed from the acts. */
  inCommonGround: boolean
  /** Derived research measures (see groundingMeasures in model.ts). */
  grounding: LogicGroundingMeasures
  /** The ANALYST's evidence for/against the proposition — not participant
   *  stances (those are `acts`). */
  relations: Record<SymbolicProvenanceRelation, LogicRelationRef[]>
  diagnostics: LogicDiagnostic[]
}

/** One grounding act: a participant, at a moment, introduces,
 *  acknowledges, signals trouble with, replaces another with, or rejects a
 *  proposition. Only the act kind is stored; `stance`, `computed`, `mode`,
 *  `phase` and `atSeconds` are derived from it, the act's anchors and its
 *  order among the proposition's other acts. */
export interface LogicAct {
  annId: ID
  participantId: ID | null
  participantLabel: string | null
  role?: string
  /** DERIVED: the stored participant is exactly who the act's anchor says
   *  did it (the speaker, or the cited actions' one actor) — nothing to
   *  choose. False when untimed, ambiguous, or the two disagree. */
  participantFromAnchor: boolean
  /** The act kind — stored, or for an older unkinded positive act,
   *  derived from order (introduce if it introduced it, else acknowledge).
   *  A derived "replaced by" row reads 'reject'. */
  act: GroundingActKind
  stance: GroundingStance
  /** DERIVED: the act is the participant working the proposition out —
   *  a presenting act on an inferred proposition. */
  computed: boolean
  /** said — anchored in the transcript; done — cites action annotations;
   *  untimed — asserted by the analyst with no moment attached. */
  mode: 'said' | 'done' | 'untimed'
  /** presents — a positive act by whoever introduced the proposition;
   *  accepts — a positive act by anyone else; disputes — a rejection;
   *  trouble — signalled trouble. */
  phase: 'presents' | 'accepts' | 'disputes' | 'trouble'
  atSeconds: number | null
  transcriptOrder?: number
  utteranceId?: ID
  utteranceText?: string
  /** Exact marked words, when the act is a transcript span. */
  quotedText?: string
  markId?: ID
  /** Actions cited as what the act consisted of. */
  evidenceActions: LogicRelationRef[]
  /** Exists only as a pending suggestion. */
  pending?: boolean
  /** Replacement repair, seen from the NEW proposition: this act also
   *  abandons another one. */
  replaces?: { cellId: ID; label: string }
  /** The same act seen from the ABANDONED proposition — a derived dispute
   *  (not separately stored; removing it removes the link). */
  replacedBy?: { cellId: ID; label: string }
}

/** One participant's summarized stance toward a proposition. */
export interface LogicRatifier {
  participantId: ID
  participantLabel: string
  /** 'known' — they hold it; 'challenged' — their latest act rejects it;
   *  'trouble' — their latest act signals trouble with it. */
  status: 'known' | 'challenged' | 'trouble'
  /** Their acts, time-ordered (untimed first). */
  evidence: LogicAct[]
}

/** How a proposition travelled into (or failed to reach) common ground. */
export type LogicGroundingMeasures = GroundingMeasures

export interface LogicRelationRef {
  id: ID
  targetId: ID
  label: string
  kind: 'participant' | 'entity' | 'artifact' | 'annotation' | 'cell'
  /** Optional participant role, kept generic so graph labels do not encode task semantics. */
  role?: string
  /** The concrete target annotation's artifact selection, when this relation cites one. */
  artifactAnchor?: Extract<AnchorJSON, { type: 'artifact' }>
  /** Artifact owning artifactAnchor, for a stable transformation column. */
  artifactLane?: { id: ID; label: string }
  /** Earliest explicit temporal anchor on a cited action/evidence annotation. */
  atSeconds?: number
  endSeconds?: number
  /** True only for time-positioned evidence records, never inferred from what an event means. */
  isAction?: boolean
  /** Explicit performers attached to the evidence record itself. */
  actionActors?: Array<{ id: ID; label: string; role?: string }>
  /** The tier (lane) an action/event evidence record came from — actions on
   *  the same tier read as one sequence (e.g. several button-presses),
   *  distinct from actions on a different tier. */
  tierId?: ID
  tierName?: string
  /** Set only for a plain transcript textlet (mark-anchored, not an
   *  artifact/action) — the exact quoted words and who said them, resolved
   *  the same way a cell's own anchor is (see logic/attribution.ts). When
   *  present, the UI should show these instead of the generic `label`. */
  quotedText?: string
  speakerLabel?: string
}

export interface LogicRelationTarget {
  id: ID
  label: string
  kind: 'participant' | 'entity' | 'artifact' | 'annotation' | 'cell'
  role?: string
}

/** Everything the Logic panel can DO, as one object — App.svelte builds it
 *  once and Panel.svelte passes it through untouched, so adding a capability
 *  is one field here + one entry in App's literal instead of a six-site
 *  prop-drilling relay. */
export interface LogicActions {
  /** Parse+save a cell's source; returns an error message or null. */
  commit(id: ID, source: string): string | null
  addCell(): void
  /** Arm analyst evidence (for/against) fill. */
  armRelationFill(id: ID, type: SymbolicProvenanceRelation): void
  /** A new, empty act about proposition `id`: positive, untimed, nobody
   *  yet. Everything else is set on the act afterwards. */
  addAct(id: ID): void
  /** Arm the act's moment — fulfilled by a word/textlet/utterance click or
   *  selection (said) or by citing action bars (done). */
  armAct(id: ID, actId: ID): void
  /** `replaces`: replacement repair — the act also abandons that
   *  proposition (null clears the link). */
  updateAct(actId: ID, patch: { participantId?: ID; act?: GroundingActKind; replaces?: ID | null }): void
  removeAct(actId: ID): void
  setLabel(id: ID, label: string): void
  cancelFill(): void
  deleteCell(id: ID): void
  scrollToAnchor(markId: string, atSeconds: number): void
  seek(atSeconds: number): void
  navigateAnnotation(id: ID, atSeconds?: number): void
  hoverMark(markId: string | null): void
  setEpistemicStatus(id: ID, status: EpistemicStatus): void
  addRelation(source: ID, type: SymbolicProvenanceRelation, target: ID): void
  removeRelation(relationId: ID): void
  /** Relabel one piece of analyst evidence as for / against. */
  setRelationType(relationId: ID, type: SymbolicProvenanceRelation): void
  fillRelationWithCell(targetCellId: ID): void
}

/** The Logic notebook's equivalent of SlotFillMode — "arm it, then click
 *  the fulfillment" for a cell's own time-anchor or for provenance
 *  relations, using the same idiom pattern slots use (fill via
 *  transcript selection, via a token, via an utterance row, via an
 *  artifact region, or by clicking another cell). Both kinds disarm on
 *  the first fulfillment; press "+ add" again for more evidence. */
export type CellFillMode =
  | { kind: 'relation'; cellId: ID; relationType: 'supported-by' | 'challenged-by' }
  /** Arm the MOMENT of one existing grounding act — the fulfillment
   *  GESTURE decides how it is evidenced: clicking a word/textlet or
   *  selecting within an utterance makes it SAID by that speaker, anchored
   *  right there; clicking (or drag-selecting) existing action bars makes
   *  it DONE by their actor (press 9, 5, 3, 4). */
  | { kind: 'act'; cellId: ID; actId: ID }
