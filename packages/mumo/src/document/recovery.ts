import type { DesktopAPI, RecoveryInfo } from '../desktopApi.js'

/**
 * Recovery copies: the unsaved document, written aside every so often, so a
 * crash or a power cut loses seconds rather than hours.
 *
 * Each window writes at most one copy, under its own id, and removes it when
 * the document is saved or deliberately discarded. A copy that is still
 * there when no window owns it was left by a session that ended badly, and
 * the next launch offers it back.
 *
 * The desktop app keeps copies as files in its data folder; the web app in
 * the browser's IndexedDB.
 */

export type { RecoveryInfo }

export interface RecoveryStore {
  /** Write (replace) this window's copy. */
  write(info: RecoveryInfo, bytes: Uint8Array): Promise<void>
  /** Remove this window's copy: its content is saved, or not wanted. */
  clear(id: string): Promise<void>
  /** Copies no running window owns, newest first. */
  orphans(): Promise<RecoveryInfo[]>
  /** Hand over an orphaned copy and remove it; null if another window took it. */
  take(id: string): Promise<Uint8Array | null>
}

export function desktopRecoveryStore(api: DesktopAPI): RecoveryStore {
  return {
    write: (info, bytes) => api.recoveryWrite(info, bytes),
    clear: id => api.recoveryClear(id),
    orphans: () => api.recoveryOrphans(),
    take: id => api.recoveryTake(id),
  }
}

const DB_NAME = 'mumo-recovery'
const COPIES = 'copies'
const lockName = (id: string): string => `mumo-recovery:${id}`

type StoredCopy = RecoveryInfo & { bytes: Uint8Array }

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => { resolve(req.result) }
    req.onerror = () => { reject(req.error ?? new Error('IndexedDB request failed')) }
  })
}

async function copies(mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const open = indexedDB.open(DB_NAME, 1)
  open.onupgradeneeded = () => { open.result.createObjectStore(COPIES, { keyPath: 'id' }) }
  return (await request(open)).transaction(COPIES, mode).objectStore(COPIES)
}

/** The browser store. A tab holds a Web Lock named after its id for as long
 *  as it lives, which is how other tabs tell a live session's copy from an
 *  orphaned one. */
export function webRecoveryStore(ownId: string): RecoveryStore {
  // Never settles: the lock is released when the tab goes away.
  void navigator.locks.request(lockName(ownId), () => new Promise<never>(() => { /* held for the tab's life */ }))
  return {
    async write(info, bytes) {
      await request((await copies('readwrite')).put({ ...info, bytes } satisfies StoredCopy))
    },
    async clear(id) {
      await request((await copies('readwrite')).delete(id))
    },
    async orphans() {
      const all = await request((await copies('readonly')).getAll() as IDBRequest<StoredCopy[]>)
      const held = new Set(((await navigator.locks.query()).held ?? []).map(lock => lock.name))
      return all
        .filter(copy => !held.has(lockName(copy.id)))
        .map(({ id, filename, filePath, writtenAt }) => ({ id, filename, filePath, writtenAt }))
        .sort((a, b) => b.writtenAt - a.writtenAt)
    },
    async take(id) {
      // Read and delete in one transaction, so two tabs cannot both take it.
      const store = await copies('readwrite')
      const copy = await request(store.get(id) as IDBRequest<StoredCopy | undefined>)
      if (!copy) return null
      await request(store.delete(id))
      return copy.bytes
    },
  }
}

/**
 * Writes this window's recovery copy a little while after the document
 * changes, and no more often than that: one pending write at a time, taken
 * from the document as it is when the timer fires.
 */
export class RecoveryWriter {
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing = false

  constructor(
    private readonly store: RecoveryStore,
    private readonly snapshot: () => Promise<{ info: RecoveryInfo; bytes: Uint8Array } | null>,
    private readonly delayMs = 15_000,
  ) {}

  /** The document changed: make sure a copy gets written soon. */
  schedule(): void {
    if (this.timer !== null) return
    this.timer = setTimeout(() => { this.timer = null; void this.writeNow() }, this.delayMs)
  }

  /** Nothing unsaved is left: drop the pending write and the copy. */
  async discard(id: string): Promise<void> {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null }
    try { await this.store.clear(id) } catch (err) { console.error('Could not remove the recovery copy:', err) }
  }

  /** Write the copy now (also what the timer does). */
  async writeNow(): Promise<void> {
    if (this.writing) { this.schedule(); return }
    this.writing = true
    try {
      const copy = await this.snapshot()
      if (copy) await this.store.write(copy.info, copy.bytes)
    } catch (err) {
      // A failed recovery write must never interrupt the user's work.
      console.error('Could not write the recovery copy:', err)
    } finally {
      this.writing = false
    }
  }
}
