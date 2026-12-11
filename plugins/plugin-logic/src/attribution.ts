// Transcript anchors and cognitive attribution are separate. This module
// recovers anchor context for navigation/suggestions, while attribution
// summaries credit the presenter of each worked-out proposition (derived).

import type { Node as PMNode } from 'prosemirror-model'
import type { AnchorJSON, AnnotationJSON, ID, StoreReader } from '@mumo/core'
import { markAnchorOf } from '@mumo/core'
import { FEATURE_EPISTEMIC_STATUS, GROUNDING_ACT_TYPE, groundingActFields, INTERPRETATION_TYPE, REL_REALIZES } from './vocabulary.js'
import { isDerivedStatus, presenterIds } from './grounding.js'
import type { CellResolution } from '@mumo/symbolic-parser'
import type { GroundingActKind, GroundingStance } from './vocabulary.js'

export interface ComputationAttribution {
  participant: string
  /** The rule entity's name this computation realizes, or '(unspecified)'
   *  for an interpretation with no `realizes` relation. */
  rule: string
  count: number
}

export interface AnnAnchoring {
  markId?: ID
  participant: string
  /** Null when the utterance it sits in has no time: it was said, at no
   *  known moment. */
  atSeconds: number | null
  /** Stable order of the containing utterance in the live transcript. */
  transcriptOrder?: number
  utteranceId?: ID
  utteranceText?: string
  /** The exact words, when the anchor is a word range (a mark's words are
   *  read from the document by whoever needs them). */
  text?: string
}

/** What to anchor, when it is not simply the document as stored. */
export interface AnchoringView {
  /** The annotations to place — e.g. with pending suggestions applied.
   *  Default: the store's. */
  annotations?: readonly AnnotationJSON[]
  /** Resolves a pending word-range anchor (the transcript API's `textAt`);
   *  without it such annotations stay unanchored. */
  textAt?: (anchor: AnchorJSON) => { utteranceId: ID; text: string } | null
}

/** Every mark-, utterance-, or time-anchored annotation's transcript context,
 * recovered by walking the live document once. Propositions are the
 * exception: they take the context of their first grounding act. This suggests, but never
 * asserts, attribution. */
export function annAnchoringByAnnId(doc: PMNode, store: StoreReader, view: AnchoringView = {}): Map<ID, AnnAnchoring> {
  const annotations = view.annotations ?? store.allAnnotations()
  const byMark = new Map<string, AnnAnchoring>()
  const byUtterance = new Map<string, AnnAnchoring>()
  const utterances: Array<AnnAnchoring & { atSeconds: number; endSeconds: number }> = []
  doc.forEach((utt, _offset, transcriptOrder) => {
    if (utt.type.name !== 'utterance') return
    const participant = (utt.attrs['participant'] as string) || 'unknown'
    const atSeconds = (utt.attrs['startTimeSeconds'] as number | null) ?? null
    const endSeconds = (utt.attrs['endTimeSeconds'] as number | null) ?? atSeconds
    const uttId = utt.attrs['id'] as ID | undefined
    const context: AnnAnchoring = {
      participant, atSeconds, transcriptOrder, utteranceText: utt.textContent,
      ...(uttId ? { utteranceId: uttId } : {}),
    }
    if (uttId) byUtterance.set(uttId, context)
    if (atSeconds !== null && endSeconds !== null) utterances.push({ ...context, atSeconds, endSeconds })
    utt.forEach(child => {
      for (const mark of child.marks) {
        if (mark.type.name === 'annotation') {
          const markId = mark.attrs['id'] as ID
          byMark.set(markId, { ...context, markId })
        }
      }
    })
  })

  const result = new Map<ID, AnnAnchoring>()
  for (const ann of annotations) {
    const markAnchor = markAnchorOf(ann.anchors)
    if (markAnchor) {
      const g = byMark.get(markAnchor.markId)
      if (g) result.set(ann.id, g)
      continue
    }
    // Suggested, not yet a mark: the words it will cover.
    const wordRange = ann.anchors.find(anchor => anchor.type === 'word-range')
    if (wordRange) {
      const at = view.textAt?.(wordRange)
      const g = at ? byUtterance.get(at.utteranceId) : undefined
      if (g && at) result.set(ann.id, { ...g, text: at.text })
      continue
    }
    const utteranceAnchor = ann.anchors.find(anchor => anchor.type === 'utterance' || anchor.type === 'block')
    if (utteranceAnchor) {
      const uttId = utteranceAnchor.type === 'utterance' ? utteranceAnchor.uttId : utteranceAnchor.blockId
      const g = byUtterance.get(uttId)
      if (g) result.set(ann.id, g)
      continue
    }
    const timeAnchor = ann.anchors.find(anchor => anchor.type === 'time')
    if (timeAnchor) {
      const utterance = utterances.find(candidate =>
        candidate.atSeconds <= timeAnchor.start && candidate.endSeconds >= timeAnchor.start)
      result.set(ann.id, {
        participant: utterance?.participant ?? '',
        atSeconds: timeAnchor.start,
        ...(utterance?.transcriptOrder === undefined ? {} : { transcriptOrder: utterance.transcriptOrder }),
        ...(utterance?.utteranceId ? { utteranceId: utterance.utteranceId } : {}),
        ...(utterance?.utteranceText ? { utteranceText: utterance.utteranceText } : {}),
      })
    }
  }
  // An act is where what it was said at is: the textlet over the words, or
  // an utterance / token record.
  for (const act of annotations) {
    if (act.type !== GROUNDING_ACT_TYPE) continue
    const said = groundingActFields(act.features).said
    const at = said ? result.get(said) : undefined
    if (at) result.set(act.id, at)
  }
  anchorPropositionsByFirstGrounding(store, annotations, result)
  return result
}

