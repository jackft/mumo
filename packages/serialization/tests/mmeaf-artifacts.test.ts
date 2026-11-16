import { describe, expect, it } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import { emitMMEAF, parseMMEAF } from '../src/index.js'
import type { PMNodeJSON } from '../src/types.js'

const EMPTY_DOC: PMNodeJSON = { type: 'doc', content: [] }

describe('MMEAF artifacts', () => {
  it('round-trips artifact metadata and selectors', () => {
    const store = new AnnotationStore()
    const artifact = store.addArtifact('director-manual.pdf', 'application/pdf', { type: 'embedded' }, 'manual')
    store.addAnnotation('grounding', [{
      type: 'artifact', artifactId: artifact.id, pageIndex: 0,
      selector: {
        type: 'region',
        geometry: { type: 'rectangle', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      },
    }], {}, 'grounding-1')

    const parsed = parseMMEAF(emitMMEAF(EMPTY_DOC, store))

    expect(parsed.artifacts).toEqual([artifact])
    expect(parsed.annotations.find(a => a.id === 'grounding-1')?.anchors).toEqual(
      store.getAnnotation('grounding-1')?.anchors,
    )
  })

  it('preserves artifact anchors alongside tier time anchors', () => {
    const store = new AnnotationStore()
    store.addArtifact('keypad.png', 'image/png', { type: 'embedded' }, 'keypad')
    const tier = store.addTier('Action')
    store.addAnnotation('press', [
      { type: 'time', start: 1, end: 2 },
      { type: 'artifact', artifactId: 'keypad', selector: {
        type: 'region', geometry: { type: 'rectangle', x: 0.2, y: 0.2, width: 0.1, height: 0.1 },
      } },
    ], { tierId: tier.id }, 'press-1')

    const parsed = parseMMEAF(emitMMEAF(EMPTY_DOC, store))
    const anchors = parsed.annotations.find(a => a.id === 'press-1')?.anchors

    expect(anchors).toContainEqual({ type: 'time', start: 1, end: 2 })
    expect(anchors).toContainEqual(store.getAnnotation('press-1')?.anchors[1])
  })

  it('round-trips HTML text anchors without a PDF page index', () => {
    const store = new AnnotationStore()
    store.addArtifact('manual.html', 'text/html', { type: 'embedded' }, 'manual-html')
    const anchor = {
      type: 'artifact' as const,
      artifactId: 'manual-html',
      selector: {
        type: 'text' as const,
        exact: 'If the buttons are round',
        start: 147,
        end: 171,
        regions: [{ x: 0.1, y: 0.4, width: 0.3, height: 0.02 }],
      },
    }
    store.addAnnotation('artifact-grounding', [anchor], {}, 'html-selection')
    const parsed = parseMMEAF(emitMMEAF(EMPTY_DOC, store))
    expect(parsed.annotations.find(annotation => annotation.id === 'html-selection')?.anchors).toEqual([anchor])
    expect(parsed.annotations.find(annotation => annotation.id === 'html-selection')?.anchors[0]).not.toHaveProperty('pageIndex')
  })
})
