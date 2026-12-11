// The grounding rules' edge cases, as a second document pymumo re-derives
// (the first is game13). Built here, saved, reloaded, and read by BOTH
// implementations from the same file:
//   - acts at no known moment (untimed: they introduce nothing, yet count
//     as "before everything");
//   - an act by a participant who was later deleted (counts for no one);
//   - an untimed replacing act (names the replacement, does not date it);
//   - an act said in an utterance that has no time yet (said, but undated);
//   - a quorum of 'all'.
// UPDATE_GROUNDING_EDGES=1 rewrites the document and the readings.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AnnotationStore, schema } from '@mumo/core'
import { GROUNDING_POLICY_KEY, logicFileSection } from '@mumo/plugin-logic'
import { applyStoreExtra, emitMMEAF, packMumo, parseMMEAF, unpackMumo } from '@mumo/serialization'
import { buildEvalEnv } from '@mumo/symbolic-parser'
import { FEATURE_TERM, T } from '@mumo/core'
import { FEATURE_ACT, FEATURE_EPISTEMIC_STATUS, FEATURE_NAME, FEATURE_PARTICIPANT, FEATURE_REPLACES, FEATURE_SOURCE, FEATURE_TARGET, GROUNDING_ACT_TYPE, INTERPRETATION_TYPE } from '@mumo/plugin-logic'
import type { AnchorJSON, ID } from '@mumo/core'
import { annAnchoringByAnnId } from '@mumo/plugin-logic'
import { buildLogicModel, storedGroundingPolicy } from '@mumo/plugin-logic'
import { groundingReadings } from './helpers/grounding-readings.js'

const documentPath = resolve(process.cwd(), 'pymumo/tests/data/grounding_edges.mumo')
const readingsPath = resolve(process.cwd(), 'pymumo/tests/data/grounding_edges.json')

function build(): { doc: unknown; store: AnnotationStore } {
  const store = new AnnotationStore()
  const a = store.addParticipant('A')
  const b = store.addParticipant('B')
  const gone = store.addParticipant('GONE')
  const marked = (id: string, participant: string, text: string, times: [number, number] | null) =>
    schema.node('utterance', { id: `u-${id}`, participant, startTimeSeconds: times?.[0] ?? null, endTimeSeconds: times?.[1] ?? null },
      schema.text(text, [schema.marks['annotation']!.create({ id: `m-${id}` })]))
  const doc = schema.node('doc', null, [
    marked('blue', 'A', 'it is blue', [10, 12]),
    marked('okay', 'B', 'okay', [14, 15]),
    marked('green', 'A', 'no, green', [20, 21]),
    marked('green-okay', 'B', 'green, okay', [22, 23]),
    marked('amber', 'A', 'maybe amber', null),
    marked('amber-okay', 'B', 'amber, sure', [30, 31]),
  ])
  const cell = (name: string, value: string, status?: string) => store.addAnnotation(INTERPRETATION_TYPE, [], {
    [FEATURE_SOURCE]: `${name} = "${value}"`, [FEATURE_NAME]: name, [FEATURE_TERM]: T.lit(value),
    ...(status ? { [FEATURE_EPISTEMIC_STATUS]: status } : {}),
  }, `cell-${name}`)
  const act = (id: string, target: string, participant: ID, kind: string | null, anchors: AnchorJSON[], replaces?: string) =>
    store.addAnnotation(GROUNDING_ACT_TYPE, anchors, {
      [FEATURE_TARGET]: `cell-${target}`, [FEATURE_PARTICIPANT]: participant,
      ...(kind ? { [FEATURE_ACT]: kind } : {}),
      ...(replaces ? { [FEATURE_REPLACES]: `cell-${replaces}` } : {}),
    }, id)
  const at = (id: string): AnchorJSON[] => [{ type: 'mark', markId: `m-${id}` }]

  cell('red', 'red', 'inferred')
  cell('blue', 'blue')
  cell('green', 'green')
  cell('amber', 'amber')
  // red: A holds it at no known moment — B's timed, unkinded act is then
  // the earliest timed positive act, so B introduced it.
  act('act-red-a', 'red', a.id, null, [])
  act('act-red-b', 'red', b.id, null, at('okay'))
  // blue: introduced, acknowledged, acknowledged by someone since deleted,
  // then trouble at no known moment.
  act('act-blue-a', 'blue', a.id, 'introduce', at('blue'))
  act('act-blue-b', 'blue', b.id, 'acknowledge', at('okay'))
  act('act-blue-gone', 'blue', gone.id, 'acknowledge', [{ type: 'time', start: 16, end: 16 }])
  act('act-blue-hm', 'blue', b.id, 'trouble', [])
  // green replaces blue (timed, both participants) and red (untimed).
  act('act-green-a', 'green', a.id, 'introduce', at('green'), 'blue')
  act('act-green-b', 'green', b.id, 'acknowledge', at('green-okay'), 'blue')
  act('act-green-over-red', 'green', a.id, 'acknowledge', [], 'red')
  // amber: A says it in an utterance nobody has timed yet.
  act('act-amber-a', 'amber', a.id, 'introduce', at('amber'))
  act('act-amber-b', 'amber', b.id, 'acknowledge', at('amber-okay'))
  store.removeParticipant(gone.id)
  store.setPluginData(GROUNDING_POLICY_KEY, { quorum: 'all' })
  return { doc: doc.toJSON(), store }
}

