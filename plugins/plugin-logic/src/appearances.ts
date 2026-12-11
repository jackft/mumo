// Everything the document says about each entity, in time order — the
// "mention chain across media" the design treats as derived, never stored.
// One pure projection over relations whose TARGET is the entity:
//
//   mentions      → said (transcript text) or shown (artifact highlight)
//   arg:<role>    → an event it took part in
//   uses:<slot>   → a proposition written about it
//   supported-by / challenged-by → cited as evidence for a proposition
//
// The anchor of the citing annotation says which medium the reference is in.

import type { Annotation, ArtifactJSON, EntityJSON, ID, Relation } from '@mumo/core'
import { REL_MENTIONS } from '@mumo/core'
import { argRelationName, usesRelationSlot } from '@mumo/core'
import { INTERPRETATION_TYPE, REL_CHALLENGED_BY, REL_SUPPORTED_BY } from './vocabulary.js'

export type EntityAppearanceKind = 'said' | 'shown' | 'event' | 'proposition' | 'evidence'

export interface EntityAppearance {
  /** Stable key (the relation that makes the link). */
  id: ID
  kind: EntityAppearanceKind
  /** What to navigate to. */
  annotationId: ID
  atSeconds: number | null
  /** Speaker, or the participant whose conduct the event is. */
  who?: string
  /** The words, the excerpt, the event, or the proposition's name. */
  text: string
  /** Role in an event, artifact name, or evidence direction. */
  detail?: string
}

export interface EntityView {
  entity: EntityJSON
  appearances: EntityAppearance[]
}

export interface EntityViewsInput {
  entities: readonly EntityJSON[]
  annotations: readonly Annotation[]
  relations: readonly Relation[]
  artifacts?: readonly ArtifactJSON[]
  /** Transcript context of mark/utterance-anchored annotations. */
  anchoringByAnnotationId?: ReadonlyMap<ID, { atSeconds: number | null; participant?: string; text?: string; utteranceText?: string }>
  /** How each proposition is named to a reader. */
  propositionLabelById?: ReadonlyMap<ID, string>
  tiers?: ReadonlyArray<{ id: ID; participant?: string }>
}

const BOOKKEEPING = new Set(['tierId', 'parentAnnId', 'eafAnnotationId', 'predicate', 'participant', 'utteranceId', 'blockNodeId', 'tokenNodeId', 'cveRef', 'previousAnnId'])

/** Order of rows at the same instant (ids are random, so not a usable tie-break). */
const KIND_ORDER: readonly EntityAppearanceKind[] = ['said', 'shown', 'event', 'proposition', 'evidence']

export function buildEntityViews(input: EntityViewsInput): EntityView[] {
  const annotationById = new Map(input.annotations.map(annotation => [annotation.id, annotation]))
  const artifactNameById = new Map((input.artifacts ?? []).map(artifact => [artifact.id, artifact.name]))
  const tierParticipantById = new Map((input.tiers ?? []).flatMap(tier => tier.participant ? [[tier.id, tier.participant] as const] : []))
  const byEntity = new Map<ID, EntityAppearance[]>(input.entities.map(entity => [entity.id, []]))

  const timeOf = (annotation: Annotation): number | null =>
    input.anchoringByAnnotationId?.get(annotation.id)?.atSeconds
    ?? annotation.anchors.find(anchor => anchor.type === 'time')?.start
    ?? null
  const propositionLabel = (annotation: Annotation): string =>
    input.propositionLabelById?.get(annotation.id) ?? 'proposition'

  for (const relation of input.relations) {
    const list = byEntity.get(relation.target)
    const source = annotationById.get(relation.source)
    if (!list || !source) continue
    const anchoring = input.anchoringByAnnotationId?.get(source.id)
    const base = { id: relation.id, annotationId: source.id, atSeconds: timeOf(source) }

    if (relation.type === REL_MENTIONS) {
      const artifactAnchor = source.anchors.find(anchor => anchor.type === 'artifact')
      if (artifactAnchor?.type === 'artifact') {
        const selector = artifactAnchor.selector
        list.push({
          ...base, kind: 'shown',
          text: selector?.type === 'text' ? selector.exact : 'region',
          detail: artifactNameById.get(artifactAnchor.artifactId) ?? 'artifact',
        })
      } else {
        list.push({
          ...base, kind: 'said',
          ...(anchoring?.participant ? { who: anchoring.participant } : {}),
          text: anchoring?.text ?? anchoring?.utteranceText ?? '',
        })
      }
      continue
    }

    const role = argRelationName(relation.type)
    if (role !== null) {
      const predicate = typeof source.features['predicate'] === 'string' ? source.features['predicate'] : source.type
      const values = Object.entries(source.features)
        .filter(([key, value]) => !BOOKKEEPING.has(key) && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'))
        .map(([, value]) => String(value))
      const tierId = source.features['tierId']
      const who = typeof source.features['participant'] === 'string' ? source.features['participant']
        : typeof tierId === 'string' ? tierParticipantById.get(tierId) : undefined
      list.push({
        ...base, kind: 'event',
        ...(who ? { who } : {}),
        text: [predicate, ...new Set(values)].join(' '),
        detail: role,
      })
      continue
    }

    if (source.type !== INTERPRETATION_TYPE) continue
    if (usesRelationSlot(relation.type) !== null) {
      list.push({ ...base, kind: 'proposition', text: propositionLabel(source) })
    } else if (relation.type === REL_SUPPORTED_BY || relation.type === REL_CHALLENGED_BY) {
      list.push({
        ...base, kind: 'evidence', text: propositionLabel(source),
        detail: relation.type === REL_SUPPORTED_BY ? 'evidence for' : 'evidence against',
      })
    }
  }

  return input.entities.map(entity => ({
    entity,
    appearances: byEntity.get(entity.id)!.sort((left, right) =>
      (left.atSeconds ?? Infinity) - (right.atSeconds ?? Infinity)
      || KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind)
      || left.id.localeCompare(right.id)),
  }))
}
