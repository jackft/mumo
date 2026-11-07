import { describe, it, expect } from 'vitest'
import { AnnotationStore, MumoContext, newId, schema } from '../src/index.js'
import type { SlotInstanceJSON, PatternSchemaJSON, ID } from '../src/types.js'

// A recursive schema defined inline — plain data over the generic engine, the same way
// an app or template would define it. Nothing here is special-cased in core.
const SCHEMA_ID = 'ps-seq'
const SLOT_TURNS = 'slot-turns'
const SLOT_PRE = 'slot-pre'
const SLOT_INSERT = 'slot-insert'
const SLOT_POST = 'slot-post'
const METRIC_POSITION = 'metric-position'
const METRIC_TYPE = 'metric-type'
const POSITION_CV = 'cv-position'

function seedSchema(store: AnnotationStore): void {
  store.addVocabulary('position', [
    { id: 'cve-fb', value: 'Fb', abbrev: 'Fb' },
    { id: 'cve-sb', value: 'Sb', abbrev: 'Sb' },
    { id: 'cve-fpursuit', value: 'Fpursuit', abbrev: 'Fpursuit' },
  ], POSITION_CV)
  const seq: Omit<PatternSchemaJSON, 'id'> = {
    name: 'Sequence',
    slots: [
      { id: SLOT_TURNS, name: 'turns', anchorKind: 'utterance', variadic: true, required: true,
        metrics: [{ id: METRIC_POSITION, name: 'position', type: 'categorical', vocabularyId: POSITION_CV }] },
      { id: SLOT_PRE,    name: 'pre',    anchorKind: 'pattern', variadic: true, metrics: [{ id: METRIC_TYPE, name: 'type', type: 'categorical' }] },
      { id: SLOT_INSERT, name: 'insert', anchorKind: 'pattern', variadic: true, metrics: [{ id: METRIC_TYPE, name: 'type', type: 'categorical' }] },
      { id: SLOT_POST,   name: 'post',   anchorKind: 'pattern', variadic: true, metrics: [{ id: METRIC_TYPE, name: 'type', type: 'categorical' }] },
    ],
  }
  store.addPatternSchema(seq, SCHEMA_ID)
}

function makeDoc(utts: Array<{ id: ID; start: number; end: number; text: string }>) {
  return schema.nodeFromJSON({
    type: 'doc',
    content: utts.map(u => ({
      type: 'utterance',
      attrs: { id: u.id, participant: 'A', startTimeSeconds: u.start, endTimeSeconds: u.end },
      content: [{ type: 'text', text: u.text }],
    })),
  })
}

function turnFill(store: AnnotationStore, uttId: ID, position?: string): SlotInstanceJSON {
  const ann = store.addAnnotation('utterance', [], { utteranceId: uttId })
  return {
    id: newId(), schemaSlotId: SLOT_TURNS, annotationId: ann.id,
    metrics: position ? [{ schemaId: METRIC_POSITION, value: position }] : [],
  }
}

function patternFill(store: AnnotationStore, slotSchemaId: ID, childPatternId: ID, type?: string): SlotInstanceJSON {
  const ann = store.addAnnotation('pattern', [], { patternId: childPatternId })
  return {
    id: newId(), schemaSlotId: slotSchemaId, annotationId: ann.id,
    metrics: type ? [{ schemaId: METRIC_TYPE, value: type }] : [],
  }
}

/** Build a 3-level nest:
 *  root:   fpp(u1) spp(u6)  + pre(child A) + insert(child B, type repair)
 *  childA: fpp(u0)                                       — pre-expansion
 *  childB: fpp(u2) spp(u5)  + insert(child C)            — repair exchange
 *  childC: fpp(u3) spp(u4)                               — nested insert of the repair
 */
