import { describe, expect, it } from 'vitest'
import type { Annotation, EntityJSON, ParticipantJSON, Relation } from '@mumo/core'
import { FEATURE_EPISTEMIC_STATUS, FEATURE_NAME, FEATURE_SOURCE, FEATURE_TERM, INTERPRETATION_TYPE, REL_SUPPORTED_BY, T, GROUNDING_ACT_TYPE } from '@mumo/core'
import { buildLogicModel, commonGroundBetween, commonGroundStateAt, describeGroundingPolicy } from '../src/index.js'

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
    const relations: Relation[] = [{ id: 'r1', type: REL_SUPPORTED_BY, source: 'a', target: 'p-a' }]
    const model = buildLogicModel({
      annotations,
      relations,
      participants,
      entities,
      anchoringByAnnotationId: new Map(),
      env,
      formatValue: String,
    })

    expect(model.rows[0]?.epistemicStatus).toBe('unspecified')
    expect(model.rows[0]?.relations['supported-by']).toEqual([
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
      anchoringByAnnotationId: new Map([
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
      anchoringByAnnotationId: new Map(), env,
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
      anchoringByAnnotationId: new Map(), env, formatValue: String,
    })
    expect(model.rows[0]?.relations['supported-by'][0]?.label).toBe(
      'director-manual.pdf · page 2 · “press the remaining digits”',
    )
    expect(model.rows[0]?.relations['supported-by'][0]?.artifactLane).toEqual({
      id: 'manual', label: 'director-manual.pdf',
    })
  })

  it('keeps a term-less (blank-source) cell as a visible row — logic can be authored last', () => {
    const blank: Annotation = {
      id: 'blank', type: INTERPRETATION_TYPE, anchors: [],
      features: { [FEATURE_SOURCE]: '' },
    }
    const real = annotation('a', 'x = 1', 'x', T.lit(1))
    const model = buildLogicModel({
      annotations: [blank, real], relations: [], participants, entities,
      anchoringByAnnotationId: new Map([['blank', { markId: 'm-b', participant: 'A', atSeconds: 5 }]]),
      env, formatValue: String,
    })
    const row = model.rows.find(candidate => candidate.id === 'blank')
    expect(row).toBeDefined()
    expect(row?.source).toBe('')
    expect(row?.output).toBeUndefined()
    expect(row?.atSeconds).toBe(5)
    expect(model.resolution.diagnostics).toEqual([])
  })

  describe('grounding acts → ratification, common ground, measures', () => {
    const twoParticipants: ParticipantJSON[] = [{ id: 'p-a', label: 'A' }, { id: 'p-b', label: 'B' }]
    const cell = annotation('a', 'x = 1', 'x', T.lit(1))
    /** One grounding act about cell `a`, said at `at` seconds (or untimed).
     *  An act is a single self-contained annotation. */
    const act = (id: string, participant: string | null, at: number | null, extra: Record<string, unknown> = {}): {
      annotation: Annotation; anchoring: [string, { participant: string; atSeconds: number; markId: string }] | null
    } => ({
      annotation: { id, type: GROUNDING_ACT_TYPE, anchors: [], features: { target: 'a', ...(participant ? { participant } : {}), ...extra } },
      anchoring: at === null ? null : [id, { participant: '', atSeconds: at, markId: `m-${id}` }],
    })
    const build = (acts: Array<ReturnType<typeof act>>, more: { annotations?: Annotation[]; relations?: Relation[]; participants?: ParticipantJSON[]; tiers?: Array<{ id: string; name: string; participant?: string }>; policy?: { quorum: number | 'all' } } = {}) =>
      buildLogicModel({
        annotations: [cell, ...acts.map(a => a.annotation), ...(more.annotations ?? [])],
        relations: more.relations ?? [],
        participants: more.participants ?? twoParticipants, entities,
        anchoringByAnnotationId: new Map(acts.flatMap(a => a.anchoring ? [a.anchoring] : [])),
        env, formatValue: String,
        ...(more.tiers ? { tiers: more.tiers } : {}),
        ...(more.policy ? { policy: more.policy } : {}),
      }).rows.find(row => row.id === 'a')!

    it('has no acts, no ratifiers, and is not in common ground with no evidence', () => {
      expect(build([])).toMatchObject({ inCommonGround: false, hasStandingChallenge: false, acts: [], ratifiers: [] })
    })

    it('one participant holding it is one-sided, not common ground', () => {
      const row = build([act('act-1', 'p-b', null)])
      expect(row.ratifiers.map(r => [r.participantLabel, r.status])).toEqual([['B', 'known']])
      expect(row.acts[0]).toMatchObject({ stance: 'holds', mode: 'untimed', atSeconds: null })
      expect(row.inCommonGround).toBe(false)
    })

    it('presentation vs acceptance is derived from ORDER, said vs done from the anchor', () => {
      const press: Annotation = { id: 'press-1', type: 'tier-annotation', anchors: [{ type: 'time', start: 30, end: 31 }], features: { tierId: 'tier-press' } }
      const row = build(
        [act('act-1', 'p-a', 10), act('act-2', 'p-b', null, { evidence: ['press-1', 'gone'] })],
        {
          annotations: [press],
          tiers: [{ id: 'tier-press', name: 'presses', participant: 'B' }],
        })
      expect(row.acts.map(a => [a.participantLabel, a.phase, a.mode, a.atSeconds])).toEqual([
        ['A', 'presents', 'said', 10],
        ['B', 'accepts', 'done', 30],
      ])
      expect(row.inCommonGround).toBe(true)
      expect(row.grounding).toEqual({
        introducedBy: ['A'], introducedAt: 10, groundedAt: 30, latencySeconds: 20,
        uptakeMode: 'done', disputedAt: null, repairedAt: null, droppedAt: null, replacedBy: null, replacedAt: null, troubleCount: 0, troubleAt: null, troubleSeconds: 0,
      })
    })

    it('a dispute stands until that participant holds it again, strictly later (repair)', () => {
      const disputed = build([act('act-1', 'p-a', 10), act('act-2', 'p-b', 20, { stance: 'disputes' })])
      expect(disputed).toMatchObject({ inCommonGround: false, hasStandingChallenge: true })
      expect(disputed.ratifiers.find(r => r.participantId === 'p-b')?.status).toBe('challenged')
      expect(disputed.acts[1]?.phase).toBe('disputes')

      const repaired = build([
        act('act-1', 'p-a', 10), act('act-2', 'p-b', 20, { stance: 'disputes' }), act('act-3', 'p-b', 40),
      ])
      expect(repaired).toMatchObject({ inCommonGround: true, hasStandingChallenge: false })
      expect(repaired.grounding).toMatchObject({ disputedAt: 20, repairedAt: 40, groundedAt: 40, latencySeconds: 30 })
      // the same rule, scrubbed: contested at 30s, common ground by 40s
      expect(commonGroundStateAt(repaired.ratifiers, 2, 15)).toBe('partial')
      expect(commonGroundStateAt(repaired.ratifiers, 2, 30)).toBe('contested')
      expect(commonGroundStateAt(repaired.ratifiers, 2, 40)).toBe('cg')
    })

    it('an act carries its OWN time — where the proposition is anchored never matters', () => {
      const anchoredLate = buildLogicModel({
        annotations: [cell, act('act-1', 'p-a', 10).annotation, act('act-2', 'p-b', 20, { stance: 'disputes' }).annotation],
        relations: [],
        participants: twoParticipants, entities,
        anchoringByAnnotationId: new Map([
          ['a', { markId: 'm-a', participant: 'A', atSeconds: 99 }],   // re-anchored after the dispute
          ['act-1', { markId: 'm-1', participant: 'A', atSeconds: 10 }],
          ['act-2', { markId: 'm-2', participant: 'B', atSeconds: 20 }],
        ]),
        env, formatValue: String,
      }).rows[0]!
      expect(anchoredLate.hasStandingChallenge).toBe(true)
      expect(anchoredLate.grounding.introducedAt).toBe(10)
    })

    it('an act with no participant counts for no one (it is incomplete, not a phantom dispute)', () => {
      const row = build([act('act-1', 'p-a', 10), act('act-2', null, 20, { stance: 'disputes' })])
      expect(row.acts[1]).toMatchObject({ participantId: null, stance: 'disputes' })
      expect(row.ratifiers.map(r => r.participantLabel)).toEqual(['A'])
      expect(row.hasStandingChallenge).toBe(false)
    })

    it('analyst evidence against a proposition is not a participant dispute', () => {
      const excerpt: Annotation = { id: 'ex-1', type: 'artifact-grounding', anchors: [], features: {} }
      const row = build([act('act-1', 'p-a', 10)], {
        annotations: [excerpt],
        relations: [{ id: 'c1', type: 'challenged-by', source: 'a', target: 'ex-1' }],
      })
      expect(row.relations['challenged-by']).toHaveLength(1)
      expect(row).toMatchObject({ hasStandingChallenge: false })
      expect(row.ratifiers.map(r => [r.participantLabel, r.status])).toEqual([['A', 'known']])
    })

    it('a replacement repair is ONE act: holds the new proposition, drops the old', () => {
      const newer = annotation('b', 'y = 2', 'y', T.lit(2))
      const fix = (id: string, participant: string, at: number): { annotation: Annotation; anchoring: [string, { participant: string; atSeconds: number; markId: string }] } => ({
        annotation: { id, type: GROUNDING_ACT_TYPE, anchors: [], features: { target: 'b', participant, replaces: 'a' } },
        anchoring: [id, { participant: '', atSeconds: at, markId: `m-${id}` }],
      })
      const held = [act('act-1', 'p-a', 10), act('act-2', 'p-b', 20)]   // x is shared from 20s
      const fixes = [fix('fix-1', 'p-a', 50), fix('fix-2', 'p-b', 60)]
      const rows = buildLogicModel({
        annotations: [cell, newer, ...held.map(a => a.annotation), ...fixes.map(f => f.annotation)],
        relations: [],
        participants: twoParticipants, entities,
        anchoringByAnnotationId: new Map([...held.flatMap(a => a.anchoring ? [a.anchoring] : []), ...fixes.map(f => f.anchoring)]),
        env, formatValue: String,
      }).rows
      const old = rows.find(row => row.id === 'a')!
      const replacement = rows.find(row => row.id === 'b')!
      // the old proposition gets a DERIVED dispute per replacing act
      expect(old.acts.filter(a => a.replacedBy).map(a => [a.participantLabel, a.stance, a.atSeconds, a.replacedBy?.label]))
        .toEqual([['A', 'disputes', 50, 'y'], ['B', 'disputes', 60, 'y']])
      expect(replacement.acts.map(a => [a.stance, a.replaces?.label])).toEqual([['holds', 'x'], ['holds', 'x']])
      // contested while B still holds it, dropped once B lets go too
      expect(commonGroundStateAt(old.ratifiers, 2, 55)).toBe('contested')
      expect(old).toMatchObject({ groundingState: 'dropped', hasStandingChallenge: false, inCommonGround: false })
      expect(old.grounding).toMatchObject({ groundedAt: 20, disputedAt: 50, droppedAt: 60, repairedAt: null, replacedBy: 'y', replacedAt: 50 })
      expect(replacement).toMatchObject({ inCommonGround: true, grounding: { groundedAt: 60 } })
    })

    it('ignores dangling ids: an act about a deleted proposition, a self-replacement, bad types', () => {
      const row = build([
        act('act-1', 'p-a', 10, { replaces: 'a' }),            // cannot abandon what it holds
        act('act-2', 'p-b', 20, { replaces: 'no-such-cell', evidence: 'not-a-list', stance: 42 }),
      ], { annotations: [{ id: 'orphan', type: GROUNDING_ACT_TYPE, anchors: [], features: { target: 'deleted-cell', participant: 'p-a' } }] })
      expect(row.acts.map(a => [a.annId, a.stance, a.replaces, a.evidenceActions.length]))
        .toEqual([['act-1', 'holds', undefined, 0], ['act-2', 'holds', undefined, 0]])
      expect(row.inCommonGround).toBe(true)
    })

    it('knows when the anchor already says who did it', () => {
      const said = (id: string, participant: string | null, speaker: string): ReturnType<typeof act> => ({
        annotation: { id, type: GROUNDING_ACT_TYPE, anchors: [], features: { target: 'a', ...(participant ? { participant } : {}) } },
        anchoring: [id, { participant: speaker, atSeconds: 10, markId: `m-${id}` }],
      })
      const flags = (acts: Array<ReturnType<typeof act>>) => build(acts).acts.map(a => a.participantFromAnchor)
      expect(flags([said('act-1', 'p-a', 'A')])).toEqual([true])      // speaker A, stored A
      expect(flags([said('act-1', 'p-b', 'A')])).toEqual([false])     // they disagree: show the choice
      expect(flags([said('act-1', null, 'A')])).toEqual([false])      // nothing stored yet
      expect(flags([act('act-1', 'p-a', null)])).toEqual([false])     // untimed: nothing to read it from
    })

    it('who derived it is the presenter of a worked-out proposition — never stored', () => {
      const acts = [act('act-1', 'p-a', 10), act('act-2', 'p-b', 12)]
      // unclassified or observed: nobody derived it
      expect(build(acts).acts.map(a => a.computed)).toEqual([false, false])
      const withStatus = (status: string) => buildLogicModel({
        annotations: [{ ...cell, features: { ...cell.features, epistemicStatus: status } }, ...acts.map(a => a.annotation)],
        relations: [], participants: twoParticipants, entities,
        anchoringByAnnotationId: new Map(acts.flatMap(a => a.anchoring ? [a.anchoring] : [])),
        env, formatValue: String,
      }).rows.find(row => row.id === 'a')!
      expect(withStatus('observed').acts.map(a => a.computed)).toEqual([false, false])
      // inferred: the presenter did, the accepter did not
      expect(withStatus('inferred').acts.map(a => [a.phase, a.computed])).toEqual([['presents', true], ['accepts', false]])
      expect(withStatus('inferred').inCommonGround).toBe(true)
    })

    it('unanchored dependencies produce distinct uncertain-time diagnostics (panel keys on code:message)', () => {
      const depX = annotation('x-cell', 'x = 1', 'x', T.lit(1))
      const depY = annotation('y-cell', 'y = 2', 'y', T.lit(2))
      const consumer: Annotation = {
        id: 'c', type: INTERPRETATION_TYPE, anchors: [],
        features: { [FEATURE_SOURCE]: 'x + y', [FEATURE_TERM]: T.app(T.sym('+'), T.sym('x'), T.sym('y')) },
      }
      const model = buildLogicModel({
        annotations: [depX, depY, consumer], relations: [], participants: twoParticipants, entities,
        anchoringByAnnotationId: new Map(), env, formatValue: String,
      })
      const messages = (model.rows.find(r => r.id === 'c')?.diagnostics ?? [])
        .filter(d => d.code === 'uncertain-time').map(d => d.message)
      expect(messages.length).toBe(2)
      expect(new Set(messages).size).toBe(2)
    })

    it('the grounding policy quorum is the document-stored lens: 2-of-3 vs all-of-3', () => {
      const three: ParticipantJSON[] = [...twoParticipants, { id: 'p-c', label: 'C' }]
      const acts = [act('act-1', 'p-a', 10), act('act-2', 'p-b', 20)]
      expect(build(acts, { participants: three }).inCommonGround).toBe(true)
      expect(build(acts, { participants: three, policy: { quorum: 'all' } }).inCommonGround).toBe(false)
      expect(build([...acts, act('act-3', 'p-c', 30)], { participants: three, policy: { quorum: 'all' } }))
        .toMatchObject({ inCommonGround: true, grounding: { groundedAt: 30 } })
    })

    it('grounding is relational: the dyadic lens reads the same acts', () => {
      const three: ParticipantJSON[] = [...twoParticipants, { id: 'p-c', label: 'C' }]
      const row = build([act('act-1', 'p-a', 10), act('act-2', 'p-b', 20)], { participants: three })
      expect(commonGroundBetween(row, 'p-a', 'p-b')).toBe(true)
      expect(commonGroundBetween(row, 'p-a', 'p-c')).toBe(false)
    })
  })
})

describe('describeGroundingPolicy', () => {
  it('says what the measure is, and warns when it cannot be met', () => {
    expect(describeGroundingPolicy({ quorum: 2 }, 3)).toEqual({
      text: 'In common ground: held by at least 2 of 3 participants, with no one in trouble and no one rejecting it.',
      warning: null,
    })
    expect(describeGroundingPolicy({ quorum: 'all' }, 3).text).toContain('all 3 participants')
    expect(describeGroundingPolicy({ quorum: 4 }, 3).warning).toBe('This needs 4 participants and the document has 3: nothing can reach common ground.')
    // 'all' never means fewer than two
    expect(describeGroundingPolicy({ quorum: 'all' }, 1).warning).toContain('needs 2 participants')
  })
})
