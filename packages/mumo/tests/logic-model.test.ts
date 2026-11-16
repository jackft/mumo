import { describe, expect, it } from 'vitest'
import type { Annotation, EntityJSON, ParticipantJSON, Relation } from '@mumo/core'
import {
  FEATURE_EPISTEMIC_STATUS,
  FEATURE_COMPUTATION_TIME,
  FEATURE_NAME,
  FEATURE_SOURCE,
  FEATURE_TERM,
  INTERPRETATION_TYPE,
  REL_PERFORMED_BY,
  REL_TRANSMITS_TO,
  T,
} from '@mumo/symbolic'
import { buildLogicModel } from '../src/logic/model.js'

const participants: ParticipantJSON[] = [{ id: 'p-a', label: 'A' }]
const entities: EntityJSON[] = []
const env = { entityIdByName: new Map(), propsById: new Map() }
const annotation = (id: string, source: string, name: string | null, term: ReturnType<typeof T.lit> | ReturnType<typeof T.sym>): Annotation => ({
  id,
  type: INTERPRETATION_TYPE,
  anchors: [],
  features: {
    [FEATURE_SOURCE]: source,
    [FEATURE_NAME]: name ?? undefined,
    [FEATURE_TERM]: term,
  },
})

describe('buildLogicModel', () => {
  it('keeps relation identity and makes no default epistemic claim', () => {
    const annotations = [annotation('a', 'x = 1', 'x', T.lit(1))]
    const relations: Relation[] = [{ id: 'r1', type: REL_PERFORMED_BY, source: 'a', target: 'p-a' }]
    const model = buildLogicModel({
      annotations,
      relations,
      participants,
      entities,
      groundingByAnnotationId: new Map(),
      env,
      formatValue: String,
    })

    expect(model.rows[0]?.epistemicStatus).toBe('unspecified')
    expect(model.rows[0]?.relations['performed-by']).toEqual([
      { id: 'r1', targetId: 'p-a', label: 'A', kind: 'participant' },
    ])
  })

  it('describes transcript time as evidence anchoring, not production time', () => {
    const dependency = annotation('a', 'x = 1', 'x', T.lit(1))
    const consumer = annotation('b', 'x', null, T.sym('x'))
    consumer.features[FEATURE_EPISTEMIC_STATUS] = 'inferred'
    const model = buildLogicModel({
      annotations: [dependency, consumer],
      relations: [],
      participants,
      entities,
      groundingByAnnotationId: new Map([
        ['a', { markId: 'm-a', participant: 'A', atSeconds: 30 }],
        ['b', { markId: 'm-b', participant: 'A', atSeconds: 10 }],
      ]),
      env,
      formatValue: String,
    })

    const messages = model.rows.find(row => row.id === 'b')?.diagnostics.map(diagnostic => diagnostic.message) ?? []
    expect(messages.some(message => message.includes('evidence is anchored later'))).toBe(true)
    expect(messages.some(message => message.includes('produced'))).toBe(false)
  })

  it('warns from explicit computation intervals without treating evidence anchors as computation time', () => {
    const dependency = annotation('a', 'x = 1', 'x', T.lit(1))
    const consumer = annotation('b', 'x', null, T.sym('x'))
    dependency.features[FEATURE_COMPUTATION_TIME] = { start: 20, end: 30 }
    consumer.features[FEATURE_COMPUTATION_TIME] = { start: 10, end: 15 }
    const model = buildLogicModel({
      annotations: [dependency, consumer], relations: [], participants, entities,
      groundingByAnnotationId: new Map(), env, formatValue: String,
    })
    const row = model.rows.find(candidate => candidate.id === 'b')
    expect(row?.computationTime).toEqual({ start: 10, end: 15 })
    expect(row?.diagnostics.some(diagnostic => diagnostic.code === 'later-computation')).toBe(true)
  })

  it('recovers a missing stored name from editable source', () => {
    const definition: Annotation = {
      id: 'definition', type: INTERPRETATION_TYPE, anchors: [],
      features: {
        [FEATURE_SOURCE]: 'originalCode = [8, 4, 2, 3]',
        [FEATURE_TERM]: T.list(T.lit(8), T.lit(4), T.lit(2), T.lit(3)),
      },
    }
    const consumer: Annotation = {
      id: 'consumer', type: INTERPRETATION_TYPE, anchors: [],
      features: {
        [FEATURE_SOURCE]: 'length(originalCode)',
        [FEATURE_TERM]: T.app(T.sym('length'), T.sym('originalCode')),
      },
    }
    const model = buildLogicModel({
      annotations: [definition, consumer],
      relations: [], participants, entities,
      groundingByAnnotationId: new Map(), env,
      formatValue: String,
    })

    expect(model.resolution.byCellId.get('consumer')?.value).toBe(4)
    expect(model.rows.find(row => row.id === 'definition')?.name).toBe('originalCode')
  })

  it('labels artifact evidence by file, page, and selected text', () => {
    const cell = annotation('cell', '1', null, T.lit(1))
    const evidence: Annotation = {
      id: 'evidence', type: 'artifact-grounding', features: {},
      anchors: [{
        type: 'artifact', artifactId: 'manual', pageIndex: 1,
        selector: { type: 'text', exact: 'press the remaining digits', start: 4, end: 30, regions: [] },
      }],
    }
    const model = buildLogicModel({
      annotations: [cell, evidence],
      relations: [{ id: 'support', type: 'supported-by', source: 'cell', target: 'evidence' }],
      participants, entities,
      artifacts: [{ id: 'manual', name: 'director-manual.pdf', mimeType: 'application/pdf', source: { type: 'embedded' } }],
      groundingByAnnotationId: new Map(), env, formatValue: String,
    })
    expect(model.rows[0]?.relations['supported-by'][0]?.label).toBe(
      'director-manual.pdf · page 2 · “press the remaining digits”',
    )
    expect(model.rows[0]?.relations['supported-by'][0]?.artifactLane).toEqual({
      id: 'manual', label: 'director-manual.pdf',
    })
  })

  it('accepts an explicit multi-hop transmission path across an artifact', () => {
    const dependency = annotation('a', 'x = 1', 'x', T.lit(1))
    const consumer = annotation('b', 'x', null, T.sym('x'))
    const artifact: Annotation = { id: 'note', type: 'artifact-grounding', anchors: [], features: {} }
    const model = buildLogicModel({
      annotations: [dependency, consumer, artifact],
      relations: [
        { id: 'perform-a', type: REL_PERFORMED_BY, source: 'a', target: 'p-b' },
        { id: 'perform-b', type: REL_PERFORMED_BY, source: 'b', target: 'p-a' },
        { id: 'hop', type: REL_TRANSMITS_TO, source: 'a', target: 'note' },
        { id: 'recipient', type: 'available-to', source: 'note', target: 'p-a' },
      ],
      participants: [...participants, { id: 'p-b', label: 'B' }], entities,
      groundingByAnnotationId: new Map(), env, formatValue: String,
    })
    const row = model.rows.find(candidate => candidate.id === 'b')
    expect(row?.diagnostics.some(diagnostic => diagnostic.code === 'missing-availability')).toBe(false)
    expect(model.rows.find(candidate => candidate.id === 'a')?.availabilityEdges).toHaveLength(2)
  })
})
