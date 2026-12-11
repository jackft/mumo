import { describe, it, expect } from 'vitest'
import { AnnotationStore, schema, newId } from '@mumo/core'
import { FEATURE_TERM, T } from '@mumo/core'
import { FEATURE_EPISTEMIC_STATUS, FEATURE_PARTICIPANT, FEATURE_TARGET, GROUNDING_ACT_TYPE, INTERPRETATION_TYPE, REL_REALIZES } from '../src/vocabulary.js'
import { annAnchoringByAnnId, computationsByParticipant } from '../src/index.js'

/** Make `participantId` the one who derived the cell: the cell is marked
 *  inferred and they present it, right where it is anchored. */
function computedBy(store: AnnotationStore, cellId: string, participantId: string): void {
  const cell = store.getAnnotation(cellId)!
  store.updateAnnotation(cellId, { features: { [FEATURE_EPISTEMIC_STATUS]: 'inferred' } })
  store.addAnnotation(GROUNDING_ACT_TYPE, cell.anchors, { [FEATURE_TARGET]: cellId, [FEATURE_PARTICIPANT]: participantId })
}

// Timed: an act said in an utterance without times is untimed, and an
// untimed act introduces nothing.
let clock = 0
function utt(participant: string, text: string, marks: Array<{ at: number; len: number }> = []) {
  const times = { startTimeSeconds: clock++, endTimeSeconds: clock }
  if (marks.length === 0) return { node: schema.node('utterance', { id: newId(), participant, ...times }, schema.text(text)), markIds: [] as string[] }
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
  return { node: schema.node('utterance', { id: newId(), participant, ...times }, content), markIds }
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
    store.addAnnotation('note', [{ type: 'time', start: 24, end: 25 }], {}, 'time-cell')
    store.addAnnotation('note', [{ type: 'utterance', uttId: utteranceId }], {}, 'utt-cell')

    expect(annAnchoringByAnnId(doc, store)).toEqual(new Map([
      ['time-cell', { participant: 'DIR', atSeconds: 24, transcriptOrder: 0, utteranceId, utteranceText: 'the default code is seven four two three' }],
      ['utt-cell', { participant: 'DIR', atSeconds: 20, transcriptOrder: 0, utteranceId, utteranceText: 'the default code is seven four two three' }],
    ]))
  })

  it('an utterance without times anchors what is said in it at no known moment — not at zero', () => {
    const store = new AnnotationStore()
    const doc = schema.node('doc', null, [schema.node('utterance', { id: 'u', participant: 'DIR' }, schema.text('seven'))])
    store.addAnnotation('note', [{ type: 'utterance', uttId: 'u' }], {}, 'said')
    store.addAnnotation('note', [{ type: 'time', start: 0, end: 0 }], {}, 'at-zero')
    const anchoring = annAnchoringByAnnId(doc, store)
    expect(anchoring.get('said')).toMatchObject({ participant: 'DIR', atSeconds: null })
    // and an untimed utterance contains no moment
    expect(anchoring.get('at-zero')).toEqual({ participant: '', atSeconds: 0 })
  })

  it('an act is where what it was said at is: a textlet, or a record of an utterance', () => {
    const store = new AnnotationStore()
    const said = utt('ACT', 'okay eight', [{ at: 5, len: 5 }])
    const doc = schema.node('doc', null, [
      schema.node('utterance', { ...said.node.attrs, startTimeSeconds: 20, endTimeSeconds: 21 }, said.node.content),
    ])
    const uttId = said.node.attrs['id'] as string
    store.addAnnotation(INTERPRETATION_TYPE, [], {}, 'cell')
    store.addAnnotation('textlet', [{ type: 'mark', markId: said.markIds[0]! }], {}, 'textlet')
    store.addAnnotation('utterance', [{ type: 'utterance', uttId }], { utteranceId: uttId }, 'whole')
    store.addAnnotation(GROUNDING_ACT_TYPE, [], { [FEATURE_TARGET]: 'cell', said: 'textlet' }, 'on-words')
    store.addAnnotation(GROUNDING_ACT_TYPE, [], { [FEATURE_TARGET]: 'cell', said: 'whole' }, 'on-utterance')
    store.addAnnotation(GROUNDING_ACT_TYPE, [], { [FEATURE_TARGET]: 'cell', said: 'gone' }, 'dangling')
    const anchoring = annAnchoringByAnnId(doc, store)
    expect(anchoring.get('on-words')).toMatchObject({ participant: 'ACT', atSeconds: 20, markId: said.markIds[0], utteranceId: uttId })
    expect(anchoring.get('on-utterance')).toMatchObject({ participant: 'ACT', atSeconds: 20, utteranceId: uttId })
    expect(anchoring.get('on-utterance')).not.toHaveProperty('markId')
    expect(anchoring.has('dangling')).toBe(false)
    expect(anchoring.get('cell')).toMatchObject({ participant: 'ACT', atSeconds: 20 })
  })

  it('a proposition sits where its first grounding act is — never at an anchor of its own', () => {
    const store = new AnnotationStore()
    const dir = store.addParticipant('DIR')
    const act = store.addParticipant('ACT')
    const early = utt('DIR', 'eight four two three', [{ at: 0, len: 5 }])
    const late = utt('ACT', 'okay eight', [{ at: 5, len: 5 }])
    const doc = schema.node('doc', null, [
      schema.node('utterance', { ...early.node.attrs, startTimeSeconds: 10, endTimeSeconds: 12 }, early.node.content),
      schema.node('utterance', { ...late.node.attrs, startTimeSeconds: 20, endTimeSeconds: 21 }, late.node.content),
    ])
    // its own stored anchor (the later utterance) is ignored
    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'mark', markId: late.markIds[0]! }], {}, 'cell')
    expect(annAnchoringByAnnId(doc, store).has('cell')).toBe(false)          // no grounding yet: unanchored
    store.addAnnotation(GROUNDING_ACT_TYPE, [{ type: 'mark', markId: late.markIds[0]! }], { [FEATURE_TARGET]: 'cell', [FEATURE_PARTICIPANT]: act.id })
    expect(annAnchoringByAnnId(doc, store).get('cell')).toMatchObject({ participant: 'ACT', atSeconds: 20, markId: late.markIds[0] })
    // an earlier positive act takes over; an even earlier NEGATIVE one does not
    store.addAnnotation(GROUNDING_ACT_TYPE, [{ type: 'mark', markId: early.markIds[0]! }], { [FEATURE_TARGET]: 'cell', [FEATURE_PARTICIPANT]: dir.id })
    store.addAnnotation(GROUNDING_ACT_TYPE, [{ type: 'time', start: 1, end: 1 }], { [FEATURE_TARGET]: 'cell', [FEATURE_PARTICIPANT]: act.id, stance: 'disputes' })
    expect(annAnchoringByAnnId(doc, store).get('cell')).toMatchObject({ participant: 'DIR', atSeconds: 10, markId: early.markIds[0] })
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
    computedBy(store, 'interp-1', participant.id)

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
    computedBy(store, 'i1', dir.id)
    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'mark', markId: dir2.markIds[0]! }], { [FEATURE_TERM]: T.lit(2) }, 'i2')
    store.addRelation(REL_REALIZES, 'i2', ruleRound.id)
    computedBy(store, 'i2', dir.id)
    store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'mark', markId: act1.markIds[0]! }], { [FEATURE_TERM]: T.lit(3) }, 'i3')
    store.addRelation(REL_REALIZES, 'i3', ruleBroken.id)
    computedBy(store, 'i3', act.id)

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

