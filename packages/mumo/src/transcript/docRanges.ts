// Where things are in the transcript document.

import type { Node } from 'prosemirror-model'

/** The PM position range covering an utterance block's own content (i.e.
 *  excluding its own open/close tokens) — used to ground a notebook cell
 *  to a WHOLE utterance via a single mark spanning it, the same way a
 *  drag-selected span does (see handleEditorPaneMouseUp's grounding
 *  branch), rather than inventing a second, mark-less anchor shape just
 *  for this case. */
export function utteranceContentRange(doc: Node, uttId: string): { from: number; to: number } | undefined {
  let result: { from: number; to: number } | undefined
  doc.forEach((block: Node, offset: number) => {
    if (block.attrs.id === uttId) result = { from: offset + 1, to: offset + block.nodeSize - 1 }
  })
  return result
}
