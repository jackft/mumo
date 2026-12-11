// Suggestions and the transcript, kept in step.
//
// A suggestion lives in the annotation store, but some kinds also show in
// the transcript (suggested insertions and deletions are marks) or change it
// when accepted (a new time or speaker for an utterance, marks for a
// suggested annotation). This is where the two meet: applying a suggestion
// that arrives, undoing its traces when it is rejected, making its change
// real when it is accepted, and dropping suggestions whose text an undo took
// away.

import { SvelteSet } from 'svelte/reactivity'
import { marksFreedByRemoving, USER_ORIGIN } from '@mumo/core'
import type { Annotation } from '@mumo/core'
import * as Y from 'yjs'
import { followUtteranceTime } from '../document/docOps.js'
import type { Session } from '../session.svelte.js'
import type { Node } from 'prosemirror-model'

export interface SuggestionSyncDeps {
  readonly derivedOrigin: symbol
  /** An undo or redo is being applied right now. */
  readonly isUndoRedo: () => boolean
  /** Re-read utterance times from the transcript. */
  readonly syncTimeKeeperFromDoc: (doc: Node) => void
  /** Refresh the status bar's list of problems with the file. */
  readonly recomputeWarnings: (doc?: Node) => void
}

export function createSuggestionSync(session: Session, app: SuggestionSyncDeps) {
  // After Yjs undo/redo, suggestion marks or utterances may be gone — clean up the store to match.
  function syncFromDoc(): void {
    const docSugIds = new SvelteSet<string>()
    const docUttIds = new SvelteSet<string>()
    const doc = session.editor?.liveDoc()
    if (doc) {
      doc.descendants(node => {
        if (node.isText) {
          for (const m of node.marks) {
            if (m.type.name === 'suggestion_insert' || m.type.name === 'suggestion_delete')
              docSugIds.add(m.attrs.suggestionId as string)
          }
        }
        if (node.type?.name === 'utterance') docUttIds.add(node.attrs.id as string)
        return true
      })
    }
    // DERIVED_ORIGIN: this runs right after undo/redo — tracked rejections would push
    // a fresh undo item and clear the redo stack, breaking redo whenever an undo
    // orphans a suggestion.
    session.ydoc.transact(() => {
      for (const sug of session.store.allSuggestions()) {
        if (sug.change.type === 'pm:replace' && !docSugIds.has(sug.id))
          session.store.rejectSuggestion(sug.id)
        if ((sug.change.type === 'utt:set-time' || sug.change.type === 'utt:set-participant') && !docUttIds.has(sug.change.uttId))
          session.store.rejectSuggestion(sug.id)
      }
    }, app.derivedOrigin)
  }

  // When an external pm:replace suggestion arrives, apply its marks to the PM doc.
  // Skip during undo/redo: the yXmlFragment undo/redo already restores the marks via
  // the ySyncPlugin, so calling applyReplaceSuggestion here would double-apply them.
  session.store.on('suggestion:add', (sug) => {
    if (app.isUndoRedo()) return
    if (sug.change.type === 'pm:replace') {
      const c = sug.change as { type: 'pm:replace'; uttId: string; fromOffset: number; toOffset: number; replacement: string }
      session.editor?.applyReplaceSuggestion(sug.id, sug.authorId, c.uttId, c.fromOffset, c.toOffset, c.replacement)
    }
  })

  function handleEdit(id: string, uttId: string, fromOffset: number, toOffset: number, replacement: string): void {
    const change = { type: 'pm:replace' as const, uttId, fromOffset, toOffset, replacement }
    if (!session.store.updateSuggestionChange(id, change))
      session.store.addSuggestion(change, 'user:local', undefined, id)
  }

  function handleRemove(id: string): void {
    session.store.rejectSuggestion(id)
  }

  session.store.on('suggestion:pre-reject', (s) => {
    if (s.change.type === 'pm:replace') session.editor?.rejectReplaceSuggestion(s.id)
    // A pending add can carry an EAGERLY created mark (a suggested entity
    // mention marks its span up front); rejecting the add must reap that
    // mark or it haunts the transcript.
    if (s.change.type === 'textlet:add' || s.change.type === 'annotation:add') {
      for (const anchor of s.change.annotation.anchors) {
        if (anchor.type === 'mark' && session.store.byMarkId(anchor.markId).length === 0) {
          session.editor?.removeAnnotationMark(anchor.markId)
        }
      }
    }
  })

  /** Convert any pending word-range anchors in a list to real marks —
   *  shared by textlet:add, annotation:add, and annotation:update anchor
   *  patches at accept time (the ONLY moment a suggestion may touch the
   *  PM document). Returns null when nothing needed converting. */
  function marksForWordRanges(anchors: Annotation['anchors']): Annotation['anchors'] | null {
    let changed = false
    const out = anchors.map(anchor => {
      if (anchor.type !== 'word-range') return anchor
      const markId = session.editor?.addAnnotationMarkForWordIds(anchor.fromWordId, anchor.toWordId)
      if (!markId) return anchor
      changed = true
      return { type: 'mark' as const, markId }
    })
    return changed ? out : null
  }

  session.store.on('suggestion:pre-accept', (s) => {
    if (s.change.type === 'textlet:delete' || s.change.type === 'annotation:delete') {
      const annId = s.change.type === 'textlet:delete' ? s.change.textletId : s.change.annotationId
      // Marks are shared, and a proposition takes its grounding acts with
      // it: strip exactly the marks nothing else will still use.
      const going = session.store.removedWith(annId)
      for (const markId of marksFreedByRemoving(session.store, going)) session.editor?.removeAnnotationMark(markId)
    }
    if (s.change.type === 'textlet:add' || s.change.type === 'annotation:add') {
      const ann = s.change.annotation
      const converted = marksForWordRanges(ann.anchors)
      if (converted) {
        session.store.updateSuggestionChange(s.id, { type: s.change.type, annotation: { ...ann, anchors: converted } })
      }
    }
    if (s.change.type === 'annotation:update' && s.change.patch.anchors) {
      const converted = marksForWordRanges(s.change.patch.anchors)
      // A suggested re-anchor leaves the old mark behind: drop it if this
      // annotation was its only user — whether it moved to new text, to an
      // existing span, or off the transcript altogether.
      const next = converted ?? s.change.patch.anchors
      const oldMark = session.store.getAnnotation(s.change.annotationId)?.anchors.find(a => a.type === 'mark')
      if (oldMark?.type === 'mark' && !next.some(a => a.type === 'mark' && a.markId === oldMark.markId)
        && session.store.byMarkId(oldMark.markId).length <= 1) {
        session.editor?.removeAnnotationMark(oldMark.markId)
      }
      if (converted) {
        session.store.updateSuggestionChange(s.id, {
          type: 'annotation:update', annotationId: s.change.annotationId,
          patch: { ...s.change.patch, anchors: converted },
        })
      }
    }
    if (s.change.type === 'pm:replace') {
      session.editor?.acceptReplaceSuggestion(s.id)
    }
    if (s.change.type === 'utt:set-participant') {
      session.editor?.applyParticipantChange(s.change.uttId, s.change.participant)
    }
    if (s.change.type === 'utt:set-time') {
      const { uttId, startTime, endTime } = s.change
      session.ydoc.transact(() => {
        for (const child of session.yXmlFragment.toArray()) {
          if (child instanceof Y.XmlElement && child.getAttribute('id') === uttId) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            child.setAttribute('startTimeSeconds', startTime as any)
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            child.setAttribute('endTimeSeconds', endTime as any)
          }
        }
        followUtteranceTime(session.store, uttId, startTime, endTime)
      }, USER_ORIGIN)
      session.editor?.reorderByTime(true)
      const doc = session.editor?.liveDoc()
      if (doc) {
        app.syncTimeKeeperFromDoc(doc)
        app.recomputeWarnings(doc)
        session.timelineDoc = doc
      }
    }
  })

  return {
    syncFromDoc,
    handleEdit,
    handleRemove,
  }
}
