import { describe, expect, it } from 'vitest'
import { AnnotationStore } from '../src/store.js'

describe('artifacts', () => {
  it('stores embedded and linked source metadata', () => {
    const store = new AnnotationStore()
    const image = store.addArtifact('keypad.png', 'image/png')
    const manual = store.addArtifact(
      'director-manual.pdf',
      'application/pdf',
      { type: 'linked', uri: 'file:///manual.pdf', hash: 'sha256:abc' },
    )

    expect(store.getArtifact(image.id)?.source).toEqual({ type: 'embedded' })
    expect(store.getArtifact(manual.id)?.source).toEqual({
      type: 'linked', uri: 'file:///manual.pdf', hash: 'sha256:abc',
    })
  })

  it('round-trips region and text selectors through Core JSON', () => {
    const store = new AnnotationStore()
    const artifact = store.addArtifact('manual.pdf', 'application/pdf')
    store.addAnnotation('grounding', [
      {
        type: 'artifact', artifactId: artifact.id, pageIndex: 1,
        selector: {
          type: 'text', exact: 'press the remaining digits', start: 12, end: 38,
          regions: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.05 }],
        },
      },
      {
        type: 'artifact', artifactId: artifact.id, pageIndex: 2,
        selector: {
          type: 'region',
          geometry: { type: 'polygon', points: [[0.1, 0.2], [0.3, 0.2], [0.2, 0.4]] },
        },
      },
    ], {}, 'grounding-1')

    const restored = new AnnotationStore()
    restored.loadJSON(store.toJSON())

    expect(restored.getArtifact(artifact.id)).toEqual(artifact)
    expect(restored.getAnnotation('grounding-1')?.anchors).toEqual(
      store.getAnnotation('grounding-1')?.anchors,
    )
  })

  it('removes anchors and relations when an artifact is removed', () => {
    const store = new AnnotationStore()
    const artifact = store.addArtifact('keypad.png', 'image/png')
    store.addAnnotation('grounding', [{ type: 'artifact', artifactId: artifact.id }], {}, 'ann-1')
    store.addRelation('depicts', artifact.id, 'entity-1', 'rel-1')

    store.removeArtifact(artifact.id)

    expect(store.getArtifact(artifact.id)).toBeUndefined()
    expect(store.getAnnotation('ann-1')?.anchors).toEqual([])
    expect(store.getRelation('rel-1')).toBeUndefined()
  })

  it('removes artifact-only evidence and its incoming logic relation', () => {
    const store = new AnnotationStore()
    const artifact = store.addArtifact('manual.pdf', 'application/pdf')
    store.addAnnotation('interpretation', [], {}, 'cell')
    store.addAnnotation('artifact-grounding', [{ type: 'artifact', artifactId: artifact.id }], {}, 'evidence')
    store.addRelation('supported-by', 'cell', 'evidence', 'support')

    store.removeArtifact(artifact.id)

    expect(store.getAnnotation('evidence')).toBeUndefined()
    expect(store.getRelation('support')).toBeUndefined()
  })
})
