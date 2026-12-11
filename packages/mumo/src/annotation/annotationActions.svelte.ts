// Going to an annotation wherever it is anchored, and making annotations
// from the transcript's selection.

import { markAnchorOf, newId, TEXTLET_TYPE } from '@mumo/core'
import type { Annotation, ID } from '@mumo/core'
import type { createArtifacts } from '../artifacts/artifacts.svelte.js'
import { scrollToMark } from '../ui/dom.js'
import type { Session } from '../session.svelte.js'
import { wordRangeFor } from '../transcript/textlets.svelte.js'

export interface AnnotationActionsDeps {
  readonly artifactTools: ReturnType<typeof createArtifacts>
  /** Move the playhead. */
  readonly seek: (t: number) => void
}

export function createAnnotationActions(session: Session, app: AnnotationActionsDeps) {
  const { store } = session

  /** Show an annotation: its artifact, its time, its place in the transcript. */
  function navigateTo(id: ID, atSeconds?: number): void {
    const { artifactTools } = app
    const annotation = store.getAnnotation(id)
    const artifactAnchor = annotation?.anchors.find(anchor => anchor.type === 'artifact')
    if (artifactAnchor?.type === 'artifact') {
      artifactTools.activeId = artifactAnchor.artifactId
      artifactTools.revealArtifacts()
      artifactTools.focusRequest = { annotationId: id, requestId: (artifactTools.focusRequest?.requestId ?? 0) + 1 }
    }
    const mark = annotation ? markAnchorOf(annotation.anchors) : undefined
    const time = atSeconds ?? annotation?.anchors.find(anchor => anchor.type === 'time')?.start
    if (time !== undefined) app.seek(time)
    if (mark) scrollToMark(mark.markId)
  }

  /** A transcript selection as a PENDING word-range anchor — pure data, no mark
   *  created yet; the suggestion:pre-accept hook converts it to a real mark
   *  only when the suggestion is accepted. A word range lives in ONE
   *  utterance: a selection that runs on into the next is cut at the end
   *  of the first it has words in. Null when it covers no word tokens. */
  function wordRangeForSelection(range: { from: number; to: number }): { type: 'word-range'; fromWordId: ID; toWordId: ID } | null {
    return wordRangeFor(session, range)
  }

  function createTextletFromSelection() {
    const range = session.editor?.getSelectionRange()
    if (!range) return
    if (session.suggestMode) {
      const wordRange = wordRangeForSelection(range)
      if (!wordRange) return
      const ann: Annotation = { id: newId(), type: TEXTLET_TYPE, anchors: [wordRange], features: {} }
      store.addSuggestion({ type: 'textlet:add', annotation: ann }, 'user:local')
      session.view.revealTextlet(ann.id)
      return
    }
    const markId = newId()
    // Wrap both in one Yjs transaction so undo is a single step.
    // The inner ydoc.transact inside dispatchTransaction collapses into the outer USER_ORIGIN one.
    let id: ID | undefined
    store.transact(() => {
      session.editor?.addAnnotationMarkToRange(markId, range.from, range.to, true)
      id = store.addAnnotation(TEXTLET_TYPE, [{ type: 'mark', markId }]).id
    })
    // A new textlet is shown in its panel, open: the place to give it a
    // code or a note.
    if (id) session.view.revealTextlet(id)
  }

  return { navigateTo, wordRangeForSelection, createTextletFromSelection }
}