function readingsOf(file: Uint8Array): unknown {
  const unpacked = unpackMumo(file)
  const parsed = parseMMEAF(unpacked.mmeaf, { annotationSections: [logicFileSection] })
  const store = new AnnotationStore()
  store.loadJSON({ annotations: parsed.annotations, relations: parsed.relations, tiers: parsed.tiers, participants: parsed.participants, entities: parsed.entities, pluginData: parsed.pluginData })
  applyStoreExtra(store, unpacked.storeExtra)
  const model = buildLogicModel({
    annotations: store.allAnnotations(), relations: store.allRelations(), participants: store.allParticipants(),
    entities: store.allEntities(), tiers: store.allTiers(),
    anchoringByAnnotationId: annAnchoringByAnnId(schema.nodeFromJSON(parsed.doc), store),
    env: buildEvalEnv(store), formatValue: value => JSON.stringify(value),
    policy: storedGroundingPolicy(store),
  })
  return groundingReadings(model)
}

describe('grounding edge cases (shared with pymumo)', () => {
  it('reads the edge-case document the way pymumo must', () => {
    if (process.env['UPDATE_GROUNDING_EDGES'] === '1') {
      const { doc, store } = build()
      const file = packMumo({ mmeaf: emitMMEAF(doc as Parameters<typeof emitMMEAF>[0], store, { annotationSections: [logicFileSection] }), artifacts: [] })
      writeFileSync(documentPath, file)
      writeFileSync(readingsPath, `${JSON.stringify(readingsOf(file), null, 2)}\n`)
    }
    expect(existsSync(documentPath), 'run with UPDATE_GROUNDING_EDGES=1 to build the fixture').toBe(true)
    const readings = readingsOf(readFileSync(documentPath)) as {
      quorum: number
      acts: Array<{ act_id: string; cell: string; participant: string | null; act: string; mode: string; phase: string; at_s: number | null; computed: boolean }>
      measures: Array<Record<string, unknown> & { cell: string }>
    }
    expect(readings).toEqual(JSON.parse(readFileSync(readingsPath, 'utf8')))

    const act = (id: string, cell: string) => readings.acts.find(candidate => candidate.act_id === id && candidate.cell === cell)!
    const measure = (cell: string) => readings.measures.find(candidate => candidate.cell === cell)!
    // 'all' of the two participants left
    expect(readings.quorum).toBe(2)
    // An act at no known moment introduces nothing: the timed act
    // introduced it (and worked it out — red is inferred).
    expect(act('act-red-a', 'red')).toMatchObject({ mode: 'untimed', at_s: null, act: 'acknowledge', phase: 'accepts', computed: false })
    expect(act('act-red-b', 'red')).toMatchObject({ at_s: 14, act: 'introduce', phase: 'presents', computed: true })
    expect(measure('red')).toMatchObject({ introduced_by: ['B'], introduced_at: 14, replaced_by: 'green', replaced_at: null })
    // The deleted participant's act counts for no one.
    expect(act('act-blue-gone', 'blue')).toMatchObject({ participant: null, at_s: 16 })
    // Untimed trouble counts as before everything: B stands in trouble from
    // the first known moment until B's acknowledgement.
    expect(measure('blue')).toMatchObject({
      grounded_at: 14, trouble_count: 1, trouble_at: 10, trouble_s: 4, replaced_by: 'green', replaced_at: 20, dropped_at: 22,
    })
    // Said in an untimed utterance: said, by A, at no known moment.
    expect(act('act-amber-a', 'amber')).toMatchObject({ participant: 'A', mode: 'said', at_s: null, act: 'introduce', phase: 'presents' })
    expect(measure('amber')).toMatchObject({ state: 'cg', introduced_by: ['A'], introduced_at: null, grounded_at: 30 })
    expect(measure('green')).toMatchObject({ state: 'cg', introduced_by: ['A'], grounded_at: 22 })
  })
})
