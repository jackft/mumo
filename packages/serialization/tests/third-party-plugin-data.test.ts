/**
 * What a plugin nobody at mumo wrote can keep in a document. The stand-in
 * is an argument-mapping plugin: its own annotation types, relation types
 * and entity kinds, none of which core or the file format knows by name.
 * Everything here must survive a save and reload unchanged — live and as
 * pending suggestions — or third-party plugins cannot rely on the document.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { AnnotationStore, pluginUses, recordPluginUse } from '@mumo/core'
import type { AnchorJSON } from '@mumo/core'
import { emitMMEAF, emitMMETF, parseMMEAF, parseMMETF } from '../src/index.js'
import type { PMNodeJSON } from '../src/types.js'

const CLAIM = 'argmap.claim'
const REBUTS = 'argmap.rebuts'
const SCHEME = 'argmap.scheme'

/** One utterance with a marked span, so mark anchors have something to sit on. */
function docWithMark(markId: string): PMNodeJSON {
  return {
    type: 'doc',
    content: [{
      type: 'utterance',
      attrs: { id: 'u1', participant: 'A', startTimeSeconds: 1, endTimeSeconds: 4 },
      content: [
        { type: 'text', text: 'so it must be ' },
        { type: 'text', text: 'seven', marks: [{ type: 'annotation', attrs: { id: markId } }] },
      ],
    }],
  }
}

const reload = (doc: PMNodeJSON, store: AnnotationStore) => parseMMEAF(emitMMEAF(doc, store))
const byId = <T extends { id: string }>(items: T[], id: string): T | undefined => items.find(item => item.id === id)