/** A proposition has no anchor of its own: it sits where its FIRST grounding
 * act is — its earliest timed introduction, else its earliest timed positive
 * act, else the earliest timed act of any kind. With none it is unanchored. Any anchors
 * stored on the proposition itself are ignored. */
function anchorPropositionsByFirstGrounding(store: StoreReader, annotations: readonly AnnotationJSON[], result: Map<ID, AnnAnchoring>): void {
  const labelById = new Map(store.allParticipants().map(participant => [participant.id, participant.label] as const))
  const firstByCell = new Map<ID, { rank: number; anchoring: AnnAnchoring; actId: ID }>()
  for (const act of annotations) {
    if (act.type !== GROUNDING_ACT_TYPE) continue
    const fields = groundingActFields(act.features)
    if (fields.target === null) continue
    const said = result.get(act.id)
    const cited = fields.evidence.flatMap(id => { const context = result.get(id); return context ? [context] : [] })
      .sort((left, right) => (left.atSeconds ?? Infinity) - (right.atSeconds ?? Infinity))[0]
    const base = said ?? (cited ? {
      participant: cited.participant, atSeconds: cited.atSeconds,
      ...(cited.transcriptOrder === undefined ? {} : { transcriptOrder: cited.transcriptOrder }),
    } : undefined)
    if (!base) continue
    const anchoring: AnnAnchoring = {
      ...base,
      // The act's own participant when it has one (an action's actor is not
      // whoever happened to be speaking at that moment).
      participant: fields.participant === null ? base.participant : labelById.get(fields.participant) ?? base.participant,
    }
    // Priority: an explicit introduction, then any positive act, then any.
    const rank = fields.act === 'introduce' ? 0 : fields.stance === 'holds' ? 1 : 2
    const candidate = { rank, anchoring, actId: act.id }
    const current = firstByCell.get(fields.target)
    const earlier = !current
      || (candidate.rank !== current.rank ? candidate.rank < current.rank
        : anchoring.atSeconds !== current.anchoring.atSeconds ? (anchoring.atSeconds ?? Infinity) < (current.anchoring.atSeconds ?? Infinity)
          : candidate.actId < current.actId)
    if (earlier) firstByCell.set(fields.target, candidate)
  }
  for (const annotation of annotations) {
    if (annotation.type !== INTERPRETATION_TYPE) continue
    const first = firstByCell.get(annotation.id)
    if (first) result.set(annotation.id, first.anchoring)
    else result.delete(annotation.id)
  }
}

/** Who DERIVED each proposition, as display labels. Never stored: it is the
 * presenter (who introduced it) of a proposition whose epistemic
 * status says it was worked out — the same rule the Logic model applies. */
