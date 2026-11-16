import type { AnchorJSON, ID } from '@mumo/core'
import type { CellDiagnosticCode, ComputationTime, EpistemicStatus, SymbolicProvenanceRelation } from '@mumo/symbolic'

export interface LogicDiagnostic {
  severity: 'error' | 'warning' | 'info'
  code: CellDiagnosticCode | 'source-mismatch' | 'later-anchor' | 'uncertain-time' | 'unsupported-inference' | 'missing-availability'
    | 'unbound-reference' | 'ambiguous-reference' | 'legacy-reference'
    | 'later-computation'
  message: string
}

export interface LogicRow {
  id: ID
  markId?: string
  participant: string
  /** Transcript anchor time for navigation only; null means unanchored. */
  atSeconds: number | null
  /** Containing utterance's order in the live transcript, when grounded there. */
  transcriptOrder: number | null
  utteranceId?: ID
  utteranceText?: string
  /** Exact authored text, including comments and formatting. */
  source: string
  name: string | null
  output?: { value?: string; error?: string }
  anchoredText?: string
  epistemicStatus: EpistemicStatus
  computationTime: ComputationTime | null
  suggestedParticipantId?: ID
  relations: Record<SymbolicProvenanceRelation, LogicRelationRef[]>
  availabilityEdges: LogicAvailabilityEdge[]
  availabilitySources: LogicRelationTarget[]
  diagnostics: LogicDiagnostic[]
}

export interface LogicAvailabilityEdge {
  id: ID
  type: 'transmits-to' | 'available-to'
  sourceId: ID
  targetId: ID
  sourceLabel: string
  targetLabel: string
}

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
  /** True only for time-positioned evidence records, never inferred from keypad semantics. */
  isAction?: boolean
  /** Explicit performers attached to the evidence record itself. */
  actionActors?: Array<{ id: ID; label: string; role?: string }>
}

export interface LogicRelationTarget {
  id: ID
  label: string
  kind: 'participant' | 'entity' | 'artifact' | 'annotation' | 'cell'
  role?: string
}
