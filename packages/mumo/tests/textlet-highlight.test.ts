// How textlets are highlighted in the transcript.
import { describe, it, expect } from 'vitest'
import { AnnotationStore } from '@mumo/core'
import { highlightOf, textletHighlightCss } from '../src/transcript/textletHighlight.js'

describe('textlet highlighting', () => {
  it('is yellow unless the textlet says otherwise, and ignores what it does not know', () => {
    expect(highlightOf({ features: {} })).toBe('yellow')
    expect(highlightOf({ features: { highlight: 'blue' } })).toBe('blue')
    expect(highlightOf({ features: { highlight: 'glitter' } })).toBe('yellow')
  })

  it('reaches the transcript as one rule per textlet that differs from the default', () => {
    const store = new AnnotationStore()
    store.addAnnotation('', [{ type: 'mark', markId: 'm1' }])
    store.addAnnotation('', [{ type: 'mark', markId: 'm2' }], { highlight: 'none' })
    store.addAnnotation('', [{ type: 'mark', markId: 'm3' }], { highlight: 'green' })
    store.addAnnotation('x', [{ type: 'time', start: 0, end: 1 }], { highlight: 'green' })
    const css = textletHighlightCss(store.allAnnotations(), true)
    expect(css).not.toContain('m1')
    expect(css).toContain('.ann-span[data-ann-id="m2"] { background: none; }')
    expect(css).toContain('.ann-span[data-ann-id="m3"] { background: rgba(110, 200, 120, 0.32); }')
    expect(css.split('\n')).toHaveLength(2)
  })

  it('takes all highlighting away when textlets are hidden', () => {
    const store = new AnnotationStore()
    store.addAnnotation('', [{ type: 'mark', markId: 'm3' }], { highlight: 'green' })
    expect(textletHighlightCss(store.allAnnotations(), false)).toBe('.ann-span { background: none !important; box-shadow: none !important; }')
  })
})
