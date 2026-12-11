// How textlets are highlighted in the transcript. A textlet can say how
// (its `highlight` feature); those that do not get the default yellow. The
// transcript's marks carry only their id, so the choice reaches them as a
// stylesheet: one rule per textlet that differs from the default, plus one
// that takes all highlighting away when textlets are hidden.

import type { Annotation } from '@mumo/core'

/** The ways a textlet can be highlighted; the first is the default. */
export const TEXTLET_HIGHLIGHTS = [
  { id: 'yellow', label: 'Yellow', css: 'background: rgba(255, 220, 50, 0.35)' },
  { id: 'green', label: 'Green', css: 'background: rgba(110, 200, 120, 0.32)' },
  { id: 'blue', label: 'Blue', css: 'background: rgba(100, 170, 255, 0.3)' },
  { id: 'pink', label: 'Pink', css: 'background: rgba(255, 130, 180, 0.3)' },
  { id: 'purple', label: 'Purple', css: 'background: rgba(170, 130, 255, 0.3)' },
  { id: 'underline', label: 'Underline', css: 'background: none; box-shadow: inset 0 -2px rgba(140, 140, 140, 0.7)' },
  { id: 'none', label: 'None', css: 'background: none' },
] as const

export type TextletHighlight = typeof TEXTLET_HIGHLIGHTS[number]['id']

const DEFAULT = TEXTLET_HIGHLIGHTS[0]

/** How a textlet is highlighted. */
export function highlightOf(ann: Pick<Annotation, 'features'>): TextletHighlight {
  const wanted = ann.features['highlight']
  return TEXTLET_HIGHLIGHTS.find(h => h.id === wanted)?.id ?? DEFAULT.id
}

/** The stylesheet that highlights the transcript's textlets as they ask,
 *  or not at all when they are hidden. */
export function textletHighlightCss(annotations: Annotation[], shown: boolean): string {
  if (!shown) return '.ann-span { background: none !important; box-shadow: none !important; }'
  const rules: string[] = []
  for (const ann of annotations) {
    const highlight = highlightOf(ann)
    if (highlight === DEFAULT.id) continue
    const mark = ann.anchors.find(anchor => anchor.type === 'mark')
    if (!mark) continue
    const css = TEXTLET_HIGHLIGHTS.find(h => h.id === highlight)!.css
    rules.push(`.ann-span[data-ann-id="${mark.markId.replace(/["\\]/g, '\\$&')}"] { ${css}; }`)
  }
  return rules.join('\n')
}
