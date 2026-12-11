// Unsaved work: knowing when the document has changes that are not on disk,
// asking before they are thrown away, and keeping a recovery copy so a
// crash does not lose them.

import { untrack } from 'svelte'
import { UnsavedWork } from './unsavedWork.js'
import { LOAD_ORIGIN } from '@mumo/core'
import { desktopRecoveryStore, webRecoveryStore, RecoveryWriter } from './recovery.js'
import { askChoice, notify } from '../shell/ask.svelte.js'
import type { createDocumentFile } from './documentFile.svelte.js'
import type { FileController } from './fileController.js'
import type { Session } from '../session.svelte.js'

export interface UnsavedWorkDeps {
  /** Marks changes the app derives by itself: they are not the user's edits. */
  readonly derivedOrigin: symbol
  readonly docFile: ReturnType<typeof createDocumentFile>
  readonly filecontroller: FileController
  /** The page was opened from an invitation link. */
  readonly hasRoomUrl: boolean
  /** Tell the user which plugins the document wants that are not installed. */
  readonly reportUnmetPlugins: () => void
}

export function createUnsavedWork(session: Session, app: UnsavedWorkDeps) {
  const { ydoc, desktop } = session

  // --- Unsaved work ---------------------------------------------------------
  // The document knows when it differs from its file; before anything
  // replaces it or closes its window the user is asked; and a recovery copy
  // is written aside while they work (see recovery.ts). This applies when
  // the app manages files itself (it shows its File menu); a page that
  // embeds it without one owns the document's life.
  const guardsUnsavedWork = untrack(() => session.embedConfig?.features?.menuBar !== false && session.embedConfig?.features?.fileOpen !== false)
  let documentUnsaved = $state(false)
  const tracker = new UnsavedWork(ydoc, {
    // Loading a file and the bookkeeping the app recomputes on every load
    // are not the user's edits.
    isEdit: origin => origin !== LOAD_ORIGIN && origin !== app.derivedOrigin,
    onChange: dirty => {
      documentUnsaved = dirty
      if (guardsUnsavedWork) void desktop?.setUnsaved(dirty)
    },
  })
  const recoveryId = crypto.randomUUID()
  const _recoveryStore = !guardsUnsavedWork ? null
    : desktop ? desktopRecoveryStore(desktop)
    : 'indexedDB' in globalThis && 'locks' in navigator ? webRecoveryStore(recoveryId)
    : null
  const recoveryWriter = _recoveryStore && new RecoveryWriter(_recoveryStore, async () => {
    if (!tracker.dirty) return null
    const bytes = await app.docFile.buildMumoBytes(false)
    return bytes && {
      bytes,
      info: { id: recoveryId, filename: app.filecontroller.currentFilename, filePath: app.filecontroller.currentFilePath, writtenAt: Date.now() },
    }
  })
  if (recoveryWriter) ydoc.on('update', () => { recoveryWriter.schedule() })

  /** What is on screen is exactly what a file holds (just loaded, or new). */
  function documentIsClean() {
    tracker.markClean()
    void recoveryWriter?.discard(recoveryId)
  }

  function saveDocument(): Promise<void> {
    const hasPlace = desktop ? app.filecontroller.currentFilePath : app.filecontroller.currentFilename
    return hasPlace ? app.docFile.saveMumo() : app.docFile.saveMumoAs()
  }

  /** Ask about unsaved changes before the document is replaced or its
   *  window closed. Resolves true when it is fine to go ahead. */
  async function settleUnsavedWork(about: string): Promise<boolean> {
    // A save still being written settles the question by itself.
    await app.docFile.saveInFlight
    if (!guardsUnsavedWork || !tracker.dirty) return true
    const name = app.filecontroller.currentFilename
    const answer = await askChoice(`${name ? `“${name}” has` : 'This document has'} unsaved changes. Save them before ${about}?`, {
      title: 'Unsaved changes', confirmLabel: 'Save', altLabel: 'Don’t save',
    })
    if (answer === 'cancel') return false
    if (answer === 'alt') return true
    await saveDocument()
    return !tracker.dirty   // still unsaved: the save failed or was cancelled
  }

  /** On launch: offer back what a session that ended badly left behind. */
  async function offerRecovery() {
    if (!_recoveryStore || app.hasRoomUrl) return
    const [copy] = await _recoveryStore.orphans()
    if (!copy || tracker.dirty || app.filecontroller.currentFilename) return
    const what = copy.filename ? `“${copy.filename}”` : 'an untitled document'
    const answer = await askChoice(`mumo closed with unsaved changes to ${what}. The last copy is from ${new Date(copy.writtenAt).toLocaleString()}.\n\nRecover them?`, {
      title: 'Recover unsaved work', confirmLabel: 'Recover', altLabel: 'Discard', cancelLabel: 'Not now',
    })
    if (answer === 'cancel') return
    const bytes = await _recoveryStore.take(copy.id)
    if (answer === 'alt' || !bytes) return
    try {
      await app.docFile.loadMumoBytes(bytes, copy.filePath)
    } catch (err) {
      console.error('Failed to load the recovery copy:', err)
      void notify('Could not read the recovery copy.')
      return
    }
    app.filecontroller.currentFilename = copy.filename
    app.filecontroller.currentFilePath = copy.filePath
    app.filecontroller.currentFormat = 'mumo'
    app.reportUnmetPlugins()
    // Recovered, not saved: it is in no file until the user saves it.
    tracker.markUnsaved()
    void recoveryWriter?.writeNow()
  }

  return {
    guardsUnsavedWork,
    get documentUnsaved() { return documentUnsaved },
    tracker,
    recoveryId,
    recoveryWriter,
    documentIsClean,
    saveDocument,
    settleUnsavedWork,
    offerRecovery,
  }
}