function buildNest() {
  const store = new AnnotationStore()
  seedSchema(store)

  const u = ['u0', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6']
  const doc = makeDoc(u.map((id, i) => ({ id, start: i, end: i + 0.9, text: `turn ${i}` })))

  const childC = store.addPattern(SCHEMA_ID, [turnFill(store, 'u3', 'Fb'), turnFill(store, 'u4', 'Sb')])
  const childB = store.addPattern(SCHEMA_ID, [
    turnFill(store, 'u2', 'Fb'),
    turnFill(store, 'u5', 'Sb'),
    patternFill(store, SLOT_INSERT, childC.id),
  ])
  const childA = store.addPattern(SCHEMA_ID, [turnFill(store, 'u0', 'Fb')])
  const root = store.addPattern(SCHEMA_ID, [
    turnFill(store, 'u1', 'Fb'),
    turnFill(store, 'u6', 'Sb'),
    patternFill(store, SLOT_PRE, childA.id),
    patternFill(store, SLOT_INSERT, childB.id, 'repair'),
  ])

  const ctx = new MumoContext(doc, store)
  return { store, ctx, root, childA, childB, childC }
}

describe('inline recursive schema', () => {
  it('registers schema and vocabulary', () => {
    const store = new AnnotationStore()
    seedSchema(store)
    expect(store.allPatternSchemas().filter(s => s.id === SCHEMA_ID)).toHaveLength(1)
    const posCv = store.allVocabularies().find(v => v.name === 'position')
    expect(posCv?.entries.map(e => e.value)).toEqual(['Fb', 'Sb', 'Fpursuit'])
    const seq = store.getPatternSchema(SCHEMA_ID)!
    expect(seq.slots.map(s => s.name)).toEqual(['turns', 'pre', 'insert', 'post'])
    expect(seq.slots.every(s => s.variadic)).toBe(true)
  })
})

describe('sequence queries', () => {
  it('PatternView.time rolls up through nested pattern refs', () => {
    const { ctx, root } = buildNest()
    const t = ctx.pattern(root.id)!.time
    // root spans u0 (via pre childA) .. u6
    expect(t).toEqual({ start: 0, end: 6.9 })
  })

  it('nested() and parent() walk the nest', () => {
    const { ctx, root, childA, childB, childC } = buildNest()
    const rootView = ctx.pattern(root.id)!
    expect(rootView.nested().map(p => p.id).sort()).toEqual([childA.id, childB.id].sort())
    expect(rootView.nested('pre').map(p => p.id)).toEqual([childA.id])
    expect(rootView.nested('insert').map(p => p.id)).toEqual([childB.id])

    const cView = ctx.pattern(childC.id)!
    expect(cView.parent()?.pattern.id).toBe(childB.id)
    expect(cView.root().id).toBe(root.id)
    expect(ctx.pattern(root.id)!.parent()).toBeNull()
  })

  it('sequenceTreeFor finds the full tree from any member turn', () => {
    const { ctx, root, childB, childC } = buildNest()
    const trees = ctx.sequenceTreeFor('u4') // deepest turn, in childC
    expect(trees).toHaveLength(1)
    const tree = trees[0]!
    expect(tree.pattern.id).toBe(root.id)
    expect(tree.turns.map(s => s.annotation!.features['utteranceId'])).toEqual(['u1', 'u6'])
    const insertExp = tree.expansions.find(e => e.node.pattern.id === childB.id)!
    expect(insertExp.slotName).toBe('insert')
    expect(insertExp.fill.metric('type')).toBe('repair')
    const inner = insertExp.node.expansions[0]!
    expect(inner.node.pattern.id).toBe(childC.id)
  })

  it('allTurnsOf flattens chronologically with depth and path', () => {
    const { ctx, root } = buildNest()
    const turns = ctx.allTurnsOf(root.id, { recursive: true })
    expect(turns.map(t => t.slot.annotation!.features['utteranceId']))
      .toEqual(['u0', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6'])
    expect(turns.map(t => t.slot.metric('position'))).toEqual(['Fb', 'Fb', 'Fb', 'Fb', 'Sb', 'Sb', 'Sb'])
    const u3 = turns.find(t => t.slot.annotation!.features['utteranceId'] === 'u3')!
    expect(u3.depth).toBe(2)
    expect(u3.path).toEqual(['insert', 'insert'])
    // non-recursive stays at the root level
    expect(ctx.allTurnsOf(root.id).map(t => t.slot.annotation!.features['utteranceId'])).toEqual(['u1', 'u6'])
  })

  it('turnsWithMetric and nestedWithMetric', () => {
    const { ctx, childB } = buildNest()
    const fbs = ctx.turnsWithMetric('position', 'Fb')
    expect(fbs.map(t => t.slot.annotation!.features['utteranceId'])).toEqual(['u0', 'u1', 'u2', 'u3'])
    const repairs = ctx.nestedWithMetric('type', 'repair')
    expect(repairs.map(p => p.id)).toEqual([childB.id])
  })

  it('survives reference cycles without hanging', () => {
    const store = new AnnotationStore()
    seedSchema(store)
    const doc = makeDoc([{ id: 'u1', start: 0, end: 1, text: 'x' }])
    const a = store.addPattern(SCHEMA_ID, [])
    const b = store.addPattern(SCHEMA_ID, [turnFill(store, 'u1', 'Fb')])
    store.updatePattern(a.id, { slots: [patternFill(store, SLOT_POST, b.id)] })
    store.updatePattern(b.id, { slots: [...store.getPattern(b.id)!.slots, patternFill(store, SLOT_POST, a.id)] })
    const ctx = new MumoContext(doc, store)
    expect(ctx.pattern(a.id)!.time).toEqual({ start: 0, end: 1 })
    expect(ctx.allTurnsOf(a.id, { recursive: true })).toHaveLength(1)
    expect(ctx.sequenceTreeFor('u1').length).toBeGreaterThan(0)
  })
})
