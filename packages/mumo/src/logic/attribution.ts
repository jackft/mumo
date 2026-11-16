// Transcript anchors and cognitive attribution are separate. This module
// recovers anchor context for navigation/suggestions, while attribution
// summaries use only explicit `performed-by` relations.

import type { Node as PMNode } from 'prosemirror-model'
import type { ID, AnnotationStore } from '@mumo/core'
import { markAnchorOf } from '@mumo/core'
import {
  INTERPRETATION_TYPE, REL_PERFORMED_BY, REL_REALIZES,
} from '@mumo/symbolic'
import type { CellResolution } from '@mumo/symbolic'

export interface ComputationAttribution {
  participant: string
  /** The rule entity's name this computation realizes, or '(unspecified)'
   *  for an interpretation with no `realizes` relation. */
  rule: string
  count: number
}

export interface AnnGrounding {
  markId?: ID
  participant: string
  atSeconds: number
  /** Stable order of the containing utterance in the live transcript. */
  transcriptOrder?: number
  utteranceId?: ID
  utteranceText?: string
}

/** Every mark-, utterance-, or time-anchored annotation's transcript context,
 * recovered by walking the live document once. This suggests, but never
 * asserts, attribution. */
export function annGroundingByAnnId(doc: PMNode, store: AnnotationStore): Map<ID, AnnGrounding> {
  const byMark = new Map<string, AnnGrounding>()
  const byUtterance = new Map<string, AnnGrounding>()
  const utterances: Array<AnnGrounding & { endSeconds: number }> = []
  doc.forEach((utt, _offset, transcriptOrder) => {
    if (utt.type.name !== 'utterance') return
    const participant = (utt.attrs['participant'] as string) || 'unknown'
    const atSeconds = (utt.attrs['startTimeSeconds'] as number | null) ?? 0
    const endSeconds = (utt.attrs['endTimeSeconds'] as number | null) ?? atSeconds
    const uttId = utt.attrs['id'] as ID | undefined
    const context: AnnGrounding = {
      participant, atSeconds, transcriptOrder, utteranceText: utt.textContent,
      ...(uttId ? { utteranceId: uttId } : {}),
    }
    if (uttId) byUtterance.set(uttId, context)
    utterances.push({ ...context, endSeconds })
    utt.forEach(child => {
      for (const mark of child.marks) {
        if (mark.type.name === 'annotation') {
          const markId = mark.attrs['id'] as ID
          byMark.set(markId, { ...context, markId })
        }
      }
    })
  })

  const result = new Map<ID, AnnGrounding>()
  for (const ann of store.allAnnotations()) {
    const markAnchor = markAnchorOf(ann.anchors)
    if (markAnchor) {
      const g = byMark.get(markAnchor.markId)
      if (g) result.set(ann.id, g)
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
  return result
}

export function computationsByParticipant(_doc: PMNode, store: AnnotationStore): ComputationAttribution[] {
  const nameById = new Map([
    ...store.allParticipants().map(participant => [participant.id, participant.label] as const),
    ...store.allEntities().map(entity => [entity.id, entity.name] as const),
  ])
  const realizesByAnnId = new Map(
    store.allRelations().filter(r => r.type === REL_REALIZES).map(r => [r.source, nameById.get(r.target) ?? r.target]),
  )

  const counts = new Map<string, ComputationAttribution>()
  for (const ann of store.allAnnotations()) {
    if (ann.type !== INTERPRETATION_TYPE) continue
    const performers = store.allRelations()
      .filter(relation => relation.type === REL_PERFORMED_BY && relation.source === ann.id)
      .map(relation => nameById.get(relation.target) ?? relation.target)
    const participant = performers.length > 0 ? performers.sort().join(', ') : '(unattributed)'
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
  _doc: PMNode,
  store: AnnotationStore,
  resolution: CellResolution,
): ContributorCredit[] {
  const labelById = new Map([
    ...store.allParticipants().map(participant => [participant.id, participant.label] as const),
    ...store.allEntities().map(entity => [entity.id, entity.name] as const),
  ])
  const performersByCell = new Map<ID, string[]>()
  for (const relation of store.allRelations()) {
    if (relation.type !== REL_PERFORMED_BY) continue
    const performers = performersByCell.get(relation.source) ?? []
    performers.push(labelById.get(relation.target) ?? relation.target)
    performersByCell.set(relation.source, performers)
  }
  const credits: ContributorCredit[] = []

  for (const ann of store.allAnnotations()) {
    if (ann.type !== INTERPRETATION_TYPE) continue
    const participant = (performersByCell.get(ann.id) ?? []).sort().join(', ') || '(unattributed)'
    const contributorIds = new Set<string>()
    for (const dependencyId of resolution.dependenciesByCellId.get(ann.id) ?? []) {
      for (const performer of performersByCell.get(dependencyId) ?? []) contributorIds.add(performer)
    }

    credits.push({ cellId: ann.id, participant, contributors: [...contributorIds].sort() })
  }

  return credits
}
