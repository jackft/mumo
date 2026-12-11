import type { Doc as YDoc } from 'yjs'

/**
 * Whether the document has changes that are not in its file yet.
 *
 * Everything a document holds — transcript, annotations, tracks — lives in
 * one Y.Doc, so "changed" is "the Y.Doc was updated since the last save or
 * load". Not every update is an edit: `isEdit` is given each update's
 * transaction origin and says whether it counts. Loading a file also
 * updates the Y.Doc, so whoever loads one calls markClean() when done.
 *
 * A save takes time and the user can keep editing through it: take
 * revision() when the save starts and hand it to markSaved() when the bytes
 * are written, so edits made in between stay unsaved.
 */
export class UnsavedWork {
  private current = 0
  private saved = 0
  private readonly stop: () => void
  private readonly onChange: (dirty: boolean) => void

  constructor(ydoc: YDoc, options: { isEdit?: (origin: unknown) => boolean; onChange?: (dirty: boolean) => void } = {}) {
    const isEdit = options.isEdit ?? (() => true)
    this.onChange = options.onChange ?? (() => { /* nobody listening */ })
    const onUpdate = (_update: Uint8Array, origin: unknown): void => {
      if (!isEdit(origin)) return
      const wasDirty = this.dirty
      this.current++
      if (!wasDirty) this.onChange(true)
    }
    ydoc.on('update', onUpdate)
    this.stop = () => { ydoc.off('update', onUpdate) }
  }

  get dirty(): boolean { return this.current !== this.saved }

  /** Identifies the document's content right now (see markSaved). */
  revision(): number { return this.current }

  /** The content as of `revision` is safely in the file. */
  markSaved(revision: number): void {
    const wasDirty = this.dirty
    this.saved = revision
    if (wasDirty !== this.dirty) this.onChange(this.dirty)
  }

  /** What is on screen is exactly what a file holds (just loaded, or new). */
  markClean(): void { this.markSaved(this.current) }

  /** What is on screen is in no file (a recovered copy). */
  markUnsaved(): void {
    const wasDirty = this.dirty
    this.saved = -1
    if (!wasDirty) this.onChange(true)
  }

  dispose(): void { this.stop() }
}