describe('a third-party plugin\'s data survives save and reload', () => {
  const FEATURES = {
    text: 'the code is seven',
    digits: '7423',            // a string that looks like a number stays a string
    empty: '',
    confidence: 0.75,
    zero: 0,
    disputed: false,
    tags: ['inference', 'numeric'],
    nothing: [] as string[],
    scheme: { name: 'from-authority', premises: [{ id: 'p1', weight: 2 }], open: true },
  }

  const ANCHORS: Record<string, AnchorJSON[]> = {
    unanchored: [],
    timed: [{ type: 'time', start: 1.25, end: 2.5 }],
    utterance: [{ type: 'utterance', uttId: 'u1' }],
    token: [{ type: 'token', tokenId: 't9' }],
    marked: [{ type: 'mark', markId: 'm1' }],
    artifact: [{ type: 'artifact', artifactId: 'art1', pageIndex: 2 }],
    several: [{ type: 'utterance', uttId: 'u1' }, { type: 'time', start: 1, end: 2 }],
    markAndTime: [{ type: 'mark', markId: 'm1' }, { type: 'time', start: 1, end: 2 }],
  }

  for (const [name, anchors] of Object.entries(ANCHORS)) {
    it(`an annotation of its own type, ${name}, keeps its type, anchors and every kind of feature value`, () => {
      const store = new AnnotationStore()
      store.addAnnotation(CLAIM, anchors, FEATURES, 'c1')
      const got = byId(reload(docWithMark('m1'), store).annotations, 'c1')
      expect(got?.type).toBe(CLAIM)
      expect(got?.anchors).toEqual(anchors)
      expect(got?.features).toEqual(FEATURES)
    })
  }

  it('its own relation types survive, between annotations and to and between entities', () => {
    const store = new AnnotationStore()
    store.addAnnotation(CLAIM, [], {}, 'c1')
    store.addAnnotation(CLAIM, [], {}, 'c2')
    store.addEntity(SCHEME, 'from authority', { props: { strength: 2, critical: ['is the source expert?'] } }, 'e1')
    store.addEntity(SCHEME, 'from sign', {}, 'e2')
    store.addRelation(REBUTS, 'c2', 'c1', 'r1')
    store.addRelation('argmap.instantiates', 'c1', 'e1', 'r2')
    store.addRelation('argmap.specialises', 'e2', 'e1', 'r3')
    const got = reload(docWithMark('m1'), store)
    expect(got.relations).toEqual(expect.arrayContaining([
      { id: 'r1', type: REBUTS, source: 'c2', target: 'c1' },
      { id: 'r2', type: 'argmap.instantiates', source: 'c1', target: 'e1' },
      { id: 'r3', type: 'argmap.specialises', source: 'e2', target: 'e1' },
    ]))
    expect(byId(got.entities, 'e1')).toEqual({ id: 'e1', type: SCHEME, name: 'from authority', props: { strength: 2, critical: ['is the source expert?'] } })
  })

  it('pending suggestions about its data survive: adds, edits, removals, relations and entities', () => {
    const store = new AnnotationStore()
    store.addAnnotation(CLAIM, [{ type: 'time', start: 1, end: 2 }], { text: 'live' }, 'c1')
    store.addEntity(SCHEME, 'from sign', {}, 'e1')
    store.addRelation(REBUTS, 'c1', 'e1', 'r1')
    const pendingClaim = { id: 'c2', type: CLAIM, anchors: [{ type: 'word-range' as const, fromWordId: 'w1', toWordId: 'w3' }], features: FEATURES }
    store.addSuggestion({ type: 'annotation:add', annotation: pendingClaim }, 'user:local', undefined, 's1')
    store.addSuggestion({ type: 'annotation:add', annotation: { id: 'c3', type: CLAIM, anchors: [], features: {} } }, 'user:local', undefined, 's2')
    store.addSuggestion({ type: 'annotation:update', annotationId: 'c1', patch: { features: { text: 'edited', scheme: { name: 'x' }, tags: ['a'] } } }, 'user:local', undefined, 's3')
    store.addSuggestion({ type: 'annotation:update', annotationId: 'c1', patch: { anchors: [{ type: 'utterance', uttId: 'u1' }] } }, 'user:local', undefined, 's4')
    store.addSuggestion({ type: 'annotation:delete', annotationId: 'c1' }, 'user:local', undefined, 's5')
    store.addSuggestion({ type: 'relation:add', relation: { id: 'r2', type: REBUTS, source: 'c2', target: 'c1' } }, 'user:local', undefined, 's6')
    store.addSuggestion({ type: 'relation:delete', relationId: 'r1' }, 'user:local', undefined, 's7')
    store.addSuggestion({ type: 'entity:add', entity: { id: 'e2', type: SCHEME, name: 'from analogy', props: { strength: 1, notes: { a: [1, 2] } } } }, 'user:local', undefined, 's8')
    store.addSuggestion({ type: 'entity:update', entityId: 'e1', patch: { name: 'from a sign', props: { strength: 3 } } }, 'user:local', undefined, 's9')
    store.addSuggestion({ type: 'entity:delete', entityId: 'e1' }, 'user:local', undefined, 's10')

    const got = reload(docWithMark('m1'), store).suggestions
    const change = (id: string) => byId(got, id)?.change
    for (const s of store.allSuggestions()) expect(change(s.id), s.id).toEqual(s.change)
  })

  it('its own document data survives in the file itself — a plain .mmeaf, no archive needed', () => {
    const store = new AnnotationStore()
    const settings = { layout: 'tree', weights: [1, 2.5], schemes: { 'from-authority': { enabled: true, note: 'a < b & "c"' } } }
    store.setPluginData('argmap', settings)
    store.setPluginData('other.plugin', { n: 1 })
    const xml = emitMMEAF(docWithMark('m1'), store)
    expect(parseMMEAF(xml).pluginData).toEqual({ argmap: settings, 'other.plugin': { n: 1 } })
    // …and loads back into a store as it was.
    const again = new AnnotationStore()
    for (const [pluginId, blob] of Object.entries(parseMMEAF(xml).pluginData)) again.setPluginData(pluginId, blob)
    expect(again.getPluginData('argmap')).toEqual(settings)
  })

  it('a document with no plugin data writes no plugin-data section', () => {
    expect(emitMMEAF(docWithMark('m1'), new AnnotationStore())).not.toContain('mm:plugin_data')
  })
})