describe('annAnchoringByAnnId over pending suggestions (change tracking)', () => {
  it('places a suggested act by the words it will cover, and its suggested proposition with it', () => {
    const store = new AnnotationStore()
    const said = utt('DIR', 'the code is seven four')
    const doc = schema.node('doc', null, [said.node])
    const utteranceId = said.node.attrs['id'] as string
    const cell = { id: 'cell', type: INTERPRETATION_TYPE, anchors: [], features: {} }
    const act = {
      id: 'act', type: GROUNDING_ACT_TYPE, features: { [FEATURE_TARGET]: 'cell' },
      anchors: [{ type: 'word-range' as const, fromWordId: 'w3', toWordId: 'w4' }],
    }
    // Neither is in the store: both are only suggested.
    expect(annAnchoringByAnnId(doc, store).size).toBe(0)
    const anchoring = annAnchoringByAnnId(doc, store, {
      annotations: [cell, act],
      textAt: anchor => (anchor.type === 'word-range' ? { utteranceId, text: 'seven four' } : null),
    })
    expect(anchoring.get('act')).toMatchObject({ participant: 'DIR', utteranceId, text: 'seven four', atSeconds: said.node.attrs['startTimeSeconds'] })
    expect(anchoring.get('cell')).toMatchObject({ participant: 'DIR', utteranceId })
  })

  it('leaves a word range unanchored when nothing can resolve it', () => {
    const store = new AnnotationStore()
    const doc = schema.node('doc', null, [utt('DIR', 'hello').node])
    const act = { id: 'act', type: GROUNDING_ACT_TYPE, features: {}, anchors: [{ type: 'word-range' as const, fromWordId: 'a', toWordId: 'b' }] }
    expect(annAnchoringByAnnId(doc, store, { annotations: [act] }).has('act')).toBe(false)
  })
})
