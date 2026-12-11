import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { AnnotationStore, REL_MENTIONS } from '@mumo/core'
import { argRelationType, usesRelationType } from '@mumo/core'
import { INTERPRETATION_TYPE, REL_SUPPORTED_BY } from '../src/vocabulary.js'
import { buildEntityViews } from '../src/index.js'

describe('entity appearances', () => {
  it('collects what was said, shown, done and written about an entity, in time order', () => {
    const store = new AnnotationStore(new Y.Doc())
    const seven = store.addEntity('button', 'button-7')
    const other = store.addEntity('button', 'button-8')
    const said = store.addAnnotation('mention', [{ type: 'mark', markId: 'm1' }], {})
    const shown = store.addAnnotation('artifact-grounding', [{ type: 'artifact', artifactId: 'manual', selector: { type: 'text', exact: 'If the 7 key is broken', start: 0, end: 22, regions: [] } }], {})
    const press = store.addAnnotation('press', [{ type: 'time', start: 32.8, end: 32.8 }], { tierId: 'tier-press', predicate: 'press', button: '7' })
    const cell = store.addAnnotation(INTERPRETATION_TYPE, [{ type: 'time', start: 50, end: 51 }], { source: 'x' })
    store.addRelation(REL_MENTIONS, said.id, seven.id)
    store.addRelation(REL_MENTIONS, shown.id, seven.id)
    store.addRelation(argRelationType('buttonEntity'), press.id, seven.id)
    store.addRelation(usesRelationType('button-7'), cell.id, seven.id)
    store.addRelation(REL_SUPPORTED_BY, cell.id, seven.id)

    const views = buildEntityViews({
      entities: store.allEntities(), annotations: store.allAnnotations(), relations: store.allRelations(),
      artifacts: [{ id: 'manual', name: 'manual.html', mimeType: 'text/html', source: { type: 'embedded' } }],
      anchoringByAnnotationId: new Map([[said.id, { atSeconds: 45.2, participant: 'ACT', text: 'the seven' }]]),
      propositionLabelById: new Map([[cell.id, 'brokenKey']]),
      tiers: [{ id: 'tier-press', participant: 'ACT' }],
    })
    const sevenView = views.find(view => view.entity.id === seven.id)!
    expect(sevenView.appearances.map(({ kind, atSeconds, who, text, detail }) => ({ kind, atSeconds, who, text, detail }))).toEqual([
      { kind: 'event', atSeconds: 32.8, who: 'ACT', text: 'press 7', detail: 'buttonEntity' },
      { kind: 'said', atSeconds: 45.2, who: 'ACT', text: 'the seven', detail: undefined },
      { kind: 'proposition', atSeconds: 50, who: undefined, text: 'brokenKey', detail: undefined },
      { kind: 'evidence', atSeconds: 50, who: undefined, text: 'brokenKey', detail: 'evidence for' },
      { kind: 'shown', atSeconds: null, who: undefined, text: 'If the 7 key is broken', detail: 'manual.html' },
    ].sort((a, b) => (a.atSeconds ?? Infinity) - (b.atSeconds ?? Infinity)))
    expect(views.find(view => view.entity.id === other.id)!.appearances).toEqual([])
  })
})