describe('a template', () => {
  it('carries a plugin\'s settings and entities along with the tiers', () => {
    const store = new AnnotationStore()
    store.addTier('moves')
    store.addEntity(SCHEME, 'from authority', {}, 'e1')
    store.setPluginData('argmap', { layout: 'tree' })
    const got = parseMMETF(emitMMETF(store))
    expect(got.tiers.map(t => t.name)).toEqual(['moves'])
    expect(got.entities.map(e => e.id)).toEqual(['e1'])
    expect(got.pluginData).toEqual({ argmap: { layout: 'tree' } })
  })
})

// The same kind of document, read from Python: pymumo/tests/test_plugin_data.py
// checks this file. Regenerate with UPDATE_PLUGIN_FIXTURE=1.
describe('the fixture pymumo reads', () => {
  it('holds a third-party plugin\'s annotations, tier events, relations, entities and settings', () => {
    const store = new AnnotationStore()
    const tier = store.addTier('moves')
    store.addAnnotation('concede', [{ type: 'time', start: 2, end: 3 }], { tierId: tier.id, strength: 2, about: { claim: 'c1' } }, 'ev1')
    store.addAnnotation(CLAIM, [{ type: 'time', start: 1.25, end: 2.5 }], { text: 'the code is seven', confidence: 0.75, tags: ['inference'] }, 'c1')
    store.addAnnotation(CLAIM, [], { text: 'no it is not', disputed: true }, 'c2')
    store.addAnnotation(CLAIM, [{ type: 'mark', markId: 'm1' }], { text: 'seven' }, 'c3')
    store.addEntity(SCHEME, 'from authority', { props: { strength: 2 } }, 'e1')
    store.addRelation(REBUTS, 'c2', 'c1', 'r1')
    store.addRelation('argmap.instantiates', 'c1', 'e1', 'r2')
    store.setPluginData('argmap', { layout: 'tree', weights: [1, 2.5] })
    // What the plugin host notes as the plugin writes: who wrote, at which
    // version, and which types.
    for (const type of [CLAIM, SCHEME, REBUTS, 'argmap.instantiates']) recordPluginUse(store, 'argmap', '1.2.0', type)
    const xml = emitMMEAF(docWithMark('m1'), store)
    const got = parseMMEAF(xml)
    const reopened = new AnnotationStore()
    for (const [pluginId, blob] of Object.entries(got.pluginData)) reopened.setPluginData(pluginId, blob)
    expect(pluginUses(reopened)).toEqual({ argmap: { version: '1.2.0', types: ['argmap.claim', 'argmap.instantiates', 'argmap.rebuts', 'argmap.scheme'] } })
    expect(byId(got.annotations, 'ev1')?.features).toMatchObject({ strength: 2, about: { claim: 'c1' } })
    expect(got.annotations.filter(a => a.type === CLAIM).map(a => a.id).sort()).toEqual(['c1', 'c2', 'c3'])
    const fixturePath = resolve(process.cwd(), 'pymumo/tests/data/third_party_plugin.mmeaf')
    if (process.env['UPDATE_PLUGIN_FIXTURE'] === '1') writeFileSync(fixturePath, xml)
    // The file pymumo reads IS what this code writes today (the save date
    // aside): a change to the writer fails here until the fixture is
    // regenerated, so the two languages are always tested on the same file.
    const undated = (text: string) => text.replace(/ DATE="[^"]*"/, '')
    expect(undated(readFileSync(fixturePath, 'utf8')), 'fixture is stale: rerun with UPDATE_PLUGIN_FIXTURE=1').toBe(undated(xml))
  })
})
