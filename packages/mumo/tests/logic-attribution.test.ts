import { describe, it, expect } from 'vitest'
import { AnnotationStore, schema, newId } from '@mumo/core'
import { INTERPRETATION_TYPE, FEATURE_TERM, REL_PERFORMED_BY, REL_REALIZES, T } from '@mumo/symbolic'
import { annGroundingByAnnId, computationsByParticipant } from '../src/logic/attribution.js'

function utt(participant: string, text: string, marks: Array<{ at: number; len: number }> = []) {
  if (marks.length === 0) return { node: schema.node('utterance', { id: newId(), participant }, schema.text(text)), markIds: [] as string[] }
  const sorted = [...marks].sort((a, b) => a.at - b.at)
  const content = []
  const markIds: string[] = []
  let pos = 0
  for (const m of sorted) {
    if (m.at > pos) content.push(schema.text(text.slice(pos, m.at)))
    const markId = newId()
    markIds.push(markId)
    content.push(schema.text(text.slice(m.at, m.at + m.len), [schema.marks['annotation']!.create({ id: markId })]))
    pos = m.at + m.len
  }
  if (pos < text.length) content.push(schema.text(text.slice(pos)))
  return { node: schema.node('utterance', { id: newId(), participant }, content), markIds }
}

describe('computationsByParticipant: who attested a computation, derived from real data', () => {
  it('resolves time and utterance anchors without inventing transcript marks', () => {
    const store = new AnnotationStore()
    const utteranceId = newId()
    const doc = schema.node('doc', null, [
      schema.node('utterance', {
        id: utteranceId,
        participant: 'DIR',
        startTimeSeconds: 20,
        endTimeSeconds: 30,
      }, schema.text('the default code is seven four two three')),
    ])
    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'time', start: 24, end: 25 }], {}, 'time-cell')
    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'utterance', uttId: utteranceId }], {}, 'utt-cell')

    expect(annGroundingByAnnId(doc, store)).toEqual(new Map([
      ['time-cell', { participant: 'DIR', atSeconds: 24, transcriptOrder: 0, utteranceId, utteranceText: 'the default code is seven four two three' }],
      ['utt-cell', { participant: 'DIR', atSeconds: 20, transcriptOrder: 0, utteranceId, utteranceText: 'the default code is seven four two three' }],
    ]))
  })

  it('attributes an interpretation to the participant whose utterance it is anchored in', () => {
    const store = new AnnotationStore()
    const rule = store.addEntity('rule', 'rule-broken7')

    const stated = utt('DIR', 'eight four two three', [{ at: 0, len: 21 }])
    const doc = schema.node('doc', null, [stated.node])

    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'mark', markId: stated.markIds[0]! }],
      { [FEATURE_TERM]: T.lit(8423) }, 'interp-1')
    const participant = store.addParticipant('DIR')
    store.addRelation(REL_REALIZES, 'interp-1', rule.id)
    store.addRelation(REL_PERFORMED_BY, 'interp-1', participant.id)

    expect(computationsByParticipant(doc, store)).toEqual([
      { participant: 'DIR', rule: 'rule-broken7', count: 1 },
    ])
  })

  it('tallies across multiple participants and rules', () => {
    const store = new AnnotationStore()
    const ruleBroken = store.addEntity('rule', 'rule-broken7')
    const ruleRound = store.addEntity('rule', 'rule-round')
    const dir = store.addParticipant('DIR')
    const act = store.addParticipant('ACT')

    const dir1 = utt('DIR', 'eight four two three', [{ at: 0, len: 21 }])
    const dir2 = utt('DIR', 'nine five three four', [{ at: 0, len: 21 }])
    const act1 = utt('ACT', 'okay so it was eight', [{ at: 15, len: 5 }])
    const doc = schema.node('doc', null, [dir1.node, dir2.node, act1.node])

    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'mark', markId: dir1.markIds[0]! }], { [FEATURE_TERM]: T.lit(1) }, 'i1')
    store.addRelation(REL_REALIZES, 'i1', ruleBroken.id)
    store.addRelation(REL_PERFORMED_BY, 'i1', dir.id)
    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'mark', markId: dir2.markIds[0]! }], { [FEATURE_TERM]: T.lit(2) }, 'i2')
    store.addRelation(REL_REALIZES, 'i2', ruleRound.id)
    store.addRelation(REL_PERFORMED_BY, 'i2', dir.id)
    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'mark', markId: act1.markIds[0]! }], { [FEATURE_TERM]: T.lit(3) }, 'i3')
    store.addRelation(REL_REALIZES, 'i3', ruleBroken.id)
    store.addRelation(REL_PERFORMED_BY, 'i3', act.id)

    expect(computationsByParticipant(doc, store)).toEqual([
      { participant: 'ACT', rule: 'rule-broken7', count: 1 },
      { participant: 'DIR', rule: 'rule-broken7', count: 1 },
      { participant: 'DIR', rule: 'rule-round', count: 1 },
    ])
  })

  it('an interpretation with no realizes relation groups under "(unspecified)"', () => {
    const store = new AnnotationStore()
    const dir1 = utt('DIR', 'eight four two three', [{ at: 0, len: 21 }])
    const doc = schema.node('doc', null, [dir1.node])
    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'mark', markId: dir1.markIds[0]! }], { [FEATURE_TERM]: T.lit(1) }, 'i1')

    expect(computationsByParticipant(doc, store)).toEqual([
      { participant: '(unattributed)', rule: '(unspecified)', count: 1 },
    ])
  })

  it('non-interpretation annotations (plain mentions) are not counted', () => {
    const store = new AnnotationStore()
    const dir1 = utt('DIR', 'the seven key', [{ at: 4, len: 9 }])
    const doc = schema.node('doc', null, [dir1.node])
    store.addAnnotation('mention', [{ type: 'mark', markId: dir1.markIds[0]! }], {}, 'm1')

    expect(computationsByParticipant(doc, store)).toEqual([])
  })
})