function computersByCellId(doc: PMNode, store: StoreReader): Map<ID, string[]> {
  const labelById = new Map(store.allParticipants().map(participant => [participant.id, participant.label] as const))
  const anchoring = annAnchoringByAnnId(doc, store)
  const timeOf = (id: ID): number | null =>
    anchoring.get(id)?.atSeconds ?? store.getAnnotation(id)?.anchors.find(anchor => anchor.type === 'time')?.start ?? null
  const actsByCell = new Map<ID, Array<{ stance: GroundingStance; act: GroundingActKind | null; atSeconds: number | null; participantId: ID | null }>>()
  for (const act of store.allAnnotations()) {
    if (act.type !== GROUNDING_ACT_TYPE) continue
    const fields = groundingActFields(act.features)
    if (fields.target === null) continue
    const cited = fields.evidence.flatMap(id => { const t = timeOf(id); return t === null ? [] : [t] })
    const atSeconds = anchoring.get(act.id)?.atSeconds ?? (cited.length > 0 ? Math.min(...cited) : null)
    const list = actsByCell.get(fields.target) ?? []
    // An act by a participant who no longer exists counts for no one.
    const participantId = fields.participant !== null && labelById.has(fields.participant) ? fields.participant : null
    list.push({ stance: fields.stance, act: fields.act, atSeconds, participantId })
    actsByCell.set(fields.target, list)
  }
  const result = new Map<ID, string[]>()
  for (const [cellId, acts] of actsByCell) {
    const status = store.getAnnotation(cellId)?.features[FEATURE_EPISTEMIC_STATUS]
    if (typeof status !== 'string' || !isDerivedStatus(status)) continue
    const labels = [...presenterIds(acts)].flatMap(id => labelById.get(id) ?? [])
    if (labels.length > 0) result.set(cellId, labels)
  }
  return result
}

export function computationsByParticipant(doc: PMNode, store: StoreReader): ComputationAttribution[] {
  const nameById = new Map([
    ...store.allParticipants().map(participant => [participant.id, participant.label] as const),
    ...store.allEntities().map(entity => [entity.id, entity.name] as const),
  ])
  const realizesByAnnId = new Map(
    store.allRelations().filter(r => r.type === REL_REALIZES).map(r => [r.source, nameById.get(r.target) ?? r.target]),
  )

  const computers = computersByCellId(doc, store)
  const counts = new Map<string, ComputationAttribution>()
  for (const ann of store.allAnnotations()) {
    if (ann.type !== INTERPRETATION_TYPE) continue
    const performers = computers.get(ann.id) ?? []
    const participant = performers.length > 0 ? [...performers].sort().join(', ') : '(unattributed)'
    const rule = realizesByAnnId.get(ann.id) ?? '(unspecified)'
    const key = JSON.stringify([participant, rule])
    const existing = counts.get(key)
    if (existing) existing.count++
    else counts.set(key, { participant, rule, count: 1 })
  }

  return [...counts.values()].sort((a, b) =>
    a.participant.localeCompare(b.participant) || a.rule.localeCompare(b.rule))
}

export interface ContributorCredit {
  cellId: ID
  /** Explicit performer(s), or `(unattributed)`. */
  participant: string
  /** Explicit performers on directly referenced definition cells. */
  contributors: string[]
}

/** Summarize explicit performers across direct notebook dependencies. */
export function multiContributorCredit(
  doc: PMNode,
  store: StoreReader,
  resolution: CellResolution,
): ContributorCredit[] {
  const performersByCell = computersByCellId(doc, store)
  const credits: ContributorCredit[] = []

  for (const ann of store.allAnnotations()) {
    if (ann.type !== INTERPRETATION_TYPE) continue
    const participant = [...(performersByCell.get(ann.id) ?? [])].sort().join(', ') || '(unattributed)'
    const contributorIds = new Set<string>()
    for (const dependencyId of resolution.dependenciesByCellId.get(ann.id) ?? []) {
      for (const performer of performersByCell.get(dependencyId) ?? []) contributorIds.add(performer)
    }

    credits.push({ cellId: ann.id, participant, contributors: [...contributorIds].sort() })
  }

  return credits
}
