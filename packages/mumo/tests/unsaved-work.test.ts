import { describe, it, expect, vi } from 'vitest'
import * as Y from 'yjs'
import { UnsavedWork } from '../src/document/unsavedWork.js'
import { RecoveryWriter } from '../src/document/recovery.js'
import type { RecoveryInfo, RecoveryStore } from '../src/document/recovery.js'

const edit = (ydoc: Y.Doc, value: string) => { ydoc.getMap('m').set('k', value) }

describe('unsaved work', () => {
  it('a document is unsaved from its first edit until it is saved', () => {
    const ydoc = new Y.Doc()
    const seen: boolean[] = []
    const work = new UnsavedWork(ydoc, { onChange: dirty => seen.push(dirty) })
    expect(work.dirty).toBe(false)
    edit(ydoc, 'a'); edit(ydoc, 'b')
    expect(work.dirty).toBe(true)
    work.markSaved(work.revision())
    expect(work.dirty).toBe(false)
    expect(seen).toEqual([true, false])   // told once per change of state, not once per edit
  })

  it('edits made while a save is being written stay unsaved', () => {
    const ydoc = new Y.Doc()
    const work = new UnsavedWork(ydoc)
    edit(ydoc, 'a')
    const savedRevision = work.revision()
    edit(ydoc, 'typed during the save')
    work.markSaved(savedRevision)
    expect(work.dirty).toBe(true)
  })

  it('updates that are not edits (a load, recomputed bookkeeping) do not count', () => {
    const ydoc = new Y.Doc()
    const DERIVED = Symbol('derived')
    const work = new UnsavedWork(ydoc, { isEdit: origin => origin !== DERIVED })
    ydoc.transact(() => { edit(ydoc, 'recomputed') }, DERIVED)
    expect(work.dirty).toBe(false)
    ydoc.transact(() => { edit(ydoc, 'typed') }, 'user')
    expect(work.dirty).toBe(true)
  })

  it('loading a document leaves it clean; a recovered copy is unsaved', () => {
    const ydoc = new Y.Doc()
    const work = new UnsavedWork(ydoc)
    edit(ydoc, 'content of a loaded file')
    work.markClean()
    expect(work.dirty).toBe(false)
    work.markUnsaved()
    expect(work.dirty).toBe(true)
    work.markSaved(work.revision())
    expect(work.dirty).toBe(false)
  })
})

describe('recovery copies', () => {
  function memoryStore() {
    const copies = new Map<string, { info: RecoveryInfo; bytes: Uint8Array }>()
    const store: RecoveryStore = {
      write: async (info, bytes) => { copies.set(info.id, { info, bytes }) },
      clear: async id => { copies.delete(id) },
      orphans: async () => [...copies.values()].map(copy => copy.info),
      take: async id => { const copy = copies.get(id); copies.delete(id); return copy?.bytes ?? null },
    }
    return { copies, store }
  }
  const info = (id: string): RecoveryInfo => ({ id, filename: null, filePath: null, writtenAt: 1 })

  it('many edits lead to one write, of the document as it is when the timer fires', async () => {
    vi.useFakeTimers()
    const { copies, store } = memoryStore()
    let content = 0
    const writer = new RecoveryWriter(store, async () => ({ info: info('w1'), bytes: new Uint8Array([content]) }), 1000)
    for (content = 1; content <= 5; content++) writer.schedule()
    content = 9
    expect(copies.size).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect([...copies.get('w1')!.bytes]).toEqual([9])
    vi.useRealTimers()
  })

  it('nothing is written for a document with nothing unsaved, and a save drops the copy', async () => {
    vi.useFakeTimers()
    const { copies, store } = memoryStore()
    let unsaved = true
    const writer = new RecoveryWriter(store, async () => unsaved ? { info: info('w1'), bytes: new Uint8Array([1]) } : null, 1000)
    writer.schedule()
    await vi.advanceTimersByTimeAsync(1000)
    expect(copies.size).toBe(1)
    unsaved = false
    writer.schedule()
    await writer.discard('w1')
    await vi.advanceTimersByTimeAsync(5000)
    expect(copies.size).toBe(0)
    vi.useRealTimers()
  })

  it('a failing store never throws into the app', async () => {
    const failing: RecoveryStore = {
      write: async () => { throw new Error('disk full') }, clear: async () => { throw new Error('disk full') },
      orphans: async () => [], take: async () => null,
    }
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => { /* expected */ })
    const writer = new RecoveryWriter(failing, async () => ({ info: info('w1'), bytes: new Uint8Array() }), 1000)
    await expect(writer.writeNow()).resolves.toBeUndefined()
    await expect(writer.discard('w1')).resolves.toBeUndefined()
    quiet.mockRestore()
  })
})
